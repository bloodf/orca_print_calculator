// Pure host + settings + draft -> engine input -> result mapping (docs/ux.md §5.1). No Vue, no store: unit-tested directly.
import { toChannelInput, type ChannelDef } from "../engine/channels";
import { currencyDigits, kwhE4 } from "../engine/money";
import { materialRate, minorPerKg } from "../engine/costs";
import { decimalString } from "../format";
import { inventoryRate, matchSlot, type SpoolmanFilament } from "../engine/match";
import { resolveWatts, type ResolvedWatts } from "../engine/printerMatch";
import { CALC_VERSION, type ChannelQuote, type QuoteChannel, type QuoteInput, type QuotePlate, type QuoteResult, type QuoteSlot } from "../engine/quote";
import { draftEstimate } from "./validate";
import { snapshotGaps } from "./completeness";
import { marginOf, markupTarget, presetFor } from "./markup";
import { inventoryServer, sameServer } from "./server";
import type { Defaults, Draft, HostInfo, HostPlate, HostSlot, NotCounted, PlateSnapshot, Settings, SlotMatchView, SlotSpool, SpoolerInfo, SpoolmanSpoolRow } from "./types";

export type DeriveInput = {
  settings: Settings; draft: Draft; plates: readonly HostPlate[]; host: HostInfo;
  spoolman: { filaments: readonly SpoolmanFilament[]; spools: readonly SpoolmanSpoolRow[] };
  inventoryReady?: boolean;
  spooler: SpoolerInfo; currency: string;
};
export type Derived = {
  digits: number; defaults: Defaults; selectedChannelId: string;
  slotMatches: Record<number, SlotMatchView[]>;
  snapshots: PlateSnapshot[];
  printer: ResolvedWatts & { model: string | null };
  quoteInput: QuoteInput; result: QuoteResult; selected: ChannelQuote | null;
  notCounted: NotCounted[]; skippedChannels: ChannelDef[];
  fieldErrors: Record<string, string>;
};

export const safeDigits = (currency: string): number => {
  try { return currencyDigits(currency); } catch { return 2; }
};
/** The cost defaults a saved quote was priced with, read back from its frozen engine input (exact for every Defaults key). */
export function defaultsFromInput(input: QuoteInput, digits: number): Defaults {
  const c = input.costs;
  const e4 = c.kwhE4 === 0 ? null : decimalString(c.kwhE4, digits + 2).replace(/\.?0+$/, "");
  const ship = input.shipping.mode === "customer" && input.shipping.minor === 0 ? { mode: "none" as const, minor: 0 } : input.shipping;
  return {
    energyPerKwh: e4, failureBp: c.failure.bp, failureMode: c.failure.mode, failureIncludesMachine: c.failure.includesMachine,
    depreciationEnabled: c.depreciationEnabled, maintenancePerHourMinor: c.maintenancePerHourCents, fixedPerPrintHourMinor: c.fixedCostPerPrintHourCents,
    laborPerHourMinor: c.labor.perHourCents === 0 ? null : c.labor.perHourCents, laborMinutes: c.labor.minutes, setupMinutes: input.setup.minutes,
    targetMarginBp: input.targetMarginBp, pretty: input.pretty, minOrderMinor: input.minOrderMinor,
    ...(input.targetMarkupBp === undefined ? {} : { targetMarkupBp: input.targetMarkupBp }),
    shipping: ship, discountTiers: input.discountTiers.map((t) => ({ ...t })),
  };
}
/** Keys of `value` that differ from `base` (what a draft stores as overrides). */
export function defaultsDiff(value: Defaults, base: Defaults): Draft["overrides"] {
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(value) as (keyof Defaults)[]) if (JSON.stringify(value[k]) !== JSON.stringify(base[k])) o[k] = value[k];
  if (base.targetMarkupBp !== undefined && value.targetMarkupBp === undefined) o.targetMarkupBp = markupTarget(value);
  return o as Draft["overrides"];
}
/** Draft overrides win over the defaults (§7.2). */
export const effectiveDefaults = (d: Defaults, overrides: Draft["overrides"]): Defaults => ({ ...d, ...overrides });

