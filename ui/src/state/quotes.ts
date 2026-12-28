// Saved-quote actions (docs/ux.md §2.2, §5.3 QuoteActions, §7.2 reopening). Persist immediately via save_quotes.
import { call, errorCode } from "../bridge";
import { failText } from "../hostError";
import { intlLocale, t } from "../i18n";
import { quoteNo } from "../format";
import { confirmZero, type Gap } from "./completeness";
import { newDraft } from "./defaults";
import { confirmedReceipt, draftConflict, draftSave, isDirty, matchesRevision, pendingSave, revisionOf, settleReadReceipt, stable, type DraftSave } from "./dirty";
import { hasInvalidFields } from "./invalid";
import { changeDraft } from "./draftUndo";
import { ref, shallowReactive } from "vue";
import { filesText } from "../files";
import { newKey } from "../ids";
import { CALC_VERSION, LEGACY_CALC, PIECE_CALC } from "../engine/quote";
import { calculationOf, defaultsDiff, defaultsFromInput, safeDigits } from "./derive";
import { RECOVER_CODES, acceptQuotes, canApplySettings, closePreview, currency, currencyConflict, seen, derived, flushSettings, patchSettings, recoverState, setPlates, setView, store } from "./store";
import { dismissToast, showToast } from "@orca-plugins/ui-foundation/src/components";
import type { Draft, SavedQuote, SheetDetails } from "./types";

const sheetNow = (): SheetDetails => {
  const { shopName, footer, validityDays, taxId, phone, email, website, address, payment, accent } = store.settings.sheet;
  return { shopName, footer, validityDays, taxId, phone, email, website, address, payment, accent };
};

// Error toasts persist. Dismiss only the one this recovery resolves, even if a newer error arrived meanwhile.
let conflictToast: number | undefined;
export async function reloadQuotes(): Promise<void> {
  const before = store.quotes, notice = conflictToast;
  if (await recoverState("quotes")) {
    if (notice) dismissToast(notice);
    setView("quotes");
  } else if (before === store.quotes) { store.quotesNeedReload = true; conflict(); }
}

function conflict(): false {
  const reload = store.quotesNeedReload || store.view === "quotes";
  conflictToast = showToast({
    key: "quote-conflict", tone: "error", title: t("quote.conflict"),
    body: store.quotesNeedReload ? t("quote.reloadFailed") : undefined,
    action: reload ? { label: t("quote.reload"), run: reloadQuotes } : { label: t("quote.openList"), run: () => setView("quotes") },
  });
  return false;
}

/** A row menu or delayed action may outlive the row the user saw. */
export function currentQuote(q: SavedQuote): boolean {
  return (!store.quotesNeedReload && revisionOf(store.quotes, q.id) === stable(q)) || conflict();
}

