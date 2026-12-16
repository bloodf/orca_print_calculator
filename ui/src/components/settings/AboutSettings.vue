<script setup lang="ts">
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
// Settings › About: version, permission line, README address, Reset all settings (docs/ux.md §5.3 Settings 9, §7.5).
import { onBeforeUnmount, ref } from "vue";
import { t } from "../../i18n";
import { defaultSettings } from "../../state/defaults";
import { fetchSpoolman, liveCurrency, patchSettings, store } from "../../state/store";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import CopyValue from "./CopyValue.vue";

const README_URL = "https://github.com/bloodf/orca_print_calculator#readme";
const armed = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(timer));

function restore(before: typeof store.settings): void {
  patchSettings(() => before);
  void fetchSpoolman(true);
}
function reset(): void {
  if (!armed.value) {
    armed.value = true;
    clearTimeout(timer);
    timer = setTimeout(() => (armed.value = false), 4000);
    return;
  }
  clearTimeout(timer);
  armed.value = false;
  const before = store.settings;
  // The quote counter is not a preference: a number given out before (even to a quote since deleted) is never reused.
  patchSettings((s) => { const d = defaultSettings(null, t("channel.directName"), liveCurrency.value); return { ...d, sheet: { ...d.sheet, nextNo: Math.max(d.sheet.nextNo, s.sheet.nextNo) } }; });
  void fetchSpoolman(true);
  showToast({ title: t("about.resetDone"), action: { label: t("common.undo"), run: () => restore(before) } });
}
</script>

<template>
  <div class="stack">
    <p class="num">{{ t("about.version", { v: store.host.pluginVersion || "—" }) }}</p>
    <p class="sm oui-muted perm">{{ t("setup.permission") }}</p>
    <div>
      <p class="sm oui-muted lbl">{{ t("about.readme") }}</p>
      <CopyValue :value="README_URL" />
    </div>
    <Button severity="danger" outlined type="button" @click="reset">{{ armed ? t("about.resetConfirm") : t("about.resetAll") }}</Button>
    <p role="status" class="oui-sr" data-reset-status>{{ armed ? t("about.resetConfirm") : "" }}</p>
  </div>
</template>

<style scoped>
.stack > * + * { margin-top: 12px; }
.perm { max-width: 60ch; }
.lbl { min-height: 20px; }
</style>
