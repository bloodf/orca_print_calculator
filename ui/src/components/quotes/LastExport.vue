<script setup lang="ts">
// The path of the last file this page exported, with Copy path, kept after the "Saved to" toast closes (CALC-014).
import { t } from "../../i18n";
import { store } from "../../state/store";
import CopyValue from "../settings/CopyValue.vue";
</script>

<template>
  <div v-if="store.lastExport" class="last-export" data-last-export>
    <span class="sm oui-muted">{{ t("export.last") }}</span>
    <CopyValue :value="store.lastExport" :label="t('export.copyPath')" />
  </div>
</template>

<style scoped>
.last-export { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; min-width: 0; }
.last-export :deep(.cv-text) { overflow-wrap: anywhere; }
</style>