// Rebuild the list when a write reaches the front, but keep the target revision from the original gesture.
// A retry or a storage recovery may pick up changes to *other* rows, never a new target for this edit/delete.
let chain: Promise<unknown> = Promise.resolve();
// A create retry can look exactly like an Undo on the wire. Only the action for this deletion may reinsert its id.
const deletions = new Map<string, symbol>();
function persist(
  id: string,
  expected: SavedQuote | undefined,
  update: (cur: SavedQuote[]) => SavedQuote[],
  onSaved?: (rows: SavedQuote[]) => void | Promise<void>,
  { undo, draft }: { undo?: symbol; draft?: DraftSave } = {},
): Promise<void> {
  const revision = stable(expected ?? null);
  let pending: { sent: string; base: string } | undefined;
  const refused = () => {
    if (draft) draft.conflict = true;
    return conflict();
  };
  const run = async (retried = false): Promise<{ done: void | Promise<void> } | false> => {
    if (store.status !== "ready") return false; // before get_state succeeded the list is not the user's file
    if (store.quotesNeedReload && !await recoverState("quotes")) return conflict();
    if (store.unloaded.includes("quotes")) await recoverState(); // not read yet (no storage folder): read it first
    if (store.unreadable.includes("quotes")) { showToast({ title: t(store.busy.includes("quotes") ? "host.busy" : store.noLock.includes("quotes") ? "host.noLock" : store.unloaded.includes("quotes") ? "host.notLoaded" : "host.unreadable", { files: filesText(["quotes"]) }), tone: store.busy.includes("quotes") ? "info" : "error" }); return false; } // never written over
    const before = store.quotes, base = seen.quotes;
    const current = revisionOf(before, id);
    // Replay an unacknowledged write only while both sides of that change are intact. In particular, a
    // subsequent read that merely finds a row missing cannot prove we deleted it or grant us Undo.
    const replay = pending && current === pending.sent && revisionOf(base, id) === pending.base;
    if (!expected && deletions.get(id) !== undo) return refused();
    if (store.quarantined.some((q) => (q as { id?: unknown } | null)?.id === id)) return refused();
    // A later read may already have confirmed this exact write with a host-assigned number.
    if (pending && draft && current === revisionOf(base, id) && confirmedReceipt(draft)) return { done: onSaved?.(before) };
    // A superseded retry needs the original optimistic change or the exact receipt above.
    // Even an absent id can mean that another window already deleted a timed-out create.
    if (pending && draft && draftSave.value !== draft && !replay) return false;
    if (!replay && current !== revision) return refused();
    const quotes = replay ? before : update(before);
    store.quotes = quotes;
    const optimistic = store.quotes;
    try {
      const sent = [...quotes, ...(store.quarantined as SavedQuote[])];
      const saved = await call("save_quotes", { quotes: sent, base });
      // The host merged this save with what other windows saved meanwhile (and renumbered a quote whose number was taken).
      // If a read landed during the write, neither reply alone tells us which was taken last.
      const raced = store.quotes !== optimistic;
      if (raced) {
        if (!await recoverState("quotes")) return refused();
      } else acceptQuotes(Array.isArray(saved?.quotes) ? saved.quotes : sent);
      // A replayed create can come back with the number the host assigned before we lost the reply.
      const sentRow = quotes.find((q) => q.id === id), savedRow = store.quotes.find((q) => q.id === id);
      if (!!savedRow !== !!sentRow) return refused();
      if (sentRow && savedRow && (expected || pending || raced || undo) && stable(savedRow) !== stable({ ...sentRow, no: savedRow.no })) return refused();
    } catch (e) {
      // A timed-out write may still land on disk: keep the list as sent, so the next write cannot drop it, and Try again resends it.
      const code = errorCode(e), late = code === "timeout";
      if (late) pending = { sent: revisionOf(quotes, id), base: revisionOf(base, id) };
      else if (store.quotes === optimistic) store.quotes = before;
      if (code === "conflict") {
        if (store.previewQuote?.id === id) closePreview();
        // A lost reply can leave another row's optimistic edit in this whole-list write.
        // Keep the list locked until the read settles. Only a user action can submit the edit again.
        const edit = draft && expected && matchesRevision(base, id, revision) ? draft : undefined;
        if (edit) {
          edit.recovery = "reading";
          edit.resume = undefined;
          edit.timedOut = false;
        }
        store.quotesNeedReload = true;
        await recoverState("quotes");
        if (edit) {
          // A newer read can finish first. Only an accepted list clears the reload flag.
          edit.recovery = store.quotesNeedReload ? "unverified" : undefined;
          if (store.quotesNeedReload) return conflict();
          if (matchesRevision(seen.quotes, id, revision)) {
            edit.retryToast = showToast({ tone: "warn", title: t("host.cmdFailed", { action: t("quote.saveChanges") }) });
            return false;
          }
        }
        return refused();
      }
      if (!retried && RECOVER_CODES.includes(code) && await recoverState("quotes")) return run(true);
      // A captured action can outlive its toast, even across multiple failures of the same write.
      const again = () => {
        if (!draft) void enqueue();
        else if (draft.retryToast === toast) void queueSave(draft.asNew, draft);
      };
      const toast = showToast({
        key: draft ? `quote-save-${draft.gen}` : undefined, tone: "error",
        title: failText(t("host.cmdFailed", { action: t("quote.save") }), code),
        action: { label: t("host.tryAgain"), run: again },
      });
      if (draft) { draft.resume = enqueue; draft.retryToast = toast; draft.timedOut = !!pending; }
      if (late && draft && draft === draftSave.value) settleReadReceipt();
      console.error("save_quotes", code);
      return false;
    }
    // Bind the draft to this exact reply in the same Vue update. A settings flush has its own queue.
    return { done: onSaved?.(store.quotes) };
  };
  function enqueue(): Promise<void> {
    const next = chain.then(() => run(), () => run());
    chain = next;
    return next.then((result) => result ? result.done : undefined);
  }
  return enqueue();
}

