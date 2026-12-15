// The host committed save_quotes, its reply was lost, then get_state returned the issued revision.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clearToasts, toastList } from "@orca-plugins/ui-foundation/src/components/toast";
import { BridgeError, call } from "../src/bridge";
import { exportBlock, exportQuote, exportText, previewDraft, printQuote } from "../src/quoteFlow";
import { draftConflict, draftSave, isDirty, stable } from "../src/state/dirty";
import { openQuote, reloadQuotes, repriceWithCurrentCalc, saveQuote, useCurrentSlice } from "../src/state/quotes";
import { acceptQuotes, closePreview, currency, derived, patchDraft, recoverState, resetDraft, setPlates, setView, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import { plate, sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn() }));
const rpc = vi.mocked(call);
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const action = (label: string) => toastList.list.find((x) => x.action?.label === label)!.action!.run;
const commands = () => rpc.mock.calls.map(([cmd]) => cmd);
let a: SavedQuote, b: SavedQuote;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(window, "print").mockImplementation(() => {});
  rpc.mockReset().mockResolvedValue({});
  sale("BRL");
  acceptQuotes([]);
  store.pendingPlates = null;
  setPlates([plate(88.9, 100)]);
  Object.assign(store.settings.defaults, { targetMarkupBp: 10000, minOrderMinor: 2100 });
  Object.assign(store.settings.channels[0]!, { taxBp: 550,
    tiers: [0, 2001].map(minMinor => ({ minMinor, pctBp: 550, fixedMinor: minMinor ? 89 : 0, shippingMinor: 0 })),
  });
  store.settings.sheet.payment = "As issued";
  patchDraft({ title: "A", calculation: { calc: 7 } });
  a = copy((await saveQuote())!);
  patchDraft({ title: "B", calculation: { calc: 8 } });
  b = copy((await saveQuote(true))!);
  expect([a.summary.price, b.summary.price]).toEqual([2100, 2101]);
  delete a.input.unitsPerSet;
  acceptQuotes(copy([a, b]));
  openQuote(a.id);
  useCurrentSlice();
  expect(isDirty()).toBe(false);
  clearToasts();
  rpc.mockClear();
});

