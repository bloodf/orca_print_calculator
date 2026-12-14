// Saved-quote actions (docs/ux.md §2.2, §5.3 QuoteActions, §7.2 reopening). Persist immediately via save_quotes.
import { call, errorCode } from "../bridge";
import { failText } from "../hostError";
import { intlLocale, t } from "../i18n";
import { quoteNo } from "../format";
import { confirmZero, type Gap } from "./completeness";
import { newDraft } from "./defaults";
import { parseQuotes } from "./validate";
import { hasInvalidFields } from "./invalid";
import { changeDraft } from "./draftUndo";
import { ref } from "vue";
import { filesText } from "../files";
import { newKey } from "../ids";
import { CALC_VERSION, LEGACY_CALC, PIECE_CALC } from "../engine/quote";
import { defaultsDiff, defaultsFromInput, safeDigits } from "./derive";
import { RECOVER_CODES, canApplySettings, closePreview, currency, currencyConflict, seen, derived, flushSettings, patchSettings, recoverState, setPlates, store } from "./store";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import type { Draft, SavedQuote, SheetDetails } from "./types";

const sheetNow = (): SheetDetails => {
  const { shopName, footer, validityDays, taxId, phone, email, website, address, payment, accent } = store.settings.sheet;
  return { shopName, footer, validityDays, taxId, phone, email, website, address, payment, accent };
};

// Writes are serialized: each one is an update applied to the list as it is when its turn comes, so an overlapping
// failure rolls back only its own change and a retry never resends an old list.
let chain: Promise<unknown> = Promise.resolve();
function persist(
  update: (cur: SavedQuote[]) => SavedQuote[],
  onSaved?: (rows: SavedQuote[]) => void | Promise<void>,
): Promise<boolean> {
  const run = async (retried = false): Promise<boolean> => {
    if (store.status !== "ready") return false; // before get_state succeeded the list is not the user's file
    if (store.unloaded.includes("quotes")) await recoverState(); // not read yet (no storage folder): read it first
    if (store.unreadable.includes("quotes")) { showToast({ title: t(store.busy.includes("quotes") ? "host.busy" : store.noLock.includes("quotes") ? "host.noLock" : store.unloaded.includes("quotes") ? "host.notLoaded" : "host.unreadable", { files: filesText(["quotes"]) }), tone: store.busy.includes("quotes") ? "info" : "error" }); return false; } // never written over
    const before = store.quotes;
    const quotes = update(before);
    store.quotes = quotes;
    try {
      const sent = [...quotes, ...(store.quarantined as SavedQuote[])];
      const saved = await call("save_quotes", { quotes: sent, base: seen.quotes });
      // The host merged this save with what other windows saved meanwhile (and renumbered a quote whose number was taken).
      seen.quotes = JSON.parse(JSON.stringify(Array.isArray(saved?.quotes) ? saved.quotes : sent)); // a copy: never edited with the list
      if (Array.isArray(saved?.quotes)) { const p = parseQuotes(saved.quotes); store.quotes = p.quotes; store.quarantined = p.bad; store.skippedQuotes = p.bad.length; }
      return true;
    } catch (e) {
      // A timed-out write may still land on disk: keep the list as sent, so the next write cannot drop it, and Try again resends it.
      const late = errorCode(e) === "timeout";
      if (!late) store.quotes = before; // safe: writes are serialized, so nothing else changed the list meanwhile
      if (!retried && RECOVER_CODES.includes(errorCode(e))) { await recoverState(true); return run(true); } // the update applies to the list as read
      showToast({ title: failText(t("host.cmdFailed", { action: t("quote.save") }), errorCode(e)), tone: "error", action: { label: t("host.tryAgain"), run: () => void persist(late ? (cur) => cur : update, onSaved) } });
      console.error("save_quotes", errorCode(e));
      return false;
    }
  };
  const next = chain.then(() => run(), () => run());
  chain = next;
  // Keep the success handler with the operation, including Try again. Settings have their own write queue.
  return onSaved ? next.then(async (ok) => { if (ok) await onSaved(store.quotes); return ok; }) : next;
}

/** One above every number in use, whatever nextNo says. */
const freshNo = (cur: readonly SavedQuote[]): number => Math.max(store.settings.sheet.nextNo, ...cur.map((q) => q.no + 1), ...store.quarantined.flatMap((q) => (typeof q === "object" && q !== null && Number.isInteger((q as { no?: unknown }).no) ? [(q as { no: number }).no + 1] : [])));
const bumpNextNo = (no: number): Promise<void> => { patchSettings((s) => ({ sheet: { ...s.sheet, nextNo: Math.max(s.sheet.nextNo, no + 1) } })); return flushSettings(true); };

