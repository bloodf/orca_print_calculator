<script setup lang="ts">
// The quote's actions, in the price panel's footer: save, print, CSV, and the order total. A blocked print or export is
// disabled and points at its reason (the incomplete notice, or the line here), which is said once.
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import { computed, inject, nextTick, shallowRef, watch } from "vue";
import { dismissToast, OuiIcon } from "@orca-plugins/ui-foundation/src/components";
import * as I from "@orca-plugins/ui-foundation/src/icons";
import { intlLocale, t } from "../../i18n";
import { quoteNo } from "../../format";
import { exportBlock, exportQuote, isDirty, previewDraft, savedOf } from "../../quoteFlow";
import { reloadQuotes, saveBusy, saveQuote } from "../../state/quotes";
import { draftConflict, pendingSave } from "../../state/dirty";
import { patchDraft, setView, store } from "../../state/store";
import { hasInvalidFields } from "../../state/invalid";
import { priced, m } from "../price/priceState";
import LastExport from "./LastExport.vue";

const saved = computed(() => savedOf());
// A revised save supersedes the old button. Switching drafts leaves the other draft's retry available.
watch([() => pendingSave.value?.retryToast, () => store.draft.gen], ([, gen], [toast, previous]) => {
  if (toast && gen === previous) dismissToast(toast);
});

const { target: quoteNoticeTarget, visible: noticeVisible } = inject("quoteNotice", {
  target: shallowRef<HTMLElement | null>(null), visible: shallowRef(false),
});

// Keep the notice and actions together. If they cannot all fit, keep the focused control clear of the price bar.
function revealRecovery(): void {
  const recovery = quoteNoticeTarget.value?.parentElement;
  const active = document.activeElement;
  if (!active || !recovery?.contains(active)) return;
  recovery.scrollIntoView?.({ block: "center" });
  active.scrollIntoView?.({ block: "nearest" });
}

// The host restores focus before removing the card. Its removal can move that button above a short viewport.
watch(noticeVisible, (visible) => { if (!visible) revealRecovery(); }, { flush: "post" });

const actions = shallowRef<HTMLElement | null>(null);
const dirty = computed(() => isDirty());
const editActions = computed(() => saved.value && dirty.value && !pendingSave.value?.asNew ? actions.value : null);
watch([quoteNoticeTarget, editActions], ([target, row], _, onCleanup) => {
  if (target) {
    window.addEventListener("resize", revealRecovery);
    onCleanup(() => window.removeEventListener("resize", revealRecovery));
    return;
  }
  if (!row) return;

  // Reflow can move Save beyond even the old viewport. Remember visibility before it moves.
  const visibleSave = () => {
    const save = document.activeElement;
    if (!(save instanceof HTMLElement) || save.id !== "qa-save" || !row.contains(save)) return null;
    const bar = row.closest(".calc")?.querySelector<HTMLElement>("[data-price-bar]:not([hidden])");
    const style = getComputedStyle(save);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const rect = save.getBoundingClientRect();
    return rect.top >= ring && rect.bottom + ring + (bar?.offsetHeight ?? 0) <= window.innerHeight ? save : null;
  };
  let visible = visibleSave();
  const remember = () => { visible = visibleSave(); };
  const onResize = () => {
    const previous = visible;
    remember();
    if (previous && previous === document.activeElement && !visible) {
      previous.scrollIntoView?.({ block: "nearest" });
      remember();
    }
  };
  row.addEventListener("focusin", remember);
  window.addEventListener("scroll", remember);
  window.addEventListener("resize", onResize);
  onCleanup(() => {
    row.removeEventListener("focusin", remember);
    window.removeEventListener("scroll", remember);
    window.removeEventListener("resize", onResize);
  });
});

// The disabled save button loses focus and is replaced on conflict. Leave an edit made during the wait alone.
let restoreFocus = false;
watch(saveBusy, async (busy) => {
  if (busy) { restoreFocus = document.activeElement?.id === "qa-save"; return; }
  if (!restoreFocus) return;
  await nextTick();
  const save = quoteNoticeTarget.value?.parentElement?.querySelector<HTMLButtonElement>("#qa-save");
  if (!save?.isConnected || document.activeElement !== document.body) return;
  save.focus({ preventScroll: true });
  revealRecovery();
});

