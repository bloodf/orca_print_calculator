// Internal CSV (docs/ux.md §9.3): UTF-8 BOM, CRLF, RFC 4180 quoting, major units, no symbols. Separator and decimal mark follow
// the page language (";" and "," where Excel's list separator is ";") unless Settings › General picks them (CALC-009).
// Column names, row kinds and yes/no stay English in every language: they are for spreadsheets and scripts.
// This is the owner's breakdown, never the customer sheet.
import { mulDivRound } from "./engine/costs";
import { LEGACY_CALC, PIECE_CALC, type ChannelOk, type QuoteOk, type QuoteInput } from "./engine/quote";
import { safeDigits } from "./state/derive";
import type { SavedQuote } from "./state/types";
import { decimalString, quoteTitle } from "./format";
import { intlLocale, t, type Locale } from "./i18n";
import type { CsvSeparator } from "./state/types";

export type CsvFormat = { sep: "," | ";"; dec: "." | "," };
export const COMMA: CsvFormat = { sep: ",", dec: "." };
export const SEMICOLON: CsvFormat = { sep: ";", dec: "," };
/** Languages whose usual system list separator is ";" (Excel splits a double-clicked CSV on it). */
const SEMICOLON_LOCALES: readonly Locale[] = ["pt-BR", "es", "de", "pl", "ru", "it"];
export const csvFormat = (setting: CsvSeparator | undefined, locale: Locale): CsvFormat =>
  setting === "comma" ? COMMA : setting === "semicolon" ? SEMICOLON : SEMICOLON_LOCALES.includes(locale) ? SEMICOLON : COMMA;

export const CSV_BOM = "﻿";
export const CSV_HEADER = ["quote_no", "date", "customer", "title", "currency", "channel", "quantity", "kind", "item", "per_piece", "per_order"] as const;

/** Text cell: formula-injection guard (= + - @ after any leading whitespace, and tab / CR, get a leading '), then RFC 4180 quoting. */
export function csvText(v: string, f: CsvFormat = COMMA): string {
  const s = /^[\s\u00A0\u3000]*[=+\-@]|^[\t\r]/u.test(v) ? `'${v}` : v;
  return /["\r\n]/.test(s) || s.includes(f.sep) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Exact integer minor units -> "12.50" at `digits` decimals (no float, no grouping). */
export const csvMoney = (minor: number, digits: number, f: CsvFormat = COMMA): string => {
  const s = decimalString(minor, digits);
  return f.dec === "." ? s : s.replace(".", ",");
};
const csvPct = (bp: number, f: CsvFormat): string => { const s = decimalString(Math.sign(bp) * Math.round(Math.abs(bp) / 10) || 0, 1); return f.dec === "." ? s : s.replace(".", ","); };

export type CsvSource = {
  no: number | null; dateIso: string; customer: string; title: string; currency: string; digits: number;
  input: QuoteInput; result: QuoteOk; selected: ChannelOk;
};

export function buildCsv(s: CsvSource, f: CsvFormat = COMMA): string {
  const { result: r, selected: sel, digits: dg } = s;
  const q = s.input.quantity;
  const m = (n: number) => csvMoney(n, dg, f);
  const x = (v: string) => csvText(v, f);
  const head = [s.no === null ? "" : String(s.no).padStart(4, "0"), x(s.dateIso), x(s.customer), x(quoteTitle(s, intlLocale())), x(s.currency), x(sel.name), String(q)];
  const row = (kind: string, item: string, piece = "", order = "") => [...head, kind, x(item), piece, order].join(f.sep);
  const taxBp = s.input.channels.find((c) => c.id === sel.id)?.taxBp ?? 0;
  const tax = mulDivRound(sel.price, taxBp, 10000);
  const piece = (s.input.calc ?? LEGACY_CALC) >= PIECE_CALC;
  const labor = r.lines.find((l) => l.id === "labor" && l.perOrder > 0);
  const plateLabel = (p: QuoteOk["plates"][number]) => (p.name ? t("plate.titleNamed", { n: p.index + 1, name: p.name }) : t("plate.title", { n: p.index + 1 }));
  const rows = [
    // calc 4: a plate's per-piece cell is its share of one piece; before, it was the plate's own cost
    ...r.plates.filter((p) => p.include).map((p) => row("plate", plateLabel(p), m(piece ? p.pieceMinor : p.unitMinor), m(p.totalMinor * r.runs))),
    // calc 4 plate rows leave the run's labor out (it is paid once per run): its own row, so the plate rows add up
    ...(piece && labor ? [row("plate_labor", t("line.labor"), m(labor.perPiece), m(labor.perOrder))] : []),
    ...r.lines.map((l) => row("cost", t(`line.${l.id}`), m(l.perPiece), m(l.perOrder))),
    row("cost_total", t("line.costTotal"), m(r.unitCostAtQuantity), m(r.orderCost)),
    ...(piece ? [row("run_cost", t("costs.perRun"), "", m(r.runCost))] : []),
    ...(piece && r.spareCost > 0 ? [row("spares", t("price.spare", { n: r.sparePieces }), "", m(r.spareCost))] : []),
    row("fee", t("line.fees"), m(sel.fees - tax), m((sel.fees - tax) * q)),
    row("tax", t("line.tax"), m(tax), m(tax * q)),
    row("price", t("sheet.unitPrice"), m(sel.price), m(sel.orderTotal)),
    row("shipping", t("line.shipping"), "", m(sel.shippingCharged)),
    row("total", t("sheet.total"), "", m(sel.grandTotal)),
    row("profit", t("line.profit"), m(sel.profit), m(sel.orderProfit)),
    row("margin", t("quotes.col.margin"), csvPct(sel.marginBp, f), ""),
  ];
  return CSV_BOM + [CSV_HEADER.join(f.sep), ...rows].join("\r\n") + "\r\n";
}

export const QUOTE_LIST_HEADER = ["quote_no", "date", "customer", "title", "currency", "channel", "quantity", "unit_price", "total", "margin_pct", "complete"] as const;

/** One row per saved quote from its frozen summary (never recomputed), money in each quote's own currency. `complete` is the export rule. */
export function buildQuoteListCsv(quotes: readonly SavedQuote[], complete: (q: SavedQuote) => boolean, f: CsvFormat = COMMA): string {
  const x = (v: string) => csvText(v, f);
  const rows = quotes.map((q) => {
    const m = (n: number) => csvMoney(n, safeDigits(q.currency), f);
    return [String(q.no).padStart(4, "0"), x(q.updatedAt), x(q.customer), x(quoteTitle(q, intlLocale())), x(q.currency), x(q.summary.channelName),
      String(q.summary.quantity), m(q.summary.price), m(q.summary.grandTotal), csvPct(q.summary.marginBp, f), complete(q) ? "yes" : "no"].join(f.sep);
  });
  return CSV_BOM + [QUOTE_LIST_HEADER.join(f.sep), ...rows].join("\r\n") + "\r\n";
}
