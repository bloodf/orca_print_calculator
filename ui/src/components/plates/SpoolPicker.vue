<script setup lang="ts">
import IconField from "@orca-plugins/ui-foundation/src/ui/IconField.vue";
import InputIcon from "@orca-plugins/ui-foundation/src/ui/InputIcon.vue";
import InputText from "@orca-plugins/ui-foundation/src/ui/InputText.vue";
import Listbox from "@orca-plugins/ui-foundation/src/ui/Listbox.vue";
import { computed, ref, useId, watch } from "vue";
import { grams, safeColor } from "../../format";
import { spoolFraction } from "../../spoolFill";
import { fitScore, inventoryRate } from "../../engine/match";
import { t } from "../../i18n";
import { currency, digits, locale, store } from "../../state/store";
import { manualOf } from "../../state/derive";
import type { SlotMatchView } from "../../state/types";
import { OuiIcon, OuiSpool, OuiSwatch } from "@orca-plugins/ui-foundation/src/components";
import * as I from "@orca-plugins/ui-foundation/src/icons";
import MoneyField from "../base/MoneyField.vue";
import Popover from "../base/Popover.vue";
import { canPickSpool, kgMoney, setManualPrice, setSlotSpool, slotSpoolOf, UNKNOWN } from "./slots";

const props = defineProps<{ match: SlotMatchView; open: boolean; anchor: HTMLElement | null }>();
const emit = defineEmits<{ close: [] }>();

type Opt = { id: string; filamentId?: number; spoolId?: number; title: string; sub: string; color: string | null; score: number; fill?: number | null };
const AUTO = "auto";
const q = ref("");
const list = ref<{ $el?: HTMLElement } | null>(null);
const ready = computed(() => store.spoolman.state === "ok" && canPickSpool());
const preset = computed(() => props.match.slot.preset);

/** Auto, then every spool Spoolman has in use, best fit for this slot first: same material, then the nearest colour. */
const flat = computed(() => {
  const needle = q.value.trim().toLowerCase();
  const { filaments, spools } = store.spoolman.data;
  const opts: Opt[] = [];
  // A filament with no spool in use is still pickable: it prices by its own price.
  for (const f of filaments) {
    if (spools.some((s) => s.filamentId === f.id && !s.archived)) continue;
    if (needle && ![f.vendor, f.name, f.material].join(" ").toLowerCase().includes(needle)) continue;
    const fp = inventoryRate(f, undefined, digits.value);
    opts.push({ id: `fil-${f.id}`, filamentId: f.id, color: safeColor(f.colorHex), score: fitScore(props.match.slot, f) + 0.5,
      title: [f.vendor, f.name].filter(Boolean).join(" ") || f.material || UNKNOWN, sub: [f.material, fp ? `${kgMoney(fp)}/kg` : UNKNOWN].filter(Boolean).join(" · ") });
  }
  for (const s of spools) {
    const f = s.archived ? undefined : filaments.find((x) => x.id === s.filamentId);
    if (!f) continue;
    const hay = [f.vendor, f.name, f.material].join(" ").toLowerCase();
    if (needle && !hay.includes(needle)) continue;
    const sp = inventoryRate(f, s, digits.value);
    const price = sp ? kgMoney(sp) : UNKNOWN;
    const left = typeof s.remainingWeight === "number" ? grams(Math.max(0, s.remainingWeight), locale.value) : UNKNOWN;
    opts.push({
      id: `sp-${s.id}`, filamentId: f.id, spoolId: s.id, color: safeColor(f.colorHex), fill: spoolFraction(s), score: fitScore(props.match.slot, f),
      title: [f.vendor, f.name].filter(Boolean).join(" ") || f.material || UNKNOWN,
      sub: [f.material, t("picker.spoolLine", { left, price })].filter(Boolean).join(" · "),
    });
  }
  opts.sort((a, b) => a.score - b.score || (a.spoolId ?? 0) - (b.spoolId ?? 0));
  return needle ? opts : [{ id: AUTO, title: t("picker.auto"), sub: t("picker.autoHint"), color: null, score: -1 }, ...opts];
});
watch(() => props.open, (o) => { if (o) q.value = ""; });