export function slotKey(source: SlotMatchView["source"], filamentId: number | null, spoolId: number | null, preset: string, pricePerKg: number | null = null): string {
  if (source === "manual") return `manual:${preset}`;
  // each plate carries the preset price it was sliced with: plates sliced before and after a price change are two lines, not a conflict
  if (source === "preset") return pricePerKg === null ? `preset:${preset}` : `preset:${preset}@${pricePerKg}`;
  if (source === "none" || filamentId === null) return `none:${preset}`;
  return `sm:${filamentId}:${spoolId ?? 0}`;
}

/** Where a slot's spool pick is kept: per printer preset and slot number (several slots often share one filament preset). */
export const slotSpoolKey = (printerPreset: string | null | undefined, n: number): string | null => (printerPreset ? `${printerPreset}#${n}` : null);

/** On the Orca preset price with no pick behind it: what the hint and the Pick spool shortcut are for. */
export const isFallback = (m: Pick<SlotMatchView, "priceSource" | "source">): boolean => m.priceSource === "preset" && m.source !== "assigned" && m.source !== "override";

/** The slot's pick, unless it was made for another filament preset (the slot was reloaded with something else). No printer preset, no picks. */
export function slotSpoolFor(slotSpools: Readonly<Record<string, SlotSpool>> | undefined, key: string | null, preset: string): SlotSpool | undefined {
  const p = key !== null && slotSpools && Object.prototype.hasOwnProperty.call(slotSpools, key) ? slotSpools[key] : undefined;
  return p && (p.preset === undefined || p.preset === preset) ? p : undefined;
}
/** Picks whose spool (or filament) Spoolman deleted; an archived spool's pick is kept (unarchiving brings it back). Only call with loaded Spoolman data. */
export function pruneSlotSpools(
  slotSpools: Readonly<Record<string, SlotSpool>>,
  data: { filaments: readonly { id: number }[]; spools: readonly { id: number; archived: boolean }[] },
): Record<string, SlotSpool> {
  const picks = Object.entries(slotSpools);
  if (!picks.length || (!data.filaments.length && !data.spools.length)) return { ...slotSpools }; // an empty answer (a fresh or restoring server) is no proof
  const ok = (p: SlotSpool) => (p.spoolId === undefined ? data.filaments.some((f) => f.id === p.filamentId) : data.spools.some((s) => s.id === p.spoolId));
  return Object.fromEntries(picks.filter(([, p]) => ok(p)));
}

export function manualOf(slot: HostSlot, settings: Settings, currency: string): number | undefined {
  if (!slot.preset.trim()) return slot.manual?.currency === currency ? slot.manual.minor : undefined;
  return Object.prototype.hasOwnProperty.call(settings.manualPrices, slot.preset) ? settings.manualPrices[slot.preset] : undefined;
}

export function pickOf(slot: HostSlot, settings: Settings, host: HostInfo): SlotSpool | undefined {
  return slot.preset.trim() ? slotSpoolFor(settings.slotSpools, slotSpoolKey(host.printerPreset, slot.n), slot.preset)
    : sameServer(slot.pick?.server, settings.spoolman.url) ? slot.pick : undefined;
}

