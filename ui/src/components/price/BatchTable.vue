<script setup lang="ts">
// "Batch pricing": one row per discount tier plus the current quantity, priced on the selected channel.
// The discount cell shows what the customer really gets after rounding; the nominal tier is a second muted line.
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import { computed, useId } from "vue";
import { t } from "../../i18n";
import { derived, patchDefaults, patchDraft, result, store } from "../../state/store";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import { OuiIcon } from "@orca-plugins/ui-foundation/src/components";
import * as I from "@orca-plugins/ui-foundation/src/icons";
import Section from "../base/Section.vue";
import type { ChannelOk, ChannelQuote } from "../../engine/quote";
import DiscountTierEditor from "./DiscountTierEditor.vue";
import { belowTargetText } from "./flagList";
import { channelProblemSentence, m, pct, signed, useCompact, useOpen } from "./priceState";

const open = useOpen("batch", () => store.draft.quantity > 1 || store.draft.discountTiers.length > 0);
// The panel is 340-440 px everywhere except the full-width narrow layout (600-899): five columns with short headers, so Order profit and
// unit margin are always visible. In compact mode cost and total sit beneath each price row.
const compact = useCompact();
const details = useId();
const selectedId = computed(() => derived.value.selectedChannelId);
const selectedName = computed(() => derived.value.quoteInput.channels.find((c) => c.id === selectedId.value)?.name ?? "");
const rows = computed(() => {
  const r = result.value;
  if (!r.ok) return [];
  return r.batchTable.map((row) => ({ q: row.quantity, cost: row.unitCostAtQuantity, ch: row.channels.find((c: ChannelQuote) => c.id === selectedId.value) }));
});

const underTarget = (c: ChannelOk): boolean => c.flags.belowTarget && !c.flags.belowBreakEven;
const tierDiffers = (c: ChannelOk): boolean => pct(c.discountBp) !== pct(c.effectiveDiscountBp); // identical text would read as noise
const edited = computed(() => JSON.stringify(store.draft.discountTiers) !== JSON.stringify(store.settings.defaults.discountTiers)); // offers "Save as defaults"
/** Reset goes back to the open saved quote's own tiers, or today's defaults on a new quote. */
const ownTiers = () => (store.draft.frozenDefaults ?? store.settings.defaults).discountTiers;
const saveDefaults = (): void => {
  patchDefaults({ discountTiers: store.draft.discountTiers.map((x) => ({ ...x })) });
  showToast({ title: t("section.savedDefaults") });
};
</script>

