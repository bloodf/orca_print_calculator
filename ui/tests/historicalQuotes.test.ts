// A saved revision may omit unitsPerSet. Applying new inputs and choosing a new calculation are separate actions.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { clearToasts, toastList } from "@orca-plugins/ui-foundation/src/components/toast";
import { call } from "../src/bridge";
import { CALC_VERSION, computeQuote } from "../src/engine/quote";
import { t } from "../src/i18n";
import { exportText, sheetFor } from "../src/quoteFlow";
import { draftConflict, hasUnsavedWork, isDirty, stable } from "../src/state/dirty";
import { closeQuote, hasOlderCalc, openQuote, repriceWithCurrentCalc, saveQuote, useCurrentSettings, useCurrentSlice } from "../src/state/quotes";
import { acceptQuotes, derived, offerPlates, patchDraft, seen, setPlates, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import CalculatorView from "../src/views/CalculatorView.vue";
import { mount, txt } from "./priceKit";
import { plate, sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({
  ...(await orig<typeof import("../src/bridge")>()),
  call: vi.fn(async (cmd: string, args: { quotes: SavedQuote[] }) =>
    cmd === "save_quotes" ? { quotes: JSON.parse(JSON.stringify(args.quotes)) } : { path: "memory/quote.csv" }),
}));
const commands = () => vi.mocked(call).mock.calls.map(([cmd]) => cmd);
const buttons = (root: Element, key: string) => [...root.querySelectorAll("button")].filter((b) => txt(b) === t(key));
let mounted: ReturnType<typeof mount> | undefined;
function calculator() {
  mounted = mount(CalculatorView);
  return mounted.root;
}

beforeEach(() => {
  sale();
  store.host.printerModel = null;
  store.settings.ui.open = { sales: true, machine: true };
  Object.assign(store.settings.sheet, { shopName: "New shop", payment: "New terms", validityDays: 60, footer: "New footer" });
  // Cost 889, minimum 2100. The fee and tax both round up at the minimum.
  setPlates([plate(88.9, 100)]);
  Object.assign(store.settings.defaults, { targetMarkupBp: 10000, minOrderMinor: 2100 });
  store.settings.channels[0] = {
    ...store.settings.channels[0]!, taxBp: 550,
    tiers: [0, 2001].map((minMinor) => ({ minMinor, pctBp: 550, fixedMinor: minMinor ? 89 : 0, shippingMinor: 0 })),
  };
  vi.mocked(call).mockClear();
});
afterEach(() => {
  if (mounted) { mounted.app.unmount(); mounted.root.remove(); mounted = undefined; }
  vi.restoreAllMocks();
  clearToasts();
});

function reopen(calc: number | undefined, implicitUnit = false): SavedQuote {
  const { quoteInput, snapshots } = derived.value;
  const input = { ...quoteInput, calc };
  if (implicitUnit) delete input.unitsPerSet;
  const result = computeQuote(input);
  const ch = result.ok && result.channels[0];
  if (!ch || !ch.ok) throw new Error("Unpriced fixture");
  const row: SavedQuote = {
    id: "historical", no: 42, createdAt: "2024-03-01T12:00:00Z", updatedAt: "2024-03-15T12:00:00Z",
    title: "Original", customer: "Ana", note: "", currency: "USD", channelId: ch.id, plates: snapshots, input,
    summary: { channelName: ch.name, price: ch.price, grandTotal: ch.grandTotal, marginBp: ch.marginBp, quantity: 1 },
    sheet: { shopName: "Original shop", payment: "Original terms", footer: "Original footer", validityDays: 7 },
  };
  const saved: SavedQuote = JSON.parse(JSON.stringify(row));
  acceptQuotes([structuredClone(saved)]);
  expect(store.skippedQuotes).toBe(0);
  openQuote(saved.id);
  return saved;
}

describe.each([7, 8])("calc %i without unitsPerSet", (calc) => {
  test("opening, cancelling preview and printing use the exact saved revision", async () => {
    const q = reopen(calc, true);
    const model = sheetFor(q)!;
    const root = calculator();
    const printed: string[] = [];
    vi.spyOn(window, "print").mockImplementation(() => { printed.push(txt(root.querySelector(".quote-sheet"))); });
    const preview = async () => {
      root.querySelector<HTMLButtonElement>('[data-testid="print"]')!.click();
      await vi.waitFor(() => expect(root.querySelector(".quote-sheet")).toBeTruthy());
    };
    expect(store.draft.unitsPerSet).toBe(1);
    expect.soft(isDirty()).toBe(false);
    expect.soft(hasUnsavedWork()).toBe(false);
    expect.soft(root.querySelector("#qa-save")).toBeNull();
    await preview();
    expect.soft(store.previewQuote).toEqual(q);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(store.previewQuote).toBeNull();
    expect(printed).toHaveLength(0);
    expect.soft(commands()).toEqual([]);
    await preview();
    buttons(root, "sheet.printPdf")[0]!.click();
    buttons(root, "sheet.back")[0]!.click();
    await nextTick();
    expect(printed).toHaveLength(1);
    for (const value of [model.heading, model.dateValue, model.validValue, model.title, model.shop, model.footer, model.payment!.text, model.total.value]) {
      expect.soft(printed[0]).toContain(value);
    }
    expect.soft(commands()).toEqual([]);
    expect(store.confirmedQuotes).toEqual([q]);
    expect(seen.quotes).toEqual([q]);
  });

  test("CSV from the calculator exports the saved number and date without a write", async () => {
    const q = reopen(calc, true);
    const root = calculator();
    root.querySelector<HTMLButtonElement>('[data-testid="csv"]')!.click();
    await vi.waitFor(() => expect(commands()).toContain("export_file"));
    expect.soft(commands()).toEqual(["export_file"]);
    expect.soft(call).toHaveBeenCalledWith("export_file", exportText(q, "csv"));
    expect(store.quotes).toEqual([q]);
    expect(store.draft.quoteRevision).toBe(stable(q));
  });

  test("two units or a text edit are dirty, and reverting restores the saved state", async () => {
    const q = reopen(calc, true);
    patchDraft({ unitsPerSet: 2 });
    expect(isDirty()).toBe(true);
    patchDraft({ unitsPerSet: 1 });
    expect(isDirty()).toBe(false);
    patchDraft({ note: "Changed" });
    expect(hasUnsavedWork()).toBe(true);
    patchDraft({ note: q.note });
    expect(isDirty()).toBe(false);
    expect(commands()).toEqual([]);
    patchDraft({ title: "Revised", unitsPerSet: 2 });
    expect(await saveQuote()).toMatchObject({ id: q.id, no: q.no, title: "Revised", input: { calc, unitsPerSet: 2 } });
    expect(commands()).toEqual(["save_quotes"]);
    expect(isDirty()).toBe(false);
  });
});

test("an explicit one in a peer revision still differs from an omitted one for conflict detection", () => {
  const q = reopen(7, true);
  acceptQuotes([{ ...q, input: { ...q.input, unitsPerSet: 1 } }]);
  expect(draftConflict.value).toBe(true);
});

test.each([
  { action: "quote.useSettings", printer: null },
  { action: "quote.useSettings", printer: "Test printer" },
  { action: "quote.useCurrent", printer: null },
  { action: "quote.useCurrent", printer: "Test printer" },
])("$action with printer $printer retains 21.00 until the user reprices to 21.01", async ({ action, printer }) => {
  store.host.printerModel = printer;
  const q = reopen(7);
  const root = calculator();
  expect(derived.value.selected).toMatchObject({ price: 2100, net: 1779 });
  buttons(root, action)[0]!.click();
  await nextTick();
  expect(store.draft.frozenInput).toBeNull();
  expect.soft(derived.value.quoteInput).toEqual(q.input);
  expect.soft(derived.value.selected).toMatchObject({ price: 2100, net: 1779 });
  expect.soft(hasOlderCalc()).toBe(true);
  expect.soft(isDirty()).toBe(false);
  const sales = root.querySelector("#sales-body")!;
  const machine = root.querySelector("#machine-body")!;
  expect.soft(buttons(machine, "quote.repriceCalc")).toHaveLength(printer ? 1 : 0);
  expect.soft(txt(sales)).toContain(t("quote.olderCalcFees"));
  expect(txt(root)).not.toContain(t("quote.frozenNote"));
  if (action === "quote.useCurrent") {
    expect(txt(root)).not.toContain(t("quote.appliedSettings"));
    expect(buttons(root, "quote.useSettings")).toHaveLength(0);
  } else {
    expect(txt(sales)).toContain(t("quote.appliedSettings"));
    expect(buttons(sales, "quote.useSettings")).toHaveLength(1);
  }
  expect(buttons(sales, "quote.repriceCalc")).toHaveLength(1);
  buttons(printer ? machine : sales, "quote.repriceCalc")[0]!.click();
  await nextTick();
  expect(buttons(root, "quote.repriceCalc")).toHaveLength(0);
  expect(store.draft.frozenInput).toBeNull();
  expect(derived.value.quoteInput).toEqual({ ...q.input, calc: 8 });
  expect(derived.value.selected).toMatchObject({ price: 2101, net: 1780 });
  expect(isDirty()).toBe(true);
  expect(commands()).toEqual([]);
  expect(store.quotes).toEqual([q]);
  expect(await saveQuote()).toMatchObject({ no: q.no, input: { calc: 8 }, summary: { price: 2101 } });
  expect(isDirty()).toBe(false);
});

test.each(["settings", "slice"])("calc 4 keeps the whole-plate failure cost when explicitly repriced after %s", (source) => {
  Object.assign(store.settings.defaults, { failureMode: "plate_waste", failureBp: 2000 });
  patchDraft({ unitsPerSet: 5 });
  reopen(4);
  if (source === "settings") useCurrentSettings();
  else useCurrentSlice();
  const failure = () => {
    const r = derived.value.result;
    return r.ok && r.lines.find((l) => l.id === "failure")!.perOrder;
  };
  const before = failure();
  expect(before).toBeGreaterThan(0);
  expect(derived.value.quoteInput.calc).toBe(4);
  repriceWithCurrentCalc();
  expect(derived.value.quoteInput.costs.failure.mode).toBe("expected_waste");
  expect(failure()).toBe(before);
  expect(store.settings.defaults.failureMode).toBe("plate_waste");
});

test("a save receipt for calc 7 does not discard a later explicit reprice or change its base", async () => {
  const q = reopen(7, true);
  useCurrentSlice();
  patchDraft({ note: "Sent" });
  const saving = saveQuote();
  repriceWithCurrentCalc();
  const saved = (await saving)!;
  expect(saved).toMatchObject({ no: q.no, input: { calc: 7 }, summary: { price: 2100 } });
  expect(call).toHaveBeenNthCalledWith(1, "save_quotes", { base: [q], quotes: [saved] });
  expect(store.draft.quoteRevision).toBe(stable(saved));
  expect(derived.value.quoteInput.calc).toBe(8);
  expect(isDirty()).toBe(true);
  const repriced = await saveQuote();
  expect(repriced).toMatchObject({ no: q.no, input: { calc: 8 }, summary: { price: 2101 } });
  expect(call).toHaveBeenNthCalledWith(2, "save_quotes", { base: [saved], quotes: [repriced] });
  expect(isDirty()).toBe(false);
});

test.each([undefined, 1, 2, 3, 4, 5, 6, 7, 8])("calc %s survives settings, a pending slice, save and reopen", async (calc) => {
  const q = reopen(calc);
  store.settings.defaults.laborMinutes = 12;
  useCurrentSettings();
  expect(derived.value.quoteInput.costs.labor.minutes).toBe(12);
  expect(derived.value.quoteInput.calc).toBe(calc);
  expect(hasOlderCalc()).toBe(calc !== CALC_VERSION);
  offerPlates([plate(50, 100)]);
  useCurrentSlice();
  expect(store.pendingPlates).toBeNull();
  expect(store.draft.frozenPlates).toBeNull();
  expect(derived.value.quoteInput.plates[0]!.slots[0]!.gramsMg).toBe(50000);
  expect(derived.value.quoteInput.calc).toBe(calc);
  expect(isDirty()).toBe(true);
  const saved = (await saveQuote())!;
  expect(saved.input.calc).toBe(calc);
  expect(isDirty()).toBe(false);
  openQuote(q.id);
  expect(derived.value.quoteInput.calc).toBe(calc);
  repriceWithCurrentCalc();
  useCurrentSettings();
  useCurrentSlice();
  expect(derived.value.quoteInput.calc).toBe(CALC_VERSION);
  expect(hasOlderCalc()).toBe(false);
});

test("Undo after closing restores the edited slice and its calculation, not a new draft's calculation", () => {
  reopen(7);
  useCurrentSlice();
  patchDraft({ note: "Keep this" });
  closeQuote();
  expect(derived.value.quoteInput.calc).toBe(CALC_VERSION);
  toastList.list.find((item) => item.action?.label === t("common.undo"))!.action!.run();
  expect(store.draft.note).toBe("Keep this");
  expect(store.draft.frozenInput).toBeNull();
  expect(derived.value.quoteInput.calc).toBe(7);
  expect(derived.value.selected).toMatchObject({ price: 2100 });
});
