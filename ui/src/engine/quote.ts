// Project quote on top of the untouched engine (costs.ts). Integer minor units; the engine's
// "Cents" fields carry minor units of any currency. Pricing per channel lives in quotePricing.ts.
//
// Quantity model: one "run" (a set) prints every included plate × its copies once and yields
// `unitsPerSet` sellable pieces. runs = ceil(quantity / unitsPerSet); pieces printed beyond `quantity`
// are leftovers whose cost the order carries:
//   orderCost          = production cost of `runs` runs + orderFixed
//   unitCostAtQuantity = ceil(orderCost / quantity)   (rounded up: pricing at it never loses money)
// Each line's perPiece is its share of unitCostAtQuantity (perPieceShares): the lines add up to it exactly.
// Calc version 2 (EXACT_COST_CALC) rounds each cost line once, on the whole order (computeRunsCost). Quotes saved before
// it carry no `calc` field and keep version 1, which multiplied a per-piece rounded cost: their numbers never move
// unless the user reprices them on purpose.
// Calc version 4 (PIECE_CALC) prices one piece, not the order: unitCostAtQuantity = ceil(runs' cost / pieces printed) +
// ceil(orderFixed / quantity). Pieces printed beyond the quantity are their own cost (spareCost), still in orderCost and
// orderProfit, and channelsWithSpares prices the piece as calc 3 did (spares charged to the pieces sold). A failure
// ("expected_waste") reprints one part of the plate (failure / pieces per run); "plate_waste" reprints the whole plate,
// which is what expected_waste meant before calc 4. Plate rows leave labor out from calc 4: it is paid once per run.
// orderFixed (setup labor, per-order extras, absorbed shipping) is charged once per order, not per run.
//
// Fees: channel fees apply to the item price only. Customer-paid shipping is passed through with no
// channel fee, outside the margin base (grandTotal = orderTotal + shipping). A minimum order raises the
// per-piece price to ceil(minOrder / quantity) and re-prices it through the channel's fees.
import { computeCost, computeRunsCost, mulDivRound, type CostBreakdown, type EngineInput, type MaterialRate } from "./costs";
import { MAX_MARKUP_BP, markupTarget } from "../state/markup";
import { duplicateThresholds, PRETTY_MODES, priceChannel, type ChannelOk, type ChannelQuote, type DiscountTier, type PrettyMode, type QuoteChannel } from "./quotePricing";

export type { ChannelOk, ChannelQuote, DiscountTier, PrettyMode, QuoteChannel } from "./quotePricing";
export type QuoteSlot = { n: number; gramsMg: number; pricePerKgMinor: number; rate?: MaterialRate; label: string; key: string };
export type QuotePlate = { index: number; name?: string; seconds: number; include: boolean; copies: number; slots: QuoteSlot[] };
/** `catalogKey`: the catalog item this row came from (optional: rows saved without it are matched by name). */
export type QuoteExtra = { key: string; label: string; unitMinor: number; qtyE3: number; per: "piece" | "plate" | "order"; catalogKey?: string };
/**
 * 1 = per-piece rounded lines × pieces (quotes saved before versions existed), 2 = exact order cost,
 * 3 = exact order cost and markup measured on cost after channel fees and tax (1 and 2 aim for a margin on the gross price).
 */
/** Exact whole-plate waste, direct markup input and profit-preserving minimums. */
export const PRECISE_CALC = 7;
/** First version to check tier recovery through separate fee and tax rounding dips. */
export const TIER_RECOVERY_CALC = 8;
export const CALC_VERSION = TIER_RECOVERY_CALC;
export const LEGACY_CALC = 1;
/** First version that rounds each cost line once on the whole order. */
export const EXACT_COST_CALC = 2;
/** First version whose target is markup over cost after fees and tax. */
export const MARKUP_CALC = 3;
/** First version that prices one piece (run cost / pieces per run), shows spare pieces apart and reprints failed parts only. */
export const PIECE_CALC = 4;
/**
 * First version whose failure rate is each part's chance to fail: "expected_waste" reprints the failed parts alone (rate × the
 * run's cost, the same per piece however many parts a plate holds); "plate_waste" loses the plate when any of its parts fails.
 */
