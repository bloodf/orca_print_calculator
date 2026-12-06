// Calc 4: a run of several plates yields N finished pieces (one part of each plate per piece). The cost of a piece is the
// run's cost over N; pieces an order forces beyond what was asked are their own cost, and a failed part reprints only
// that part unless the quote says a failure ruins the whole plate.
import { describe, expect, test } from "vitest";
import { MARKUP_CALC, PIECE_CALC, computeQuote, type QuoteInput, type QuoteOk } from "../src/engine/quote";

const CH = { id: "d", name: "Direct", taxBp: 0, surchargeCents: 0, tiers: [{ minPriceCents: 0, pctBp: 0, fixedCents: 0, shippingCents: 0 }] };
const PRICE = 8_259; // R$ 82,59/kg, the same PLA everywhere
const slot = (n: number, key: string, g: number) => ({ n, key, label: `PLA ${key}`, gramsMg: Math.round(g * 1000), pricePerKgMinor: PRICE });
const plate = (index: number, seconds: number, slots: ReturnType<typeof slot>[]) => ({ index, include: true, copies: 1, seconds, slots });
/** The 4-plate job from the owner's screenshot: 11 pieces per run, 1 piece ordered, 5% failures with printer wear, 100% markup. */
const job = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  plates: [
    plate(0, 5_250, [slot(1, "grey", 7.1), slot(2, "black", 1.3), slot(3, "white", 4.2)]),
    plate(1, 48_990, [slot(1, "black", 38), slot(2, "white", 291)]),
    plate(2, 7_830, [slot(1, "black", 3.9), slot(2, "white", 49)]),
    plate(3, 28_686, [slot(1, "black", 105), slot(2, "white", 42)]),
  ],
  quantity: 1, unitsPerSet: 11,
  costs: {
    machine: { wattsW10: 2_000, acquisitionCents: 1_000_000, lifetimeHours: 100_000 }, kwhE4: 9_500,
    failure: { bp: 500, mode: "expected_waste", includesMachine: true }, depreciationEnabled: true,
    maintenancePerHourCents: 30, labor: { perHourCents: 3_000, minutes: 10 }, fixedCostPerPrintHourCents: 100,
  },
  setup: { ratePerHourMinor: 3_000, minutes: 0 }, extras: [], shipping: { mode: "customer", minor: 0 }, channels: [CH],
  targetMarginBp: 5_000, discountTiers: [], pretty: "round", minOrderMinor: 0,
  ...over,
});
const ok = (i: QuoteInput): QuoteOk => { const r = computeQuote(i); if (!r.ok) throw new Error(JSON.stringify(r.problems)); return r; };
const line = (r: QuoteOk, id: string) => r.lines.find((l) => l.id === id)!;
const price = (r: QuoteOk) => (r.channels[0]!.ok ? r.channels[0]!.price : -1);

describe("the screenshot job before calc 4 (saved quotes keep these numbers)", () => {
  const r = ok(job({ calc: MARKUP_CALC }));
  test("one piece ordered carries the whole run: R$ 92,94 per piece, R$ 186,00 suggested", () => {
    expect(r.unitCostAtQuantity).toBe(9_294);
    expect(r.orderCost).toBe(9_294);
    expect(line(r, "failure").perOrder).toBe(314); // the whole run's plates reprinted at 5%
    expect(price(r)).toBe(18_600);
    expect(r.spareCost).toBe(0); // folded into the piece, as before
    expect(r.channelsWithSpares).toEqual([]);
  });
});

describe("calc 4: cost per piece = run cost / pieces per run", () => {
  const r = ok(job({ calc: PIECE_CALC }));
  test("the run, the piece and this order are three separate numbers", () => {
    expect(r.runCost).toBe(9_009); // 92,94 before, less the failures now charged per part (3,14 -> 0,29)
    expect(r.unitCostAtQuantity).toBe(819); // ceil(9009 / 11)
    expect(r.orderCost).toBe(9_009); // one whole run is printed for one piece
    expect(r.sparePieces).toBe(10);
    expect(r.spareCost).toBe(8_190); // 9009 - 819: the ten pieces nobody ordered
    expect(r.lines.reduce((s, l) => s + l.perPiece, 0)).toBe(819);
  });
  test("a failed part reprints only that part: run failure 3,14 / 11", () => {
    expect(line(r, "failure").perOrder).toBe(29);
  });
  test("price per piece is priced on the piece; the price that also charges the spares sits beside it", () => {
    expect(price(r)).toBe(1_640); // 2 x 8,19 rounded up
    const ws = r.channelsWithSpares[0]!;
    expect(ws.ok && ws.price).toBe(18_100); // 2 x 90,09 rounded up
    expect(r.channels[0]!.ok && r.channels[0]!.orderProfit).toBe(1_640 - 9_009); // the spares still cost the order
  });
  test("each plate shows its cost per part (plate cost / pieces), labor counted once per run, not per plate", () => {
    expect(r.plates.map((p) => p.unitMinor)).toEqual([338, 4_898, 786, 2_489]);
    expect(r.plates.map((p) => p.pieceMinor)).toEqual([31, 445, 71, 226]);
    const labor = line(r, "labor").perOrder;
    expect(r.plates.reduce((s, p) => s + p.totalMinor, 0) + labor).toBeGreaterThanOrEqual(r.runCost - 4);
    expect(r.plates.reduce((s, p) => s + p.totalMinor, 0) + labor).toBeLessThanOrEqual(r.runCost + 4);
  });
  test("an order of exactly one run has no spares and one price", () => {
    const full = ok(job({ calc: PIECE_CALC, quantity: 11 }));
    expect([full.sparePieces, full.spareCost, full.channelsWithSpares.length]).toEqual([0, 0, 0]);
    expect(full.unitCostAtQuantity).toBe(819);
  });
  test("the batch table prices every quantity on the piece cost", () => {
    const b = ok(job({ calc: PIECE_CALC, discountTiers: [{ minQty: 11, discountBp: 0 }] }));
    expect(b.batchTable.map((x) => x.unitCostAtQuantity)).toEqual([819, 819]);
  });
});

describe("calc 4: a failure that ruins the whole plate is still a choice", () => {
  test("plate_waste charges the whole plate again, as before", () => {
    const r = ok(job({ calc: PIECE_CALC, costs: { ...job().costs, failure: { bp: 500, mode: "plate_waste", includesMachine: true } } }));
    expect(line(r, "failure").perOrder).toBe(314);
    expect(r.runCost).toBe(9_294);
    expect(r.unitCostAtQuantity).toBe(845);
  });
  test("with one piece per run both choices cost the same", () => {
    const one = (mode: "expected_waste" | "plate_waste") => ok(job({ calc: PIECE_CALC, unitsPerSet: 1, costs: { ...job().costs, failure: { bp: 500, mode, includesMachine: true } } })).orderCost;
    expect(one("expected_waste")).toBe(one("plate_waste"));
  });
  test("an unknown failure mode is a problem, not a crash", () => {
    const r = computeQuote(job({ calc: PIECE_CALC, costs: { ...job().costs, failure: { bp: 500, mode: "nope" as "markup", includesMachine: true } } }));
    expect(r.ok).toBe(false);
  });
});
