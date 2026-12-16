<script setup lang="ts">
// Settings › Quote sheet: logo, company details, payment, footer, accent, validity and numbering, with a live sample beside the form.
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import Checkbox from "@orca-plugins/ui-foundation/src/ui/Checkbox.vue";
import ColorPicker from "@orca-plugins/ui-foundation/src/ui/ColorPicker.vue";
import InputText from "@orca-plugins/ui-foundation/src/ui/InputText.vue";
import { computed, ref } from "vue";
import { t } from "../../i18n";
import { logoFromFile } from "../../logoFile";
import { sampleSheetModel } from "../../quoteExport";
import { NEXT_NO_MAX } from "../../state/defaults";
import { DEFAULT_ACCENT } from "../../state/sheet";
import { liveCurrency as currency, patchSettings, store } from "../../state/store";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import { OuiIcon } from "@orca-plugins/ui-foundation/src/components";
import * as I from "@orca-plugins/ui-foundation/src/icons";
import NumberField from "../base/NumberField.vue";
import QuoteSheet from "../quotes/QuoteSheet.vue";
import TextField from "./TextField.vue";
import { UNIT } from "./units";

const HEX = /^#[0-9a-fA-F]{6}$/;
type Sheet = typeof store.settings.sheet;
const sheet = computed(() => store.settings.sheet);
const patchSheet = (patch: Partial<Sheet>): void => patchSettings((s) => ({ sheet: { ...s.sheet, ...patch } }));
const sample = computed(() => sampleSheetModel(sheet.value, currency.value));

const file = ref<HTMLInputElement | null>(null);
const busy = ref(false);
async function onPick(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const f = el.files?.[0];
  el.value = ""; // the same file can be picked again
  if (!f) return;
  busy.value = true;
  const r = await logoFromFile(f);
  busy.value = false;
  if (r.ok) patchSheet({ logo: r.logo });
  else showToast({ title: t(`sheet.logoError.${r.error}`), tone: "error" });
}
// The typed text is kept here while it isn't a colour yet: the field says so, and blur or Escape goes back to the saved one.
const hexText = ref<string | null>(null);
const hexBad = computed(() => !HEX.test((hexText.value ?? sheet.value.accent).trim())); // a damaged saved value is flagged too
function onHex(e: Event): void {
  const v = (e.target as HTMLInputElement).value;
  hexText.value = v;
  if (HEX.test(v.trim())) { patchSheet({ accent: v.trim() }); hexText.value = null; }
}
function hexDone(): void { hexText.value = null; }
function removeLogo(): void {
  const before = sheet.value.logo;
  patchSheet({ logo: "" });
  showToast({ title: t("sheet.logoRemoved"), action: { label: t("common.undo"), run: () => patchSheet({ logo: before }) } });
}
</script>

