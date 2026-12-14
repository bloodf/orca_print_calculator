// Shop print cost and suggested price. All money (including "Cents" and prices/kg) uses the
// currency's integer minor units. kwhE4 is major units/kWh × 10^(currencyDigits + 2).
// Mass is milligrams, print time seconds, power tenths of a watt, percentages basis points.
// Labor uses minutes and rates per hour. Each cost line rounds half-up once via BigInt.
export const ENGINE_VERSION = 1;

/** Unrounded purchase price per mass, in minor units per milligram. The displayed price/kg is a rounded hint. */
export type MaterialRate = { minor: number; mg: number };
type Material = { pricePerKgCents: number; rate?: MaterialRate; gramsMg: number };
export type EngineInput = {
  materials: (Material & { key: string; label: string })[];
  printSeconds: number;
  unitsPerPrint: number; // >= 1
  machine: { wattsW10: number; acquisitionCents: number; lifetimeHours: number };
  kwhE4: number;
  // "plate_waste" is "expected_waste" by name (the quote layer tells them apart). partsPerPrint: a failure reprints one of
  // that many parts, not the whole print (failure line / partsPerPrint). Omitted = 1.
  // groups: the failure is the sum over these parts of the run, each with its own rate (a plate's prints and its chance to be
  // lost); their materials and seconds replace the run's for the failure line only. Omitted = the whole run at bp.
  failure: { bp: number; mode: "markup" | "expected_waste" | "plate_waste"; includesMachine: boolean; partsPerPrint?: number;
    plateParts?: number;
    groups?: { bp: number; plateParts?: number; printSeconds: number; materials: Material[] }[] };
  depreciationEnabled: boolean;
  maintenancePerHourCents: number;
  labor: { perHourCents: number; minutes: number };
  fixedCostPerPrintHourCents: number;
  // Per finished unit; per: "print" splits the cost across unitsPerPrint. Omitted per = "piece".
  extras: { key: string; label: string; unitCents: number; qtyE3: number; per?: "piece" | "print" }[];
  quantity: number; // batch size
};
export type LineId = "filament" | "energy" | "depreciation" | "maintenance" | "failure" | "labor" | "fixed" | "extras";
export type CostBreakdown = {
  lines: { id: LineId; cents: number; detail?: { key: string; cents: number }[] }[];
  unitCostCents: number;
  batchCostCents: number;
  version: number;
};
export type Tier = { minPriceCents: number; pctBp: number; fixedCents: number; shippingCents: number };
export type ChannelInput = { tiers: Tier[]; taxBp: number; surchargeCents: number };

const big = BigInt;
const bad = (m: string): never => { throw new RangeError(`shop costs: ${m}`); };
const nat = (v: number, name: string, min = 0) => {
  if (!Number.isSafeInteger(v) || v < min) bad(`${name} must be an integer >= ${min}, got ${v}`);
  return v;
};
const floorDiv = (a: bigint, b: bigint) => { const q = a / b; return (a % b !== 0n && (a < 0n) !== (b < 0n)) ? q - 1n : q; };
const roundDiv = (n: bigint, d: bigint) => floorDiv(2n * n + d, 2n * d); // half-up, d > 0
const out = (v: bigint) => { const x = Number(v); return Number.isSafeInteger(x) ? x : bad("result exceeds safe integer"); };

/** round(a * b / c), half-up, BigInt. */
export function mulDivRound(a: number, b: number, c: number): number {
  nat(c, "divisor", 1); nat(a, "a"); nat(b, "b");
  return out(roundDiv(big(a) * big(b), big(c)));
}

/** Keep the decimal values the host sent, including fractional minor units. Reduce before storing as safe integers. */
export function materialRate(price: number | null, grams: number | null, digits: number): MaterialRate | null {
  if (!price || !grams || price < 0 || grams < 0 || !Number.isFinite(price) || !Number.isFinite(grams)) return null;
  const decimal = (v: number): [bigint, number] => {
    const [mantissa, exponent] = String(v).split("e");
    const [whole, fraction = ""] = mantissa!.split(".");
    return [BigInt(whole + fraction), Number(exponent ?? 0) - fraction.length];
  };
  const [p, pe] = decimal(price), [w, we] = decimal(grams);
  const shift = pe - we + digits - 3; // price to minor units, grams to milligrams
  const n = p * 10n ** BigInt(Math.max(0, shift)), d = w * 10n ** BigInt(Math.max(0, -shift));
  let a = n, b = d;
  while (b) [a, b] = [b, a % b];
  const minor = Number(n / a), mg = Number(d / a);
  if (![minor, mg, Number(roundDiv(n * 1_000_000n, d))].every(Number.isSafeInteger)) return null;
  return { minor, mg };
}
export const minorPerKg = (r: MaterialRate): number => mulDivRound(r.minor, 1_000_000, r.mg);

