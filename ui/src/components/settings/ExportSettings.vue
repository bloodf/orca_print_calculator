<script setup lang="ts">
// Settings › General › Exports: the CSV separator (CALC-009) and the folder exports are written to (CALC-014).
import { t } from "../../i18n";
import { patchSettings, store } from "../../state/store";
import type { CsvSeparator } from "../../state/types";
import SelectField from "../costs/SelectField.vue";
import CopyValue from "./CopyValue.vue";

const seps = (): { value: CsvSeparator; label: string }[] => [
  { value: "auto", label: t("export.sep.auto") }, { value: "comma", label: t("export.sep.comma") }, { value: "semicolon", label: t("export.sep.semicolon") },
];
</script>

<template>
  <div class="stack" data-export-settings>
    <SelectField :model-value="store.settings.csvSeparator ?? 'auto'" :label="t('export.separator')" :options="seps()" :helper="t('export.separatorHelp')"
                 @update:model-value="(v) => patchSettings({ csvSeparator: v as CsvSeparator })" />
    <div>
      <p class="sm oui-muted lbl">{{ t("export.folder") }}</p>
      <CopyValue v-if="store.exportsDir" :value="store.exportsDir" :label="t('export.copyPath')" />
      <p v-else class="sm oui-muted">{{ t("export.folderUnknown") }}</p>
    </div>
  </div>
</template>

<style scoped>
.stack > * + * { margin-top: 12px; }
.lbl { min-height: 20px; }
</style>