afterEach(() => {
  draftSave.value = undefined;
  closePreview();
  clearToasts();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function lost(kind: "new" | "edit" | "copy" = "copy", renumbered = true) {
  if (kind === "new") resetDraft();
  patchDraft({ note: "Sent" });
  rpc.mockRejectedValueOnce(new BridgeError("timeout"));
  expect(await saveQuote(kind === "copy")).toBeNull();
  expect(commands()).toEqual(["save_quotes"]);
  const rows = copy((rpc.mock.calls[0]![1] as { quotes: SavedQuote[] }).quotes);
  const q = rows.find((row) => row.note === "Sent")!;
  if (kind !== "edit" && renumbered) q.no += 3; // another window reserved the proposed number
  rpc.mockClear();
  return { q, rows };
}

async function read(rows: SavedQuote[]) {
  rpc.mockResolvedValueOnce({ quotes: copy(rows) });
  await reloadQuotes();
  expect(commands()).toEqual(["get_state"]);
  expect(store.confirmedQuotes).toEqual(rows);
  rpc.mockClear();
}

test.each(["new", "edit", "copy"] as const)("reopening a confirmed %s freezes its price, terms and currency for all outputs", async (kind) => {
  const { q, rows } = await lost(kind);
  const retry = action("Try again");
  openQuote(b.id);
  store.plates = [plate(88.9, 120)];
  store.settings.sheet.payment = "Later";
  if (kind === "copy") store.settings.currency = "USD";
  await read(rows);
  expect(store.draft.quoteId).toBe(b.id);
  printQuote(q);
  await vi.advanceTimersByTimeAsync(100);
  expect(window.print).toHaveBeenCalledTimes(1);
  expect(store.previewQuote).toEqual(q);
  closePreview();
  expect(store.draft).toMatchObject({ quoteId: q.id, quoteRevision: stable(q), frozenInput: q.input });
  const price = derived.value.selected;
  expect(price?.ok && price.price).toBe(kind === "new" ? 2101 : 2100);
  expect([isDirty(), currency.value, exportBlock()]).toEqual([false, "BRL", ""]);
  await previewDraft();
  expect(store.previewQuote).toEqual(q);
  closePreview();
  rpc.mockResolvedValueOnce({ path: "memory/quote.csv" });
  await exportQuote("csv");
  retry();
  await vi.advanceTimersByTimeAsync(1);
  expect(commands()).toEqual(["export_file"]);
  expect(rpc).toHaveBeenCalledWith("export_file", exportText(q, "csv"));
  expect(store.confirmedQuotes).toEqual(rows);
});

test.each(["before", "after"])("a background read %s the timeout acknowledges the active form without a tab change", async (order) => {
  let lose!: () => void;
  rpc.mockImplementationOnce(() => new Promise((_resolve, reject) => { lose = () => reject(new BridgeError("timeout")); }));
  const saving = saveQuote(true);
  await vi.advanceTimersByTimeAsync(0);
  const rows = copy((rpc.mock.calls[0]![1] as { quotes: SavedQuote[] }).quotes);
  const issued = rows[2]!;
  const timeout = async () => { lose(); await saving; };
  if (order === "after") await timeout();
  rpc.mockResolvedValueOnce({ quotes: rows });
  expect(await recoverState("quotes")).toBe(true);
  if (order === "before") await timeout();
  setPlates([plate(88.9, 120)]);
  store.settings.sheet.payment = "New terms";
  expect([store.draft.quoteId, store.draft.quoteRevision, isDirty()]).toEqual([issued.id, stable(issued), false]);
  await previewDraft();
  expect(store.previewQuote).toEqual(issued);
  expect(commands()).toEqual(["save_quotes", "get_state"]);
});

test.each(["open", "undo", "active", "active print"])("keep later typing on the issued number via %s and save it only once", async (how) => {
  const { q, rows } = await lost();
  patchDraft({ note: "Typed later", quantity: 2 });
  if (!how.startsWith("active")) openQuote(b.id);
  store.plates = [plate(88.9, 120)];
  await read(rows);
  if (how === "undo") action("Undo")();
  else if (how !== "active") printQuote(q);
  else setView("calc");
  expect(store.draft).toMatchObject({ quoteId: q.id, quoteRevision: stable(q), note: "Typed later", quantity: 2 });
  expect(isDirty()).toBe(true);
  expect(derived.value.snapshots).toEqual(q.plates);
  if (how === "open" || how === "active print") {
    await vi.advanceTimersByTimeAsync(100);
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(store.previewQuote).toEqual(q);
    closePreview();
  }
  expect(commands()).toEqual([]);
  const saved = await saveQuote();
  expect(saved).toMatchObject({ id: q.id, no: q.no, createdAt: q.createdAt, note: "Typed later", input: { calc: 7, quantity: 2 } });
  expect(commands()).toEqual(["save_quotes"]);
  expect(rpc).toHaveBeenCalledWith("save_quotes", { base: rows, quotes: [a, b, saved] });
});

test("explicit repricing after submission survives but a peer revision with the same timestamp blocks the update", async () => {
  const { q, rows } = await lost();
  repriceWithCurrentCalc();
  openQuote(b.id);
  await read(rows);
  openQuote(q.id);
  expect(store.draft.quoteRevision).toBe(stable(q));
  expect([q.input.calc, derived.value.quoteInput.calc, isDirty()]).toEqual([7, 8, true]);
  acceptQuotes([a, b, { ...q, note: "Peer" }]);
  expect(draftConflict.value).toBe(true);
  await previewDraft();
  await exportQuote("csv");
  expect(await saveQuote()).toBeNull();
  expect(commands()).toEqual([]);
});

test.each(["same date", "renumbered edit", "duplicate", "quarantined", "missing"])("reject an ambiguous or different revision after timeout (%s)", async (what) => {
  const { q, rows } = await lost("edit");
  patchDraft({ customer: "Still local" });
  const local = copy(store.draft);
  if (what === "same date") q.sheet!.payment = "Peer";
  if (what === "renumbered edit") q.no += 7;
  if (what === "duplicate") rows.push({ ...q, note: "Peer" });
  if (what === "missing") rows.shift();
  const raw = what === "quarantined" ? [...rows, { id: q.id }] : rows;
  rpc.mockResolvedValueOnce({ quotes: copy(raw) });
  await reloadQuotes();
  setView("calc");
  expect(store.draft).toEqual(local);
  expect(draftConflict.value).toBe(true);
  await previewDraft();
  await exportQuote("csv");
  expect(await saveQuote()).toBeNull();
  expect(commands()).toEqual(["get_state"]);
});

test.each([true, false])("an explicit retry while away only syncs a reassigned number (renumbered %s)", async (renumbered) => {
  const { q, rows } = await lost("copy", renumbered);
  const retry = action("Try again");
  patchDraft({ note: "Typed later" });
  openQuote(b.id);
  await read(rows);
  retry();
  await vi.advanceTimersByTimeAsync(50);
  expect(store.draft.quoteId).toBe(b.id);
  openQuote(q.id);
  expect(store.draft).toMatchObject({ quoteId: q.id, quoteRevision: stable(q), note: "Typed later" });
  retry();
  await vi.advanceTimersByTimeAsync(50);
  expect(commands()).toEqual(renumbered ? ["save_settings"] : []);
  if (renumbered) expect(rpc.mock.calls[0]![1]).toMatchObject({ settings: { sheet: { nextNo: q.no + 1 } } });
});

test("losing the live slice during the timeout cannot clear the issued plates", async () => {
  const { q, rows } = await lost();
  setPlates([]);
  await read(rows);
  expect(store.draft).toMatchObject({ quoteId: q.id, quoteRevision: stable(q), frozenPlates: q.plates });
  expect(isDirty()).toBe(false);
  expect(exportBlock()).toBe("");
});
