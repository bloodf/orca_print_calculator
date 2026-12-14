// Helpers shared by the cost sections and the header chips (docs/ux.md §5.3, §7.2). No store fields of their own.
import { computed, nextTick, type ComputedRef } from "vue";
import { decimalString } from "../../format";
import { t } from "../../i18n";
import { kwhE4 } from "../../engine/money";
import { clearOverride, derived, patchDefaults, patchDraft, patchPricing, patchSettings, result, setOverride, setSectionOpen, setView, store } from "../../state/store";
import { openSettingsTab } from "../../state/settingsTab";
import { inThisDraft } from "../../state/draftUndo";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import type { Defaults, OverridableKey, PrinterProfile } from "../../state/types";
import { money } from "../../format";
import { canApplySettings, currency, locale } from "../../state/store";
import { unknownLines, type Unknown } from "../price/unknownLines";

/** One overridable default: effective value, the saved default, set (writes an override) and reset (with Undo). */
export function useDefault<K extends OverridableKey>(key: K): {
  value: ComputedRef<Defaults[K]>; base: ComputedRef<Defaults[K]>; set: (v: Defaults[K]) => void; reset: () => void;
} {
  return {
    value: computed(() => derived.value.defaults[key]),
    base: computed(() => (store.draft.frozenDefaults ?? store.settings.defaults)[key]), // an open saved quote resets to its own value, as setOverride diffs
    set: (v) => setOverride(key, v),
    reset: () => {
      const prev = store.draft.overrides[key];
      clearOverride(key);
      showToast({ title: t("common.resetDone"), action: { label: t("common.undo"), run: inThisDraft(() => { if (prev !== undefined) setOverride(key, prev as Defaults[K]); }) } });
    },
  };
}

export const hasOverride = (keys: readonly OverridableKey[]): boolean => keys.some((k) => k in store.draft.overrides);

/** An open saved quote in another currency than today's: its amounts cannot become today's defaults or catalog as they are. */
export const foreignCurrency = computed(() => !canApplySettings.value);

/** Footer "Save as defaults": move the listed overrides into settings.defaults; Undo restores both. */
export function saveSectionDefaults(keys: readonly OverridableKey[]): void {
  const moved = Object.fromEntries(keys.filter((k) => k in store.draft.overrides).map((k) => [k, store.draft.overrides[k]]));
  if (!Object.keys(moved).length || foreignCurrency.value) return;
  const before = store.settings.defaults;
  const rest = { ...store.draft.overrides };
  const cleared = !store.draft.frozenDefaults;
  if (cleared) keys.forEach((k) => delete rest[k]); // an open saved quote keeps its own value; only today's defaults change
  patchDefaults(moved);
  patchDraft({ overrides: rest });
  // Undo puts back only what this action moved, and only where nothing changed it since: later edits to other values win.
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const undoDefaults = (): number => {
    const back = Object.entries(moved).filter(([k, v]) => same(store.settings.defaults[k as OverridableKey], v)).map(([k]) => [k, before[k as OverridableKey]]);
    if (back.length) patchSettings((s) => ({ defaults: { ...s.defaults, ...Object.fromEntries(back) } }));
    return back.length;
  };
  const gen = store.draft.gen;
  const undoOverrides = (): number => {
    if (!cleared || store.draft.gen !== gen) return 0; // another quote is open now: today's defaults go back, its values stay as they are
    const back = Object.entries(moved).filter(([k]) => !(k in store.draft.overrides));
    if (back.length) patchDraft({ overrides: { ...store.draft.overrides, ...Object.fromEntries(back) } });
    return back.length;
  };
  showToast({
    title: t("section.savedDefaults"),
    action: { label: t("common.undo"), run: () => { if (undoDefaults() + undoOverrides() === 0) showToast({ title: t("draft.undoStale") }); } },
  });
}

/** Section open state: saved in settings.ui.open, else the section's own default. */
export function useOpen(id: string, initial: () => boolean): { open: ComputedRef<boolean>; set: (o: boolean) => void } {
  return { open: computed(() => store.settings.ui.open[id] ?? initial()), set: (o) => setSectionOpen(id, o) };
}

/** Does any engine problem path start with one of the prefixes? (auto-expands the section) */
export const hasProblem = (...prefixes: string[]): boolean => Object.keys(derived.value.fieldErrors).some((p) => prefixes.some((x) => p === x || p.startsWith(`${x}.`)));

/** Printer-scoped values save to settings.printers[model] at once (debounced persist), never as overrides. */
export function patchPrinter(model: string, patch: Partial<PrinterProfile>, fromQuote = false): void {
  const save = fromQuote ? patchPricing : patchSettings;
  save((s) => ({ printers: { ...s.printers, [model]: { ...(s.printers[model] ?? { watts: null, acquisitionMinor: null, lifetimeHours: null }), ...patch } } }));
}

/** Settings anchors are buttons, never links (docs/ux.md §7.10). */
export function gotoSettings(anchor: string): void {
  openSettingsTab(anchor);
  setView("settings");
  void nextTick(() => void nextTick(() => document.getElementById(anchor)?.scrollIntoView({ block: "start" })));
}

// ---- energy price: canonical text "0.95" <-> engine units at (digits + 2) ----
/** Highest energy price, in major units per kWh: room for tariffs in currencies like COP, IDR or VND (thousands per kWh). */
export const MAX_ENERGY_MAJOR = 1_000_000;
export const maxEnergyUnits = (digits: number): number => MAX_ENERGY_MAJOR * 10 ** (digits + 2);
export const energyUnits = (text: string | null, digits: number): number | null => (text === null ? null : kwhE4(text, digits));
export function energyText(units: number | null, digits: number): string | null {
  if (units === null) return null;
  const s = decimalString(units, digits + 2);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

/** 0.10 major, at least 1 minor unit. */
export const smallStep = (digits: number): number => Math.max(1, 10 ** Math.max(0, digits - 1));

export { newKey } from "../../ids";

/** Per-piece cost of the named engine lines at the current quantity; null while the quote is not computable. */
export function perPiece(...ids: string[]): number | null {
  const r = result.value;
  return r.ok ? r.lines.filter((l) => ids.includes(l.id)).reduce((sum, l) => sum + l.perPiece, 0) : null;
}

/**
 * The amount on a Costs row: the sum of the section's engine lines per piece, as text. `null` (a dash) while the quote cannot
 * be computed, or while a line is unknown and nothing else in the section costs anything; `partial` when a known sum leaves a line out.
 */
export function sectionAmount(...ids: string[]): { amount: string | null; partial: boolean } {
  const sum = perPiece(...ids);
  if (sum === null) return { amount: null, partial: false };
  const unknown = unknownLines(derived.value) as Unknown & Record<string, unknown>;
  const gap = ids.some((id) => unknown[id] !== undefined);
  return gap && sum === 0 ? { amount: null, partial: false } : { amount: money(sum, currency.value, locale.value), partial: gap };
}
