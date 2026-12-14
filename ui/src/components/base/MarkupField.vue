<script setup lang="ts">
// Model and displayed value both use markup basis points.
import { MAX_MARKUP_BP } from "../../state/markup";
import PercentField from "./PercentField.vue";

withDefaults(
  defineProps<{ modelValue: number; label: string; defaultValue?: number; helper?: string; id?: string; width?: "sm" | "md" }>(),
  { defaultValue: undefined, helper: undefined, id: undefined, width: undefined },
);
const emit = defineEmits<{ "update:modelValue": [value: number]; reset: [] }>();
function onUpdate(v: number | null): void {
  if (v !== null) emit("update:modelValue", v);
}
</script>

<template>
  <PercentField
    :id="id" :model-value="modelValue" :label="label" :helper="helper" :width="width" :min="0" :max="MAX_MARKUP_BP" :step="500"
    :default-value="defaultValue" @update:model-value="onUpdate" @reset="emit('reset')"
  />
</template>
