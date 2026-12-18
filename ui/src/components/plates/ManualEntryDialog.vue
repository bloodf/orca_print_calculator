<script setup lang="ts">
// Add or edit a manual entry: name, filament weight, print time (hours and minutes), material and an optional price per kg.
// Saving puts it in the plates; the quote prices it like a sliced plate. Focus goes back to the control that opened it.
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import Dialog from "@orca-plugins/ui-foundation/src/ui/Dialog.vue";
import { computed, ref, watch } from "vue";
import { t } from "../../i18n";
import { closeManualEntry, dropManual, entryOf, manualDialog, manualEntryError, MAX_GRAMS, MAX_HOURS, MAX_NAME, putManual } from "../../state/manual";
import { invalidFields } from "../../state/invalid";
import { currency, digits, store } from "../../state/store";
import MoneyField from "../base/MoneyField.vue";
import NumberField from "../base/NumberField.vue";
import { useDialogFocus } from "../base/dialogFocus";
import TextField from "../settings/TextField.vue";

const plates = computed(() => store.draft.frozenPlates ?? store.plates);
const editing = computed(() => (manualDialog.index === null ? null : plates.value.find((p) => p.index === manualDialog.index) ?? null));
const name = ref("");
const material = ref("");
const tenths = ref<number | null>(null); // grams × 10
const hours = ref<number | null>(null);
const minutes = ref<number | null>(null);
const price = ref<number | null>(null);
const tried = ref(false);

const focus = useDialogFocus();
watch(() => manualDialog.open, (open) => {
  if (!open) return;
  focus.capture();
  const e = editing.value ? entryOf(editing.value, currency.value) : null;
  name.value = e?.name ?? "";
  material.value = e?.material ?? "";
  tenths.value = e && e.grams > 0 ? Math.round(e.grams * 10) : null;
  hours.value = e && e.seconds > 0 ? Math.floor(e.seconds / 3600) : null;
  minutes.value = e && e.seconds > 0 ? Math.round((e.seconds % 3600) / 60) : null;
  price.value = e?.priceMinor ?? null;
  tried.value = false;
}, { flush: "sync" });

const entry = computed(() => ({
  name: name.value, material: material.value, grams: (tenths.value ?? 0) / 10,
  seconds: (hours.value ?? 0) * 3600 + (minutes.value ?? 0) * 60, priceMinor: price.value && price.value > 0 ? price.value : null,
}));
// A field still showing unreadable text keeps its last value: nothing is saved until it reads.
const error = computed(() => (Object.keys(invalidFields).some((k) => k.startsWith("me-")) ? "manual.fixFields" : manualEntryError(entry.value)));

function save(): void {
  tried.value = true;
  if (error.value) return;
  putManual(store, entry.value, editing.value ? manualDialog.index : null, currency.value);
  closeManualEntry();
}
function remove(): void {
  if (manualDialog.index !== null) dropManual(store, manualDialog.index);
  closeManualEntry();
}
const onVisible = (v: boolean): void => { if (!v) closeManualEntry(); };
</script>

<template>
  <Dialog
    :visible="manualDialog.open" modal :draggable="false" :header="t(editing ? 'manual.titleEdit' : 'manual.titleAdd')" class="manual-entry app-chrome"
    @update:visible="onVisible" @after-hide="focus.restore()"
  >
    <div class="me-form">
      <p class="oui-muted me-intro">{{ t("manual.intro") }}</p>
      <TextField v-model="name" :label="t('manual.name')" :maxlength="MAX_NAME" data-testid="manual-name" />
      <div class="me-row">
        <NumberField v-model="tenths" :label="t('manual.grams')" unit="g" :scale="10" :step="10" :max="MAX_GRAMS * 10" nullable width="md" id="me-grams" data-testid="manual-grams" />
        <TextField v-model="material" :label="t('manual.material')" :maxlength="40" width="md" :helper="t('manual.materialHelp')" />
      </div>
      <fieldset class="me-time">
        <legend class="sm oui-muted">{{ t("manual.time") }}</legend>
        <div class="me-row">
          <NumberField v-model="hours" :label="t('manual.hours')" unit="h" :scale="1" :step="1" :max="MAX_HOURS" nullable width="sm" id="me-hours" data-testid="manual-hours" />
          <NumberField v-model="minutes" :label="t('manual.minutes')" unit="min" :scale="1" :step="5" :max="59" nullable width="sm" id="me-minutes" data-testid="manual-minutes" />
        </div>
      </fieldset>
      <MoneyField v-model="price" :label="t('manual.price')" unit="/kg" :digits="digits" :currency="currency" :step="10 ** digits" nullable width="md" :helper="t('manual.priceHelp')" id="me-price" data-testid="manual-price" />
      <p v-if="tried && error" class="sm me-error" role="alert" data-testid="manual-error">{{ t(error) }}</p>
    </div>
    <template #footer>
      <Button v-if="editing" text severity="danger" type="button" class="me-remove" data-testid="manual-remove" @click="remove">{{ t("manual.remove") }}</Button>
      <Button text severity="secondary" type="button" @click="closeManualEntry">{{ t("manual.cancel") }}</Button>
      <Button type="button" data-testid="manual-save" @click="save">{{ t(editing ? "manual.save" : "manual.add") }}</Button>
    </template>
  </Dialog>
</template>

<style>
.oui-dialog.manual-entry { width: min(480px, calc(100vw - 32px)); max-height: calc(100vh - 64px); }
.manual-entry .me-form { display: grid; gap: var(--oui-s3); }
.manual-entry .me-intro { margin: 0; }
.manual-entry .me-row { display: flex; flex-wrap: wrap; gap: var(--oui-s3); }
.manual-entry .me-row > * { flex: 1 1 140px; }
.manual-entry .me-time { border: 0; margin: 0; padding: 0; min-width: 0; }
.manual-entry .me-time legend { padding: 0; margin-bottom: 2px; }
.manual-entry .me-error { margin: 0; color: var(--oui-danger); }
.manual-entry .me-remove { margin-inline-end: auto; }
</style>
