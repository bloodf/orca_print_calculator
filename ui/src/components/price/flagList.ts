// The flags under the hero price, as plain data in the spec's order (docs/ux.md §6.12): bad first, then info.
import { LEGACY_CALC, MARKUP_CALC, PRECISE_CALC, plateRisk, type ChannelOk, type QuoteInput } from "../../engine/quote";
import { grams } from "../../format";
import { intlLocale, t } from "../../i18n";
import type { FilamentShort } from "../../state/extrasDemand";
import { isFallback, type Derived } from "../../state/derive";
import { markupTarget } from "../../state/markup";
import { presetName } from "../plates/slots";

export type FlagTone = "bad" | "info";
export type FlagAction = { label: string; kind: "spool" | "set" | "fees"; plate?: number; slot?: number; item?: "energy" | "labor" | "wear" };
export type Flag = { id: string; tone: FlagTone; text: string; action?: FlagAction };
export type FlagFmt = { m: (minor: number) => string; pct: (bp: number) => string };

/** Included slots with no price per kg (they count as 0). */
export function slotsWithoutPrice(d: Derived): { plate: number; n: number; preset: string }[] {
  const out: { plate: number; n: number; preset: string }[] = [];
  for (const p of d.quoteInput.plates) {
    if (!p.include) continue;
    for (const v of d.slotMatches[p.index] ?? []) if (v.pricePerKg === null) out.push({ plate: p.index, n: v.slot.n, preset: v.slot.preset });
  }
  return out;
}

/** "Under target" in the terms the quote was priced with: markup on cost (calc 3), else margin on the price. */
export function belowTargetText(sel: ChannelOk, input: Pick<QuoteInput, "calc" | "targetMarginBp" | "targetMarkupBp">, pct: (bp: number) => string): string {
  if ((input.calc ?? LEGACY_CALC) >= MARKUP_CALC && sel.markupBp !== null) return t("flag.belowMarkup", { markup: pct(sel.markupBp), target: pct(markupTarget(input)) });
  return t("flag.belowTarget", { margin: pct(sel.marginBp), target: pct(input.targetMarginBp) });
}

const itemText = (c: Derived["notCounted"][number]): string =>
  c.kind === "time" ? t("notCounted.time", { n: c.plate })
    : c.kind === "consumption" ? t("notCounted.consumption", { n: c.plate })
      : c.kind === "grams" ? t("notCounted.grams", { slot: c.slot, n: c.plate })
        : t(`notCounted.${c.kind}`);