/** One above every number in use, whatever nextNo says. */
const freshNo = (cur: readonly SavedQuote[]): number => Math.max(store.settings.sheet.nextNo, ...cur.map((q) => q.no + 1), ...store.quarantined.flatMap((q) => (typeof q === "object" && q !== null && Number.isInteger((q as { no?: unknown }).no) ? [(q as { no: number }).no + 1] : [])));
const bumpNextNo = (no: number): Promise<void> => { patchSettings((s) => ({ sheet: { ...s.sheet, nextNo: Math.max(s.sheet.nextNo, no + 1) } })); return flushSettings(true); };

function draftFromQuote(q: SavedQuote): Draft | undefined {
  try {
    const plates = Object.fromEntries(q.input.plates.map((p) => [p.index, { include: p.include, copies: p.copies }]));
    return {
      ...newDraft(store.settings), quoteId: q.id, quoteRevision: stable(q), title: q.title, customer: q.customer, note: q.note, ...(q.image ? { image: q.image } : {}), channelId: q.channelId,
      quantity: q.input.quantity, unitsPerSet: q.input.unitsPerSet ?? 1, plates, extras: q.input.extras, discountTiers: q.input.discountTiers,
      needsReview: q.needsReview, overrides: {}, frozenPlates: q.plates, currency: q.currency, frozenInput: q.input, frozenDefaults: defaultsFromInput(q.input, safeDigits(q.currency)),
    };
  } catch (e) {
    console.error("openQuote", e);
    showToast({ title: t("quote.openFailed"), tone: "error" });
    return;
  }
}

// A read can acknowledge a lost reply. Reopen the issued inputs, never the parent's live prices.
// Carry later form edits across it. An explicit change of pricing inputs still belongs to the user.
function acceptReceipt(save: DraftSave, submitted: Draft, q: SavedQuote): void {
  const local = save.gen === store.draft.gen ? store.draft : save.suspended;
  if (!local) return;
  const frozen = draftFromQuote(q);
  if (!frozen) return;
  save.saved = q;
  if (save.retryToast) dismissToast(save.retryToast);
  // Only an explicit retry while away can still sync a host-assigned number. It cannot replay the row.
  if (local !== store.draft && !save.expected && save.proposedNo !== q.no) {
    save.resume = async () => {
      if (save === draftSave.value && save.recovered && confirmedReceipt(save)) await bumpNextNo(q.no);
    };
  } else {
    save.retryToast = undefined;
    save.resume = undefined;
  }
  save.suspended = undefined;
  const { gen, title, customer, note, image, quantity, unitsPerSet, extras, discountTiers, plates } = local;
  const form = { gen, title, customer, note, image, quantity, unitsPerSet, extras, discountTiers };
  // A live slice may have disappeared while waiting. Keep its issued controls and any later edits to them.
  const next = stable(local) === stable({ ...submitted, ...form, plates }) && Object.keys(plates).every((i) => i in frozen.plates)
    ? { ...frozen, ...form, plates: { ...frozen.plates, ...plates } }
    : { ...local, quoteId: q.id, quoteRevision: frozen.quoteRevision };
  if (local === store.draft) store.draft = next;
  else save.recovered = next;
}

/** Resume an unconfirmed proposal or later edits already bound to the exact saved row. */
export function resumableDraft(q: SavedQuote): Draft | undefined {
  const save = draftSave.value;
  if (save?.body.id !== q.id || save.conflict) return;
  if (save.saved) return save.gen === store.draft.gen && store.draft.quoteRevision === stable(q) && isDirty() ? store.draft : undefined;
  if (save.timedOut && store.quotes === store.confirmedQuotes) return;
  if (stable(q) !== stable({ ...save.body, no: q.no })) return;
  return pendingSave.value ? store.draft : save.suspended;
}

