// Shared helpers for plate chips, material rows and the spool picker (docs/ux.md §5.3 T4.3).
import { money } from "../../format";
import { minorPerKg, type MaterialRate } from "../../engine/costs";
import { t } from "../../i18n";
import { isFallback, manualOf, pickOf, slotSpoolKey } from "../../state/derive";
import { digits, currency, locale, patchSettings, spoolmanDown, store } from "../../state/store";
import type { HostSlot, SlotMatchView, SlotSpool } from "../../state/types";

export const UNKNOWN = "—";

/** A preset as people read it: the last path segment (`_local/spooler/3D Procer PLA @Snapmaker U1` -> `3D Procer PLA`), without `@printer` or any `(#id)`. */
export const presetName = (preset: string): string => {
  const name = preset.split("/").pop()!.replace(/\s*@.*$/, "").replace(/\(#\d+\)/g, " ").replace(/\s+/g, " ").trim();
  return name || preset.split("/").pop()!.trim() || preset;
};

// A live reel can still identify the priced material when its remaining weight is missing.
export function hideInventory(m: SlotMatchView): boolean {
  return !!m.stockUnverified && (!!store.draft.frozenPlates || store.spoolman.state !== "ok");
}

/** Chip text: the material type when the host knows it ("PLA"), else the readable preset name without "Generic" or the matched vendor. */
export function chipLabel(m: SlotMatchView): string {
  const material = m.slot.material?.trim();
  if (material) return material;
  let s = presetName(m.slot.preset).replace(/^Generic\s+/i, "");
  const vendor = hideInventory(m) ? null : store.spoolman.data.filaments.find((f) => f.id === m.filamentId)?.vendor;
  if (vendor && s.toLowerCase().startsWith(`${vendor.toLowerCase()} `)) s = s.slice(vendor.length).trim();
  return s || m.slot.preset;
}

export const sourceText = (m: SlotMatchView): string =>
  t(m.source === "name" ? "match.source.nameBare" : `match.source.${m.source}`);
/**
 * A warning only where something needs doing: no price at all, or a preset price standing in for a Spoolman that is set up and
 * not answering. A preset price with no Spoolman is a normal way to use the plugin.
 */
export const sourceTone = (m: SlotMatchView): "neutral" | "warn" | "bad" => (m.source === "none" ? "bad" : m.source === "preset" && spoolmanDown.value ? "warn" : "neutral");

export const priceSourceText = (m: SlotMatchView): string =>
  m.priceSource ? t(`match.price.${m.priceSource}`) : "";

/** What priced the slot, said plainly: "Spoolman spool", "Spoolman filament", "Orca preset", "typed". Never a Spoolman id. */
export function pricedByText(m: SlotMatchView): string {
  if (m.priceSource === null && m.pricePerKg !== null) return t("match.pricedBy.saved");
  if (m.priceSource === "spool") return t("match.pricedBy.spool");
  const fil = t("match.pricedBy.filament");
  if (m.priceSource === "filament") return m.spoolPinned && m.spoolId !== null ? `${fil} (${t("match.price.spool")})` : fil;
  return priceSourceText(m);
}
/** How the Spoolman row was found ("Spooler link", "Picked spool"), when Spoolman priced the slot. */
export const viaText = (m: SlotMatchView): string => (m.priceSource === "spool" || m.priceSource === "filament" ? sourceText(m) : "");
/** The slot runs on the Orca preset price because no Spoolman spool was found for it (not because a picked one has no price). */
export const onFallback = (m: SlotMatchView): boolean => isFallback(m) && store.spoolman.state === "ok" && canPickSpool();

const slotKeyOf = (m: SlotMatchView): string | null => slotSpoolKey(store.host.printerPreset, m.slot.n);
const withoutKey = <T>(rec: Record<string, T>, k: string | null): Record<string, T> => Object.fromEntries(Object.entries(rec).filter(([key]) => key !== k));
/** Picking a spool per slot needs the printer preset's name (an older host or an unreadable preset has none). */
export const canPickSpool = (): boolean => !!store.host.printerPreset;
/** The spool picked for this slot on the current printer preset, if any. */
export const slotSpoolOf = (m: SlotMatchView): SlotSpool | undefined => pickOf(m.slot, store.settings, store.host);
function localChoice(m: SlotMatchView, change: Pick<HostSlot, "manual" | "pick">): void {
  store.plates = store.plates.map((p) => p.index !== m.plateIndex ? p : {
    ...p, slots: p.slots.map((s) => s === m.slot ? { ...s, ...change } : s),
  });
}
/** Pick a spool (or a filament with no spool) for this slot on this printer preset; null is Auto, which also drops an older pick for the preset. */
export function setSlotSpool(m: SlotMatchView, pick: { filamentId: number; spoolId?: number } | null): void {
  const k = slotKeyOf(m);
  const preset = m.slot.preset;
  if (!preset.trim()) return localChoice(m, { pick: pick ? { ...pick, server: store.settings.spoolman.url } : undefined });
  if (pick && k === null) return; // no printer preset: nowhere to keep a pick (the picker does not offer one)
  patchSettings((s) => {
    const rest = withoutKey(s.slotSpools, k);
    if (pick && k !== null) return { slotSpools: { ...rest, [k]: { filamentId: pick.filamentId, ...(pick.spoolId === undefined ? {} : { spoolId: pick.spoolId }), preset } } };
    const { [preset]: _o, ...overrides } = s.slotOverrides;
    return { slotSpools: rest, slotOverrides: overrides };
  });
}

export const kgMoney = (rate: MaterialRate): string => money(minorPerKg(rate), currency.value, locale.value);
export const perKg = (price: number, rate?: MaterialRate): string =>
  `${rate ? kgMoney(rate) : money(Math.round(price * 10 ** digits.value), currency.value, locale.value)}/kg`;

export function setSlotOverride(preset: string, value: { filamentId: number; spoolId?: number }): void {
  patchSettings((s) => ({ slotOverrides: { ...s.slotOverrides, [preset]: value } }));
}
export function setManualPrice(row: SlotMatchView | string, minor: number | null): void {
  const preset = typeof row === "string" ? row : row.slot.preset;
  if (!preset.trim()) {
    if (typeof row !== "string") localChoice(row, { manual: minor && minor > 0 ? { minor, currency: currency.value } : undefined });
    return;
  }
  patchSettings((s) => {
    const { [preset]: _drop, ...rest } = s.manualPrices;
    return { manualPrices: minor === null || minor <= 0 ? rest : { ...rest, [preset]: minor } };
  });
}
/** "Use automatic match": drops this slot's picked spool, and the pick and typed price for its preset. */
export function clearSlot(m: SlotMatchView): void {
  const preset = m.slot.preset;
  if (!preset.trim()) return localChoice(m, { pick: undefined, manual: undefined });
  const k = slotKeyOf(m);
  patchSettings((s) => {
    const { [preset]: _o, ...overrides } = s.slotOverrides;
    const { [preset]: _m, ...manual } = s.manualPrices;
    return { slotOverrides: overrides, manualPrices: manual, slotSpools: withoutKey(s.slotSpools, k) };
  });
}
export const hasSlotChoice = (m: SlotMatchView): boolean =>
  (!!m.slot.preset.trim() && Object.prototype.hasOwnProperty.call(store.settings.slotOverrides, m.slot.preset))
  || manualOf(m.slot, store.settings, currency.value) !== undefined || slotSpoolOf(m) !== undefined;
