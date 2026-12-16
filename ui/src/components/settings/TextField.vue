<script setup lang="ts">
// Labelled text input or textarea for settings (name, shop, footer, currency code). Emits on every input; the store debounces the save.
import InputText from "@orca-plugins/ui-foundation/src/ui/InputText.vue";
import Textarea from "@orca-plugins/ui-foundation/src/ui/Textarea.vue";
import { useId } from "vue";
import { OuiHint } from "@orca-plugins/ui-foundation/src/components";
const props = withDefaults(
  defineProps<{ modelValue: string; label: string; maxlength?: number; error?: string; helper?: string; multiline?: boolean; rows?: number; width?: "sm" | "md"; upper?: boolean; id?: string }>(),
  { maxlength: undefined, error: undefined, helper: undefined, multiline: false, rows: 3, width: undefined, upper: false, id: undefined },
);
const emit = defineEmits<{ "update:modelValue": [value: string]; change: [] }>();
const fid = props.id ?? `tf-${useId()}`;
const onInput = (e: Event): void => {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement;
  emit("update:modelValue", props.upper ? el.value.toUpperCase() : el.value);
};
</script>

<template>
  <div class="tf" :class="width">
    <div class="tf-head"><label :for="fid" class="sm oui-muted tf-label">{{ label }}</label><OuiHint v-if="!error && helper" :label="label"><span :id="`${fid}-d`">{{ helper }}</span></OuiHint></div>
    <Textarea v-if="multiline" :id="fid" :model-value="modelValue" :rows="rows" :maxlength="maxlength" auto-resize :invalid="!!error" :aria-invalid="error ? 'true' : undefined" :aria-describedby="error || helper ? `${fid}-d` : undefined" @input="onInput" @change="emit('change')" />
    <InputText v-else :id="fid" type="text" autocomplete="off" spellcheck="false" :model-value="modelValue" :maxlength="maxlength" :invalid="!!error" :aria-invalid="error ? 'true' : undefined" :aria-describedby="error || helper ? `${fid}-d` : undefined" @input="onInput" @change="emit('change')" />
    <p v-if="error" :id="`${fid}-d`" class="sm tf-help bad" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.tf { min-width: 0; }
.tf.sm { max-width: 128px; }
.tf.md { max-width: 220px; }
.tf-head { display: flex; align-items: center; gap: 4px; min-height: 24px; }
.tf :deep(.oui-input), .tf :deep(.oui-textarea) { width: 100%; }
.tf :deep(.oui-textarea) { resize: vertical; line-height: 1.4; }
.tf-help { margin-top: 2px; color: var(--oui-muted); }
.tf-help.bad { color: var(--oui-danger); }
</style>