export function openQuote(id: string): void {
  const q = store.quotes.find((x) => x.id === id);
  if (!q) return;
  let next: Draft;
  try {
    const plates = Object.fromEntries(q.input.plates.map((p) => [p.index, { include: p.include, copies: p.copies }]));
    next = {
      ...newDraft(store.settings), quoteId: q.id, title: q.title, customer: q.customer, note: q.note, channelId: q.channelId,
      quantity: q.input.quantity, unitsPerSet: q.input.unitsPerSet ?? 1, plates, extras: q.input.extras, discountTiers: q.input.discountTiers,
      needsReview: q.needsReview, overrides: {}, frozenPlates: q.plates, currency: q.currency, frozenInput: q.input, frozenDefaults: defaultsFromInput(q.input, safeDigits(q.currency)),
    };
  } catch (e) {
    console.error("openQuote", e);
    showToast({ title: t("quote.openFailed"), tone: "error" });
    return;
  }
  // opening replaces the working quote: unsaved edits in it are kept for Undo
  changeDraft(() => { store.draft = next; }, "draft.undoOpen");
  store.view = "calc";
  closePreview();
}
export function closeQuote(): void {
  changeDraft(() => { closePreview(); store.draft = newDraft(store.settings, store.host.projectName); }, "draft.undoClose");
}
/** Replace the open quote's own printer, channels and cost defaults with today's settings, on purpose (the quote becomes edited). */
export function useCurrentSettings(): void {
  if (!store.draft.frozenPlates || !canApplySettings.value) return;
  const { printerModel, printerVendor } = store.host;
  const { printers, channels, defaultChannelId, comparedChannelIds, defaults } = store.settings;
  const applied = {
    currency: currency.value, printer: { printerModel, printerVendor },
    settings: { printers: printerModel && printers[printerModel] ? { [printerModel]: printers[printerModel] } : {}, channels, defaultChannelId, comparedChannelIds },
  };
  store.draft = { ...store.draft, frozenInput: null, ...JSON.parse(JSON.stringify({ applied, frozenDefaults: defaults })) };
}
/** The open quote was priced with an older calculation than today's (its numbers stay as saved until the user chooses otherwise). */
export const hasOlderCalc = (): boolean => !!store.draft.frozenInput && (store.draft.frozenInput.calc ?? LEGACY_CALC) < CALC_VERSION;
/** Reprice the open quote with today's calculation, on purpose: everything else (plates, prices, channels, settings) stays frozen; the quote becomes edited. */
export function repriceWithCurrentCalc(): void {
  const fi = store.draft.frozenInput;
  if (!fi) return;
  // Before calc 4 "expected_waste" charged rate × the whole run. Calc 5's "expected_waste" (rate per part, failed parts reprinted)
  // charges exactly that, so it stays. Only calc 4 read it as one part per run; its "plate_waste" was rate × the run, which calc 5
  // calls "expected_waste" too: the same failure cost, and the reprice changes no failure line from calc 1-3.
  const was = (fi.calc ?? LEGACY_CALC) === PIECE_CALC;
  const plate = <T extends string>(mode: T): T | "expected_waste" => (was && mode === "plate_waste" ? "expected_waste" : mode);
  const d = store.draft, fd = d.frozenDefaults, ov = d.overrides.failureMode;
  store.draft = {
    ...d,
    frozenInput: { ...fi, calc: CALC_VERSION, costs: { ...fi.costs, failure: { ...fi.costs.failure, mode: plate(fi.costs.failure.mode) } } },
    ...(fd ? { frozenDefaults: { ...fd, failureMode: plate(fd.failureMode) } } : {}),
    ...(ov ? { overrides: { ...d.overrides, failureMode: plate(ov) } } : {}),
  };
}
/**
 * Settle one gap of the open (saved) quote as a real 0, on the user's say-so. Only a gap whose zero the saved data cannot
 * explain is accepted (see completeness.confirmable). The quote becomes edited; nothing is saved until the user saves.
 */
export function confirmGap(g: Gap): void {
  const plates = store.draft.frozenPlates;
  if (plates) store.draft = { ...store.draft, frozenPlates: confirmZero(plates, g) };
}
/** Unfreeze: a newer slice that arrived while the quote was open wins over the plates seen at open time. */
export function useCurrentSlice(): void {
  // A quote in another currency keeps its amounts in that currency: mixing them with today's would misread every one.
  if (!canApplySettings.value || currencyConflict.value) return;
  changeDraft(() => {
    if (store.pendingPlates) setPlates(store.pendingPlates);
    // the quote's own cost defaults stay (as overrides of today's); its channels and printer profile give way to today's
    const kept = store.draft.frozenDefaults ? { ...defaultsDiff(store.draft.frozenDefaults, store.settings.defaults), ...store.draft.overrides } : store.draft.overrides;
    store.draft = { ...store.draft, frozenPlates: null, frozenInput: null, frozenDefaults: null, applied: undefined, sliceCurrency: currency.value, currency: null, overrides: kept };
  }, "draft.undoSlice", { withPlates: true });
}

