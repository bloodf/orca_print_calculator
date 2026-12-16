<script setup lang="ts">
// What the whole calculator page needs said, once each, under the app bar: settings that were reset, unreadable files, the open
// saved quote, Spoolman not answering, plates that may be out of date, where the plates came from, and a quote that is incomplete.
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import { computed } from "vue";
import { OuiBanner } from "@orca-plugins/ui-foundation/src/components";
import { filesText } from "../../files";
import { date, quoteNo } from "../../format";
import { intlLocale, t } from "../../i18n";
import { exportBlock, savedOf } from "../../quoteFlow";
import { closeQuote, useCurrentSlice } from "../../state/quotes";
import { canApplySettings, dismissSettingsReset, fetchSpoolman, liveCurrency, locale, plateOrigin, setView, spoolmanDown, store, useNewSlice } from "../../state/store";
import { lead } from "../base/lead";
import { refresh, refreshing } from "./refresh";
import { hero, missingCount } from "../price/priceState";
import { settingLabel } from "../settingLabels";

const frozen = computed(() => !!store.draft.frozenPlates);
const anyStale = computed(() => !frozen.value && store.plates.some((p) => p.stale));
const fileName = computed(() => store.plates.find((p) => p.source === "file")?.fileName ?? "");
// A quote saved in another currency keeps showing in it; mixing it with today's settings could misread every amount, so it only closes.
const otherCurrency = computed(() => (frozen.value && store.draft.currency && store.draft.currency !== liveCurrency.value ? store.draft.currency : null));
const saved = computed(() => (frozen.value ? savedOf() : null));
const open = computed(() => lead(saved.value ? t("quote.openBanner", { no: quoteNo(saved.value.no, intlLocale()), date: date(saved.value.updatedAt, locale.value) }) : t("quote.openDraft")));
const reset = computed(() => lead(t("settings.reset", { names: store.settingsReset.map(settingLabel).join(", ") })));
// Files not read only because OrcaSlicer had no storage folder yet get their own words: nothing is wrong with them.
const notLoaded = computed(() => store.unreadable.filter((f) => store.unloaded.includes(f) && !store.busy.includes(f)));
const broken = computed(() => store.unreadable.filter((f) => !store.unloaded.includes(f) && !store.noLock.includes(f)));
const busyFiles = computed(() => store.unreadable.filter((f) => store.busy.includes(f)));
const lockless = computed(() => store.unreadable.filter((f) => store.noLock.includes(f)));
const inUse = computed(() => lead(t("host.busy", { files: filesText(busyFiles.value) })));
const noLock = computed(() => lead(t("host.noLock", { files: filesText(lockless.value) })));
const unreadable = computed(() => lead(t("host.unreadable", { files: filesText(broken.value) })));
const waiting = computed(() => lead(t("host.notLoaded", { files: filesText(notLoaded.value) })));
const off = computed(() => lead(t("spoolman.offlineAlert")));
const stale = computed(() => lead(t("plates.staleAlert")));
const readError = computed(() => {
  const e = store.readError;
  if (!e) return ["", ""];
  if (e.code === "outside_temp" || e.plate === null) return lead(t("plates.readOutside"));
  return lead(t(e.code === "denied" ? "plates.readDenied" : "plates.readFailed", { n: e.plate + 1 }));
});
// an import that landed while this quote was open waits like a new slice, but names its file
const pendingText = computed(() => {
  const file = store.pendingPlates?.find((p) => p.source === "file")?.fileName;
  return file ? t("plates.newImport", { file }) : t("plates.newSlice");
});
const origin = computed(() => lead(store.pendingPlates ? pendingText.value : t("plates.fromFile", { file: fileName.value })));
// A price that leaves something out. In one column the price is below the fold, so the page says it here; beside the plates
// the price panel says it itself and CalculatorView hides this banner.
const incomplete = computed(() => hero.value.kind === "price" && missingCount.value > 0);
const blocked = computed(() => !!exportBlock());
// Each notice can be closed; its key names what it is about, so it comes back when that changes, not on every refresh.
// `show` binds it to its condition: when that clears the close is forgotten, so the same problem returning later shows again.
const close = computed(() => t("common.close"));
const sliceKey = (plates: readonly { index: number; seconds: number | null }[] | null): string => (plates ?? []).map((p) => `${p.index}:${p.seconds}`).join(",");
const keys = computed(() => ({
  unreadable: `unreadable:${broken.value.join(",")}`,
  notLoaded: `not-loaded:${notLoaded.value.join(",")}`,
  busy: `busy:${busyFiles.value.join(",")}`,
  noLock: `no-lock:${lockless.value.join(",")}`,
  quote: `quote-open:${saved.value?.id ?? "draft"}:${otherCurrency.value ?? ""}:${sliceKey(store.pendingPlates)}`,
  offline: `spoolman-down:${store.settings.spoolman.url}:${store.spoolman.error ?? ""}`,
  readError: `read-error:${store.readError?.plate}:${store.readError?.code}`,
  stale: `stale:${store.plates.filter((p) => p.stale).map((p) => p.index).join(",")}`,
  origin: `origin:${fileName.value}:${sliceKey(store.pendingPlates)}`,
  pending: `new-slice:${sliceKey(store.pendingPlates)}`,
  incomplete: `incomplete:${missingCount.value}:${blocked.value}`,
}));
</script>