function viewOf(plateIndex: number, slot: HostSlot, i: DeriveInput, row: number, digits: number): SlotMatchView {
  // Spooler's preset links name ids on its own Spoolman: on another server they would point at unrelated filaments.
  const spooler = sameServer(i.spooler?.url, i.settings.spoolman.url) ? i.spooler : null;
  const assigned = pickOf(slot, i.settings, i.host);
  const m = matchSlot(
    { n: slot.n, preset: slot.preset, costPerKg: slot.costPerKg, notes: slot.notes, material: slot.material, color: slot.color },
    {
      filaments: i.spoolman.filaments, spools: i.spoolman.spools, overrides: i.settings.slotOverrides,
      spoolerPresetToFilament: spooler?.presetToFilament ?? {}, spoolerPresetToSpool: spooler?.presetToSpool ?? {},
      assigned,
    },
  );
  const manual = manualOf(slot, i.settings, i.currency);
  // Spoolman's own price wins; a match that found no Spoolman price is priced like an unmatched slot (typed, then preset).
  const fromSpoolman = m.priceSource === "spool" || m.priceSource === "filament";
  if (!fromSpoolman && typeof manual === "number" && manual > 0) {
    const pricePerKg = manual / 10 ** digits;
    const key = slot.preset.trim() ? slotKey("manual", null, null, slot.preset) : `local:${plateIndex}:${row}`;
    return { plateIndex, slot, key, source: "manual", filamentId: m.filamentId, spoolId: m.spoolId, pricePerKg, priceSource: "manual", spoolPinned: m.spoolPinned };
  }
  // The engine merges slots by key and needs one price per key: a preset-priced match is keyed by its preset, not the filament.
  const keySource = fromSpoolman ? m.source : m.priceSource === "preset" ? "preset" : "none";
  const f = fromSpoolman && i.spoolman.filaments.find((x) => x.id === m.filamentId);
  const spool = m.priceSource === "spool" ? i.spoolman.spools.find((x) => x.id === m.spoolId) : undefined;
  const rate = f ? inventoryRate(f, spool, digits) : materialRate(m.pricePerKg, 1000, digits);
  return { plateIndex, slot, key: slotKey(keySource, m.filamentId, m.spoolId, slot.preset, m.pricePerKg), source: m.source, filamentId: m.filamentId, spoolId: m.spoolId,
    pricePerKg: rate ? minorPerKg(rate) / 10 ** digits : null, rate: rate ?? undefined, priceSource: m.priceSource, spoolPinned: m.spoolPinned,
    ...(assigned && m.source !== "assigned" && i.spoolman.filaments.length
      ? { pickGone: assigned.spoolId === undefined ? { kind: "filament" as const, id: assigned.filamentId } : { kind: "spool" as const, id: assigned.spoolId } } : {}) };
}

const toQuoteSlot = (v: SlotMatchView, digits: number): QuoteSlot => ({
  n: v.slot.n, label: v.slot.preset, key: v.key,
  gramsMg: v.slot.grams === null ? 0 : Math.round(v.slot.grams * 1000),
  pricePerKgMinor: v.rate ? minorPerKg(v.rate) : v.pricePerKg === null ? 0 : Math.round(v.pricePerKg * 10 ** digits),
  // A reduced denominator dividing 1 kg needs no extra snapshot data: the integer price/kg is already exact.
  ...(v.rate && 1_000_000 % v.rate.mg !== 0 ? { rate: v.rate } : {}),
});

/** Stock is live, even when price is frozen. A spool id alone does not say whether stock was pinned. */
function verifiedStock(s: Pick<PlateSnapshot["slots"][number], "filamentId" | "spoolId" | "spoolPinned">, i: DeriveInput): boolean {
  if (s.spoolPinned === undefined || !i.spoolman.filaments.some((f) => f.id === s.filamentId)) return false;
  const stock = i.spoolman.spools.filter((r) => !r.archived && r.filamentId === s.filamentId && (!s.spoolPinned || r.id === s.spoolId));
  return stock.length > 0 && stock.every((r) => Number.isFinite(r.remainingWeight));
}

