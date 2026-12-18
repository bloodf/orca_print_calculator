// Manual entries: a part already printed, or a custom quote, priced from a typed filament weight and print time instead of a
// sliced file. An entry is a plate like any other, with one unnamed filament slot (none at 0 g), so the same engine prices it:
// energy, wear, labor, failure, extras, fees and margin all apply. Live entries sit in store.plates beside the sliced ones and
// stay when a new slice replaces those; on an open saved quote they are edited in its snapshot (the quote becomes edited).
import { reactive } from "vue";
import { shiftPlateControls } from "./defaults";
import type { Draft, HostPlate, PlateSnapshot } from "./types";

export type ManualEntry = { name: string; grams: number; seconds: number; material: string; priceMinor: number | null };

export const MAX_GRAMS = 1_000_000; // 1 t: far above any print, below the engine's integer range
export const MAX_HOURS = 9999;
export const MAX_NAME = 120;

/** The dialog: closed, adding (index null) or editing the plate at `index`. */
export const manualDialog = reactive({ open: false, index: null as number | null });
export const openManualEntry = (index: number | null = null): void => { manualDialog.index = index; manualDialog.open = true; }; // index first: opening reads it
export const closeManualEntry = (): void => { Object.assign(manualDialog, { open: false, index: null }); };

export const isManual = (p: HostPlate | PlateSnapshot): boolean => ("slicedAt" in p ? p.source === "manual" : p.manual === true);

/** An i18n key saying what is wrong with the entry, or null. A weight or a time is needed; both may be given. */
export function manualEntryError(e: ManualEntry): string | null {
  const ok = (v: number, max: number) => Number.isFinite(v) && v >= 0 && v <= max;
  if (!ok(e.grams, MAX_GRAMS) || !ok(e.seconds, MAX_HOURS * 3600 + 59 * 60) || !Number.isInteger(e.seconds)) return "manual.invalid";
  if (e.priceMinor !== null && !(Number.isSafeInteger(e.priceMinor) && e.priceMinor > 0)) return "manual.invalid";
  if (e.grams === 0 && e.seconds === 0) return "manual.needSome";
  return null;
}

const nextIndex = (plates: readonly { index: number }[]): number => plates.reduce((m, p) => Math.max(m, p.index + 1), 0);
const clean = (s: string): string => s.trim().slice(0, MAX_NAME);

/** A live plate from an entry. A spool picked or a colour already on the slot stays when the entry is edited. */
export function manualPlate(index: number, e: ManualEntry, currency: string, prev?: HostPlate): HostPlate {
  const was = prev?.slots[0];
  return {
    index, name: clean(e.name) || null, seconds: e.seconds, stale: false, thumb: null, consumption: e.grams > 0 ? "known" : "zero",
    slicedAt: null, source: "manual", fileName: null,
    slots: e.grams > 0 ? [{
      n: 1, preset: "", grams: e.grams, color: was?.color ?? null, costPerKg: null, notes: "", material: clean(e.material) || null,
      ...(e.priceMinor ? { manual: { minor: e.priceMinor, currency } } : {}), ...(was?.pick ? { pick: was.pick } : {}),
    }] : [],
  };
}

const snapshotPrice = (s: PlateSnapshot["slots"][number] | undefined): number | null =>
  s && s.priceKnown !== false && s.pricePerKgMinor > 0 ? s.pricePerKgMinor : null;

/** An entry as a saved quote's plate. An unchanged price keeps how it was priced (a Spoolman spool, its exact rate). */
export function manualSnapshot(index: number, e: ManualEntry, prev?: PlateSnapshot): PlateSnapshot {
  const was = prev?.slots[0];
  const keep = !!was && e.priceMinor !== null && snapshotPrice(was) === e.priceMinor;
  const price = keep ? { key: was.key, pricePerKgMinor: was.pricePerKgMinor, ...(was.rate ? { rate: was.rate } : {}), source: was.source, priceSource: was.priceSource,
    filamentId: was.filamentId, spoolId: was.spoolId, spoolPinned: was.spoolPinned }
    : { key: `local:${index}:0`, pricePerKgMinor: e.priceMinor ?? 0, source: e.priceMinor ? "manual" as const : "none" as const, priceSource: e.priceMinor ? "manual" as const : undefined };
  return {
    index, name: clean(e.name) || null, seconds: e.seconds, secondsKnown: true, consumption: e.grams > 0 ? "known" : "zero", manual: true,
    slots: e.grams > 0 ? [{
      n: 1, label: "", gramsMg: Math.round(e.grams * 1000), color: was?.color ?? null, material: clean(e.material) || null,
      gramsKnown: true, priceKnown: e.priceMinor !== null, ...JSON.parse(JSON.stringify(price)) as typeof price,
    }] : [],
  };
}