// Exact fractions [numerator, denominator] so each line rounds once.
type Q = [bigint, bigint];
const q = (a: number, b: number, c = 1): Q => [big(a) * big(b), big(c)];
const materialCost = (m: Material): Q => m.rate === undefined
  ? q(m.pricePerKgCents, m.gramsMg, 1_000_000)
  : q(nat(m.rate.minor, "purchase price", 1), m.gramsMg, nat(m.rate.mg, "purchase mass", 1));
const add = (x: Q, y: Q): Q => [x[0] * y[1] + y[0] * x[1], x[1] * y[1]];
const perUnit = (x: Q, u: number) => out(roundDiv(x[0], x[1] * big(u)));

/** Validated engine inputs as exact fractions: the cost of ONE print run per line, nothing rounded yet. */
function runFractions(i: EngineInput) {
  const u = nat(i.unitsPerPrint, "unitsPerPrint", 1);
  const sec = nat(i.printSeconds, "printSeconds");
  nat(i.quantity, "quantity", 1);
  const { wattsW10, acquisitionCents, lifetimeHours } = i.machine;
  [wattsW10, acquisitionCents, lifetimeHours, i.kwhE4, i.maintenancePerHourCents, i.labor.perHourCents, i.labor.minutes, i.fixedCostPerPrintHourCents]
    .forEach((v) => nat(v, "cost input"));
  if (!["markup", "expected_waste", "plate_waste"].includes(i.failure.mode)) bad(`unknown failure.mode ${String(i.failure.mode)}`);
  const parts = nat(i.failure.partsPerPrint ?? 1, "failure.partsPerPrint", 1);
  nat(i.failure.bp, "failure.bp"); if (i.failure.bp > 10000) bad("failure.bp must be <= 10000");
  i.extras.forEach((e) => {
    nat(e.unitCents, `extra ${e.key} unitCents`); nat(e.qtyE3, `extra ${e.key} qtyE3`);
    if (e.per !== undefined && e.per !== "piece" && e.per !== "print") bad(`unknown extra ${e.key} per ${String(e.per)}`);
  });
  i.materials.forEach((m) => { nat(m.pricePerKgCents, `${m.key} pricePerKgCents`); nat(m.gramsMg, `${m.key} gramsMg`); });

  const materialQ = i.materials.map((m) => ({ key: m.key, q: materialCost(m) }));
  const filament = materialQ.reduce<Q>((s, m) => add(s, m.q), [0n, 1n]);
  const energy: Q = [big(wattsW10) * big(sec) * big(i.kwhE4), 3_600_000_000n];
  // ponytail: lifetimeHours = 0 means no depreciation
  const depreciation: Q = i.depreciationEnabled && lifetimeHours > 0 ? q(acquisitionCents, sec, 3600 * lifetimeHours) : [0n, 1n];
  const maintenance = q(i.maintenancePerHourCents, sec, 3600);
  /** What a failure of these materials and seconds loses (filament, energy, and wear when it counts). */
  const baseOf = (mats: Material[], s: number): Q => {
    let b = add(mats.reduce<Q>((x, m) => add(x, materialCost(m)), [0n, 1n]), [big(wattsW10) * big(s) * big(i.kwhE4), 3_600_000_000n]);
    if (i.failure.includesMachine) b = add(add(b, i.depreciationEnabled && lifetimeHours > 0 ? q(acquisitionCents, s, 3600 * lifetimeHours) : [0n, 1n]), q(i.maintenancePerHourCents, s, 3600));
    return b;
  };
  const failureOf = (base: Q, rawBp: number, plateParts?: number): Q => {
    if (plateParts !== undefined) {
      // Whole plate, independent parts. Expected extra prints = (1 - success) / success.
      // Bound powers from malformed files before allocating them. The editor allows 999 parts.
      if (nat(plateParts, "plateParts", 1) > 10_000 || rawBp === 10000) return bad("plate failure out of range");
      const success = big(10000 - rawBp) ** big(plateParts);
      return [base[0] * (10000n ** big(plateParts) - success), base[1] * success];
    }
    const bp = i.failure.mode !== "markup" ? Math.min(rawBp, 9500) : rawBp; // expected_waste caps p at 95%
    return i.failure.mode === "markup" ? [base[0] * big(bp), base[1] * 10000n * big(parts)] : [base[0] * big(bp), base[1] * big(10000 - bp) * big(parts)];
  };
  const groups = i.failure.groups;
  groups?.forEach((g) => { nat(g.bp, "failure group bp"); if (g.bp > 10000) bad("failure group bp must be <= 10000"); nat(g.printSeconds, "failure group printSeconds"); g.materials.forEach((m) => { nat(m.pricePerKgCents, "failure group price"); nat(m.gramsMg, "failure group grams"); }); });
  const failure: Q = groups ? groups.reduce<Q>((x, g) => add(x, failureOf(baseOf(g.materials, nat(g.printSeconds, "s")), g.bp, g.plateParts)), [0n, 1n])
    : failureOf(baseOf(i.materials, sec), i.failure.bp, i.failure.plateParts);
  const labor = q(i.labor.perHourCents, i.labor.minutes, 60);
  const fixed = q(i.fixedCostPerPrintHourCents, sec, 3600);
  return { u, materialQ, qs: { filament, energy, depreciation, maintenance, failure, labor, fixed } as Record<Exclude<LineId, "extras">, Q> };
}
const LINE_IDS = ["filament", "energy", "depreciation", "maintenance", "failure", "labor", "fixed"] as const;