const blockKey = computed(() => exportBlock());
const gapBlock = computed(() => blockKey.value === "quote.blockedUnknown" || blockKey.value === "quote.blockedIncomplete");
// where a disabled Print or CSV finds its reason: the list of what is missing, else the line below
const why = computed(() => (!blockKey.value ? undefined : gapBlock.value ? "quote-gaps" : "qa-block"));
const no = computed(() => (saved.value ? quoteNo(saved.value.no, intlLocale()) : ""));
const total = computed(() => (priced.value && store.draft.quantity > 1 ? t("bar.total", { total: m(priced.value.grandTotal), n: store.draft.quantity }) : ""));
</script>

<template>
  <div class="qa" :class="{ recovering: draftConflict }">
    <div ref="actions" class="oui-row actions">
      <template v-if="draftConflict || pendingSave?.asNew">
        <Button id="qa-save" type="button" :disabled="saveBusy" :aria-busy="saveBusy ? 'true' : undefined" @click="saveQuote(true)"><OuiIcon :icon="I.save" :size="14" /><span>{{ t("quote.saveAsNew") }}</span></Button>
        <Button v-if="store.quotesNeedReload" text severity="secondary" type="button" @click="reloadQuotes">{{ t("quote.reload") }}</Button>
        <Button v-else text severity="secondary" type="button" @click="setView('quotes')">{{ t("quote.openList") }}</Button>
      </template>
      <template v-else-if="!saved || dirty">
        <Button id="qa-save" type="button" :disabled="saveBusy" :aria-busy="saveBusy ? 'true' : undefined" @click="saveQuote()"><OuiIcon :icon="I.save" :size="14" /><span>{{ saved ? t("quote.saveChanges") : t("quote.save") }}</span></Button>
        <Button v-if="saved" text severity="secondary" type="button" :disabled="saveBusy" :aria-busy="saveBusy ? 'true' : undefined" @click="saveQuote(true)">{{ t("quote.saveAsNew") }}</Button>
        <Button v-if="pendingSave" text severity="secondary" type="button" @click="setView('quotes')">{{ t("quote.openList") }}</Button>
      </template>
      <template v-else>
        <span class="oui-meta saved"><OuiIcon :icon="I.check" :size="14" tone="success" />{{ t("quote.savedAs", { no }) }}</span>
        <Button text severity="secondary" type="button" :disabled="saveBusy" @click="saveQuote(true)">{{ t("quote.saveAsNew") }}</Button>
        <Button text severity="secondary" type="button" @click="setView('quotes')">{{ t("quote.openList") }}</Button>
      </template>
      <Button severity="secondary" type="button" :disabled="saveBusy || !!blockKey" :aria-describedby="why" data-testid="print" @click="previewDraft">{{ t("quote.print") }}</Button>
      <Button severity="secondary" text type="button" :disabled="saveBusy || !!blockKey" :aria-describedby="why" data-testid="csv" @click="exportQuote('csv')"><OuiIcon :icon="I.download" :size="14" /><span>{{ t("quote.csv") }}</span></Button>
      <span v-if="total" class="oui-meta num total">{{ total }}</span>
    </div>
    <div v-if="draftConflict" ref="quoteNoticeTarget" class="quote-notices" />
    <p v-if="blockKey && !gapBlock" id="qa-block" class="oui-meta" role="status">{{ t(blockKey) }}</p>
    <Button v-if="store.draft.needsReview && !hasInvalidFields" text type="button" @click="patchDraft({ needsReview: false })">{{ t("quote.confirmEdits") }}</Button>
    <LastExport />
  </div>
</template>

<style scoped>
.qa { flex: 1 1 auto; display: grid; gap: var(--oui-s1); min-width: 0; }
.quote-notices { min-width: 0; margin-block: var(--oui-s1); }
.quote-notices :deep(.oui-toasts) { position: relative; inset: auto; z-index: auto; width: 100%; max-height: none; }
.quote-notices:empty { display: none; }
.recovering :deep(button) { scroll-margin-block: 88px 68px; }
@media (max-width: 931px) {
  .recovering :deep(button) { scroll-margin-block-start: var(--oui-s3); }
}
.saved { display: inline-flex; align-items: center; gap: var(--oui-s1); }
.total { margin-inline-start: auto; }
</style>
