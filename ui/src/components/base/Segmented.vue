<script setup lang="ts" generic="V extends string">
// A radio group of the foundation's buttons: one choice, roving tabindex, arrows and Home/End (the foundation's SelectButton is a row of
// toggle buttons with no radio semantics or arrow keys, so the group behaviour lives here).
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import { ref } from "vue";
import { OuiIcon, type OuiIconData } from "@orca-plugins/ui-foundation/src/components";

export type SegOption<T extends string> = { value: T; label: string; icon?: OuiIconData };
const props = defineProps<{ options: SegOption<V>[]; modelValue: V; label: string; /** The compact size, for a toolbar; in a form it is the size of the fields around it. */ small?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: V] }>();
const btns = ref<HTMLElement[]>([]);

function move(to: number): void {
  const o = props.options[(to + props.options.length) % props.options.length];
  if (!o) return;
  emit("update:modelValue", o.value);
  queueMicrotask(() => btns.value[props.options.indexOf(o)]?.focus());
}
function onKey(e: KeyboardEvent, i: number): void {
  const k = e.key;
  if (k === "ArrowRight" || k === "ArrowDown") move(i + 1);
  else if (k === "ArrowLeft" || k === "ArrowUp") move(i - 1);
  else if (k === "Home") move(0);
  else if (k === "End") move(props.options.length - 1);
  else return;
  e.preventDefault();
}
const el = (c: unknown): HTMLElement | undefined => (c as { $el?: HTMLElement } | null)?.$el;
</script>

<template>
  <div class="seg" role="radiogroup" :aria-label="label">
    <Button
      v-for="(o, i) in options" :key="o.value" :ref="(c) => { const n = el(c); if (n) btns[i] = n; }" type="button" role="radio" :size="small ? 'small' : undefined"
      :severity="o.value === modelValue ? undefined : 'secondary'"
      class="seg-opt" :aria-checked="o.value === modelValue" :tabindex="o.value === modelValue ? 0 : -1" @click="emit('update:modelValue', o.value)" @keydown="onKey($event, i)"
    >
      <OuiIcon v-if="o.icon" :icon="o.icon" :size="14" />
      <span>{{ o.label }}</span>
    </Button>
  </div>
</template>

<style scoped>
.seg { display: inline-flex; flex-wrap: wrap; min-width: 0; }
.seg :deep(.seg-opt) { border-radius: 0; }
.seg :deep(.seg-opt + .seg-opt) { margin-left: -1px; }
.seg :deep(.seg-opt:first-child) { border-radius: var(--oui-radius) 0 0 var(--oui-radius); }
.seg :deep(.seg-opt:last-child) { border-radius: 0 var(--oui-radius) var(--oui-radius) 0; }
.seg :deep(.seg-opt:focus-visible) { position: relative; z-index: 1; }
</style>
