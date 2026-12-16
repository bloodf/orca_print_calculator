<script setup lang="ts">
// In-tab quote preview, a sub-state of Calculator (docs/ux.md §5.3). Only the sheet prints (theme.css hides .app-chrome).
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { elOf } from "../base/el";
import { OuiBanner, OuiIcon } from "@orca-plugins/ui-foundation/src/components";
import * as I from "@orca-plugins/ui-foundation/src/icons";
import { lead } from "../base/lead";
import Segmented from "../base/Segmented.vue";
import { t } from "../../i18n";
import type { MessageKey } from "../../i18n/messages";
import { exportBlock, exportQuote, savedExportBlock, sheetFor } from "../../quoteFlow";
import { buildSheetModel } from "../../quoteExport";
import { closePreview, currency, derived, patchSettings, plateOrigin, store } from "../../state/store";
import type { SheetDetails } from "../../state/types";
import { gotoSettings } from "../costs/shared";
import QuoteSheet from "./QuoteSheet.vue";

const mode = computed({
  get: () => store.settings.ui.sheetMode,
  set: (v) => patchSettings((s) => ({ ui: { ...s.ui, sheetMode: v } })),
});
const now = new Date().toISOString();
const saved = computed(() => store.previewQuote);
const sheetFields = Object.entries({
  payment: "sheet.payment", validityDays: "sheet.validityPeriod", shopName: "sheet.shopName", taxId: "sheet.taxId",
  phone: "sheet.phone", email: "sheet.email", website: "sheet.website", address: "sheet.address",
  footer: "sheet.footer", accent: "sheet.accent",
} satisfies Record<keyof SheetDetails, MessageKey>);
const sheetOrigin = computed(() => {
  if (!saved.value) return null;
  // Match the spread in sheetFor: even an empty string or zero overrides the current setting.
  const keys = Object.keys(saved.value.sheet ?? {});
  const missing = sheetFields.filter(([key]) => !keys.includes(key));
  const hint = missing.length === sheetFields.length ? "sheet.noSheetHint"
    : missing.length ? "sheet.partialHint" : "sheet.frozenHint";
  const current = missing.map(([, label]) => t(label));
  if (!keys.includes("logo")) current.push(t("sheet.logo"));
  if (!keys.includes("showMade")) current.push(t("sheet.appCredit"));
  current.push(t("header.language"), t("sheet.detailLevel"));
  return { hint: t(hint), current: current.join(" · ") };
});
const model = computed(() => {
  if (saved.value) return sheetFor(saved.value, mode.value === "itemized");
  const d = derived.value;
  const sel = d.selected;
  if (!d.result.ok || !sel || !sel.ok) return null;
  return buildSheetModel({
    no: null, dateIso: now, title: store.draft.title,
    customer: store.draft.customer, note: store.draft.note, currency: currency.value, // the draft's currency: the saved quote's while frozen, today's after Use current slice
    plates: d.quoteInput.plates, quantity: store.draft.quantity, result: d.result, selected: sel,
    sheet: store.settings.sheet, itemized: mode.value === "itemized",
  });
});
// Same barrier as the Print and CSV buttons: an incomplete quote never reaches a sheet, a file or a printer.
const block = computed(() => saved.value ? savedExportBlock(saved.value) : exportBlock());
const stale = computed(() => !store.draft.frozenPlates && store.plates.some((p) => p.stale));
const imported = computed(() => plateOrigin.value === "import");
const staleKey = computed(() => store.plates.filter((p) => p.stale).map((p) => p.index).join(","));
const importKey = computed(() => store.plates.find((p) => p.source === "file")?.fileName ?? "");
const back = ref<HTMLElement | null>(null);
const printNow = (): void => { if (model.value && !block.value) window.print(); };
const close = closePreview;
const editDetails = (): void => { close(); gotoSettings("settings-sheet"); };
function onKey(e: KeyboardEvent): void { if (e.key === "Escape") close(); }
onMounted(() => { back.value?.focus(); document.addEventListener("keydown", onKey); });
onBeforeUnmount(() => document.removeEventListener("keydown", onKey));
</script>

<template>
  <main class="preview" :aria-label="t('quote.print')">
    <div class="toolbar app-chrome">
      <Button :ref="(c) => (back = elOf(c))" text type="button" @click="close"><OuiIcon :icon="I.chevronLeft" /><span>{{ t("sheet.back") }}</span></Button>
      <Segmented v-model="mode" small :label="t('quote.print')" :options="[{ value: 'itemized', label: t('sheet.itemized') }, { value: 'summary', label: t('sheet.summary') }]" />
      <span class="grow" />
      <Button text type="button" @click="editDetails"><OuiIcon :icon="I.edit" /><span>{{ t("sheet.editDetails") }}</span></Button>
      <template v-if="!block">
        <Button severity="secondary" type="button" @click="exportQuote('html', saved)"><OuiIcon :icon="I.download" /><span>{{ t("sheet.saveHtml") }}</span></Button>
        <Button type="button" @click="printNow"><OuiIcon :icon="I.file" /><span>{{ t("sheet.printPdf") }}</span></Button>
      </template>
    </div>
    <p v-if="sheetOrigin" class="warn app-chrome sm oui-muted" role="note">
      {{ sheetOrigin.hint }} {{ t("sheet.fromSettings") }}<br>
      <strong>{{ sheetOrigin.current }}</strong>
    </p>
    <OuiBanner :show="stale" class="warn app-chrome" tone="warn" dismissible :dismiss-key="`preview-stale:${staleKey}`" :close-label="t('common.close')" :title="lead(t('sheet.staleWarning'))[0]">{{ lead(t("sheet.staleWarning"))[1] }}</OuiBanner>
    <OuiBanner :show="imported" class="warn app-chrome" tone="info" dismissible :dismiss-key="`preview-imported:${importKey}`" :close-label="t('common.close')" :title="lead(t('sheet.importedWarning'))[0]">{{ lead(t("sheet.importedWarning"))[1] }}</OuiBanner>
    <QuoteSheet v-if="model && !block" :model="model" />
    <p v-else class="oui-muted sm app-chrome none" role="status">{{ t(block || "quote.blockedNoPrice") }}</p>
  </main>
</template>

<style scoped>
.preview { min-height: calc(100vh - 52px); background: var(--oui-background); padding-bottom: 32px; }
.toolbar { display: flex; align-items: center; flex-wrap: wrap; min-height: 44px; padding: 6px 12px; background: var(--oui-surface); border-bottom: 1px solid var(--oui-border); margin-bottom: 16px; }
.toolbar > * + * { margin-left: 8px; }
.grow { flex: 1; }
.warn { width: 720px; max-width: calc(100% - 24px); margin: 0 auto 12px; }
.none { text-align: center; padding: 24px; }
.preview > .quote-sheet { margin-bottom: 0; }
@media (max-width: 759px) { .preview > :deep(.quote-sheet) { max-width: calc(100% - 24px); } }
</style>

<style>
@media print {
  @page { margin: 16mm; }
  html, body { background: #FFFFFF !important; height: auto !important; overflow: visible !important; }
  .preview { background: none !important; min-height: 0 !important; padding: 0 !important; }
}
</style>