/** Frozen plates (saved quote): the snapshot already holds engine slots; make render views from them. */
function frozenViews(p: PlateSnapshot, digits: number, i: DeriveInput, server: string | undefined): SlotMatchView[] {
  const gaps = snapshotGaps(p);
  const connected = i.inventoryReady !== false && !!server && p.server === server;
  const unknown = (kind: "grams" | "price", n: number) => gaps.some((g) => g.kind === kind && "slot" in g && g.slot === n);
  return p.slots.map((s) => ({
    plateIndex: p.index,
    // an unknown weight or price stays null (never 0 g / free) so reopening and duplicating cannot turn it into a number
    slot: { n: s.n, preset: s.label, grams: unknown("grams", s.n) ? null : s.gramsMg / 1000, color: s.color, costPerKg: null, notes: "", material: s.material ?? null },
    key: s.key, source: s.source, filamentId: s.filamentId ?? null, spoolId: s.spoolId ?? null, spoolPinned: s.spoolPinned,
    stockUnverified: s.filamentId != null && (!connected || !verifiedStock(s, i)),
    pricePerKg: unknown("price", s.n) ? null : s.pricePerKgMinor / 10 ** digits, rate: s.rate,
    priceSource: s.priceSource ?? (s.source === "manual" || s.source === "preset" ? s.source : null),
  }));
}

function channelsFor(i: DeriveInput, selectedId: string): { list: QuoteChannel[]; skipped: ChannelDef[] } {
  const wanted = new Set([...i.settings.comparedChannelIds, selectedId]);
  const list: QuoteChannel[] = [];
  const skipped: ChannelDef[] = [];
  for (const def of i.settings.channels.filter((c) => wanted.has(c.id))) {
    const r = toChannelInput(def);
    if (r.ok) list.push({ ...r.input, id: def.id, name: def.name });
    else skipped.push(def);
  }
  return { list, skipped };
}

const shippingOf = (s: Defaults["shipping"]): QuoteInput["shipping"] => (s.mode === "absorbed" ? { mode: "absorbed", minor: s.minor } : { mode: "customer", minor: s.mode === "none" ? 0 : s.minor });

/**
 * A printer price or lifetime the user cleared. null in a profile means "never set" (the starting value for the currency
 * applies; older files and a profile made by editing the watts hold null), so a cleared field is saved as 0, which prices
 * no wear either way (CALC-008).
 */
export const CLEARED = 0;
/** The value a printer price or lifetime field shows: empty when cleared, else the saved one, else the starting value. */
export const shownMachine = (saved: number | null | undefined, start: number | null | undefined): number | null =>
  saved === CLEARED ? null : saved ?? start ?? null;
/** What a printer price or lifetime field saves: a cleared field is CLEARED, never null (that would bring the starting value back). */
export const savedMachine = (v: number | null): number => v ?? CLEARED;

/** Printer price and lifetime: the saved profile, else the built-in value for the currency, else not set (also when cleared). */
export function machineOf(i: Pick<DeriveInput, "host" | "settings" | "currency">): { acquisitionMinor: number | null; lifetimeHours: number | null } {
  const profile = i.host.printerModel ? i.settings.printers[i.host.printerModel] : undefined;
  const preset = profile || i.host.printerModel ? presetFor(i.currency) : null; // no printer, no fields to edit it: nothing hidden is charged
  return { acquisitionMinor: shownMachine(profile?.acquisitionMinor, preset?.printerMinor), lifetimeHours: shownMachine(profile?.lifetimeHours, preset?.lifetimeHours) };
}

function costsOf(i: DeriveInput, d: Defaults, digits: number, watts: number): QuoteInput["costs"] {
  const m = machineOf(i);
  return {
    machine: { wattsW10: Math.round(watts * 10), acquisitionCents: m.acquisitionMinor ?? 0, lifetimeHours: Math.round(m.lifetimeHours ?? 0) },
    kwhE4: (d.energyPerKwh === null ? null : kwhE4(d.energyPerKwh, digits)) ?? 0,
    failure: { bp: d.failureBp, mode: d.failureMode, includesMachine: d.failureIncludesMachine },
    depreciationEnabled: d.depreciationEnabled,
    maintenancePerHourCents: d.maintenancePerHourMinor,
    labor: { perHourCents: d.laborPerHourMinor ?? 0, minutes: d.laborMinutes },
    fixedCostPerPrintHourCents: d.fixedPerPrintHourMinor,
  };
}