/** What the dialog shows for an existing entry. `currency`: a live typed price counts only in the currency it was typed in. */
export function entryOf(p: HostPlate | PlateSnapshot, currency: string): ManualEntry {
  if ("slicedAt" in p) {
    const s = p.slots[0];
    return { name: p.name ?? "", grams: s?.grams ?? 0, seconds: p.seconds ?? 0, material: s?.material ?? "", priceMinor: s?.manual?.currency === currency ? s.manual.minor : null };
  }
  const s = p.slots[0];
  return { name: p.name ?? "", grams: s ? s.gramsMg / 1000 : 0, seconds: p.seconds, material: s?.material ?? "", priceMinor: snapshotPrice(s) };
}

/** A local slot key names its plate: an entry that moves to another index takes a key of its own. */
const moved = (p: PlateSnapshot, index: number): PlateSnapshot =>
  ({ ...p, index, slots: p.slots.map((s) => (s.key.startsWith("local:") ? { ...s, key: `local:${index}:${s.key.split(":")[2] ?? "0"}` } : s)) });

/** Add (index null) or replace an entry; returns its index. A saved quote that is open is edited in its snapshot. */
export function putManual(store: { plates: HostPlate[]; draft: Draft }, e: ManualEntry, index: number | null, currency: string): number {
  const frozen = store.draft.frozenPlates;
  if (frozen) {
    const i = index ?? nextIndex(frozen);
    const prev = frozen.find((p) => p.index === i);
    const snap = manualSnapshot(i, e, prev);
    store.draft = { ...store.draft, frozenPlates: prev ? frozen.map((p) => (p.index === i ? snap : p)) : [...frozen, snap] };
    return i;
  }
  const i = index ?? nextIndex(store.plates);
  const prev = store.plates.find((p) => p.index === i);
  const plate = manualPlate(i, e, currency, prev);
  store.plates = prev ? store.plates.map((p) => (p.index === i ? plate : p)) : [...store.plates, plate];
  return i;
}

/** Remove an entry. Later plates close the gap only when all of them are entries too (sliced plates keep their numbers). */
export function dropManual(store: { plates: HostPlate[]; draft: Draft }, index: number): void {
  const frozen = store.draft.frozenPlates;
  const list: readonly (HostPlate | PlateSnapshot)[] = frozen ?? store.plates;
  const target = list.find((p) => p.index === index);
  if (!target || !isManual(target)) return;
  const later = list.filter((p) => p.index > index);
  const shift = later.every(isManual);
  const at = (p: { index: number }) => (shift && p.index > index ? p.index - 1 : p.index);
  const controls = shift ? shiftPlateControls(store.draft.plates, index) : Object.fromEntries(Object.entries(store.draft.plates).filter(([k]) => Number(k) !== index));
  if (frozen) {
    store.draft = { ...store.draft, plates: controls, frozenPlates: frozen.filter((p) => p.index !== index).map((p) => (at(p) === p.index ? p : moved(p, at(p)))) };
    return;
  }
  store.plates = store.plates.filter((p) => p.index !== index).map((p) => (at(p) === p.index ? p : { ...p, index: at(p) }));
  store.draft = { ...store.draft, plates: controls };
}

/**
 * New sliced or imported plates replace the sliced ones; the entries stay, numbered after them, with their include and copies.
 * `controls` are the draft's, already shifted for a plate the host deleted at `deleted`.
 */
export function keepManual(next: readonly HostPlate[], cur: readonly HostPlate[], controls: Draft["plates"], deleted?: number): { plates: HostPlate[]; controls: Draft["plates"] } {
  const host = next.filter((p) => p.source !== "manual");
  const entries = cur.filter((p) => p.source === "manual");
  if (!entries.length) return { plates: host.length === next.length ? next as HostPlate[] : host, controls };
  const base = nextIndex(host);
  const was = (p: HostPlate) => (deleted !== undefined && p.index > deleted ? p.index - 1 : p.index);
  const old = new Set(entries.map(was));
  const out: Draft["plates"] = Object.fromEntries(Object.entries(controls).filter(([k]) => !old.has(Number(k))));
  entries.forEach((p, k) => { const c = controls[was(p)]; if (c) out[base + k] = c; });
  return { plates: [...host, ...entries.map((p, k) => ({ ...p, index: base + k }))], controls: out };
}
