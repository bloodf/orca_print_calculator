// Review 2026-12: engine edges (malformed input, overflow, invalid channels, rounding helpers).
import { describe, expect, test } from "vitest";
import { computeRunsCost, feeFor, mulDivRound, suggestPrice, type ChannelInput } from "../src/engine/costs";
import { computeQuote, perPieceShares, type QuoteChannel, type QuoteInput } from "../src/engine/quote";
import { prettyUp, priceChannel, type PricingContext } from "../src/engine/quotePricing";
import { calculate, DEFAULT_INPUT } from "../src/engine/cost";
import { markupOf, marginOf, MAX_MARKUP_BP } from "../src/state/markup";

const costs: QuoteInput["costs"] = {
  machine: { wattsW10: 1000, acquisitionCents: 0, lifetimeHours: 0 }, kwhE4: 10000,
  failure: { bp: 0, mode: "markup", includesMachine: false }, depreciationEnabled: false,
  maintenancePerHourCents: 0, labor: { perHourCents: 0, minutes: 0 }, fixedCostPerPrintHourCents: 0,
};
const direct: QuoteChannel = { id: "d", name: "Direct", taxBp: 0, surchargeCents: 0, tiers: [{ minPriceCents: 0, pctBp: 0, fixedCents: 0, shippingCents: 0 }] };
const base: QuoteInput = {
  calc: 3, plates: [{ index: 0, seconds: 3600, include: true, copies: 1, slots: [{ n: 1, gramsMg: 10_000, pricePerKgMinor: 10_000, label: "PLA", key: "pla" }] }],
  quantity: 1, costs, setup: { ratePerHourMinor: 0, minutes: 0 }, extras: [], shipping: { mode: "absorbed", minor: 0 },
  channels: [direct], targetMarginBp: 5000, discountTiers: [], pretty: "none", minOrderMinor: 0,
};
const problems = (i: unknown) => { const r = computeQuote(i as QuoteInput); return r.ok ? [] : r.problems.map((p) => `${p.code}@${p.path}`); };

describe("computeQuote malformed input never throws", () => {
  test.each([null, undefined, 5, "x", [], {}])("%j", (v) => {
    expect(() => computeQuote(v as never)).not.toThrow();
    expect(computeQuote(v as never).ok).toBe(false);
  });
  test("missing nested objects are invalid_option at their path", () => {
    expect(problems({ ...base, costs: { ...costs, machine: null } })).toContain("invalid_option@costs.machine");
    expect(problems({ ...base, plates: [{ ...base.plates[0], slots: "no" }] })).toContain("invalid_option@plates.0.slots");
    expect(problems({ ...base, channels: [{ ...direct, tiers: [null] }] })).toContain("invalid_option@channels.0.tiers.0");
  });
  test("NaN, Infinity, fractions and negatives are named", () => {
    expect(problems({ ...base, quantity: Number.NaN })).toContain("not_integer@quantity");
    expect(problems({ ...base, quantity: Infinity })).toContain("not_integer@quantity");
    expect(problems({ ...base, quantity: 1.5 })).toContain("not_integer@quantity");
    expect(problems({ ...base, minOrderMinor: -1 })).toContain("negative@minOrderMinor");
    expect(problems({ ...base, unitsPerSet: 0 })).toContain("units_per_set_min@unitsPerSet");
    expect(problems({ ...base, calc: 99 })).toContain("invalid_option@calc");
    expect(problems({ ...base, shipping: { mode: "pigeon", minor: 0 } })).toContain("invalid_option@shipping.mode");
    expect(problems({ ...base, extras: [{ key: "x", label: "x", unitMinor: 1, qtyE3: 1, per: "week" }] })).toContain("invalid_option@extras.0.per");
  });
  test("a null engine number is an engine_range problem, not a crash", () => {
    expect(problems({ ...base, costs: { ...costs, kwhE4: null } })).toEqual(["engine_range@costs"]);
  });
  test("a huge quantity is an overflow problem", () => {
    const big = { ...base, extras: [{ key: "e", label: "e", unitMinor: 1_000_000_000, qtyE3: 1000, per: "piece" as const }], quantity: 9_000_000_000 };
    expect(problems(big)[0]).toMatch(/^(overflow|engine_range)@/);
  });
  test("an invalid channel fails alone, the quote is still ok", () => {
    const bad: QuoteChannel = { ...direct, id: "bad", tiers: [{ minPriceCents: 5, pctBp: 0, fixedCents: 0, shippingCents: 0 }] };
    const r = computeQuote({ ...base, channels: [direct, bad] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.channels.find((c) => c.id === "bad")).toMatchObject({ ok: false, problem: "channel_invalid" });
      expect(r.comparison.map((c) => c.id)).toEqual(["d"]);
    }
  });
});

describe("priceChannel edges", () => {
  const ctx: PricingContext = { quantity: 1, unitCostAtQuantity: 1000, orderCost: 1000, orderPrintSeconds: 0, targetMarginBp: 0, discountTiers: [], pretty: "none", minOrderMinor: 0, customerShippingMinor: 0 };
  test("markup target that overflows the cost is overflow", () => {
    expect(priceChannel(direct, { ...ctx, unitCostAtQuantity: Number.MAX_SAFE_INTEGER, targetMarkupBp: 10000 })).toMatchObject({ ok: false, problem: "overflow" });
  });
  test("order totals past safe integers are overflow", () => {
    expect(priceChannel(direct, { ...ctx, quantity: 2 ** 52, orderCost: 1000 })).toMatchObject({ ok: false, problem: "overflow" });
  });
  test("zero print time has no profit per hour; zero cost has no markup", () => {
    const r = priceChannel(direct, { ...ctx, unitCostAtQuantity: 0, orderCost: 0 });
    expect(r).toMatchObject({ ok: true, profitPerPrintHour: null, markupBp: null });
  });
  test("a margin no price can reach is margin_impossible", () => {
    const fees: QuoteChannel = { ...direct, tiers: [{ minPriceCents: 0, pctBp: 6000, fixedCents: 0, shippingCents: 0 }] };
    expect(priceChannel(fees, { ...ctx, targetMarginBp: 5000 })).toMatchObject({ ok: false, problem: "margin_impossible" });
  });
  test("minimum order larger than the price raises it and is flagged", () => {
    const r = priceChannel(direct, { ...ctx, quantity: 3, orderCost: 3000, minOrderMinor: 10_000 });
    expect(r).toMatchObject({ ok: true, price: 3334, flags: { minimumApplied: true } });
  });
});

