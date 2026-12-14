import { describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import OrderControls from "../src/components/price/OrderControls.vue";
import PriceFlags from "../src/components/price/PriceFlags.vue";
import { computeQuote, type QuoteInput, type QuoteOk } from "../src/engine/quote";
import { PRETTY_MODES, prettyUp, priceChannel, type PricingContext, type QuoteChannel } from "../src/engine/quotePricing";
import { exportBlock, exportText, sheetFor } from "../src/quoteFlow";
import { openQuote, saveQuote } from "../src/state/quotes";
import { derived, store } from "../src/state/store";
import { parseQuotes } from "../src/state/validate";
import { mount, txt } from "./priceKit";
import { sale } from "./saleKit";
vi.mock("../src/bridge", async (orig) => ({ ...await orig(), call: vi.fn(async () => ({})) }));

const tier = (minPriceCents: number, fixedCents: number, pctBp = 0) => ({ minPriceCents, fixedCents, pctBp, shippingCents: 0 });
const channel: QuoteChannel = { id: "d", name: "D", tiers: [tier(0, 0), tier(2001, 1600), tier(2100, 1500)], taxBp: 0, surchargeCents: 0 };
const base: PricingContext = { quantity: 1, orderCost: 1000, unitCostAtQuantity: 1000, orderPrintSeconds: 3600, targetMarginBp: 5000, targetMarkupBp: 10000, discountTiers: [], pretty: "none", minOrderMinor: 0, customerShippingMinor: 0 };
const quote = (i: QuoteInput) => {
  const r = computeQuote(i);
  expect(r.ok).toBe(true);
  return r as QuoteOk;
};
describe("minimum order never undoes the settled profit", () => {
  test.each(PRETTY_MODES)("adjacent fee jumps and deliberate discounts with %s", (pretty) => {
    for (const discountBp of [0, 1000, 7500]) {
      const ctx = { ...base, pretty, discountTiers: [{ minQty: 1, discountBp }] };
      const initial = priceChannel(channel, ctx);
      const raised = priceChannel(channel, { ...ctx, minOrderMinor: 2100 });
      if (!initial.ok || !raised.ok) throw new Error("expected a price");
      expect(raised.profit).toBeGreaterThanOrEqual(initial.profit);
      expect(raised.price).toBeGreaterThanOrEqual(3500);
      expect(raised.price).toBe(prettyUp(raised.price, pretty));
      expect(raised.flags.belowBreakEven).toBe(false);
      expect(initial.flags.belowBreakEven).toBe(discountBp === 7500);
      if (pretty === "none" && !discountBp) expect(raised).toMatchObject({ price: 3500, profit: 1000 });
    }
  });
  test("fees and tax round independently even without a tier jump", () => {
    const fees = { ...channel, tiers: [tier(0, 0, 1000)], taxBp: 1000 };
    for (const minOrderMinor of [0, 1255, 1256]) {
      const c = priceChannel(fees, { ...base, minOrderMinor, orderCost: 1004, unitCostAtQuantity: 1004, targetMarkupBp: 0 });
      expect(c).toMatchObject({ ok: true, price: minOrderMinor ? 1256 : 1254, profit: 0 });
    }
  });
  test("a minimum in the discount band preserves the discount", () => {
    const c = priceChannel(channel, { ...base, discountTiers: [{ minQty: 1, discountBp: 2000 }], minOrderMinor: 1700 });
    expect(c).toMatchObject({ price: 1700, profit: 700, flags: { belowTarget: true, discounted: true } });
  });
  test("v6 retains its historical loss and warning until repriced", () => {
    sale("USD", 500);
    const input = { ...derived.value.quoteInput, channels: [channel], minOrderMinor: 2100 };
    expect(quote({ ...input, calc: 6 }).channels[0]).toMatchObject({ price: 2100, profit: -400, flags: { belowBreakEven: true } });
    expect(quote(input).channels[0]).toMatchObject({ price: 3500, profit: 1000 });
  });
});

describe("whole-plate failure", () => {
  const job = (n: number): QuoteInput => {
    sale();
    store.draft.unitsPerSet = store.draft.quantity = n;
    store.draft.overrides = { failureMode: "plate_waste", failureBp: 500 };
    return derived.value.quoteInput;
  };
  test.each([1, 58, 59, 80, 200])("uses the whole probability at %i parts", (n) => {
    const input = job(n);
    const r = quote(input);
    const expected = Math.round(200 / 0.95 ** n);
    expect([r.orderCost, r.plates[0].unitMinor]).toEqual([expected, expected]);
    if (n === 80) expect(quote({ ...input, calc: 6 }).orderCost).toBe(4000);
  });
  test("warns on the first saturated plate and shows the historical cap", async () => {
    const i = job(58);
    const { root, app } = mount(PriceFlags);
    try {
      expect(root.querySelector('[data-flag="plateRisk"]')).toBeNull();
      store.draft.unitsPerSet = store.draft.quantity = 80;
      await nextTick();
      expect(txt(root)).toContain("98.35%");
      const q = (await saveQuote())!;
      store.quotes = [{ ...q, input: { ...i, unitsPerSet: 80, quantity: 80, calc: 6 } }];
      openQuote(q.id);
      await nextTick();
      expect(txt(root)).toContain("95%");
      expect(txt(root)).toContain("98.35%");
    } finally { app.unmount(); root.remove(); }
  });
  test("an unrepresentable expected cost cannot produce a price or file", () => {
    const i = job(999);
    expect(computeQuote(i).ok).toBe(false);
    expect(exportBlock()).toBeTruthy();
    expect(computeQuote({ ...i, unitsPerSet: Number.MAX_SAFE_INTEGER }).ok).toBe(false);
  });
});

test.each([["100.01", 5000, 20001], ["999.5", 50000, 1099500]] as const)("requested markup %s survives blur, save and reopen", async (markup, grams, price) => {
  sale("USD", grams);
  const { root, app } = mount(OrderControls);
  try {
    const input = root.querySelector<HTMLInputElement>("#price-margin")!;
    input.focus();
    input.value = markup;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    input.blur();
    await nextTick();
    expect(input.value).toBe(markup);
    expect(derived.value.selected).toMatchObject({ price });
    const saved = (await saveQuote())!;
    expect(saved.input).toMatchObject({ targetMarkupBp: Math.round(Number(markup) * 100) });
    store.quotes = parseQuotes(JSON.parse(JSON.stringify([saved]))).quotes;
    openQuote(saved.id);
    await nextTick();
    expect(input.value).toBe(markup);
    expect(derived.value.selected).toMatchObject({ price });
    expect(exportText(saved, "csv")?.text).toContain((price / 100).toFixed(2));
    expect(exportText(saved, "html")?.text).toContain(sheetFor(saved)!.total.value);
  } finally { app.unmount(); root.remove(); }
});

test("independent integer search agrees on all ordinary fee combinations", () => {
  let cases = 0;
  for (const cost of [1, 2, 3, 6, 17, 43, 50, 87, 99, 120, 167, 205, 997, 1004]) {
    for (const pct of [0, 1000, 1250, 1875, 3250]) for (const tax of [0, 500, 1000]) {
      for (const target of [0, 1500, 5000, 10000]) for (const fixed of [0, 10]) {
        const fee = (p: number, bp: number) => Math.floor((p * bp + 5000) / 10000);
        let price = 1;
        while (10000 * (price - fee(price, pct) - fee(price, tax) - fixed - cost) < target * cost) price++;
        const result = priceChannel({ ...channel, tiers: [tier(0, fixed, pct)], taxBp: tax },
          { ...base, unitCostAtQuantity: cost, orderCost: cost, targetMarkupBp: target });
        expect(result).toMatchObject({ ok: true, price });
        cases++;
      }
    }
  }
  expect(cases).toBe(1680);
});

test.each([["USD", 100], ["JPY", 1], ["KWD", 1000]] as const)("mixed basket in %s, paid and absorbed shipping", async (code, scale) => {
  for (const mode of ["absorbed", "customer"] as const) {
    sale(code);
    store.settings.printers[store.host.printerModel!] = { watts: 1000, acquisitionMinor: 1000 * scale, lifetimeHours: 1000 };
    store.draft.plates[0] = { copies: 2, include: true };
    store.draft.quantity = 4;
    store.draft.unitsPerSet = 2;
    store.draft.overrides = {
      energyPerKwh: "2", depreciationEnabled: true, maintenancePerHourMinor: scale, fixedPerPrintHourMinor: scale,
      laborPerHourMinor: 12 * scale, laborMinutes: 10, setupMinutes: 15, shipping: { mode, minor: 3 * scale },
    };
    store.draft.extras = (["piece", "plate", "order"] as const).map((per, i) => ({
      key: per, label: per, per, unitMinor: 2 ** i * scale, qtyE3: 1000,
    }));
    const r = quote(derived.value.quoteInput);
    expect(r.orderCost).toBe((mode === "absorbed" ? 54 : 51) * scale);
    const q = (await saveQuote())!;
    const total = scale === 1 ? (mode === "absorbed" ? 112 : 107) : (mode === "absorbed" ? 108 : 105);
    expect(q.summary.grandTotal).toBe(total * scale);
    expect(exportText(q, "csv")).not.toBeNull();
    expect(exportText(q, "html")).not.toBeNull();
  }
});
