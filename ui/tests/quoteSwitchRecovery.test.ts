// A lost reply leaves A's optimistic edit in the next whole-list write, even when the user is editing B.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clearToasts, toastList } from "@orca-plugins/ui-foundation/src/components/toast";
import { BridgeError, call } from "../src/bridge";
import QuoteActions from "../src/components/quotes/QuoteActions.vue";
import { t } from "../src/i18n";
import { exportBlock, exportQuote, exportText, previewDraft } from "../src/quoteFlow";
import { draftConflict, isDirty, savedOf, stable } from "../src/state/dirty";
import { openQuote, reloadQuotes, saveBusy, saveQuote } from "../src/state/quotes";
import { acceptQuotes, closePreview, patchDraft, recoverState, seen, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import { mount, txt } from "./priceKit";
import { sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn() }));
const rpc = vi.mocked(call);
const commands = () => rpc.mock.calls.map(([cmd]) => cmd);
const writes = () => rpc.mock.calls.filter(([cmd]) => cmd === "save_quotes").map(([, args]) => args as { base: SavedQuote[]; quotes: SavedQuote[] });
const action = (label: string) => toastList.list.find((item) => item.action?.label === t(label))!.action!.run;
let a: SavedQuote, b: SavedQuote, peer: SavedQuote;
let mounted: ReturnType<typeof mount> | undefined;

beforeEach(async () => {
  sale("BRL");
  closePreview();
  acceptQuotes([]);
  rpc.mockReset().mockResolvedValue({});
  patchDraft({ title: "A" });
  a = (await saveQuote())!;
  patchDraft({ title: "B", quantity: 3 });
  b = (await saveQuote(true))!;
  openQuote(a.id);
  clearToasts();
});

async function switchToB(copy = false) {
  rpc.mockClear().mockRejectedValueOnce(new BridgeError("timeout"));
  patchDraft({ note: "A sent" });
  expect(await saveQuote(copy)).toBeNull();
  peer = { ...writes()[0]!.quotes[copy ? 2 : 0]!, note: "A changed elsewhere" };
  openQuote(b.id);
  patchDraft({ note: "B local" });
}

afterEach(() => {
  if (mounted) { mounted.app.unmount(); mounted.root.remove(); mounted = undefined; }
  clearToasts();
});

function rejectWrite() {
  return rpc.mockRejectedValueOnce(new BridgeError("conflict"));
}

test.each(["edited", "deleted", "copied then deleted"])("A was %s elsewhere and only the next explicit save updates B", async (change) => {
  const copy = change === "copied then deleted";
  await switchToB(copy);
  const retryA = action("host.tryAgain"), undo = action("common.undo");
  const reordered = Object.fromEntries(Object.entries(b).reverse()) as SavedQuote;
  const rows = copy ? [a, b] : change === "edited" ? [peer, reordered] : [b];
  const next = store.settings.sheet.nextNo;
  mounted = mount(QuoteActions);
  const primary = () => mounted!.root.querySelector<HTMLButtonElement>("#qa-save")!;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  rejectWrite().mockImplementationOnce(async () => { await hold; return { quotes: rows }; });
  const saving = saveQuote();
  await vi.waitFor(() => expect(commands()).toEqual(["save_quotes", "save_quotes", "get_state"]));
  const outputs = () => [...mounted!.root.querySelectorAll<HTMLButtonElement>("button[data-testid]")].map((button) => button.disabled);
  const loading = [txt(primary()), primary().disabled, ...outputs()];
  patchDraft({ customer: "Typed during reload" });
  release();
  expect(await saving).toBeNull();
  expect(writes()[1]!.base).toEqual([a, b]);
  expect(writes()[1]!.quotes.find((q) => q.id === peer.id)).toEqual(writes()[0]!.quotes[copy ? 2 : 0]);
  expect(store.quotes).toEqual(rows);
  expect(seen.quotes).toEqual(rows);
  expect(store.draft).toMatchObject({ quoteId: b.id, quoteRevision: stable(b), note: "B local", customer: "Typed during reload" });
  expect(isDirty()).toBe(true);
  expect(draftConflict.value).toBe(false);
  expect(savedOf()).toEqual(b);
  expect(loading).toEqual([t("quote.saveChanges"), true, true, true]);
  expect([txt(primary()), primary().disabled, ...outputs()]).toEqual([t("quote.saveChanges"), false, false, false]);
  expect(exportBlock()).toBe("");
  const warning = t("host.cmdFailed", { action: t("quote.saveChanges") });
  expect(toastList.list.some((x) => x.title === warning)).toBe(true);
  undo();
  retryA();
  retryA();
  await vi.waitFor(() => expect(saveBusy.value).toBe(false));
  expect(writes()).toHaveLength(2);
  expect(store.draft.note).toBe("B local");
  expect(toastList.list.some((x) => x.title === t("quote.conflict"))).toBe(false);

  store.settings.currency = "JPY";
  const saved = (await saveQuote())!;
  expect(saved).toMatchObject({ id: b.id, no: b.no, createdAt: b.createdAt, currency: "BRL", summary: b.summary, note: "B local", customer: "Typed during reload" });
  expect(writes()[2]).toEqual({ base: rows, quotes: rows.map((q) => q.id === b.id ? saved : q) });
  expect(store.settings.sheet.nextNo).toBe(next);
  expect(store.draft.quoteRevision).toBe(stable(saved));
  expect(toastList.list.some((x) => x.title === warning)).toBe(false);
  expect(isDirty()).toBe(false);
  await previewDraft();
  expect(store.previewQuote).toEqual(saved);
  rpc.mockResolvedValueOnce({ path: "quote.csv" });
  await exportQuote("csv");
  expect(rpc).toHaveBeenLastCalledWith("export_file", exportText(saved, "csv"));
  expect(writes()).toHaveLength(3);
});