function notCountedOf(i: DeriveInput, d: Defaults, snapshots: readonly PlateSnapshot[], fi: QuoteInput | null): NotCounted[] {
  const out: NotCounted[] = [];
  // A saved quote cannot tell "not set" from an explicit 0, so it raises no energy or labor flag; its wear flag reads its own frozen printer.
  if (!fi && d.energyPerKwh === null) out.push({ kind: "energy" });
  if (!fi && d.laborPerHourMinor === null) out.push({ kind: "labor" });
  const p = machineOf(i);
  const hasWear = fi ? !!fi.costs.machine.acquisitionCents && !!fi.costs.machine.lifetimeHours : !!p.acquisitionMinor && !!p.lifetimeHours;
  if (d.depreciationEnabled && !hasWear) out.push({ kind: "wear" });
  for (const sp of snapshots) {
    if (!(i.draft.plates[sp.index]?.include ?? true)) continue;
    for (const g of snapshotGaps(sp)) { // an unpriced slot is its own flag (slotsWithoutPrice)
      if (g.kind === "grams") out.push({ kind: "grams", plate: g.plate, slot: g.slot });
      else if (g.kind === "time" || g.kind === "consumption") out.push({ kind: g.kind, plate: g.plate });
    }
  }
  return out;
}

export function deriveQuote(i: DeriveInput): Derived {
  const digits = safeDigits(i.currency);
  const fi = i.draft.frozenInput ?? null; // a saved quote is open: its own numbers, not today's settings
  const defaults = effectiveDefaults(i.draft.frozenDefaults ?? i.settings.defaults, i.draft.overrides);
  const frozen = i.draft.frozenPlates;
  const server = inventoryServer(i.settings.spoolman.url);
  const slotMatches: Record<number, SlotMatchView[]> = {};
  const qPlates: QuotePlate[] = [];
  const snapshots: PlateSnapshot[] = [];
  const ctl = (idx: number) => i.draft.plates[idx] ?? { include: true, copies: 1 };

  if (frozen) {
    for (const p of frozen) {
      slotMatches[p.index] = frozenViews(p, digits, i, server);
      qPlates.push({ index: p.index, name: p.name ?? undefined, seconds: p.seconds, include: ctl(p.index).include, copies: ctl(p.index).copies,
        slots: p.slots.map(({ n, label, key, gramsMg, pricePerKgMinor, rate }) => ({ n, label, key, gramsMg, pricePerKgMinor, ...(rate ? { rate } : {}) })) }); // same key order as toQuoteSlot
      snapshots.push(p);
    }
  } else {
    for (const p of i.plates) {
      const views = p.slots.map((s, row) => {
        const v = viewOf(p.index, s, i, row, digits);
        return v.filamentId !== null && (i.inventoryReady === false || !verifiedStock(v, i)) ? { ...v, stockUnverified: true } : v;
      });
      slotMatches[p.index] = views;
      const slots = views.map((v) => toQuoteSlot(v, digits));
      const seconds = p.seconds ?? 0;
      qPlates.push({ index: p.index, name: p.name ?? undefined, seconds, include: ctl(p.index).include, copies: ctl(p.index).copies, slots });
      snapshots.push({
        index: p.index, name: p.name, seconds, secondsKnown: p.seconds !== null, consumption: p.consumption ?? (p.slots.length ? "known" : "missing"),
        ...(p.source === "manual" ? { manual: true } : {}),
        ...(server && views.some((v) => v.filamentId !== null) ? { server } : {}),
        slots: slots.map((s, k) => {
          const v = views[k]!;
          return { ...s, color: v.slot.color, material: v.slot.material, source: v.source, priceSource: v.priceSource,
            filamentId: v.filamentId, spoolId: v.spoolId, spoolPinned: v.spoolPinned,
            gramsKnown: v.slot.grams !== null, priceKnown: v.pricePerKg !== null };
        }),
      });
    }
  }

  const have = fi ? fi.channels : i.settings.channels;
  const known = (id: string) => have.some((c) => c.id === id);
  const selectedChannelId = known(i.draft.channelId) ? i.draft.channelId : !fi && known(i.settings.defaultChannelId) ? i.settings.defaultChannelId : (have[0]?.id ?? "");
  const { list, skipped } = fi ? { list: fi.channels, skipped: [] as ChannelDef[] } : channelsFor(i, selectedChannelId);
  const saved = Object.fromEntries(Object.entries(i.settings.printers).flatMap(([k, v]) => (v.watts ? [[k, { watts: v.watts }]] : [])));
  const printer = { ...resolveWatts(i.host.printerModel ?? "", i.host.printerVendor ?? undefined, saved), model: i.host.printerModel };
  const labor = setupRate(defaults);

  const quoteInput: QuoteInput = {
    ...calculationOf(i.draft),
    plates: qPlates, unitsPerSet: i.draft.unitsPerSet, quantity: i.draft.quantity,
    costs: fi ? { ...costsOf(i, defaults, digits, printer.watts), machine: fi.costs.machine } : costsOf(i, defaults, digits, printer.watts),
    setup: { ratePerHourMinor: labor, minutes: defaults.setupMinutes },
    extras: i.draft.extras, shipping: shippingOf(defaults.shipping),
    channels: list, targetMarginBp: defaults.targetMarkupBp === undefined ? defaults.targetMarginBp : marginOf(defaults.targetMarkupBp),
    ...(defaults.targetMarkupBp === undefined ? {} : { targetMarkupBp: defaults.targetMarkupBp }),
    discountTiers: i.draft.discountTiers,
    pretty: defaults.pretty, minOrderMinor: defaults.minOrderMinor,
  };
  const result = run(quoteInput);
  return {
    digits, defaults, selectedChannelId, slotMatches, snapshots, printer, quoteInput, result,
    selected: result.ok ? (result.channels.find((c) => c.id === selectedChannelId) ?? null) : null,
    notCounted: notCountedOf(i, defaults, snapshots, fi), skippedChannels: skipped,
    fieldErrors: result.ok ? {} : Object.fromEntries(result.problems.map((p) => [p.path, p.code])),
  };
}