export const PART_RATE_CALC = 5;
/** First version whose whole-plate failure counts the parts on one print of each plate (pieces per run ÷ its copies). */
export const PLATE_PARTS_CALC = 6;
export type FailureMode = EngineInput["failure"]["mode"];
export type QuoteCosts = Pick<EngineInput, "machine" | "kwhE4" | "failure" | "depreciationEnabled" | "maintenancePerHourCents" | "labor" | "fixedCostPerPrintHourCents">;
export type QuoteInput = {
  /** Calculation version this input was priced with; absent = 1. New quotes are stamped with CALC_VERSION. */
  calc?: number;
  plates: QuotePlate[];
  unitsPerSet?: number; // default 1
  quantity: number;
  // Passed straight through to the engine.
  costs: QuoteCosts;
  setup: { ratePerHourMinor: number; minutes: number };
  extras: QuoteExtra[];
  shipping: { mode: "absorbed" | "customer"; minor: number };
  channels: QuoteChannel[];
  targetMarginBp: number;
  targetMarkupBp?: number;
  discountTiers: DiscountTier[];
  pretty: PrettyMode;
  minOrderMinor: number;
};
export type ProblemCode =
  | "not_integer" | "negative" | "quantity_min" | "units_per_set_min" | "copies_min" | "no_plates"
  | "discount_range" | "duplicate_tier" | "invalid_option" | "material_price_conflict" | "engine_range" | "overflow";