<template>
  <OuiBanner v-if="store.settingsReset.length" tone="warn" :title="reset[0]" data-settings-reset dismissible :close-label="close" @dismiss="dismissSettingsReset">{{ reset[1] }}</OuiBanner>
  <OuiBanner :show="broken.length > 0" tone="error" :title="unreadable[0]" data-unreadable dismissible :dismiss-key="keys.unreadable" :close-label="close">{{ unreadable[1] }}</OuiBanner>
  <OuiBanner :show="busyFiles.length > 0" tone="info" :title="inUse[0]" data-busy dismissible :dismiss-key="keys.busy" :close-label="close">{{ inUse[1] }}</OuiBanner>
  <OuiBanner :show="lockless.length > 0" tone="error" :title="noLock[0]" data-no-lock dismissible :dismiss-key="keys.noLock" :close-label="close">{{ noLock[1] }}</OuiBanner>
  <OuiBanner :show="notLoaded.length > 0" tone="info" :title="waiting[0]" data-not-loaded dismissible :dismiss-key="keys.notLoaded" :close-label="close">{{ waiting[1] }}</OuiBanner>
  <OuiBanner :show="frozen" tone="info" :title="open[0]" data-quote-banner dismissible :dismiss-key="keys.quote" :close-label="close">
    {{ open[1] }} <span v-if="otherCurrency">{{ t("quote.currencyNote", { old: otherCurrency, now: liveCurrency }) }} </span><span v-else-if="!canApplySettings">{{ t("quote.currencyConflict") }} </span><span v-if="store.pendingPlates">{{ pendingText }}</span>
    <template #actions>
      <Button v-if="canApplySettings" severity="secondary" size="small" type="button" @click="useCurrentSlice">{{ t("quote.useCurrent") }}</Button>
      <Button severity="secondary" size="small" type="button" @click="closeQuote">{{ t("quote.close") }}</Button>
    </template>
  </OuiBanner>
  <OuiBanner :show="spoolmanDown" tone="warn" :title="off[0]" data-spoolman-offline dismissible :dismiss-key="keys.offline" :close-label="close">
    {{ off[1] }}
    <template #actions>
      <Button severity="secondary" size="small" type="button" @click="fetchSpoolman(false)">{{ t("spoolman.retry") }}</Button>
      <Button text severity="secondary" size="small" type="button" @click="setView('settings')">{{ t("nav.settings") }}</Button>
    </template>
  </OuiBanner>
  <OuiBanner :show="!!store.readError" tone="error" :title="readError[0]" data-read-error dismissible :dismiss-key="keys.readError" :close-label="close">{{ readError[1] }}</OuiBanner>
  <OuiBanner :show="anyStale" tone="warn" :title="stale[0]" data-stale dismissible :dismiss-key="keys.stale" :close-label="close">
    {{ stale[1] }}
    <template #actions><Button severity="secondary" size="small" type="button" :aria-busy="refreshing ? 'true' : undefined" data-stale-refresh @click="refresh">{{ t("plates.refresh") }}</Button></template>
  </OuiBanner>
  <OuiBanner :show="plateOrigin === 'import' && !frozen" tone="info" :title="origin[0]" data-origin dismissible :dismiss-key="keys.origin" :close-label="close">
    {{ origin[1] }}
    <template v-if="store.pendingPlates" #actions><Button severity="secondary" size="small" type="button" @click="useNewSlice">{{ t("plates.useNewSlice") }}</Button></template>
  </OuiBanner>
  <OuiBanner :show="plateOrigin !== 'import' && !!store.pendingPlates && !frozen" tone="info" :title="pendingText" data-origin dismissible :dismiss-key="keys.pending" :close-label="close">
    <template #actions><Button severity="secondary" size="small" type="button" @click="useNewSlice">{{ t("plates.useNewSlice") }}</Button></template>
  </OuiBanner>
  <OuiBanner :show="incomplete" id="quote-incomplete" tone="warn" :title="t('price.incompleteTitle', { n: missingCount })" data-incomplete-banner dismissible :dismiss-key="keys.incomplete" :close-label="close">
    {{ t("price.incompleteBody") }}{{ blocked ? ` ${t("price.incompleteBlocked")}` : "" }}
  </OuiBanner>
</template>
