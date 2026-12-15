// Replacing the working quote (close, open another, take the current slice, host switched project) never loses unsaved work
// silently: when there was some, the old state is kept whole and a toast offers Undo (docs/ux.md §7.2, same pattern as deleting a quote).
import { t } from "../i18n";
import { draftSave, hasUnsavedWork, pendingSave, stable } from "./dirty";
import { store } from "./store";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import type { Draft, HostPlate } from "./types";

type Snap = { draft: Draft; plates: HostPlate[]; pending: HostPlate[] | null };
const snap = (): Snap => ({ draft: store.draft, plates: store.plates, pending: store.pendingPlates });

/** The usual Undo window. A pending save can take longer to settle. */
const UNDO_MS = 15000;

/**
 * Run `change`, which replaces the working quote. With unsaved work in it, afterwards offer Undo with the whole previous draft
 * (customer, notes, edited values, confirmed zeros, quote id). Undo only applies while the draft is still exactly what `change`
 * produced: any newer edit wins and nothing is overwritten. `withPlates` also restores the plates the change swapped out
 * (not for a host-driven project switch, whose old plates are gone for good), and only if the host has sent none since.
 */
export function changeDraft(change: () => void, messageKey: string, opts: { withPlates?: boolean } = {}): void {
  const had = hasUnsavedWork();
  const before = snap();
  const save = pendingSave.value;
  change();
  if (!had) return;
  const after = snap();
  if (save && save.gen !== after.draft.gen) save.suspended = before.draft;
  const revision = stable(after.draft);
  const afterSave = pendingSave.value;
  showToast({
    title: t(messageKey),
    timeout: save ? 0 : UNDO_MS, // a host timeout alone can outlast the normal Undo window
    action: {
      label: t("common.undo"),
      run: () => {
        if (stable(store.draft) !== revision || pendingSave.value !== afterSave) { showToast({ title: t("draft.undoStale") }); return; }
        // A confirming read already restored the issued inputs. An ordinary late reply only binds the id.
        const saved = save?.saved;
        const recovered = save?.recovered;
        draftSave.value = saved && !recovered ? undefined : save;
        if (save && recovered) save.recovered = undefined;
        store.draft = recovered ?? (saved ? { ...before.draft, quoteId: saved.id, quoteRevision: stable({ ...save.body, no: saved.no }) } : before.draft);
        if (opts.withPlates !== false && store.plates === after.plates && store.pendingPlates === after.pending) {
          store.plates = before.plates;
          store.pendingPlates = before.pending;
        }
        showToast({ title: t("draft.restored") });
      },
    },
  });
}

/**
 * An Undo action for an edit inside the working quote: it only runs while that same quote is still open. After a close, a switch
 * to another quote or a new slice it would change the wrong quote, so it says so and changes nothing.
 */
export function inThisDraft(run: () => void): () => void {
  const gen = store.draft.gen;
  return () => { if (store.draft.gen === gen) run(); else showToast({ title: t("draft.undoStale") }); };
}