export type Problem = { code: ProblemCode; path: string };
export type QuoteLine = { id: string; perPiece: number; perOrder: number; detail?: { key: string; minor: number }[] };
/** One plate copy, i.e. one set's worth of that plate (not per piece when unitsPerSet > 1). pieceMinor: this plate's share of one piece (totalMinor / unitsPerSet). */
export type PlateRow = { index: number; name?: string; include: boolean; copies: number; seconds: number; gramsMg: number; unitMinor: number; totalMinor: number; pieceMinor: number };
export type BatchRow = { quantity: number; unitCostAtQuantity: number; channels: ChannelQuote[] };
export type QuoteOk = {
  ok: true; materials: EngineInput["materials"]; printSeconds: number; runs: number; piecesPrinted: number;
  /** Leftover pieces printed beyond the quantity (runs × unitsPerSet − quantity); their cost is in the order. */
  sparePieces: number;
  project: CostBreakdown; plates: PlateRow[]; lines: QuoteLine[];
  unitCost: number; orderFixed: number; orderCost: number; unitCostAtQuantity: number;
  /** Exact production cost of one run (every included plate × copies once), order-level costs left out. */
  runCost: number;
  /** Calc 4: what the spare pieces cost (orderCost − unitCostAtQuantity × quantity); 0 before calc 4 or with no spares. */
  spareCost: number;
  /** Calc 4 with spare pieces: each channel priced with the spares charged to the pieces sold; empty otherwise. */
  channelsWithSpares: ChannelQuote[];
  channels: ChannelQuote[]; comparison: ChannelOk[]; batchTable: BatchRow[];
};
export type QuoteResult = QuoteOk | { ok: false; problems: Problem[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Required objects and arrays exist, so later checks cannot throw a TypeError. */
function shapeProblems(input: unknown): Problem[] {
  const out: Problem[] = [];
  const need = (v: unknown, path: string, list = false) => {
    const good = list ? Array.isArray(v) : isObj(v);
    if (!good) out.push({ code: "invalid_option", path });
    return good;
  };
  const each = (v: unknown, path: string, inner?: (x: Record<string, unknown>, at: string) => void) => {
    if (need(v, path, true)) (v as unknown[]).forEach((x, k) => { if (need(x, `${path}.${k}`) && inner) inner(x as Record<string, unknown>, `${path}.${k}`); });
  };
  if (!need(input, "input")) return out;
  const i = input as Record<string, unknown>;
  if (need(i.costs, "costs")) ["machine", "failure", "labor"].forEach((k) => need((i.costs as Record<string, unknown>)[k], `costs.${k}`));
  need(i.setup, "setup");
  need(i.shipping, "shipping");
  each(i.plates, "plates", (pl, at) => each(pl.slots, `${at}.slots`));
  each(i.extras, "extras");
  each(i.channels, "channels", (c, at) => each(c.tiers, `${at}.tiers`));
  each(i.discountTiers, "discountTiers");
  return out;
}

/** Every number in the input must be a safe, non-negative integer. */
function numberProblems(v: unknown, path: string): Problem[] {
  if (typeof v === "number") return !Number.isSafeInteger(v) ? [{ code: "not_integer", path }] : v < 0 ? [{ code: "negative", path }] : [];
  if (!v || typeof v !== "object") return [];
  return Object.entries(v).flatMap(([k, x]) => numberProblems(x, path ? `${path}.${k}` : k));
}

function ruleProblems(i: QuoteInput): Problem[] {
  const p: Problem[] = [];
  const at = (cond: boolean, code: ProblemCode, path: string) => { if (cond) p.push({ code, path }); };
  at(i.quantity < 1, "quantity_min", "quantity");
  at(i.unitsPerSet !== undefined && i.unitsPerSet < 1, "units_per_set_min", "unitsPerSet");
  at(!i.plates.some((x) => x.include), "no_plates", "plates");
  i.plates.forEach((x, k) => at(x.include && x.copies < 1, "copies_min", `plates.${k}.copies`));
  i.plates.forEach((x, k) => x.slots.forEach(({ rate }, j) => {
    if (rate !== undefined) at(!Number.isSafeInteger(rate?.minor) || rate.minor < 1 || !Number.isSafeInteger(rate.mg) || rate.mg < 1, "invalid_option", `plates.${k}.slots.${j}.rate`);
  }));
  const duplicates = duplicateThresholds(i.discountTiers);
  i.discountTiers.forEach((t, k) => {
    at(duplicates.has(t.minQty), "duplicate_tier", `discountTiers.${k}.minQty`);
    at(t.minQty < 1, "quantity_min", `discountTiers.${k}.minQty`);
    at(t.discountBp >= 10000, "discount_range", `discountTiers.${k}.discountBp`);
  });
  at(i.calc !== undefined && ![LEGACY_CALC, EXACT_COST_CALC, MARKUP_CALC, PIECE_CALC, PART_RATE_CALC, PLATE_PARTS_CALC, PRECISE_CALC, TIER_RECOVERY_CALC].includes(i.calc), "invalid_option", "calc");
  at(i.targetMarkupBp !== undefined && (!Number.isSafeInteger(i.targetMarkupBp) || i.targetMarkupBp > MAX_MARKUP_BP), "invalid_option", "targetMarkupBp");
  at(!PRETTY_MODES.includes(i.pretty), "invalid_option", "pretty");
  at(i.shipping.mode !== "absorbed" && i.shipping.mode !== "customer", "invalid_option", "shipping.mode");
  i.extras.forEach((e, k) => at(!["piece", "plate", "order"].includes(e.per), "invalid_option", `extras.${k}.per`));
  at(!["markup", "expected_waste", "plate_waste"].includes(i.costs.failure.mode), "invalid_option", "costs.failure.mode");
  return p;
}

/** Included plates' slots × copies, merged by key in first-seen order; a key must keep one price. */
function mergeMaterials(plates: QuotePlate[]): { materials: EngineInput["materials"]; problems: Problem[] } {
  const merged = new Map<string, EngineInput["materials"][number]>();
  const problems: Problem[] = [];
  plates.forEach((pl, k) => pl.include && pl.slots.forEach((s, j) => {
    const prev = merged.get(s.key);
    if (prev && (prev.pricePerKgCents !== s.pricePerKgMinor || prev.rate?.minor !== s.rate?.minor || prev.rate?.mg !== s.rate?.mg)) {
      problems.push({ code: "material_price_conflict", path: `plates.${k}.slots.${j}.pricePerKgMinor` });
    }
    const gramsMg = (prev?.gramsMg ?? 0) + s.gramsMg * pl.copies;
    merged.set(s.key, { key: s.key, label: prev?.label ?? s.label, pricePerKgCents: s.pricePerKgMinor, rate: s.rate, gramsMg });
  }));
  return { materials: [...merged.values()], problems };
}

const engineExtras = (extras: QuoteExtra[], plateCopies: number): EngineInput["extras"] => extras.flatMap<EngineInput["extras"][number]>((e) =>
  e.per === "piece" ? [{ key: e.key, label: e.label, unitCents: e.unitMinor, qtyE3: e.qtyE3, per: "piece" as const }]
    : e.per === "plate" ? [{ key: e.key, label: e.label, unitCents: e.unitMinor, qtyE3: e.qtyE3 * plateCopies, per: "print" as const }]
      : []);

const isPiece = (i: QuoteInput) => (i.calc ?? LEGACY_CALC) >= PIECE_CALC;
/** Chance (bp, rounded) that a plate of `n` parts loses at least one when each fails at `bp`: 1 − (1 − p)^n. */
export function plateFailBp(bp: number, n: number): number {
  if (n > 100_000) return bp > 0 ? 10000 : 0; // even 1 bp rounds to 100% by then
  const den = 10000n ** BigInt(n);
  const ok = (BigInt(10000 - bp) ** BigInt(n)) * 10000n;
  return 10000 - Number((2n * ok + den) / (2n * den));
}
/**
 * The engine's cost inputs. Calc 4: "expected_waste" charged one part per failed run (failure / pieces per run), "plate_waste"
 * the whole plate at the entered rate. Calc 5: the rate is per part; "expected_waste" is rate × run cost, "plate_waste" charges
 * the plate at the chance that any of its parts fails (pieces per run taken as the parts on a plate).
 */
// Calc 6: a whole-plate failure loses one print of a plate, which holds pieces per run ÷ its copies parts (rounded, at least 1).
// ponytail: copies that do not divide the pieces per run round the part count; a per-plate count field would make it exact
const partsOn = (i: QuoteInput, pl: QuotePlate) => Math.max(1, Math.round((i.unitsPerSet ?? 1) / pl.copies));
/** Highest failure probability on an included plate. The old estimator stopped at 95%. */
export function plateRisk(i: QuoteInput): number {
  const calc = i.calc ?? LEGACY_CALC, f = i.costs?.failure;
  if (f?.mode !== "plate_waste" || calc < PART_RATE_CALC || !Number.isSafeInteger(f.bp) || f.bp <= 0) return 0;
  const parts = i.plates.reduce((n, p) => p.include ? Math.max(n, calc < PLATE_PARTS_CALC ? i.unitsPerSet ?? 1 : partsOn(i, p)) : n, 0);
  return Number.isSafeInteger(parts) && parts > 0 ? plateFailBp(Math.min(f.bp, 10000), parts) : 0;
}
/** `plate`: costs for one print of that plate (plate rows); none: the whole run. */
const engineCosts = (i: QuoteInput, labor = true, plate?: QuotePlate): QuoteCosts => {
  const f = i.costs.failure, n = i.unitsPerSet ?? 1, calc = i.calc ?? LEGACY_CALC;
  const parts = f.mode === "expected_waste" && calc === PIECE_CALC ? n : 1;
  const perPlate = f.mode === "plate_waste" && calc >= PLATE_PARTS_CALC;
  const rate = (p?: QuotePlate) => {
    if (f.mode !== "plate_waste" || calc < PART_RATE_CALC) return { bp: f.bp };
    const count = perPlate && p ? partsOn(i, p) : n;
    return calc >= PRECISE_CALC ? { bp: f.bp, plateParts: count } : { bp: plateFailBp(Math.min(f.bp, 10000), count) };
  };
  const groups = perPlate && !plate ? i.plates.filter((p) => p.include).map((p) => ({
    ...rate(p), printSeconds: p.seconds * p.copies,
    materials: p.slots.map((s) => ({ pricePerKgCents: s.pricePerKgMinor, rate: s.rate, gramsMg: s.gramsMg * p.copies })),
  })) : null;
  return {
    ...i.costs, ...(labor ? {} : { labor: { ...i.costs.labor, minutes: 0 } }),
    failure: { ...rate(plate), mode: f.mode, includesMachine: f.includesMachine, ...(parts > 1 ? { partsPerPrint: parts } : {}), ...(groups ? { groups } : {}) },
  };
};

// Per-plate rows: one engine call per plate copy (one set, unitsPerPrint 1), plate-scoped extras only.
// Each row rounds its own lines, so Σ rows × copies may differ from the project total by a few minor
// units; the single project computeCost is authoritative for every price and total.
const plateRow = (i: QuoteInput, pl: QuotePlate): PlateRow => {
  const materials = pl.slots.map((s) => ({ key: s.key, label: s.label, pricePerKgCents: s.pricePerKgMinor, rate: s.rate, gramsMg: s.gramsMg }));
  const unitMinor = computeCost({ ...engineCosts(i, !isPiece(i), pl), materials, printSeconds: pl.seconds, unitsPerPrint: 1, extras: engineExtras(i.extras.filter((e) => e.per === "plate"), 1), quantity: 1 }).unitCostCents;
  const gramsMg = pl.slots.reduce((s, x) => s + x.gramsMg, 0);
  return { index: pl.index, ...(pl.name === undefined ? {} : { name: pl.name }), include: pl.include, copies: pl.copies, seconds: pl.seconds, gramsMg, unitMinor, totalMinor: unitMinor * pl.copies, pieceMinor: mulDivRound(unitMinor, pl.copies, i.unitsPerSet ?? 1) };
};

function orderLines(i: QuoteInput): QuoteLine[] {
  const setup = mulDivRound(i.setup.ratePerHourMinor, i.setup.minutes, 60);
  const detail = i.extras.filter((e) => e.per === "order").map((e) => ({ key: e.key, minor: mulDivRound(e.unitMinor, e.qtyE3, 1000) }));
  const lines: Omit<QuoteLine, "perPiece">[] = [{ id: "setup", perOrder: setup }];
  if (detail.length) lines.push({ id: "orderExtras", perOrder: detail.reduce((s, d) => s + d.minor, 0), detail });
  if (i.shipping.mode === "absorbed" && i.shipping.minor > 0) lines.push({ id: "shipping", perOrder: i.shipping.minor });
  return lines.map((l) => ({ ...l, perPiece: mulDivRound(l.perOrder, 1, i.quantity) }));
}

const overflow = new RangeError("quote overflow");
const ceilDiv = (a: number, b: number) => Number((BigInt(a) + BigInt(b) - 1n) / BigInt(b));
const safe = (n: number) => { if (!Number.isSafeInteger(n)) throw overflow; return n; };

type Project = Omit<QuoteOk, "ok" | "lines" | "orderFixed" | "orderCost" | "unitCostAtQuantity" | "spareCost" | "channelsWithSpares" | "channels" | "comparison" | "batchTable">;
/** The project's engine input (one run's worth), kept so every quantity row can price whole runs exactly. */
type Built = { project: Project; engine: EngineInput };

function buildProject(i: QuoteInput, materials: EngineInput["materials"]): Built {
  const included = i.plates.filter((p) => p.include);
  const printSeconds = included.reduce((s, p) => s + p.seconds * p.copies, 0);
  const copies = included.reduce((s, p) => s + p.copies, 0);
  const unitsPerSet = i.unitsPerSet ?? 1;
  const runs = Math.ceil(i.quantity / unitsPerSet);
  // quantity 1 then batchCostCents set here, so a huge quantity is an overflow problem, not an engine error.
  const engine: EngineInput = { ...engineCosts(i), materials, printSeconds, unitsPerPrint: unitsPerSet, extras: engineExtras(i.extras, copies), quantity: 1 };
  const one = computeCost(engine);
  const project = { ...one, batchCostCents: safe(one.unitCostCents * i.quantity) };
  return { engine, project: { materials, printSeconds, runs, piecesPrinted: runs * unitsPerSet, sparePieces: runs * unitsPerSet - i.quantity, project, plates: i.plates.map((p) => plateRow(i, p)), unitCost: project.unitCostCents, runCost: computeRunsCost(engine, 1).totalCents } };
}

/** Cost and every channel's pricing at quantity q (q > 0). */
function atQuantity(i: QuoteInput, { project: p, engine }: Built, q: number) {
  const qi = { ...i, quantity: q };
  const runs = Math.ceil(q / (i.unitsPerSet ?? 1)), pieces = runs * (i.unitsPerSet ?? 1);
  const order = orderLines(qi);
  const orderFixed = order.reduce((s, l) => s + l.perOrder, 0);
  const exact = (i.calc ?? LEGACY_CALC) >= EXACT_COST_CALC ? computeRunsCost(engine, runs) : null;
  const orderCost = safe((exact ? exact.totalCents : safe(p.unitCost * pieces)) + orderFixed);
  // calc 4: one piece's share of the runs plus its share of the order-level costs; the spares are their own cost, their exact
  // share of the runs (rounded up), never what is left after the per-piece ceilings (those can round it away)
  const piece = exact && isPiece(i) ? { prod: ceilDiv(exact.totalCents, pieces), fixed: ceilDiv(orderFixed, q) } : null;
  const unitCostAtQuantity = piece ? piece.prod + piece.fixed : ceilDiv(orderCost, q);
  const spareCost = piece && exact ? ceilDiv(safe(exact.totalCents * (pieces - q)), pieces) : 0;
  // with the spares charged to the pieces sold: never below the plain cost, and pieces × it covers the whole order
  const withSparesCost = unitCostAtQuantity + ceilDiv(spareCost, q);
  const ctx = {
    quantity: q, unitCostAtQuantity, orderCost, orderPrintSeconds: p.printSeconds * runs, targetMarginBp: i.targetMarginBp,
    ...((i.calc ?? LEGACY_CALC) >= MARKUP_CALC ? { targetMarkupBp: markupTarget(i) } : {}),
    legacyMinimum: (i.calc ?? LEGACY_CALC) < PRECISE_CALC,
    legacyRecovery: (i.calc ?? LEGACY_CALC) < TIER_RECOVERY_CALC,
    discountTiers: i.discountTiers, pretty: i.pretty, minOrderMinor: i.minOrderMinor,
    customerShippingMinor: i.shipping.mode === "customer" ? i.shipping.minor : 0,
  };
  // v1: engine lines rounded per piece, then × pieces (each perOrder within 0.5 × pieces of exact).
  // v2: lines rounded once on the whole order, so they add up to the production cost in orderCost.
  const engineLines: QuoteLine[] = (exact ? exact.lines.map((l) => ({ ...l, perOrder: l.cents, perPiece: mulDivRound(l.cents, 1, q) })) : p.project.lines.map((l) => ({ ...l, perOrder: safe(l.cents * pieces), perPiece: mulDivRound(l.cents, pieces, q) })))
    .map(({ id, perPiece, perOrder, detail }) => ({ id, perPiece, perOrder, ...(detail ? { detail: detail.map((d) => ({ key: d.key, minor: d.cents })) } : {}) }));
  const lines = piece ? [...perPieceShares(engineLines, pieces, piece.prod), ...perPieceShares(order, q, piece.fixed)] : perPieceShares([...engineLines, ...order], q, unitCostAtQuantity);
  const channelsWithSpares = piece && pieces > q ? i.channels.map((c) => priceChannel(c, { ...ctx, unitCostAtQuantity: withSparesCost })) : [];
  return { lines, orderFixed, orderCost, unitCostAtQuantity, spareCost, channelsWithSpares, channels: i.channels.map((c) => priceChannel(c, ctx)) };
}

/**
 * Each line's share of one piece, so the shares add up to `unitCost` to the minor unit. A line rounded on its own can
 * leave the column a few minor units off its total (three lines of 100 over 3 pieces: 33 + 33 + 33 against a cost of 100).
 * Largest remainder: every line gets floor(perOrder / q), and the minor units still owed go one each to the lines with the
 * largest remainders (the earlier line on a tie). The lines' perOrder add up to the order cost and unitCost is its ceiling
 * over q, so there are never more units owed than lines with a remainder.
 */
export function perPieceShares(lines: QuoteLine[], q: number, unitCost: number): QuoteLine[] {
  const n = BigInt(q);
  const parts = lines.map((l, k) => ({ k, floor: Number(BigInt(l.perOrder) / n), rest: Number(BigInt(l.perOrder) % n) }));
  const owed = unitCost - parts.reduce((s, p) => s + p.floor, 0);
  const up = new Set(parts.filter((p) => p.rest > 0).sort((a, b) => b.rest - a.rest || a.k - b.k).slice(0, Math.max(0, owed)).map((p) => p.k));
  return lines.map((l, k) => ({ ...l, perPiece: parts[k]!.floor + (up.has(k) ? 1 : 0) }));
}

export function computeQuote(i: QuoteInput): QuoteResult {
  const shapeErrors = shapeProblems(i);
  if (shapeErrors.length) return { ok: false, problems: shapeErrors };
  const shape = [...numberProblems(i, ""), ...ruleProblems(i)];
  const merged = mergeMaterials(i.plates);
  const problems = [...shape, ...merged.problems];
  if (problems.length) return { ok: false, problems };
  try {
    const built = buildProject(i, merged.materials);
    const p = built.project;
    const now = atQuantity(i, built, i.quantity);
    const comparison = now.channels.filter((c): c is ChannelOk => c.ok).sort((a, b) => b.orderProfit - a.orderProfit);
    const qs = [...new Set([...i.discountTiers.map((t) => t.minQty), i.quantity])].sort((a, b) => a - b);
    const batchTable = qs.map((q) => {
      const r = q === i.quantity ? now : atQuantity(i, built, q);
      return { quantity: q, unitCostAtQuantity: r.unitCostAtQuantity, channels: r.channels };
    });
    return { ok: true, ...p, ...now, comparison, batchTable };
  } catch (e) {
    if (e === overflow) return { ok: false, problems: [{ code: "overflow", path: "quantity" }] };
    if (e instanceof RangeError) return { ok: false, problems: [{ code: "engine_range", path: "costs" }] };
    throw e;
  }
}