test.each(["sheet", "currency", "number", "deleted", "duplicate", "quarantine"] as const)("protect B on reload even with the same timestamp (%s)", async (change) => {
  await switchToB();
  const rows = {
    sheet: [peer, { ...b, sheet: { ...b.sheet!, shopName: "Peer" } }],
    currency: [peer, { ...b, currency: "JPY" }],
    number: [peer, { ...b, no: 41 }],
    deleted: [peer],
    duplicate: [peer, b, { ...b, no: 41 }],
    quarantine: [peer, b, { id: b.id, no: 41 }],
  }[change];
  rejectWrite().mockResolvedValueOnce({ quotes: rows });
  expect(await saveQuote()).toBeNull();
  expect(draftConflict.value).toBe(true);
  expect(exportBlock()).toBe("quote.conflictDraft");
  expect(await saveQuote()).toBeNull();
  await previewDraft();
  await exportQuote("csv");
  expect(store.previewQuote).toBeNull();
  expect(commands()).toEqual(["save_quotes", "save_quotes", "get_state"]);
  expect(seen.quotes).toEqual(rows);
  expect(store.draft).toMatchObject({ quoteId: b.id, quoteRevision: stable(b), note: "B local" });
});

test.each([true, false])("a failed read blocks B until reload confirms one matching row (unique %s)", async (unique) => {
  await switchToB();
  rejectWrite().mockRejectedValueOnce(new BridgeError("io"));
  expect(await saveQuote()).toBeNull();
  expect(store.quotesNeedReload).toBe(true);
  expect(await saveQuote()).toBeNull();
  expect(exportBlock()).toBe("quote.conflictDraft");
  rpc.mockResolvedValueOnce({ quotes: unique ? [peer, b] : [peer, b, { ...b, no: 41 }] });
  await reloadQuotes();
  expect(commands()).toEqual(["save_quotes", "save_quotes", "get_state", "get_state"]);
  expect(draftConflict.value).toBe(!unique);
  if (unique) {
    expect((await saveQuote())!.id).toBe(b.id);
    expect(writes()[2]!.base).toEqual([peer, b]);
  } else {
    expect(await saveQuote()).toBeNull();
    expect(writes()).toHaveLength(2);
  }
});

test.each([false, true])("a newer successful read decides the conflict when it finishes first (B changed %s)", async (changed) => {
  await switchToB();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const remote = { ...b, note: "Peer B" };
  const latest = [peer, changed ? remote : b];
  rejectWrite().mockImplementationOnce(async () => { await hold; return { quotes: [a, changed ? b : remote] }; })
    .mockResolvedValueOnce({ quotes: latest });
  const saving = saveQuote();
  await vi.waitFor(() => expect(commands()).toEqual(["save_quotes", "save_quotes", "get_state"]));
  const read = await recoverState("quotes");
  release();
  expect(await saving).toBeNull();
  expect(read).toBe(true);
  expect(seen.quotes).toEqual(latest);
  expect(store.draft.note).toBe("B local");
  expect(draftConflict.value).toBe(changed);
  expect(toastList.list.some((x) => x.title === t("quote.conflict"))).toBe(changed);
  expect(writes()).toHaveLength(2);
  if (!changed) {
    expect((await saveQuote())!.id).toBe(b.id);
    expect(writes()[2]!.base).toEqual(latest);
  }
});

test("an intervening edit of B after recovery still rejects the next save without a loop", async () => {
  await switchToB();
  rejectWrite().mockResolvedValueOnce({ quotes: [peer, b] });
  expect(await saveQuote()).toBeNull();
  const changed = { ...b, customer: "Peer" };
  rejectWrite().mockResolvedValueOnce({ quotes: [peer, changed] });
  await previewDraft();
  expect(store.previewQuote).toBeNull();
  expect(commands()).toEqual(["save_quotes", "save_quotes", "get_state", "save_quotes", "get_state"]);
  expect(draftConflict.value).toBe(true);
  expect(await saveQuote()).toBeNull();
  expect(store.quotes).toEqual([peer, changed]);
  expect(writes()).toHaveLength(3);
});

test("a timeout of B followed by a rejected retry cannot resend the old edit after a clean read", async () => {
  await switchToB();
  rpc.mockRejectedValueOnce(new BridgeError("timeout"));
  expect(await saveQuote()).toBeNull();
  patchDraft({ note: "B latest" });
  rejectWrite().mockResolvedValueOnce({ quotes: [peer, b] });
  expect(await saveQuote()).toBeNull();
  expect(writes()[2]).toEqual(writes()[1]);
  expect(isDirty()).toBe(true);
  const saved = await saveQuote();
  expect(saved).toMatchObject({ id: b.id, no: b.no, note: "B latest" });
  expect(writes()).toHaveLength(4);
  expect(writes()[3]).toEqual({ base: [peer, b], quotes: [peer, saved] });
});