export function openQuote(id: string): void {
  const q = store.quotes.find((x) => x.id === id);
  if (!q) return;
  const save = draftSave.value;
  const local = save?.recovered && save.recovered.quoteRevision === stable(q) ? save.recovered : resumableDraft(q);
  const next = local ?? draftFromQuote(q);
  if (!next) return;
  if (save?.recovered && local === save.recovered) save.recovered = undefined;
  if (next !== store.draft) {
    // opening replaces the working quote: unsaved edits in it are kept for Undo
    if (id === store.draft.quoteId && draftConflict.value && conflictToast) dismissToast(conflictToast);
    changeDraft(() => { store.draft = next; }, "draft.undoOpen");
  }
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
  store.draft = { ...store.draft, calculation: calculationOf(store.draft), frozenInput: null, ...JSON.parse(JSON.stringify({ applied, frozenDefaults: defaults })) };
}
/** The calculation in use, even after applying new settings or plates. */
export const draftCalc = (): number => calculationOf(store.draft).calc ?? LEGACY_CALC;
export const hasOlderCalc = (): boolean => draftCalc() < CALC_VERSION;
/** Explicitly reprice the chosen inputs, whether frozen or live. */
export function repriceWithCurrentCalc(): void {
  const calc = draftCalc();
  if (calc >= CALC_VERSION) return;
  const d = store.draft, fi = d.frozenInput, fd = d.frozenDefaults;
  // Before calc 4 "expected_waste" charged rate × the whole run. Calc 5's "expected_waste" (rate per part, failed parts reprinted)
  // charges exactly that, so it stays. Only calc 4 read it as one part per run; its "plate_waste" was rate × the run, which calc 5
  // calls "expected_waste" too: the same failure cost, and the reprice changes no failure line from calc 1-3.
  const plate = <T extends string>(mode: T): T | "expected_waste" => (calc === PIECE_CALC && mode === "plate_waste" ? "expected_waste" : mode);
  // After taking the slice, the old mode can come from live defaults. Migrate it on this draft only.
  const mode = d.overrides.failureMode ?? (fd ? undefined : store.settings.defaults.failureMode);
  const migrated = mode && plate(mode);
  store.draft = {
    ...d,
    ...(fi
      ? { frozenInput: { ...fi, calc: CALC_VERSION, costs: { ...fi.costs, failure: { ...fi.costs.failure, mode: plate(fi.costs.failure.mode) } } } }
      : { calculation: { calc: CALC_VERSION } }),
    ...(fd ? { frozenDefaults: { ...fd, failureMode: plate(fd.failureMode) } } : {}),
    ...(migrated !== mode ? { overrides: { ...d.overrides, failureMode: migrated } } : {}),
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
    store.draft = { ...store.draft, calculation: calculationOf(store.draft), frozenPlates: null, frozenInput: null, frozenDefaults: null, applied: undefined, sliceCurrency: currency.value, currency: null, overrides: kept };
  }, "draft.undoSlice", { withPlates: true });
}

let last: { gen: number; asNew: boolean; p: Promise<SavedQuote | null> } | null = null;
let active = 0;
/** True while a save is in flight or queued (the Save buttons disable themselves). */
export const saveBusy = ref(false);

/**
 * Save the working quote. Returns the saved record, or null when there is no price to freeze.
 * A second call of the same kind shares the running save; a different kind ("Save as new" during "Save changes") waits its turn.
 */
export function saveQuote(asNew = false): Promise<SavedQuote | null> {
  // A manual retry after a confirming read can return the receipt immediately.
  const receipt = draftSave.value;
  if (!asNew && receipt?.saved && receipt.gen === store.draft.gen && !isDirty()) return Promise.resolve(receipt.saved);
  const prior = pendingSave.value;
  return queueSave(asNew || !!(prior?.asNew && !prior.conflict));
}

// A retry for a draft set aside by Undo still owns its place in the same save queue.
function queueSave(asNew: boolean, failed?: DraftSave): Promise<SavedQuote | null> {
  const gen = failed?.gen ?? store.draft.gen, notice = failed?.retryToast;
  if (last && last.gen === gen && last.asNew === asNew) return last.p;
  const run = async (): Promise<SavedQuote | null> => {
    if (failed && failed.retryToast !== notice) return null;
    if (store.draft.gen === gen) return !failed || pendingSave.value === failed ? doSave(asNew) : null;
    if (failed?.resume) { failed.retryToast = undefined; await failed.resume(); return failed.saved ?? null; }
    return null;
  };
  active += 1;
  saveBusy.value = true;
  const p = (last ? last.p.then(run, run) : run()).finally(() => { active -= 1; saveBusy.value = active > 0; if (last?.p === p) last = null; });
  last = { gen, asNew, p };
  return p;
}