const chosen = computed(() => slotSpoolOf(props.match));
const optId = (p: { filamentId?: number; spoolId?: number }): string => (p.spoolId === undefined ? `fil-${p.filamentId}` : `sp-${p.spoolId}`);
// The slot's pick, else the older pick for its preset (still in force under Auto), else Auto.
const selectedId = computed(() => {
  if (chosen.value) return optId(chosen.value);
  const old = preset.value.trim() && Object.prototype.hasOwnProperty.call(store.settings.slotOverrides, preset.value) ? store.settings.slotOverrides[preset.value] : undefined;
  const id = old ? optId(old) : AUTO;
  return flat.value.some((o) => o.id === id) ? id : AUTO;
});
function pick(o: Opt | undefined): void {
  if (!o) return;
  setSlotSpool(props.match, o.filamentId === undefined ? null : { filamentId: o.filamentId, ...(o.spoolId === undefined ? {} : { spoolId: o.spoolId }) });
  emit("close");
}
const byId = (id: string | null): Opt | undefined => flat.value.find((o) => o.id === id);
// Enter in the search picks the first result (the best fit); ArrowDown moves into the list.
function onSearchKey(e: KeyboardEvent): void {
  if (e.key === "Enter") { e.preventDefault(); pick(flat.value[0]); }
  else if (e.key === "ArrowDown") { e.preventDefault(); list.value?.$el?.querySelector<HTMLElement>(".oui-listbox-list")?.focus(); }
}
const lid = `sp-${useId()}`;
const typed = computed(() => manualOf(props.match.slot, store.settings, currency.value) ?? null);
</script>

<template>
  <Popover :open="open" :anchor="anchor" :label="t('match.change')" @close="emit('close')">
    <div class="picker">
      <template v-if="ready">
        <IconField class="search">
          <InputIcon><OuiIcon :icon="I.search" /></InputIcon>
          <InputText v-model="q" type="text" autocomplete="off" spellcheck="false" fluid :aria-label="t('picker.search')" :placeholder="t('picker.search')" @keydown="onSearchKey" />
        </IconField>
        <Listbox
          :id="lid" ref="list" class="list" :model-value="selectedId" :options="flat" option-label="title" option-value="id"
          :aria-label="t('picker.search')" @change="(e) => e.value && pick(byId(e.value))"
        >
          <template #option="{ option }">
            <span class="opt" :data-spool="option.spoolId" @click.stop="pick(option)">
              <OuiSpool v-if="option.spoolId !== undefined" :color="option.color" :fraction="option.fill" :size="28" />
              <OuiSwatch v-else-if="option.filamentId !== undefined" :color="option.color" :size="12" />
              <OuiIcon v-else :icon="I.refresh" :size="12" />
              <span class="text">
                <span class="title oui-truncate">{{ option.title }}</span>
                <span class="sub sm oui-muted num oui-truncate">{{ option.sub }}</span>
              </span>
            </span>
          </template>
          <template #empty><span class="sm oui-muted empty">{{ t("picker.empty", { q }) }}</span></template>
        </Listbox>
      </template>
      <p v-else class="sm oui-muted">{{ store.spoolman.state === "ok" ? t("picker.noPrinter") : t("picker.connect") }}</p>
      <div class="hairline typed">
        <MoneyField :model-value="typed" :label="t('picker.typePrice')" :digits="digits" :currency="currency" :step="10 ** Math.max(0, digits - 1)" unit="/kg" nullable @update:model-value="(v) => setManualPrice(match, v)" />
        <p v-if="match.source === 'none' || match.source === 'preset'" class="sm oui-muted">{{ t("picker.noPresetCost") }}</p>
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.picker > * + * { margin-top: 8px; }
.search { display: block; }
.list :deep(.oui-listbox-option) { padding: 0; }
.opt { display: flex; align-items: center; width: 100%; min-height: 36px; padding: 6px 12px; }
.opt > * + * { margin-left: 8px; }
.text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.typed { padding-top: 8px; }
.typed > * + * { margin-top: 4px; }
.empty { padding: 8px; display: block; }
</style>