<template>
  <div class="se">
    <div class="se-form">
      <fieldset class="se-group">
        <legend class="sm oui-muted">{{ t("sheet.groupBrand") }}</legend>
        <div class="se-logo row">
          <span class="se-thumb" :class="{ empty: !sheet.logo }"><img v-if="sheet.logo" :src="sheet.logo" :alt="t('sheet.logo')"><OuiIcon v-else :icon="I.upload" /></span>
          <div>
            <div class="row se-logo-btns">
              <Button severity="secondary" type="button" :aria-busy="busy ? 'true' : undefined" @click="file?.click()"><OuiIcon :icon="I.upload" /><span>{{ t(sheet.logo ? "sheet.logoReplace" : "sheet.logoAdd") }}</span></Button>
              <Button v-if="sheet.logo" text type="button" @click="removeLogo"><OuiIcon :icon="I.trash" /><span>{{ t("sheet.logoRemove") }}</span></Button>
            </div>
            <p class="sm oui-muted">{{ t("sheet.logoHelp") }}</p>
          </div>
          <input ref="file" type="file" accept="image/png,image/jpeg,image/webp" class="hidden" tabindex="-1" aria-hidden="true" data-testid="logo-file" @change="onPick">
        </div>
        <div class="form-grid">
          <TextField :model-value="sheet.shopName" :label="t('sheet.shopName')" :maxlength="60" @update:model-value="(v) => patchSheet({ shopName: v })" />
          <TextField :model-value="sheet.taxId" :label="t('sheet.taxId')" :maxlength="40" :helper="t('sheet.taxIdHelp')" @update:model-value="(v) => patchSheet({ taxId: v })" />
          <div class="se-color">
            <label for="sheet-accent" class="sm oui-muted">{{ t("sheet.accent") }}</label>
            <div class="row">
              <ColorPicker format="hex" :model-value="sheet.accent.replace('#', '')" :pt="{ preview: { 'aria-label': t('sheet.accent') } }" @update:model-value="(v) => patchSheet({ accent: `#${String(v).replace('#', '')}` })" />
              <InputText id="sheet-accent" class="num se-hex" maxlength="7" spellcheck="false" autocomplete="off" :model-value="hexText ?? sheet.accent" :invalid="hexBad"
                         :aria-invalid="hexBad ? 'true' : undefined" :aria-describedby="hexBad ? 'sheet-accent-err' : undefined" @input="onHex" @blur="hexDone" @keydown.esc.stop="hexDone" />
              <Button v-if="sheet.accent.toLowerCase() !== DEFAULT_ACCENT.toLowerCase()" text type="button" @click="patchSheet({ accent: DEFAULT_ACCENT })">{{ t("sheet.accentReset") }}</Button>
            </div>
            <p v-if="hexBad" id="sheet-accent-err" class="sm se-hex-err" role="alert">{{ t("sheet.accentInvalid") }}</p>
          </div>
        </div>
      </fieldset>
      <fieldset class="se-group">
        <legend class="sm oui-muted">{{ t("sheet.groupContact") }}</legend>
        <div class="form-grid">
          <TextField :model-value="sheet.phone" :label="t('sheet.phone')" :maxlength="40" @update:model-value="(v) => patchSheet({ phone: v })" />
          <TextField :model-value="sheet.email" :label="t('sheet.email')" :maxlength="80" @update:model-value="(v) => patchSheet({ email: v })" />
          <TextField :model-value="sheet.website" :label="t('sheet.website')" :maxlength="80" @update:model-value="(v) => patchSheet({ website: v })" />
        </div>
        <TextField :model-value="sheet.address" :label="t('sheet.address')" :maxlength="280" multiline :rows="2" @update:model-value="(v) => patchSheet({ address: v })" />
      </fieldset>
      <fieldset class="se-group">
        <legend class="sm oui-muted">{{ t("sheet.groupTerms") }}</legend>
        <TextField :model-value="sheet.payment" :label="t('sheet.payment')" :maxlength="280" multiline :rows="2" :helper="t('sheet.paymentHelp')" @update:model-value="(v) => patchSheet({ payment: v })" />
        <TextField :model-value="sheet.footer" :label="t('sheet.footer')" :maxlength="280" multiline :rows="2" :helper="t('sheet.footerHelp')" @update:model-value="(v) => patchSheet({ footer: v })" />
        <div class="se-check">
          <Checkbox input-id="sheet-show-made" binary :model-value="sheet.showMade !== false" @update:model-value="(v: boolean) => patchSheet({ showMade: v })" />
          <label for="sheet-show-made">{{ t("sheet.showMade") }}</label>
        </div>
        <div class="form-grid">
          <NumberField
            :model-value="sheet.validityDays" :label="t('sheet.validity')" :scale="1" :step="1" :max="3650" :unit="t('sheet.validityUnit')" :helper="t('sheet.validityHelp')"
            @update:model-value="(v) => v !== null && patchSheet({ validityDays: v })"
          />
          <NumberField :model-value="sheet.nextNo" :label="t('sheet.nextNo')" :scale="1" :step="1" :min="1" :max="NEXT_NO_MAX" @update:model-value="(v) => v !== null && patchSheet({ nextNo: v })" />
        </div>
      </fieldset>
    </div>
    <div class="se-preview">
      <p class="sm oui-muted">{{ t("sheet.previewLabel") }}</p>
      <QuoteSheet :model="sample" />
    </div>
  </div>
</template>

<style scoped>
.hidden { display: none; }
.se-group { border: 0; margin: 0 0 20px; padding: 0; min-width: 0; }
.se-group > legend { padding: 0; margin-bottom: 4px; text-transform: uppercase; letter-spacing: 0.04em; }
.se-group > * + * { margin-top: 12px; }
.se-logo > * + * { margin-left: 12px; }
.se-logo-btns > * + * { margin-left: 8px; }
.se-thumb { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 96px; height: 56px; padding: 4px; background: var(--oui-surface); border: 1px solid var(--oui-border); border-radius: var(--oui-radius); color: var(--oui-muted); }
.se-thumb.empty { border-style: dashed; }
.se-thumb img { max-width: 100%; max-height: 100%; }
.se-color label { display: block; min-height: 24px; line-height: 24px; }
.se-color .se-hex { width: 11ch; min-width: 11ch; }
.se-color .row > * + * { margin-left: 8px; }
.se-check { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.se-preview > p { margin-bottom: 6px; }
.se-preview :deep(.quote-sheet) { width: 100%; margin: 0; padding: 20px; font-size: 9.5pt; }
@media (min-width: 1280px) {
  .se { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-column-gap: 24px; align-items: start; }
  .se-preview { position: sticky; top: calc(52px + 12px); }
}
.se-hex-err { color: var(--oui-danger); margin-top: 4px; }
</style>
