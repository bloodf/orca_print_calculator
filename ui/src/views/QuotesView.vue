<script setup lang="ts">
// Saved quotes: search, reopen, duplicate, print, CSV, delete with undo. Frozen snapshots, never recomputed here.
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import IconField from "@orca-plugins/ui-foundation/src/ui/IconField.vue";
import InputIcon from "@orca-plugins/ui-foundation/src/ui/InputIcon.vue";
import InputText from "@orca-plugins/ui-foundation/src/ui/InputText.vue";
import Menu from "@orca-plugins/ui-foundation/src/ui/Menu.vue";
import { computed, ref } from "vue";
import { OuiBanner, OuiEmpty, OuiIcon, OuiPanel, OuiThumb, OuiToolbar, type OuiIconData } from "@orca-plugins/ui-foundation/src/components";
import * as I from "@orca-plugins/ui-foundation/src/icons";
import { lead } from "../components/base/lead";
import { count, date, money, percent, quoteNo, quoteTitle } from "../format";
import { intlLocale, t } from "../i18n";
import { exportQuote, exportQuoteList, printQuote } from "../quoteFlow";
import { currentQuote, deleteQuote, duplicateQuote, openQuote, reloadQuotes, resumableDraft, saveBusy } from "../state/quotes";
import { setView, store } from "../state/store";
import type { SavedQuote } from "../state/types";
import LastExport from "../components/quotes/LastExport.vue";

const q = ref("");
const loc = computed(() => intlLocale());
// An unchanged row keeps its object identity across an optimistic list write.
const pending = computed(() => store.quotes !== store.confirmedQuotes ? new Map(store.quotes.map((row) => [row.id, row])) : null);
function unavailable(row: SavedQuote, opening = false): boolean {
  if (store.quotesNeedReload) return true;
  if (!pending.value) return false;
  const proposed = pending.value.get(row.id);
  // Opening may resume an existing draft. Never pass that draft to a saved-row menu.
  return proposed !== row && !(opening && proposed && resumableDraft(proposed));
}
// Newest number first. Numbers only grow, so saving changes never moves a quote; the Date column is its last save.
const sorted = computed(() => [...store.confirmedQuotes].sort((a, b) => b.no - a.no || (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)));
const shown = computed(() => {
  const needle = q.value.trim().toLowerCase();
  if (!needle) return sorted.value;
  return sorted.value.filter((x) => [x.title, x.customer, quoteNo(x.no, loc.value), String(x.no)].some((s) => s.toLowerCase().includes(needle)));
});
// The row menu is the foundation's popup Menu (menu/menuitem roles, arrow keys, Esc, focus back to the trigger); `target` is the row it was opened for.
const menu = ref<InstanceType<typeof Menu> | null>(null);
const target = ref<SavedQuote | null>(null);
const run = (fn: (x: SavedQuote) => unknown): void => { const x = target.value; if (x && currentQuote(x)) void fn(x); };
const items = computed(() => [
  { key: "dup", label: t("quotes.duplicate"), glyph: I.copy, command: () => run((x) => duplicateQuote(x.id)) },
  { key: "print", label: t("quote.print"), glyph: I.file, command: () => run(printQuote) },
  { key: "csv", label: t("quote.csv"), glyph: I.download, command: () => run((x) => exportQuote("csv", x)) },
  { key: "del", label: t("quotes.delete"), glyph: I.trash, danger: true, command: () => run((x) => deleteQuote(x.id)) },
]);
function openMenu(quote: SavedQuote, e: Event): void { target.value = quote; menu.value?.toggle(e); }
const goCalc = (): void => setView("calc");
const skipped = computed(() => lead(t("quotes.skipped", { n: store.skippedQuotes })));
</script>

