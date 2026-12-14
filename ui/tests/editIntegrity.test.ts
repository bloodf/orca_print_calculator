import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { call } from "../src/bridge";
import { computeQuote } from "../src/engine/quote";
import { t } from "../src/i18n";
import { exportBlock, exportQuote, exportQuoteList, exportText, printQuote, savedExportBlock } from "../src/quoteFlow";
import { openQuote, saveQuote } from "../src/state/quotes";
import { derived, flushSettings, store } from "../src/state/store";
import { parseQuotes } from "../src/state/validate";
import CalculatorView from "../src/views/CalculatorView.vue";
import { field, type } from "./costsHarness";
import { mount, txt } from "./priceKit";
import { sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn(async () => ({})) }));
let root: HTMLElement;
let app: ReturnType<typeof mount>["app"];
const actions = () => ["print", "csv"].map((id) => root.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!);
const files = () => vi.mocked(call).mock.calls.filter(([cmd]) => cmd === "export_file");
const toggle = (section: string) => root.querySelector<HTMLButtonElement>(`[aria-controls="${section}-body"]`)!;
const tiers = [{ minQty: 10, discountBp: 500 }, { minQty: 10, discountBp: 9000 }];

beforeEach(() => {
  sale();
  store.settings.onboarded = true;
  store.settings.ui.open = { machine: false, labor: false, extras: false, shipping: false, sales: true, batch: true };
  vi.mocked(call).mockClear();
  ({ root, app } = mount(CalculatorView));
});
afterEach(async () => { app.unmount(); root.remove(); await flushSettings(true); vi.restoreAllMocks(); });

async function blocked() {
  expect(exportBlock()).toBeTruthy();
  for (const b of actions()) { expect(b.disabled).toBe(true); b.click(); }
  await exportQuote("csv");
  await exportQuote("html");
  expect(store.preview).toBe(false);
  expect(files()).toHaveLength(0);
}

test("all disclosure references resolve before, during and after expansion, with lazy content", async () => {
  expect(root.querySelector("#machine-body input")).toBeNull();
  for (const name of ["machine", "labor", "extras", "shipping", "sales", "batch"]) {
    const control = toggle(name);
    expect(control).toBeTruthy();
    for (let n = 0; n < 3; n++) {
      const region = document.getElementById(control.getAttribute("aria-controls")!);
      expect(region, name).toBeTruthy();
      expect(region!.hidden).toBe(control.getAttribute("aria-expanded") === "false");
      if (n < 2) { control.click(); await nextTick(); }
    }
  }
  for (const el of root.querySelectorAll("[aria-controls]")) {
    for (const id of el.getAttribute("aria-controls")!.split(/\s+/)) expect(document.getElementById(id), id).toBeTruthy();
  }
});

test("an invalid Fee blocks every output before blur, after blur and through collapse, until corrected", async () => {
  const fee = field(root, t("field.fee"));
  await type(fee, "9");
  await type(fee, "95");
  await blocked();
  fee.blur();
  await nextTick();
  expect(fee.getAttribute("aria-invalid")).toBe("true");
  await blocked();
  toggle("sales").click();
  await nextTick();
  await blocked();
  const q = (await saveQuote())!;
  expect(q.input.channels[0]!.tiers[0]!.pctBp).toBe(900);
  expect(savedExportBlock(q)).toBeTruthy();
  expect(exportText(q, "html")).toBeNull();
  expect(exportText(q, "csv")).toBeNull();
  toggle("sales").click();
  await nextTick();
  expect(field(root, t("field.fee")).value).toBe("95");
  await type(fee, "10");
  fee.blur();
  await nextTick();
  expect(exportBlock()).toBe("");
  actions()[1]!.click();
  await vi.waitFor(() => expect(files()).toHaveLength(1));
  expect(store.quotes[0]!.input.channels[0]!.tiers[0]!.pctBp).toBe(1000);
});

test("a draft saved with an invalid field requires review when reopened before the last valid value can be sent", async () => {
  const fee = field(root, t("field.fee"));
  await type(fee, "9");
  await type(fee, "95");
  fee.blur();
  const saved = (await saveQuote())!;
  store.quotes = parseQuotes(JSON.parse(JSON.stringify([saved]))).quotes;
  openQuote(saved.id);
  await nextTick();
  await blocked();
  const confirm = [...root.querySelectorAll("button")].find((b) => txt(b) === t("quote.confirmEdits"));
  expect(confirm).toBeTruthy();
  confirm!.click();
  await nextTick();
  expect(exportBlock()).toBe("");
  await exportQuote("html");
  expect(files()).toHaveLength(1);
  expect(savedExportBlock(store.quotes[0]!)).toBe("");
  expect(store.quotes[0]!.input.channels[0]!.tiers[0]!.pctBp).toBe(900);
});

test("conflicting discounts are rejected by the engine but survive draft save and reopen for repair", async () => {
  store.draft.quantity = 10;
  store.draft.discountTiers = tiers;
  await nextTick();
  const result = computeQuote(derived.value.quoteInput);
  expect(result).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.objectContaining({ code: "duplicate_tier" })]) });
  expect(root.querySelectorAll("[data-tier] [role=alert]")).toHaveLength(2);
  expect(derived.value.selected).toMatchObject({ ok: true, price: 400, discountBp: 0 });
  await blocked();
  toggle("batch").click();
  await nextTick();
  await blocked();
  const q = (await saveQuote())!;
  const rows = parseQuotes(JSON.parse(JSON.stringify([q])));
  expect(rows.bad).toHaveLength(0);
  expect(rows.quotes[0]!.input.discountTiers).toEqual(tiers);
  store.quotes = rows.quotes;
  const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
  printQuote(q);
  await exportQuote("csv", q);
  await exportQuote("html", q);
  await exportQuoteList([q]);
  expect(store.preview).toBe(false);
  expect(print).not.toHaveBeenCalled();
  expect(files()).toHaveLength(0);
  openQuote(q.id);
  await nextTick();
  await blocked();
  toggle("batch").click();
  await nextTick();
  root.querySelectorAll<HTMLButtonElement>("[data-tier] .rm")[1]!.click();
  await nextTick();
  expect(exportBlock()).toBe("");
  await exportQuote("html");
  expect(store.quotes[0]!.summary.price).toBe(380);
  expect(files()).toHaveLength(1);
});