// A timeout may already have created the row. A manual Save of the same draft updates that id too.
let creating: { gen: number; id: string; createdAt: string } | null = null;
let last: { gen: number; asNew: boolean; p: Promise<SavedQuote | null> } | null = null;
let active = 0;
/** True while a save is in flight or queued (the Save buttons disable themselves). */
export const saveBusy = ref(false);

/**
 * Save the working quote. Returns the saved record, or null when there is no price to freeze.
 * A second call of the same kind shares the running save; a different kind ("Save as new" during "Save changes") waits its turn.
 */
export function saveQuote(asNew = false): Promise<SavedQuote | null> {
  const gen = store.draft.gen;
  if (last && last.gen === gen && last.asNew === asNew) return last.p;
  const run = (): Promise<SavedQuote | null> => store.draft.gen === gen ? doSave(asNew) : Promise.resolve(null);
  active += 1;
  saveBusy.value = true;
  const p = (last ? last.p.then(run, run) : run()).finally(() => { active -= 1; saveBusy.value = active > 0; if (last?.p === p) last = null; });
  last = { gen, asNew, p };
  return p;
}

async function doSave(asNew: boolean): Promise<SavedQuote | null> {
  if (currencyConflict.value) { showToast({ title: t("quote.currencyConflict"), tone: "error" }); return null; }
  const d = derived.value;
  const sel = d.selected;
  const gen = store.draft.gen; // the working quote being saved: another may be open by the time the write lands
  if (!d.result.ok || !sel || !sel.ok) return null;
  const now = new Date().toISOString();
  const prev = asNew ? undefined : store.quotes.find((q) => q.id === store.draft.quoteId);
  const parentId = store.draft.quoteId;
  if (!prev && !asNew && creating?.gen !== gen) creating = { gen, id: newKey("q"), createdAt: now };
  const origin = prev ?? (!asNew ? creating : null);
  const id = origin?.id ?? newKey("q");
  const body = JSON.parse(JSON.stringify({
    ...(hasInvalidFields.value || store.draft.needsReview ? { needsReview: true } : {}),
    title: store.draft.title, customer: store.draft.customer, note: store.draft.note,
    currency: currency.value, channelId: d.selectedChannelId, plates: d.snapshots, input: d.quoteInput,
    summary: { channelName: sel.name, price: sel.price, grandTotal: sel.grandTotal, marginBp: sel.marginBp, quantity: store.draft.quantity },
    sheet: sheetNow(), id, createdAt: origin?.createdAt ?? now, updatedAt: now,
  })) as Omit<SavedQuote, "no">;
  // Reserve the id once. Pick the number only when the write reaches the head of the queue.
  let record: SavedQuote | null = null;
  let sent = false;
  await persist((cur) => {
    const current = cur.find((q) => q.id === id);
    if (prev && !current) return cur; // deleted while this save was pending
    if (sent && current && (!prev || current.updatedAt !== prev.updatedAt)) return cur; // newer save won
    sent = true;
    const row = { ...body, no: current?.no ?? freshNo(cur) };
    return current ? cur.map((q) => q.id === id ? row : q) : [...cur, row];
  }, async (rows) => {
    const saved = rows.find((q) => q.id === id);
    if (!saved) return;
    record = saved;
    if (creating?.id === id) creating = null;
    if (store.draft.gen === gen && store.draft.quoteId === parentId) store.draft = { ...store.draft, quoteId: id };
    if (!prev) await bumpNextNo(saved.no);
    showToast({ title: t("quote.saved", { no: quoteNo(saved.no, intlLocale()) }) });
  });
  return record;
}

export async function deleteQuote(id: string): Promise<void> {
  const i = store.quotes.findIndex((q) => q.id === id);
  const q = store.quotes[i];
  if (!q) return;
  await persist((cur) => cur.filter((x) => x.id !== id), () => {
    showToast({
      title: t("quote.deleted", { no: quoteNo(q.no, intlLocale()) }),
      // Undo puts it back at its old position unless it is already there (a double click, or a retry).
      action: { label: t("common.undo"), run: () => void persist((cur) => (cur.some((x) => x.id === q.id) ? cur : [...cur.slice(0, i), q, ...cur.slice(i)])) },
    });
  });
}

export async function duplicateQuote(id: string): Promise<void> {
  const q = store.quotes.find((x) => x.id === id);
  if (!q) return;
  const now = new Date().toISOString();
  const copy = { ...q, id: newKey("q"), createdAt: now, updatedAt: now, sheet: sheetNow() };
  await persist((cur) => cur.some((x) => x.id === copy.id) ? cur : [...cur, { ...copy, no: freshNo(cur) }], async (rows) => {
    const saved = rows.find((x) => x.id === copy.id);
    if (!saved) return;
    await bumpNextNo(saved.no);
    showToast({ title: t("quote.duplicated", { no: quoteNo(saved.no, intlLocale()) }) });
  });
}