export function buildFlags(d: Derived, f: FlagFmt, opts: { invalid?: boolean; currencyFrom?: string | null; short?: readonly FilamentShort[]; spoolman?: boolean; frozen?: boolean }): Flag[] {
  const bad: Flag[] = [];
  const info: Flag[] = [];
  const sel = d.selected && d.selected.ok ? d.selected : null;
  const includedIdx = new Set(d.quoteInput.plates.filter((p) => p.include).map((p) => p.index));
  const risk = plateRisk(d.quoteInput);
  if (risk > 9500) {
    const rate = new Intl.NumberFormat(intlLocale(), { style: "percent", maximumFractionDigits: 2 }).format(risk / 10000);
    const capped = (d.quoteInput.calc ?? LEGACY_CALC) < PRECISE_CALC;
    bad.push({ id: "plateRisk", tone: "bad", text: t(capped ? "flag.plateCapped" : "flag.plateRisk", { rate }) });
  }

  for (const s of slotsWithoutPrice(d)) {
    bad.push({ id: `slotNoPrice-${s.plate}-${s.n}`, tone: "bad", text: presetName(s.preset) ? t("flag.slotNoPrice", { n: s.n, preset: presetName(s.preset) }) : t("flag.slotNoPriceBare", { n: s.n }), ...(opts.frozen ? {} : { action: { label: t("flag.pickSpool"), kind: "spool" as const, plate: s.plate, slot: s.n } }) });
  }
  if (sel?.flags.belowBreakEven) bad.push({ id: "belowBreakEven", tone: "bad", text: t("flag.belowBreakEven", { channel: sel.name, amount: f.m(-sel.profit) }) });
  else if (sel?.flags.orderBelowBreakEven) bad.push({ id: "orderBelowBreakEven", tone: "bad", text: t("flag.orderBelowBreakEven", { amount: f.m(-sel.orderProfit) }) });

  // With a price on screen, unknown time/weight/usage already has its own list under the actions (GapList): not said twice.
  const counted = sel ? d.notCounted.filter((c) => c.kind === "energy" || c.kind === "labor" || c.kind === "wear") : d.notCounted;
  if (counted.length) {
    // Printer wear is set per printer model; with no model reported there is no field to go to, so no shortcut.
    const settable = counted.find((c) => c.kind === "energy" || c.kind === "labor" || (c.kind === "wear" && !!d.printer.model));
    info.push({
      id: "notCounted", tone: "info", text: t("flag.notCounted", { items: counted.map(itemText).join(", ") }),
      ...(settable && (settable.kind === "energy" || settable.kind === "labor" || settable.kind === "wear") ? { action: { label: t("flag.set"), kind: "set" as const, item: settable.kind } } : {}),
    });
  }
  for (const c of d.skippedChannels) info.push({ id: `channelSkipped-${c.id}`, tone: "info", text: t("flag.channelSkipped", { channel: c.name }), action: { label: t("field.editChannelFees"), kind: "fees" } });

  if (opts.invalid || Object.values(d.fieldErrors).some((code) => code !== "no_plates")) // no plates is its own hero sentence, not a field error
    info.push({ id: "fieldInvalid", tone: "info", text: t("flag.fieldInvalid") });

  if (sel) {
    const fl = sel.flags;
    if (fl.belowTarget && !fl.belowBreakEven && !fl.orderBelowBreakEven) info.push({ id: "belowTarget", tone: "info", text: belowTargetText(sel, d.quoteInput, f.pct) });
    if (fl.minimumApplied) info.push({ id: "minimum", tone: "info", text: t("flag.minimum", { amount: f.m(d.quoteInput.minOrderMinor) }) });
    if (fl.deadZoneJumped) {
      const zone = [...sel.deadZones].reverse().find((z) => z.untilCents < sel.price) ?? sel.deadZones[sel.deadZones.length - 1];
      if (zone) info.push({ id: "deadZone", tone: "info", text: t("flag.deadZone", { price: f.m(sel.price), from: f.m(zone.fromCents), until: f.m(zone.untilCents), channel: sel.name }) });
    }
    if (fl.discounted) {
      const tier = d.quoteInput.discountTiers.filter((x) => x.minQty <= d.quoteInput.quantity).reduce((best, x) => (x.minQty > best ? x.minQty : best), 0);
      info.push({ id: "discount", tone: "info", text: t("flag.discount", { pct: f.pct(sel.effectiveDiscountBp), q: tier }) });
    }
  }
  if ([...includedIdx].some((idx) => d.slotMatches[idx]?.some((v) => v.stockUnverified))) {
    info.push({ id: "stockUnverified", tone: "info", text: t("flag.stockUnverified") });
  }
  for (const s of opts.short ?? []) {
    const filament = s.spoolId === undefined ? s.name : `${s.name} (${t("match.price.spool")})`;
    const text = t("flag.filamentShort", { filament, have: grams(s.haveG, intlLocale()), need: grams(s.needG, intlLocale()) });
    info.push({ id: s.spoolId === undefined ? `filamentShort-${s.filamentId}` : `spoolShort-${s.spoolId}`, tone: "info", text });
  }
  if (opts.currencyFrom) info.push({ id: "currencyMismatch", tone: "info", text: t("currency.mismatch", { old: opts.currencyFrom }), action: { label: t("nav.settings"), kind: "fees" } });
  // The Orca preset fallback: point at the first slot on it, so a spool can be picked from here.
  const fallback = [...includedIdx].sort((a, b) => a - b).flatMap((i) => (d.slotMatches[i] ?? []).filter(isFallback))[0];
  if (fallback) info.push({ id: "presetPrices", tone: "info", text: t("flag.presetPrices"), ...(opts.spoolman && !opts.frozen ? { action: { label: t("flag.pickSpool"), kind: "spool" as const, plate: fallback.plateIndex, slot: fallback.slot.n } } : {}) });
  return [...bad, ...info];
}
