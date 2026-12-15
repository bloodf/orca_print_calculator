// Export flow shared by QuoteActions, QuotesView and QuotePreview: saved quote -> sheet/CSV -> bridge export_file -> toast.
import { call, errorCode } from "./bridge";
import { copyText } from "./clipboard";
import { failText } from "./hostError";
import { computeQuote } from "./engine/quote";
import { duplicateThresholds } from "./engine/quotePricing";
import { hasInvalidFields } from "./state/invalid";
import { currentLocale, t } from "./i18n";
import { buildCsv, buildQuoteListCsv, csvFormat } from "./quoteCsv";
import { buildSheetModel, sheetHtml, type SheetModel } from "./quoteExport";
import { exportBlockOf, type ExportBlock } from "./state/completeness";
import { draftConflict, isDirty, savedOf } from "./state/dirty";
import { currentQuote, openQuote, saveQuote } from "./state/quotes";
import { safeDigits } from "./state/derive";
import { currencyConflict, derived, store } from "./state/store";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import type { SavedQuote } from "./state/types";

export type ExportKind = "html" | "csv";

/** Recompute the frozen input (pure, deterministic) and pick the quote's channel; null when it no longer prices. */
function priced(q: SavedQuote) {
  const result = computeQuote(q.input);
  const selected = result.ok ? result.channels.find((c) => c.id === q.channelId) : undefined;
  return result.ok && selected?.ok ? { result, selected } : null;
}

export function sheetFor(q: SavedQuote, itemized = store.settings.ui.sheetMode === "itemized"): SheetModel | null {
  const p = priced(q);
  if (!p) return null;
  return buildSheetModel({
    no: q.no, dateIso: q.updatedAt, title: q.title, customer: q.customer, note: q.note, currency: q.currency,
    plates: q.input.plates, quantity: q.input.quantity, result: p.result, selected: p.selected, sheet: { ...store.settings.sheet, ...q.sheet }, itemized,
  });
}

/** Why a saved record may not leave the app (CSV, HTML, print), as an i18n key; "" = allowed. Same rule as the calculator's. */
type EditBlock = "quote.blockedEdits" | "quote.blockedTiers";
function editBlock(q: SavedQuote): EditBlock | "" {
  if (duplicateThresholds(q.input.discountTiers).size) return "quote.blockedTiers";
  return q.needsReview ? "quote.blockedEdits" : "";
}
export function savedExportBlock(q: SavedQuote): "quote.blockedNoPrice" | EditBlock | ExportBlock {
  const edit = editBlock(q);
  if (edit) return edit;
  if (!priced(q)) return "quote.blockedNoPrice";
  return exportBlockOf(q.plates, (index) => q.input.plates.find((p) => p.index === index)?.include !== false);
}

/** The CSV separator and decimal mark for an export now: the setting, else the page language (CALC-009). */
const csvNow = () => csvFormat(store.settings.csvSeparator, currentLocale());

export function exportText(q: SavedQuote, kind: ExportKind): { name: string; text: string } | null {
  const p = priced(q);
  if (!p || savedExportBlock(q)) return null;
  const stem = `quote-${String(q.no).padStart(4, "0")}`;
  if (kind === "csv") {
    const text = buildCsv({ no: q.no, dateIso: q.updatedAt, customer: q.customer, title: q.title, currency: q.currency, digits: safeDigits(q.currency), input: q.input, result: p.result, selected: p.selected }, csvNow());
    return { name: `${stem}.csv`, text };
  }
  const model = sheetFor(q);
  return model ? { name: `${stem}.html`, text: sheetHtml(model) } : null;
}

export { isDirty, savedOf };

/**
 * Why export is blocked, as an i18n key ("" = allowed). Only what the user cannot see or fix at a glance blocks:
 * no price at all, an unknown plate time or weight, or an unpriced filament. Missing energy, labor or printer wear are
 * named next to the price as "not counted" and never block.
 */
