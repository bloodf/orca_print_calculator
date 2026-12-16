import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { call } from "../src/bridge";
import { quoteNo } from "../src/format";
import { intlLocale, LOCALES, setLocale, t } from "../src/i18n";
import { exportQuote, exportText, isDirty, printQuote, sheetFor } from "../src/quoteFlow";
import { hasUnsavedWork } from "../src/state/dirty";
import { openQuote, saveQuote } from "../src/state/quotes";
import { derived, resetDraft, setPlates, store, useNewSlice } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import CalculatorView from "../src/views/CalculatorView.vue";
import QuotesView from "../src/views/QuotesView.vue";
import { mount, txt } from "./priceKit";
import { plate, sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn() }));
const mounts: ReturnType<typeof mount>[] = [];
function view(c: typeof CalculatorView | typeof QuotesView) {
  const m = mount(c);
  mounts.push(m);
  return m.root;
}
const button = (el: Element, label: string) => [...el.querySelectorAll("button")].find((b) => txt(b) === label)!;
const files: string[] = [];
let gate: Promise<void> | null;
beforeEach(() => {
  sale();
  files.length = 0;
  gate = null;
  vi.mocked(call).mockImplementation((async (cmd: string, args: { quotes: SavedQuote[]; text: string }) => {
    if (cmd === "save_quotes") {
      const quotes = JSON.parse(JSON.stringify(args.quotes)) as SavedQuote[];
      if (gate) await gate;
      return { quotes };
    }
    if (cmd === "export_file") { files.push(args.text); return { path: "out.html" }; }
    return {};
  }) as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  mounts.splice(0).forEach(({ app, root }) => { app.unmount(); root.remove(); });
});

test.each(["during", "after"])("a slice arriving %s save cannot change a numbered sheet, printed amount or HTML", async (when) => {
  const root = view(CalculatorView);
  let release!: () => void;
  gate = new Promise<void>((resolve) => { release = resolve; });
  root.querySelector<HTMLButtonElement>('[data-testid="print"]')!.click();
  await vi.waitFor(() => expect(store.quotes).toHaveLength(1));
  if (when === "during") setPlates([plate(1000)]);
  release();
  await vi.waitFor(() => expect(root.querySelector(".quote-sheet")).toBeTruthy());
  const record = store.quotes[0]!;
  const model = sheetFor(record)!;
  expect(model.total.value).toBe("$4.00");
  if (when === "after") setPlates([plate(1000)]);
  await nextTick();
  expect(txt(root.querySelector(".quote-sheet .no"))).toBe(model.heading);
  const amounts: string[] = [];
  vi.spyOn(window, "print").mockImplementation(() => { amounts.push(txt(root.querySelector(".quote-sheet .total strong"))); });
  button(root, t("sheet.printPdf")).click();
  expect(amounts).toEqual([model.total.value]);
  button(root, t("sheet.saveHtml")).click();
  await vi.waitFor(() => expect(files).toEqual([exportText(record, "html")!.text]));
  expect(store.quotes[0]!.summary.price).toBe(400);
  setPlates([{ ...plate(), consumption: "missing" }]);
  await nextTick();
  expect(txt(root.querySelector(".quote-sheet .total strong"))).toBe("$4.00");
  expect(store.pendingPlates?.[0]!.consumption).toBe("missing");
  button(root, t("sheet.back")).click();
  useNewSlice();
  expect(isDirty()).toBe(true);
  await exportQuote("csv");
  expect(files).toHaveLength(1);
  expect(derived.value.selected).toMatchObject({ ok: true, price: 400 });
});

test("closing or replacing a preview cancels its delayed print", async () => {
  const q = (await saveQuote())!;
  const root = view(CalculatorView);
  vi.useFakeTimers();
  const send = vi.spyOn(window, "print").mockImplementation(() => undefined);
  printQuote(q);
  await nextTick();
  button(root, t("sheet.back")).click();
  await vi.advanceTimersByTimeAsync(75);
  expect(send).not.toHaveBeenCalled();
  printQuote(q);
  printQuote(q);
  await vi.advanceTimersByTimeAsync(75);
  expect(send).toHaveBeenCalledOnce();
});

test("an untitled quote opened in a different project stays clean and anonymous, with a localized name", async () => {
  const q = (await saveQuote())!;
  expect(q.title).toBe("");
  store.host.projectName = "Different customer";
  openQuote(q.id);
  expect(isDirty()).toBe(false);
  const list = view(QuotesView);
  for (const lang of LOCALES) {
    setLocale(lang);
    await nextTick();
    const fallback = quoteNo(q.no, intlLocale());
    expect(txt(list.querySelector("[data-quote-title]"))).toBe(fallback);
    expect(sheetFor(q, false)!.rows[0]!.label).toBe(fallback);
    expect(sheetFor(q)!.title).toBe(fallback);
    expect(exportText(q, "csv")!.text).toContain(fallback);
    expect(exportText(q, "html")!.text).not.toContain("Different customer");
  }
  expect((await saveQuote())!.title).toBe("");
});

test("only a new draft takes the project as a default, and clearing it is an edit", async () => {
  store.host.projectName = "Project A";
  resetDraft();
  expect(store.draft.title).toBe("Project A");
  expect(hasUnsavedWork()).toBe(false);
  store.host.projectName = "Project B";
  expect(store.draft.title).toBe("Project A");
  store.draft.title = "";
  expect(hasUnsavedWork()).toBe(true);
  expect((await saveQuote())!.title).toBe("");
});