<template>
  <Section id="batch" :title="t('batch.title')" variant="flush" :open="open" @update:open="(v) => (open = v)">
    <div class="oui-table-wrap">
      <table data-dense class="oui-table batch">
        <caption class="oui-sr">{{ t("batch.caption", { channel: selectedName }) }}</caption>
        <thead>
          <tr>
            <th scope="col" class="oui-num" :title="compact ? t('batch.quantity') : undefined"><span :aria-hidden="compact ? 'true' : undefined">{{ t(compact ? "batch.quantityShort" : "batch.quantity") }}</span><span v-if="compact" class="oui-sr">{{ t("batch.quantity") }}</span></th>
            <th scope="col" class="oui-num">{{ t("batch.discount") }}</th>
            <th v-if="!compact" scope="col" class="oui-num">{{ t("batch.unitCost") }}</th>
            <th scope="col" class="oui-num" :title="compact ? t('batch.unitPrice') : undefined"><span :aria-hidden="compact ? 'true' : undefined">{{ t(compact ? "batch.unitPriceShort" : "batch.unitPrice") }}</span><span v-if="compact" class="oui-sr">{{ t("batch.unitPrice") }}</span></th>
            <th v-if="!compact" scope="col" class="oui-num">{{ t("batch.orderTotal") }}</th>
            <th scope="col" class="oui-num" :title="compact ? t('batch.orderProfit') : undefined"><span :aria-hidden="compact ? 'true' : undefined">{{ t(compact ? "batch.orderProfitShort" : "batch.orderProfit") }}</span><span v-if="compact" class="oui-sr">{{ t("batch.orderProfit") }}</span></th>
            <th scope="col" class="oui-num">{{ t("batch.unitMargin") }}</th>
          </tr>
        </thead>
        <tbody v-for="row in rows" :key="row.q">
          <tr :class="{ cur: row.q === store.draft.quantity }" :data-q="row.q">
            <td class="oui-num num"><Button type="button" text size="small" class="qbtn num" :aria-describedby="compact && row.ch?.ok ? `${details}-${row.q}` : undefined" @click="patchDraft({ quantity: row.q })">{{ row.q }}</Button><span v-if="row.q === store.draft.quantity" class="oui-sr">{{ ` ${t("batch.current")}` }}</span></td>
            <template v-if="row.ch && row.ch.ok">
              <td class="oui-num num disc" data-cell="discount">
                <span class="eff">{{ row.ch.effectiveDiscountBp > 0 ? pct(row.ch.effectiveDiscountBp) : "—" }}</span>
                <span v-if="tierDiffers(row.ch)" class="sm oui-muted nominal">{{ t("batch.nominal", { pct: pct(row.ch.discountBp) }) }}</span>
              </td>
              <td v-if="!compact" class="oui-num num">{{ m(row.cost) }}</td>
              <td class="oui-num num">{{ m(row.ch.price) }}</td>
              <td v-if="!compact" class="oui-num num">{{ m(row.ch.grandTotal) }}</td>
              <td class="oui-num num" :class="{ bad: row.ch.flags.orderBelowBreakEven }" data-cell="orderProfit">{{ signed(row.ch.orderProfit) }}<span v-if="row.ch.flags.orderBelowBreakEven" class="oui-sr">{{ ` ${t("batch.loss")}` }}</span></td>
              <td class="oui-num num" :class="{ bad: row.ch.flags.belowBreakEven }" data-cell="margin">
                <span v-if="underTarget(row.ch)" class="tgt" :title="belowTargetText(row.ch, derived.quoteInput, pct)" data-icon="belowTarget"><OuiIcon :icon="I.info" /></span>{{ pct(row.ch.marginBp) }}<span v-if="row.ch.flags.belowBreakEven" class="oui-sr">{{ ` ${t("batch.loss")}` }}</span>
              </td>
            </template>
            <td v-else :colspan="compact ? 4 : 6" class="oui-muted sm">{{ row.ch && !row.ch.ok ? channelProblemSentence(row.ch) : "" }}</td>
          </tr>
          <tr v-if="compact && row.ch?.ok" class="detail" :class="{ cur: row.q === store.draft.quantity }">
            <td colspan="5">
              <dl :id="`${details}-${row.q}`">
                <div><dt class="oui-muted">{{ t("batch.unitCost") }}</dt><dd class="num">{{ m(row.cost) }}</dd></div>
                <div><dt class="oui-muted">{{ t("batch.orderTotal") }}</dt><dd class="num">{{ m(row.ch.grandTotal) }}</dd></div>
              </dl>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="editor">
      <DiscountTierEditor
        :key="store.draft.gen" :model-value="store.draft.discountTiers" :default-value="ownTiers()"
        @update:model-value="(v) => patchDraft({ discountTiers: v })" @reset="patchDraft({ discountTiers: ownTiers().map((x) => ({ ...x })) })"
      />
      <Button v-if="edited" text type="button" class="save" @click="saveDefaults">{{ t("section.saveDefaults") }}</Button>
    </div>
  </Section>
</template>

<style scoped>
.batch th, .batch td { padding-inline: 3px; }
.batch th { white-space: normal; overflow-wrap: anywhere; }
.batch tbody + tbody { border-top: 1px solid var(--oui-border); }
.batch tr:first-child:not(:last-child) td { border-bottom: 0; }
.detail dl, .detail div { display: flex; flex-wrap: wrap; align-items: baseline; }
.detail dl { gap: 4px 12px; margin: 0; justify-content: space-between; }
.detail div { gap: 4px; }
.detail dd { margin: 0; }
.batch td.disc { padding-block: 4px; }
.eff, .nominal { display: block; }
.batch tr.cur > td { background: var(--oui-primary-soft); font-weight: 500; }
.batch :deep(.qbtn) { padding: 2px 6px; text-decoration: underline; text-underline-offset: 2px; }
.tgt { display: inline-flex; vertical-align: middle; margin-right: 4px; color: var(--oui-muted); cursor: help; }
.editor { margin-top: 12px; }
.save { margin-left: -10px; }
</style>
