// Calc 4: a run of several plates yields N finished pieces (one part of each plate per piece). The cost of a piece is the
// run's cost over N; pieces an order forces beyond what was asked are their own cost, and a failed part reprints only
// that part unless the quote says a failure ruins the whole plate.
import { describe, expect, test } from "vitest";
import { CALC_VERSION, MARKUP_CALC, PIECE_CALC, computeQuote, type QuoteInput, type QuoteOk } from "../src/engine/quote";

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

describe("calc 4: rounding never eats the spare pieces (review round 3)", () => {
  // 100 pieces per run, 99 ordered, production 1000 (10 a piece), one hour of setup at 100
  const run100 = (pricePerKgMinor: number) => ok(job({
    calc: PIECE_CALC, quantity: 99, unitsPerSet: 100, pretty: "none", targetMarginBp: 0,
    plates: [{ index: 0, include: true, copies: 1, seconds: 3600, slots: [{ n: 1, key: "pla", label: "PLA", gramsMg: 1_000_000, pricePerKgMinor }] }],
    costs: { machine: { wattsW10: 0, acquisitionCents: 0, lifetimeHours: 0 }, kwhE4: 0, failure: { bp: 0, mode: "expected_waste", includesMachine: false }, depreciationEnabled: false, maintenancePerHourCents: 0, labor: { perHourCents: 0, minutes: 0 }, fixedCostPerPrintHourCents: 0 },
    setup: { ratePerHourMinor: 100, minutes: 60 },
  }));
  test("the spare piece costs its exact share of the run, whatever the per-piece ceilings did", () => {
    const r = run100(1_000);
    expect([r.orderCost, r.unitCostAtQuantity, r.sparePieces]).toEqual([1_100, 12, 1]); // 10 + ceil(100 / 99)
    expect(r.spareCost).toBe(10);
  });
  test("charging the spares never prices below the ordinary price, and covers the order", () => {
    for (const p of [1_000, 1_001, 1_009, 999]) {
      const r = run100(p);
      const plain = r.channels[0]!, spares = r.channelsWithSpares[0]!;
      if (!plain.ok || !spares.ok) throw new Error("expected prices");
      expect(spares.price).toBeGreaterThanOrEqual(plain.price);
      expect(spares.orderProfit).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("CSV: calc 4 plate rows plus the run's labor add up to the production cost", () => {
  test("a plate_labor row follows the plates", async () => {
    const { buildCsv } = await import("../src/quoteCsv");
    const input = job({ calc: PIECE_CALC, quantity: 11 });
    const r = ok(input);
    const sel = r.channels[0]!;
    if (!sel.ok) throw new Error("expected a price");
    const rows = buildCsv({ no: 1, dateIso: "2026-12-06T00:00:00Z", customer: "", title: "", currency: "BRL", digits: 2, input, result: r, selected: sel })
      .slice(1).split("\r\n").filter(Boolean).slice(1).map((l) => l.split(","));
    const plateKinds = rows.filter((c) => c[7] === "plate" || c[7] === "plate_labor");
    expect(plateKinds.map((c) => c[7])).toEqual(["plate", "plate", "plate", "plate", "plate_labor"]);
    const order = plateKinds.reduce((s, c) => s + Math.round(Number(c[10]) * 100), 0);
    expect(Math.abs(order - r.runCost)).toBeLessThanOrEqual(4); // each plate row rounds on its own
    const piece = plateKinds.reduce((s, c) => s + Math.round(Number(c[9]) * 100), 0);
    expect(Math.abs(piece - r.unitCostAtQuantity)).toBeLessThanOrEqual(5);
  });
});

describe("calc 5: the failure rate is each part's chance to fail; a failed part is reprinted alone", () => {
  // one part = 1 g at R$ 100/kg (10 centavos), no time; N parts packed on one plate
  const packed = (n: number, mode: "expected_waste" | "plate_waste" | "markup", calc = CALC_VERSION, bp = 5000) => ok(job({
    calc, quantity: n, unitsPerSet: n, pretty: "none",
    plates: [{ index: 0, include: true, copies: 1, seconds: 0, slots: [{ n: 1, key: "pla", label: "PLA", gramsMg: 1_000 * n, pricePerKgMinor: 10_000 }] }],
    costs: { machine: { wattsW10: 0, acquisitionCents: 0, lifetimeHours: 0 }, kwhE4: 0, failure: { bp, mode, includesMachine: false }, depreciationEnabled: false, maintenancePerHourCents: 0, labor: { perHourCents: 0, minutes: 0 }, fixedCostPerPrintHourCents: 0 },
  }));
  const failure = (r: QuoteOk) => line(r, "failure");
  test.each(["expected_waste", "markup"] as const)("%s: the failure cost of a piece is the same at 1 and 100 parts per run", (mode) => {
    const one = packed(1, mode), hundred = packed(100, mode);
    expect(failure(one).perOrder).toBe(mode === "markup" ? 5 : 10); // 50% of 10, or 10 x 0.5 / 0.5 reprints
    expect(failure(hundred).perOrder).toBe(failure(one).perOrder * 100); // the reviewer's 10000 vs 100: now 1000 each way
    expect(failure(hundred).perPiece).toBe(failure(one).perPiece);
  });
  test("a whole-plate failure: the plate is lost when any of its parts fails", () => {
    expect(failure(packed(1, "plate_waste")).perOrder).toBe(failure(packed(1, "expected_waste")).perOrder); // one part: the same
    // 11 parts at 5%: the plate fails with 1 - 0.95^11 = 43.12%; reprinting until it succeeds costs 0.4312 / 0.5688 of the plate
    const r = packed(11, "plate_waste", CALC_VERSION, 500);
    expect(failure(r).perOrder).toBe(Math.round(110 * 4312 / (10000 - 4312)));
    expect(failure(r).perOrder).toBeGreaterThan(failure(packed(11, "expected_waste", CALC_VERSION, 500)).perOrder);
  });
  test("quotes priced with calc 4 keep their numbers", () => {
    expect(failure(packed(100, "expected_waste", PIECE_CALC)).perOrder).toBe(10); // 1000 / 100 parts, as saved
    expect(failure(packed(100, "plate_waste", PIECE_CALC)).perOrder).toBe(1_000);
  });
});

describe("calc 6: a whole-plate failure counts the parts on one print of that plate", () => {
  // 1 g a part at R$ 100/kg, 1 h a print at 100 W and R$ 1/kWh; a plate printed `copies` times a run holds N / copies parts
  const plates = (n: number, copies: number, mode: "plate_waste" | "expected_waste" = "plate_waste", calc = CALC_VERSION) => ok(job({
    calc, quantity: n, unitsPerSet: n, pretty: "none",
    plates: [{ index: 0, include: true, copies, seconds: 3600, slots: [{ n: 1, key: "pla", label: "PLA", gramsMg: (1_000 * n) / copies, pricePerKgMinor: 10_000 }] }],
    costs: { machine: { wattsW10: 1_000, acquisitionCents: 0, lifetimeHours: 0 }, kwhE4: 10_000, failure: { bp: 1_000, mode, includesMachine: false }, depreciationEnabled: false, maintenancePerHourCents: 0, labor: { perHourCents: 0, minutes: 0 }, fixedCostPerPrintHourCents: 0 },
  }));
  const failure = (r: QuoteOk) => line(r, "failure").perOrder;
  test("10 pieces from a 5-part plate printed twice fail like two runs of a 5-part plate", () => {
    expect(Math.abs(failure(plates(10, 2)) - 2 * failure(plates(5, 1)))).toBeLessThanOrEqual(1);
    expect(failure(plates(10, 2))).toBeLessThan(failure(plates(10, 1))); // a 10-part plate is lost more often
  });
  test("one part per print: the whole plate costs what the failed part does", () => {
    expect(failure(plates(4, 4))).toBe(failure(plates(4, 4, "expected_waste")));
  });
  test("two plates with different copies each use their own part count", () => {
    const two = ok(job({
      calc: CALC_VERSION, quantity: 6, unitsPerSet: 6, pretty: "none",
      plates: [
        { index: 0, include: true, copies: 1, seconds: 0, slots: [{ n: 1, key: "a", label: "a", gramsMg: 6_000, pricePerKgMinor: 10_000 }] },
        { index: 1, include: true, copies: 3, seconds: 0, slots: [{ n: 1, key: "b", label: "b", gramsMg: 2_000, pricePerKgMinor: 10_000 }] },
      ],
      costs: { ...job().costs, failure: { bp: 1_000, mode: "plate_waste", includesMachine: false }, machine: { wattsW10: 0, acquisitionCents: 0, lifetimeHours: 0 }, maintenancePerHourCents: 0, fixedCostPerPrintHourCents: 0, labor: { perHourCents: 0, minutes: 0 } },
    }));
    // plate a: 60 at 1-0.9^6, plate b: 3 x 20 at 1-0.9^2, each reprinted until it succeeds
    const waste = (cost: number, n: number) => (cost * (1 - 0.9 ** n)) / 0.9 ** n;
    expect(Math.abs(failure(two) - (waste(60, 6) + 3 * waste(20, 2)))).toBeLessThanOrEqual(1);
  });
  test("quotes priced with calc 5 keep their numbers (N parts on every print)", () => {
    // run base 100 (10 g) + 20 (two hours): 120 x 6513 / 3487 with 1 - 0.9^10 = 65.13%, as if each print held all 10 parts
    expect(failure(plates(10, 2, "plate_waste", 5))).toBe(224);
    expect(failure(plates(10, 2))).toBe(83); // calc 6: 2 x 60 x 4095 / 5905, five parts a print
  });
});