export function computeCost(i: EngineInput): CostBreakdown {
  const { u, materialQ, qs } = runFractions(i);
  const detail = materialQ.map((m) => ({ key: m.key, cents: perUnit(m.q, u) }));
  const extraDetail = i.extras.map((e) => ({ key: e.key, cents: mulDivRound(e.unitCents, e.qtyE3, e.per === "print" ? 1000 * u : 1000) }));
  const extras = extraDetail.reduce((s, e) => s + e.cents, 0);
  // Detail only when a caller opts into `per`, so outputs for older inputs stay byte-identical.
  const extrasDetail = i.extras.some((e) => e.per !== undefined) ? { detail: extraDetail } : {};

  const lines: CostBreakdown["lines"] = [
    { id: "filament", cents: perUnit(qs.filament, u), detail },
    ...LINE_IDS.slice(1).map((id) => ({ id, cents: perUnit(qs[id], u) })),
    { id: "extras", cents: extras, ...extrasDetail },
  ];
  const unitCostCents = lines.reduce((s, l) => s + l.cents, 0);
  return { lines, unitCostCents, batchCostCents: nat(unitCostCents * i.quantity, "batchCost"), version: ENGINE_VERSION };
}

/**
 * Exact production cost of `runs` print runs (calc version 2). Each line is rounded once, at order level: the
 * fraction for one run is multiplied by `runs` before rounding, so no per-piece rounding is multiplied back up.
 * `per: "piece"` extras are charged for every piece printed (spares included), `per: "print"` extras once per run.
 */
export function computeRunsCost(i: EngineInput, runs: number): { lines: { id: LineId; cents: number; detail?: { key: string; cents: number }[] }[]; totalCents: number } {
  nat(runs, "runs", 1);
  const { u, materialQ, qs } = runFractions(i);
  const r = big(runs);
  const total = (x: Q) => out(roundDiv(x[0] * r, x[1]));
  const detail = materialQ.map((m) => ({ key: m.key, cents: total(m.q) }));
  const extraDetail = i.extras.map((e) => ({ key: e.key, cents: mulDivRound(e.unitCents, e.qtyE3 * (e.per === "print" ? runs : runs * u), 1000) }));
  const lines: { id: LineId; cents: number; detail?: { key: string; cents: number }[] }[] = [
    { id: "filament", cents: total(qs.filament), detail },
    ...LINE_IDS.slice(1).map((id) => ({ id, cents: total(qs[id]) })),
    { id: "extras", cents: extraDetail.reduce((s, e) => s + e.cents, 0), ...(i.extras.some((e) => e.per !== undefined) ? { detail: extraDetail } : {}) },
  ];
  return { lines, totalCents: nat(lines.reduce((s, l) => s + l.cents, 0), "orderCost") };
}

