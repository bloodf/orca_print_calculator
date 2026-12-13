<script setup lang="ts">
// Settings › General: language and currency, then what the plugin is (version, where to read more) and Reset all settings.
import { t } from "../../i18n";
import AboutSettings from "./AboutSettings.vue";
import ExportSettings from "./ExportSettings.vue";
import LanguageCurrency from "./LanguageCurrency.vue";
</script>

<template>
  <div class="general">
    <LanguageCurrency />
    <section class="exports hairline" :aria-label="t('export.folder')"><ExportSettings /></section>
    <section class="about hairline" :aria-label="t('settings.group.about')" data-about><AboutSettings /></section>
  </div>
</template>

<style scoped>
.about, .exports { margin-top: var(--oui-s4); padding-top: var(--oui-s4); }
</style>