export function exportBlock(): "quote.blockedNoPrice" | "quote.currencyConflict" | "quote.conflictDraft" | EditBlock | ExportBlock {
  if (draftConflict.value) return "quote.conflictDraft";
  if (currencyConflict.value) return "quote.currencyConflict";
  if (duplicateThresholds(store.draft.discountTiers).size) return "quote.blockedTiers";
  if (store.draft.needsReview || hasInvalidFields.value) return "quote.blockedEdits";
  const d = derived.value;
  if (!d.result.ok || !d.selected?.ok) return "quote.blockedNoPrice";
  return exportBlockOf(d.snapshots, (index) => store.draft.plates[index]?.include !== false);
}

/** True (after telling the user why, with a way to fix it) when `q` is incomplete: a draft may be saved, never sent. */
function refuse(q: SavedQuote): boolean {
  const why = savedExportBlock(q);
  if (!why) return false;
  showToast({ title: t(why), tone: "error", action: { label: t("quotes.open"), run: () => openQuote(q.id) } });
  return true;
}

/** From a list row, export that record as is. From the calculator, an unsaved or changed quote is saved first (toast from saveQuote). */
export async function exportQuote(kind: ExportKind, q: SavedQuote | null = null): Promise<void> {
  const why = q ? "" : exportBlock();
  if (why) { showToast({ title: t(why), tone: "error" }); return; }
  const rec = q ?? (isDirty() ? await saveQuote() : savedOf());
  if (!rec || refuse(rec) || !currentQuote(rec)) return; // a failed save already explained why
  const file = exportText(rec, kind);
  if (!file) { showToast({ title: t("export.failed"), tone: "error" }); return; }
  await sendFile(file);
}

/** Filtered records for bookkeeping. The host adds a suffix on collision, including exports within one minute. */
export async function exportQuoteList(quotes: readonly SavedQuote[], now: Date = new Date()): Promise<void> {
  const unresolved = quotes.find((q) => editBlock(q));
  if (unresolved && refuse(unresolved)) return;
  const p2 = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}`;
  await sendFile({ name: `quotes-${stamp}.csv`, text: buildQuoteListCsv(quotes, (q) => !savedExportBlock(q), csvNow()) });
}

async function sendFile(file: { name: string; text: string }): Promise<void> {
  try {
    const { path } = await call("export_file", file);
    store.lastExport = path; // stays under the export buttons after the toast is gone
    if (!store.exportsDir) store.exportsDir = path.replace(/[\\/][^\\/]*$/, ""); // read before storage was ready: the folder is known now
    showToast({ title: t("export.saved", { path }), action: { label: t("export.copyPath"), run: () => void copyText(path).then((ok) => { if (ok) showToast({ title: t("export.copied") }); }) }, timeout: 12000 });
  } catch (e) {
    console.error("export_file", errorCode(e));
    showToast({ title: failText(t("export.failed"), errorCode(e), "export"), tone: "error" });
  }
}

/** A numbered sheet always comes from the exact saved reply, never from a later draft or host event. */
function showPreview(q: SavedQuote): SavedQuote {
  store.previewQuote = JSON.parse(JSON.stringify(q)) as SavedQuote;
  store.preview = true;
  return store.previewQuote;
}

export async function previewDraft(): Promise<void> {
  if (exportBlock()) return;
  const gen = store.draft.gen;
  const q = isDirty() ? await saveQuote() : savedOf();
  if (q && store.draft.gen === gen && store.view === "calc" && !refuse(q) && currentQuote(q)) showPreview(q);
}

/** Show the sheet of a saved quote and open the print dialog only while that same sheet is visible. */
export function printQuote(q: SavedQuote): void {
  if (refuse(q) || !currentQuote(q)) return;
  openQuote(q.id);
  if (store.draft.quoteId !== q.id) return;
  const sheet = showPreview(q);
  setTimeout(() => {
    if (store.view === "calc" && store.preview && store.previewQuote === sheet && !savedExportBlock(sheet)) window.print();
  }, 50);
}
