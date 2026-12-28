// What the working quote holds that is not on disk (docs/ux.md §7.2).
import { computed, shallowRef } from "vue";
import { currency, derived, seen, store } from "./store";
import { newDraft } from "./defaults";
import { hasInvalidFields } from "./invalid";
import type { Draft, SavedQuote } from "./types";

/** JSON with sorted keys: two equal values never differ just because their keys were built in another order. */
export const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

export const revisionOf = (rows: unknown, id: string): string =>
  stable(Array.isArray(rows) ? rows.find((q) => q?.id === id) ?? null : null);

/** After a rejected write the exact row must be unique, including among unreadable rows. */
export function matchesRevision(rows: unknown, id: string, revision: string | undefined): boolean {
  const matches = Array.isArray(rows) ? rows.filter((q) => q?.id === id) : [];
  return matches.length === 1 && stable(matches[0]) === revision;
}

// A draft keeps the same save through edits and Undo. Only its own retry notice can resume the write.
export type DraftSave = {
  gen: number; asNew: boolean; body: Omit<SavedQuote, "no">; expected?: SavedQuote; suspended?: Draft;
  resume?: () => Promise<void>; retryToast?: number; timedOut?: boolean; revising?: boolean; conflict?: boolean; saved?: SavedQuote;
  recovery?: "reading" | "unverified";
  /** A read can acknowledge the write while a different form is active. */
  acceptReceipt: (q: SavedQuote) => void; recovered?: Draft; proposedNo?: number;
};
export const draftSave = shallowRef<DraftSave>();
// Keep an acknowledged receipt for the same form. It no longer makes the form dirty.
export const pendingSave = computed(() => draftSave.value?.gen === store.draft.gen && !draftSave.value.saved ? draftSave.value : undefined);

/** A get_state can finish on either side of the timeout. Leave a different active draft alone. */
export function settleReadReceipt(): void {
  const save = draftSave.value;
  if (!save || save.saved || save.retryToast === undefined || store.quotes !== store.confirmedQuotes) return;
  const q = confirmedReceipt(save);
  if (q) save.acceptReceipt(q);
}

/** Only a unique accepted row can settle a timeout. An edit keeps its number. The host can renumber a create. */
export function confirmedReceipt(save: DraftSave): SavedQuote | undefined {
  if (!save.timedOut || save.conflict || store.quotesNeedReload) return;
  const q = store.confirmedQuotes.find((row) => row.id === save.body.id);
  if (!q) return;
  const revision = stable({ ...save.body, no: save.expected?.no ?? q.no });
  if (stable(q) === revision && matchesRevision(seen.quotes, q.id, revision)) return q;
}

/** The user can explicitly open the visible row. An optimistic write can also change that row before the
 * confirmed base moves. Neither is a conflict until a different revision replaces the one we started from. */
const draftId = computed(() => store.draft.quoteId);
const activeRow = computed(() => store.quotes.find((q) => q.id === draftId.value));
const confirmed = computed(() => draftId.value === null ? null : revisionOf(seen.quotes, draftId.value));
export const draftConflict = computed(() => {
  const { quoteId, quoteRevision } = store.draft;
  const save = pendingSave.value;
  if (save?.conflict) return true;
  if (quoteId === null) return false;
  // While a rejected batch is being checked, Save, Print and CSV are already disabled by saveBusy.
  if ((store.quotesNeedReload && save?.recovery !== "reading") || !activeRow.value) return true;
  if (save?.recovery === "unverified") return !matchesRevision(seen.quotes, quoteId, quoteRevision);
  if (save?.body.id === quoteId && confirmedReceipt(save)) return false;
  return Array.isArray(seen.quotes) && confirmed.value !== quoteRevision && stable(activeRow.value) !== quoteRevision;
});

/** A newer row with the same id is not the saved record behind the working quote. */
export const savedOf = (): SavedQuote | null => draftConflict.value ? null : pendingSave.value?.expected ?? activeRow.value ?? null;

/** Working quote differs from its saved record (price inputs, channel, currency, title, customer, note, part photo, or a confirmed zero). */
export function isDirty(): boolean {
  if (pendingSave.value) return true;
  const q = savedOf();
  const d = store.draft;
  return !q || !!q.needsReview !== (!!d.needsReview || hasInvalidFields.value)
    || q.title !== d.title || q.customer !== d.customer || q.note !== d.note || (q.image ?? "") !== (d.image ?? "")
    // Opening supplies one for an omitted unitsPerSet. Only this comparison uses that default, never the revision or save base.
    || stable(q.input.unitsPerSet === undefined ? { ...q.input, unitsPerSet: 1 } : q.input) !== stable(derived.value.quoteInput)
    || q.channelId !== derived.value.selectedChannelId || q.currency !== currency.value // the input holds every compared channel, not which one is sold
    || stable(q.plates) !== stable(derived.value.snapshots); // a gap confirmed on the open quote is an edit
}

/** What the user typed or chose in a draft, minus plate controls still at their defaults (the list creates those on its own). */
const workOf = (d: Draft) => ({
  title: d.title, customer: d.customer, note: d.note, image: d.image ?? "", channelId: d.channelId, quantity: d.quantity, unitsPerSet: d.unitsPerSet,
  plates: Object.fromEntries(Object.entries(d.plates).filter(([, c]) => !(c.include && c.copies === 1))),
  overrides: d.overrides, extras: d.extras, discountTiers: d.discountTiers, frozenPlates: d.frozenPlates, frozenInput: d.frozenInput ?? null,
});

/**
 * True when replacing the working quote would throw something away: an open saved quote edited since it was saved, or a quote
 * that was never saved and holds anything the user entered. A clean quote, or an untouched blank one, is nothing to lose.
 */
export function hasUnsavedWork(): boolean {
  if (pendingSave.value || draftConflict.value) return true;
  if (savedOf()) return isDirty();
  return stable(workOf(store.draft)) !== stable(workOf(newDraft(store.settings, store.draft.initialTitle)));
}