// ---- channel fees ----
function checkChannel(c: ChannelInput) {
  nat(c.taxBp, "taxBp"); nat(c.surchargeCents, "surchargeCents");
  if (!c.tiers[0] || c.tiers[0].minPriceCents !== 0) bad("first tier must start at 0");
  for (const [k, t] of c.tiers.entries()) {
    if (!t) bad("missing tier");
    nat(t.pctBp, "pctBp"); nat(t.fixedCents, "fixedCents"); nat(t.shippingCents, "shippingCents"); nat(t.minPriceCents, "minPriceCents");
    if (k > 0 && t.minPriceCents <= (c.tiers[k - 1] ?? bad("missing tier")).minPriceCents) bad("tiers must be strictly ascending");
    if (t.pctBp + c.taxBp >= 10000) bad("pctBp + taxBp must be < 10000");
  }
}
const tierIndex = (c: ChannelInput, p: number) => { let k = 0; while (k + 1 < c.tiers.length && (c.tiers[k + 1] ?? bad("missing tier")).minPriceCents <= p) k++; return k; };

export function feeFor(c: ChannelInput, priceCents: number) {
  checkChannel(c); nat(priceCents, "priceCents");
  const t = c.tiers[tierIndex(c, priceCents)] ?? bad("missing tier");
  const pctCents = mulDivRound(priceCents, t.pctBp, 10000);
  const taxCents = mulDivRound(priceCents, c.taxBp, 10000);
  const fixedCents = nat(t.fixedCents + c.surchargeCents, "fixedCents");
  return { pctCents, fixedCents, shippingCents: t.shippingCents, taxCents, totalCents: nat(pctCents + fixedCents + t.shippingCents + taxCents, "totalCents"), tierMin: t.minPriceCents };
}
const netAt = (c: ChannelInput, p: number) => p - feeFor(c, p).totalCents;

/** Adjacent fee jumps must recover the previous high net. Older quotes compared only with the preceding tier. */
export function deadZones(c: ChannelInput, carry = true): { fromCents: number; untilCents: number }[] {
  checkChannel(c);
  const zones: { fromCents: number; untilCents: number }[] = [];
  let ref = -Infinity;
  c.tiers.forEach((t, k) => {
    if (k === 0) return;
    const lo = t.minPriceCents;
    ref = Math.max(carry ? ref : -Infinity, netAt(c, lo - 1));
    if (netAt(c, lo) >= ref) return;
    const hi = c.tiers[k + 1]?.minPriceCents ?? Infinity;
    let p = lo + 1; while (p < hi && netAt(c, p) < ref) p++; // ponytail: linear scan, fine for cents-scale bands
    zones.push({ fromCents: lo, untilCents: p - 1 });
  });
  return zones;
}
const inZone = (z: { fromCents: number; untilCents: number }[], p: number) => z.some((x) => p >= x.fromCents && p <= x.untilCents);

export function marginAt(c: ChannelInput, unitCostCents: number, priceCents: number) {
  nat(unitCostCents, "unitCostCents"); nat(priceCents, "priceCents", 1);
  const profitCents = netAt(c, priceCents) - unitCostCents;
  return { profitCents, marginBp: out(roundDiv(big(profitCents) * 10000n, big(priceCents))), inDeadZone: inZone(deadZones(c), priceCents) };
}

/** Lowest price (cents) outside dead zones whose margin >= targetMarginBp; null if none. */
export function suggestPrice(c: ChannelInput, unitCostCents: number, targetMarginBp: number, zones = deadZones(c)): number | null {
  checkChannel(c); nat(unitCostCents, "unitCostCents"); nat(targetMarginBp, "targetMarginBp");
  const ok = (p: number) => (netAt(c, p) - unitCostCents) * 10000 >= targetMarginBp * p && !inZone(zones, p);
  for (const [k, t] of c.tiers.entries()) {
    const hi = c.tiers[k + 1]?.minPriceCents ?? Infinity;
    const denom = 10000 - t.pctBp - c.taxBp - targetMarginBp;
    const fixed = unitCostCents + t.fixedCents + t.shippingCents + c.surchargeCents;
    // Each of the two fee roundings loses < 1 cent combined, so net <= p*(1-pct-tax) - fixed + 1.
    // Meeting the target therefore needs p*denom >= 10000*(fixed-1): a safe lower bound.
    const lo = Math.max(t.minPriceCents, 1);
    let p = lo, lim = hi;
    if (denom > 0) p = Math.max(lo, Math.ceil((Math.max(fixed - 1, 0) * 10000) / denom));
    else if (fixed > 1) continue; // rounding gain is < 1 cent, cannot cover fixed >= 2
    else lim = Math.min(hi, lo + 10001); // zero-cost edge: only rounding gains can qualify; period is 10000
    while (p < lim && !ok(p)) p++;
    if (p < lim) return p;
  }
  return null;
}

export const breakEven = (c: ChannelInput, unitCostCents: number, zones?: ReturnType<typeof deadZones>) => suggestPrice(c, unitCostCents, 0, zones);