<template>
  <main class="oui-page quotes" tabindex="-1">
    <OuiBanner v-if="store.quotesNeedReload || pending" class="skipped" tone="warn" :title="t(store.quotesNeedReload ? 'quote.reloadFailed' : 'quote.unconfirmed')">
      <template #actions><Button v-if="!saveBusy" severity="secondary" size="small" type="button" @click="reloadQuotes">{{ t("quote.reload") }}</Button></template>
    </OuiBanner>
    <OuiBanner :show="store.skippedQuotes > 0" class="skipped" tone="warn" dismissible :dismiss-key="`skipped-quotes:${store.skippedQuotes}`" :close-label="t('common.close')" :title="skipped[0]">{{ skipped[1] }}</OuiBanner>
    <OuiPanel class="q-panel" :icon="I.receipt" tone="lime" flush :meta="t('quotes.count', { n: store.confirmedQuotes.length })" aria-labelledby="quotes-title">
      <template #title><span id="quotes-title" tabindex="-1" data-view-title>{{ t("quotes.title") }}</span></template>
      <OuiToolbar v-if="store.confirmedQuotes.length" :label="t('quotes.title')" :summary="q.trim() && shown.length ? t('quotes.count', { n: shown.length }) : undefined">
        <IconField class="search">
          <InputIcon><OuiIcon :icon="I.search" :size="14" /></InputIcon>
          <InputText v-model="q" type="search" size="small" :aria-label="t('quotes.search')" :placeholder="t('quotes.search')" fluid />
        </IconField>
        <template v-if="shown.length" #end>
          <Button severity="secondary" size="small" type="button" :disabled="store.quotesNeedReload" :title="t('quotes.exportListHelp')" @click="exportQuoteList(shown)"><OuiIcon :icon="I.download" :size="14" /><span>{{ t("quotes.exportList") }}</span></Button>
        </template>
      </OuiToolbar>
      <LastExport class="last" />
      <OuiEmpty v-if="!store.confirmedQuotes.length" :icon="I.receipt" :title="t('empty.quote.title')" :text="t('empty.quote.body')">
        <template #actions><Button type="button" @click="goCalc"><OuiIcon :icon="I.calculator" :size="14" /><span>{{ t("empty.quote.action") }}</span></Button></template>
      </OuiEmpty>
      <div v-else-if="!shown.length" class="none" role="status"><OuiEmpty compact :icon="I.search" tone="neutral" :title="t('quotes.noMatch', { q: q.trim() })" /></div>
      <div v-else class="oui-table-wrap list">
        <table class="oui-table" aria-labelledby="quotes-title">
          <thead>
            <tr>
              <th scope="col">{{ t("quotes.col.no") }}</th><th scope="col">{{ t("quotes.col.title") }}</th>
              <th scope="col" class="opt2">{{ t("quotes.col.date") }}</th><th scope="col" class="oui-num opt2">{{ t("quotes.col.qty") }}</th><th scope="col" class="opt">{{ t("quotes.col.channel") }}</th>
              <th scope="col" class="oui-num">{{ t("quotes.col.total") }}</th><th scope="col" class="oui-num opt">{{ t("quotes.col.margin") }}</th><th scope="col"><span class="oui-sr">{{ t("quotes.col.actions") }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="x in shown" :key="x.id">
              <td class="num no">{{ quoteNo(x.no, loc) }}</td>
              <td><div class="item"><OuiThumb v-if="x.image" class="photo" :src="x.image" :size="40" :alt="t('quote.photoOf', { title: quoteTitle(x, loc) })" data-testid="quote-row-photo" /><div class="what"><Button text severity="secondary" type="button" class="title" :disabled="unavailable(x, true)" :title="quoteTitle(x, loc)" data-quote-title @click="openQuote(x.id)"><span class="oui-strong oui-truncate">{{ quoteTitle(x, loc) }}</span></Button><span class="oui-meta oui-truncate cust">{{ x.customer || "—" }}</span></div></div></td>
              <td class="num opt2">{{ date(x.updatedAt, loc) }}</td>
              <td class="num oui-num opt2">{{ count(x.summary.quantity, loc) }}</td>
              <td class="opt"><span class="oui-chip chan">{{ x.summary.channelName }}</span></td>
              <td class="num oui-num oui-strong">{{ money(x.summary.grandTotal, x.currency, loc) }}</td>
              <td class="num oui-num oui-muted opt">{{ percent(x.summary.marginBp, loc) }}</td>
              <td class="acts">
                <Button severity="secondary" size="small" type="button" :disabled="unavailable(x, true)" @click="openQuote(x.id)">{{ t("quotes.open") }}</Button>
                <Button text severity="secondary" type="button" class="icon-btn-sm" :disabled="unavailable(x)" :aria-label="t('quotes.more', { no: quoteNo(x.no, loc) })" aria-haspopup="menu" @click="openMenu(x, $event)"><OuiIcon :icon="I.more" /></Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </OuiPanel>
    <Menu ref="menu" popup :model="items" :aria-label="target ? t('quotes.more', { no: quoteNo(target.no, loc) }) : t('quotes.col.actions')" class="opc-menu">
      <template #item="{ item, props }">
        <a v-bind="props.action" class="mi" :class="{ danger: (item as { danger?: boolean }).danger }"><OuiIcon :icon="(item as { glyph: OuiIconData }).glyph" :size="14" /><span>{{ item.label }}</span></a>
      </template>
    </Menu>
  </main>
</template>

<style scoped>
.quotes:focus { outline: none; }
.q-panel { width: 100%; max-width: 1280px; margin-inline: auto; }
.last { padding: var(--oui-s1) var(--oui-s3); }
.skipped { width: 100%; max-width: 1280px; margin-inline: auto; }
.item { display: flex; align-items: center; gap: var(--oui-s2); min-width: 0; }
.what { display: grid; gap: 1px; max-width: 340px; min-width: 0; }
.what > * { display: block; }
/* the title opens the quote too (the Open button stays for clarity): it reads as the title it is, underlined on hover */
.what :deep(.title) { display: block; height: auto; min-height: 0; padding: 0; border: 0; max-width: 100%; color: inherit; font: inherit; line-height: inherit; text-align: start; }
.what :deep(.title:hover) { text-decoration: underline; }
.what :deep(.title > span) { display: block; }
.acts { text-align: end; white-space: nowrap; }
.acts > * + * { margin-inline-start: 4px; }
.list tbody tr:hover { background: var(--oui-raised); }
/* narrow window or zoom: channel and margin give way so the Open button stays inside the window (both are on the opened quote) */
@container oui-page (max-width: 860px) { .opt { display: none; } }
@container oui-page (max-width: 660px) { .opt2 { display: none; } }
.none { padding: var(--oui-s2) var(--oui-s3); }
.mi { display: flex; align-items: center; gap: 8px; padding: 6px 12px; color: inherit; text-decoration: none; cursor: pointer; }
.mi.danger { color: var(--oui-danger); }
</style>
