<script setup lang="ts">
// "Compare channels": only with 2+ channels, collapsed by default, forced open when the selected channel has no price.
// Prices here are normal text colour. Rows select the channel.
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import { computed } from "vue";
import { t } from "../../i18n";
import { derived, patchDraft, result } from "../../state/store";
import { OuiIcon } from "@orca-plugins/ui-foundation/src/components";
import * as I from "@orca-plugins/ui-foundation/src/icons";
import Section from "../base/Section.vue";
import type { ChannelQuote } from "../../engine/quote";
import { channelProblemSentence, hero, m, pct, signed, useCompact, useOpen } from "./priceState";

const stored = useOpen("compare", () => false);
const open = computed(() => stored.value || hero.value.kind === "impossible");
const channels = computed<ChannelQuote[]>(() => (result.value.ok ? result.value.channels : []));
const show = computed(() => channels.value.length >= 2);
const rows = computed<ChannelQuote[]>(() => {
  const r = result.value;
  if (!r.ok) return [];
  return [...r.comparison, ...r.channels.filter((c) => !c.ok)];
});
const selectedId = computed(() => derived.value.selectedChannelId);

const compact = useCompact(); // 340-440 px panel cannot fit seven columns

const stepText = (c: Extract<ChannelQuote, { ok: true }>): string => c.deadZones.map((z) => t("compare.feeStep", { from: m(z.fromCents), until: m(z.untilCents) })).join("; ");
const select = (id: string): void => patchDraft({ channelId: id });
</script>

<template>
  <Section v-if="show" id="compare" :title="t('compare.title')" variant="flush" :open="open" @update:open="(v) => (stored = v)">
    <div class="oui-table-wrap">
      <table data-dense class="oui-table cmp">
        <caption class="oui-sr">{{ t("compare.caption") }}</caption>
        <thead>
          <tr>
            <th scope="col">{{ t("compare.channel") }}</th>
            <th scope="col" class="oui-num">{{ t("compare.price") }}</th>
            <th v-if="!compact" scope="col" class="oui-num">{{ t("compare.fees") }}</th>
            <th v-if="!compact" scope="col" class="oui-num">{{ t("compare.net") }}</th>
            <th scope="col" class="oui-num">{{ t("compare.profit") }}</th>
            <th scope="col" class="oui-num">{{ t("compare.margin") }}</th>
            <th v-if="!compact" scope="col" class="oui-num">{{ t("compare.breakEven") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in rows" :key="c.id" class="pick" :class="{ sel: c.id === selectedId }" :data-channel="c.id" @click="select(c.id)">
            <td class="name">
              <Button type="button" text size="small" class="pickbtn" @click.stop="select(c.id)">{{ c.name }}</Button>
              <span v-if="c.id === selectedId" class="oui-sr">{{ ` ${t("compare.selected")}` }}</span>
              <span v-if="c.ok && c.deadZones.length" class="zone" :title="stepText(c)"><OuiIcon :icon="I.info" /><span class="oui-sr">{{ stepText(c) }}</span></span>
            </td>
            <template v-if="c.ok">
              <td class="oui-num num px">{{ m(c.price) }}</td>
              <td v-if="!compact" class="oui-num num">{{ m(c.fees) }}</td>
              <td v-if="!compact" class="oui-num num">{{ m(c.net) }}</td>
              <td class="oui-num num" :class="{ bad: c.profit < 0 }">{{ signed(c.profit) }}</td>
              <td class="oui-num num" :class="{ bad: c.marginBp < 0 }">{{ pct(c.marginBp) }}</td>
              <td v-if="!compact" class="oui-num num">{{ m(c.breakEven) }}</td>
            </template>
            <td v-else :colspan="compact ? 3 : 6" class="oui-muted sm prob">{{ channelProblemSentence(c) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </Section>
</template>

<style scoped>
.cmp th, .cmp td { padding-inline: 4px; }
.cmp th:first-child, .cmp td:first-child { padding-left: 0; }
.pick { cursor: pointer; }
.pick:hover { background: var(--oui-raised); }
.pick.sel > td { background: var(--oui-primary-soft); }
.pick.sel > td:first-child { box-shadow: inset 2px 0 0 var(--oui-primary-mark); }
.name { white-space: nowrap; }
.cmp :deep(.pickbtn) { font-weight: 500; padding: 2px 6px; }
.px { font-weight: 500; }
.zone { display: inline-flex; vertical-align: middle; margin-left: 4px; color: var(--oui-muted); cursor: help; }
.prob { white-space: normal; min-width: 160px; }
</style>
