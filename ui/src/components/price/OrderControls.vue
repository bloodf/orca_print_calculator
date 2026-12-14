<script setup lang="ts">
// Channel (2+ channels only), quantity and target margin; the spare-pieces note sits under the quantity.
import { computed } from "vue";
import { t } from "../../i18n";
import MarkupField from "../base/MarkupField.vue";
import Stepper from "../base/Stepper.vue";
import { LEGACY_CALC, PIECE_CALC } from "../../engine/quote";
import { derived, patchDraft, pricingSettings, result, store } from "../../state/store";
import { markupTarget } from "../../state/markup";
import { m } from "./priceState";
import { useDefault } from "../costs/shared";
import ChannelSelect from "./ChannelSelect.vue";

const multi = computed(() => (store.draft.frozenInput?.channels ?? pricingSettings.value.channels).length >= 2); // an open quote keeps its own channels
const spare = computed(() => (result.value.ok ? result.value.sparePieces : 0));
// The engine rounds up to complete runs. Only the pieces ordered contribute to sales.
const run = computed(() => {
  const r = result.value;
  if (!r.ok) return null;
  const plates = r.plates.filter((p) => p.include);
  const perRun = plates.reduce((s, p) => s + p.copies, 0);
  const per = store.draft.unitsPerSet;
  const multiCopy = plates.some((p) => p.copies > 1);
  if (store.draft.quantity === 1 && per === 1 && !multiCopy) return null;
  const pieces = (n: number) => t("qty.pieces", { n });
  const summary = t("qty.summary", { pieces: pieces(store.draft.quantity), produced: pieces(r.piecesPrinted), runs: t("qty.runs", { n: r.runs }), per: pieces(per) });
  return { summary: r.sparePieces ? summary : `${summary} ${t("price.spare", { n: 0 })}`, plates: multiCopy ? t("qty.platesPerRun", { n: perRun }) : "" };
});
// calc 4: the spares are a cost of their own, and the price that would charge them to the pieces sold is shown beside the real one
const spareText = computed(() => {
  const r = result.value;
  if (!r.ok || (derived.value.quoteInput.calc ?? LEGACY_CALC) < PIECE_CALC) return null;
  const ch = r.channelsWithSpares.find((c) => c.id === derived.value.selectedChannelId);
  return { why: t("price.spareCost", { set: store.draft.unitsPerSet, n: r.sparePieces, amount: m(r.spareCost) }), price: ch?.ok ? t("price.withSpares", { price: m(ch.price) }) : "" };
});
const markup = useDefault("targetMarkupBp"), margin = useDefault("targetMarginBp");
const original = computed(() => markupTarget(store.draft.frozenDefaults ?? store.settings.defaults));
const reset = () => store.draft.overrides.targetMarkupBp === undefined ? margin.reset() : markup.reset();
</script>

<template>
  <div class="oc">
    <div v-if="multi" class="oui-field">
      <span class="oc-lbl">{{ t("price.channel") }}</span>
      <ChannelSelect :model-value="derived.selectedChannelId" @update:model-value="(id) => patchDraft({ channelId: id })" />
    </div>
    <div class="oui-field oc-qty">
      <span class="oc-lbl">{{ t("field.quantity") }}</span>
      <Stepper :model-value="store.draft.quantity" :min="1" :max="100000" :label="t('field.quantity')" @update:model-value="(v) => patchDraft({ quantity: v })" />
    </div>
    <p v-if="run || spare > 0" class="oui-meta oc-note">
      <span v-if="run" class="oc-sum" data-testid="qty-summary">{{ run.summary }}<template v-if="run.plates"><br>{{ run.plates }}</template></span>
      <span v-if="spare > 0 && spareText" class="num oc-spare" data-testid="spare-note">{{ t("price.spare", { n: spare }) }}. {{ spareText.why }}</span>
      <span v-if="spare > 0 && spareText?.price" class="num oc-with" data-testid="price-with-spares">{{ spareText.price }}</span>
      <span v-else-if="spare > 0 && !spareText" class="num oc-spare">{{ t("price.spare", { n: spare }) }}. {{ t('price.spareWhy', { set: store.draft.unitsPerSet, n: spare }) }}</span>
    </p>
    <MarkupField
      id="price-margin" class="oc-markup" :model-value="markupTarget(derived.defaults)" :label="t('field.margin')" :helper="t('field.marginHelp')"
      :default-value="original" @update:model-value="markup.set" @reset="reset"
    />
  </div>
</template>

<style scoped>
.oc { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--oui-s3); align-items: start; }
.oc-lbl { font-size: var(--oui-text-sm); font-weight: 600; color: var(--oui-muted); }
.oc-note { grid-column: 1 / -1; display: grid; gap: 2px; white-space: normal; margin-top: calc(-1 * var(--oui-s1)); }
.oc-spare { white-space: normal; }
.oc-with { font-weight: 600; color: var(--oui-text); white-space: normal; }
/* Markup: the field on the left, what it means beside it, so the one long explanation does not push the form down. */
.oc-markup { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--oui-s3); align-items: start; }
.oc-markup :deep(.nf-head), .oc-markup :deep(.nf-box) { grid-column: 1; }
.oc-markup :deep(.nf-help) { grid-column: 2; grid-row: 1 / span 2; margin: 0; align-self: center; }
</style>