async function doSave(asNew: boolean): Promise<SavedQuote | null> {
  const prior = pendingSave.value;
  if (!asNew && draftConflict.value) { conflict(); return null; }
  if (currencyConflict.value) { showToast({ title: t("quote.currencyConflict"), tone: "error" }); return null; }
  const d = derived.value;
  const sel = d.selected;
  const gen = store.draft.gen; // the working quote being saved: another may be open by the time the write lands
  const notice = asNew && draftConflict.value ? conflictToast : undefined;
  if (!d.result.ok || !sel || !sel.ok) return null;
  const submitted = { ...store.draft }; // before awaiting a replay that may outlast further edits
  const now = new Date().toISOString();
  const retry = prior?.asNew === asNew && !prior.conflict ? prior : undefined;
  let prev = retry ? retry.expected : asNew ? undefined : store.quotes.find((q) => q.id === store.draft.quoteId);
  const origin = retry?.body ?? prev;
  const id = origin?.id ?? newKey("q");
  const body = JSON.parse(JSON.stringify({
    ...(hasInvalidFields.value || store.draft.needsReview ? { needsReview: true } : {}),
    title: store.draft.title, customer: store.draft.customer, note: store.draft.note, ...(store.draft.image ? { image: store.draft.image } : {}),
    currency: currency.value, channelId: d.selectedChannelId, plates: d.snapshots, input: d.quoteInput,
    summary: { channelName: sel.name, price: sel.price, grandTotal: sel.grandTotal, marginBp: sel.marginBp, quantity: store.draft.quantity },
    sheet: sheetNow(), id, createdAt: origin?.createdAt ?? now, updatedAt: now,
  })) as Omit<SavedQuote, "no">;
  // Retire the button synchronously, but keep the operation if storage is temporarily unreadable.
  if (prior) prior.retryToast = undefined;
  if (retry?.resume) {
    const same = stable({ ...body, updatedAt: retry.body.updatedAt }) === stable(retry.body);
    if (same || retry.timedOut) {
      // Resolve a lost reply with the original timestamp and base. Later edits can only update
      // that acknowledged revision, never the original parent of a copy or a peer's newer row.
      retry.suspended = undefined; // only a switch during this replay cancels the follow-up
      retry.revising = !same;
      try { await retry.resume(); } finally { retry.revising = false; }
      if (same || !retry.saved) return retry.saved ?? null;
      if (retry.suspended || store.draft.gen !== gen || store.draft.quoteId !== id) return null;
      prev = retry.saved;
      asNew = false;
    }
  }
  const parentId = store.draft.quoteId;
  const attempt: DraftSave = shallowReactive({
    gen, asNew, body, expected: prev, acceptReceipt: (q) => acceptReceipt(attempt, submitted, q),
  });
  draftSave.value = attempt;
  // Reserve the id once. Pick the number only when the write reaches the head of the queue.
  await persist(id, prev, (cur) => {
    const row = { ...body, no: prev?.no ?? freshNo(cur) };
    attempt.proposedNo = row.no;
    return prev ? cur.map((q) => q.id === id ? row : q) : [...cur, row];
  }, async (rows) => {
    const saved = rows.find((q) => q.id === id);
    if (!saved) return;
    attempt.saved = saved;
    if (draftSave.value === attempt) draftSave.value = undefined;
    if (store.draft.gen === gen && store.draft.quoteId === parentId) {
      if (notice) dismissToast(notice);
      store.draft = { ...store.draft, quoteId: id, quoteRevision: stable({ ...body, no: saved.no }) };
    }
    // Numbering has its own queue. Decide whether to continue a revision at the quote reply,
    // before Undo during a slow settings flush could reactivate a save the user left behind.
    const numbering = prev ? undefined : bumpNextNo(saved.no);
    if (attempt.revising) return;
    if (numbering) await numbering;
    if (store.draft.gen !== gen || !isDirty()) showToast({ title: t("quote.saved", { no: quoteNo(saved.no, intlLocale()) }) });
  }, { draft: attempt });
  return attempt.saved ?? null;
}

export async function deleteQuote(id: string): Promise<void> {
  const i = store.quotes.findIndex((q) => q.id === id);
  const q = store.quotes[i];
  if (!q) return;
  await persist(id, q, (cur) => cur.filter((x) => x.id !== id), () => {
    const token = Symbol();
    deletions.set(id, token);
    showToast({
      title: t("quote.deleted", { no: quoteNo(q.no, intlLocale()) }),
      action: { label: t("common.undo"), run: () => void persist(id, undefined,
        (cur) => [...cur.slice(0, i), q, ...cur.slice(i)], () => { deletions.delete(id); }, { undo: token }) },
    });
  });
}

export async function duplicateQuote(id: string): Promise<void> {
  const q = store.quotes.find((x) => x.id === id);
  if (!q) return;
  const now = new Date().toISOString();
  const copy = { ...q, id: newKey("q"), createdAt: now, updatedAt: now, sheet: sheetNow() };
  await persist(copy.id, undefined, (cur) => [...cur, { ...copy, no: freshNo(cur) }], async (rows) => {
    const saved = rows.find((x) => x.id === copy.id);
    if (!saved) return;
    await bumpNextNo(saved.no);
    showToast({ title: t("quote.duplicated", { no: quoteNo(saved.no, intlLocale()) }) });
  });
}
