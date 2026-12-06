// Internal CSV (docs/ux.md §9.3): UTF-8 BOM, CRLF, RFC 4180 quoting, "." decimals, major units, no symbols.
// This is the owner's breakdown, never the customer sheet.
import { mulDivRound } from "./engine/costs";
import { LEGACY_CALC, PIECE_CALC, type ChannelOk, type QuoteOk, type QuoteInput } from "./engine/quote";
import { safeDigits } from "./state/derive";
import type { SavedQuote } from "./state/types";
import { decimalString } from "./format";
import { t } from "./i18n";

export const CSV_BOM = "﻿";
export const CSV_HEADER = ["quote_no", "date", "customer", "title", "currency", "channel", "quantity", "kind", "item", "per_piece", "per_order"] as const;

/** Text cell: formula-injection guard (= + - @ after any leading whitespace, and tab / CR, get a leading '), then RFC 4180 quoting. */
export function csvText(v: string): string {
  const s = /^[\s\u00A0\u3000]*[=+\-@]|^[\t\r]/u.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Exact integer minor units -> "12.50" at `digits` decimals (no float, no grouping). */
export const csvMoney = decimalString;

export type CsvSource = {
  no: number | null; dateIso: string; customer: string; title: string; currency: string; digits: number;
  input: QuoteInput; result: QuoteOk; selected: ChannelOk;
};

export function buildCsv(s: CsvSource): string {
  const { result: r, selected: sel, digits: dg } = s;
  const q = s.input.quantity;
  const m = (n: number) => csvMoney(n, dg);
  const head = [s.no === null ? "" : String(s.no).padStart(4, "0"), csvText(s.dateIso), csvText(s.customer), csvText(s.title), csvText(s.currency), csvText(sel.name), String(q)];
  const row = (kind: string, item: string, piece = "", order = "") => [...head, kind, csvText(item), piece, order].join(",");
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
    row("margin", t("quotes.col.margin"), (sel.marginBp / 100).toFixed(1), ""),
  ];
  return CSV_BOM + [CSV_HEADER.join(","), ...rows].join("\r\n") + "\r\n";
}

export const QUOTE_LIST_HEADER = ["quote_no", "date", "customer", "title", "currency", "channel", "quantity", "unit_price", "total", "margin_pct", "complete"] as const;

/** One row per saved quote from its frozen summary (never recomputed), money in each quote's own currency. `complete` is the export rule. */
export function buildQuoteListCsv(quotes: readonly SavedQuote[], complete: (q: SavedQuote) => boolean): string {
  const rows = quotes.map((q) => {
    const m = (n: number) => csvMoney(n, safeDigits(q.currency));
    return [String(q.no).padStart(4, "0"), csvText(q.updatedAt), csvText(q.customer), csvText(q.title), csvText(q.currency), csvText(q.summary.channelName),
      String(q.summary.quantity), m(q.summary.price), m(q.summary.grandTotal), (q.summary.marginBp / 100).toFixed(1), complete(q) ? "yes" : "no"].join(",");
  });
  return CSV_BOM + [QUOTE_LIST_HEADER.join(","), ...rows].join("\r\n") + "\r\n";
}