describe("rounding helpers", () => {
  test.each([
    [0, "round", 0], [1, "ending9", 1], [99, "step5", 99], [100, "ending9", 109], [999, "round", 999], [1001, "round", 1010],
    [2187, "step5", 2200], [2187, "ending9", 2199], [9999, "round", 10000], [100, "none", 100],
  ] as const)("prettyUp(%i, %s) = %i", (p, m, v) => expect(prettyUp(p, m)).toBe(v));

  test("prettyUp never lowers a price", () => {
    for (const m of ["round", "step5", "ending9", "none"] as const) for (let p = 0; p < 30_000; p += 37) expect(prettyUp(p, m)).toBeGreaterThanOrEqual(p);
  });

  test("perPieceShares adds up to the unit cost, earlier line wins ties", () => {
    const lines = [{ id: "a", perPiece: 0, perOrder: 100 }, { id: "b", perPiece: 0, perOrder: 100 }, { id: "c", perPiece: 0, perOrder: 100 }];
    const r = perPieceShares(lines, 3, 100);
    expect(r.map((l) => l.perPiece)).toEqual([34, 33, 33]);
    expect(perPieceShares([], 5, 0)).toEqual([]);
  });

  test("mulDivRound refuses bad operands with RangeError", () => {
    expect(() => mulDivRound(1, 1, 0)).toThrow(RangeError);
    expect(() => mulDivRound(-1, 1, 1)).toThrow(RangeError);
    expect(() => mulDivRound(Number.NaN, 1, 1)).toThrow(RangeError);
    expect(() => mulDivRound(Number.MAX_SAFE_INTEGER, 10, 1)).toThrow(RangeError);
    expect(mulDivRound(5, 1, 2)).toBe(3); // half-up
  });

  test("engine guards: bad channel and runs", () => {
    const bad = (c: Partial<ChannelInput>) => ({ taxBp: 0, surchargeCents: 0, tiers: [{ minPriceCents: 0, pctBp: 0, fixedCents: 0, shippingCents: 0 }], ...c });
    expect(() => feeFor(bad({ tiers: [] }), 1)).toThrow(RangeError);
    expect(() => feeFor(bad({ taxBp: 10000 }), 1)).toThrow(RangeError);
    expect(() => feeFor(bad({ tiers: [{ minPriceCents: 0, pctBp: 0, fixedCents: 0, shippingCents: 0 }, { minPriceCents: 0, pctBp: 0, fixedCents: 0, shippingCents: 0 }] }), 1)).toThrow(RangeError);
    expect(suggestPrice(bad({ tiers: [{ minPriceCents: 0, pctBp: 5000, fixedCents: 0, shippingCents: 0 }] }), 100, 5000)).toBeNull();
    const engine = { materials: [], printSeconds: 0, unitsPerPrint: 1, machine: costs.machine, kwhE4: 0, failure: costs.failure, depreciationEnabled: false, maintenancePerHourCents: 0, labor: costs.labor, fixedCostPerPrintHourCents: 0, extras: [], quantity: 1 };
    expect(() => computeRunsCost(engine, 0)).toThrow(RangeError);
    expect(() => computeRunsCost({ ...engine, failure: { ...costs.failure, mode: "x" as never } }, 1)).toThrow(RangeError);
    expect(() => computeRunsCost({ ...engine, failure: { ...costs.failure, bp: 10001 } }, 1)).toThrow(RangeError);
    expect(() => computeRunsCost({ ...engine, extras: [{ key: "e", label: "e", unitCents: 1, qtyE3: 1, per: "x" as never }] }, 1)).toThrow(RangeError);
  });

  test("markup <-> margin round trip and limits", () => {
    expect(markupOf(10000)).toBe(MAX_MARKUP_BP);
    expect(markupOf(12000)).toBe(MAX_MARKUP_BP);
    expect(markupOf(0)).toBe(0);
    for (let m = 0; m <= 9091; m += 7) expect(marginOf(markupOf(m))).toBe(m);
  });
});

describe("legacy float model (engine/cost.ts) guards", () => {
  test("garbage numbers read as 0, fees over 100% give no price", () => {
    const r = calculate({ ...DEFAULT_INPUT, printMinutes: Number.NaN, lifetimeHours: 0, unitsPerPrint: -3, extras: [{ name: "ring", unitCost: 2, qty: 2, per: "print" }, { name: "led", unitCost: 1, qty: 1, per: "piece" }] });
    expect(r.extrasSubtotal).toBe(5);
    expect(r.profitPerPrinterHour).toBeNull();
    expect(calculate({ ...DEFAULT_INPUT, channel: { id: "x", name: "x", feePct: 100, feeFixed: 0 } }).price).toBeNull();
    expect(calculate({ ...DEFAULT_INPUT, pricing: { mode: "margin", pct: 100 } }).price).toBeNull();
    expect(calculate({ ...DEFAULT_INPUT, pricing: { mode: "margin", pct: 30 } }).price).toBeGreaterThan(0);
  });
});