/** Only new drafts default to today's calculation. An unstamped saved input stays unstamped (version 1). */
export function calculationOf(draft: Draft): Pick<QuoteInput, "calc"> {
  const input = draft.frozenInput ?? draft.calculation;
  if (!input) return { calc: CALC_VERSION };
  return input.calc === undefined ? {} : { calc: input.calc };
}

/** What the panels see when deriving the quote itself threw (a corrupted value somewhere): an error state, never a blank price. */
export function failedDerive(currency: string, draft: Draft, defaults: Defaults): Derived {
  const quoteInput = { plates: [], quantity: draft.quantity, costs: {}, setup: { ratePerHourMinor: 0, minutes: 0 }, extras: [], shipping: { mode: "customer", minor: 0 }, channels: [], targetMarginBp: 0, discountTiers: [], pretty: "none", minOrderMinor: 0 } as unknown as QuoteInput;
  return {
    digits: safeDigits(currency), defaults, selectedChannelId: "", slotMatches: {}, snapshots: [], printer: { watts: 0, source: "default", match: null, model: null } as unknown as Derived["printer"],
    quoteInput, result: { ok: false, problems: [{ code: "invalid_option", path: "settings" }] }, selected: null, notCounted: [], skippedChannels: [], fieldErrors: { settings: "invalid_option" },
  };
}

const setupRate = (x: Defaults): number => x.laborPerHourMinor ?? 0; // setup is charged at the labor rate

function run(input: QuoteInput): QuoteResult {
  try {
    return draftEstimate(input);
  } catch {
    return { ok: false, problems: [{ code: "engine_range", path: "" }] };
  }
}
