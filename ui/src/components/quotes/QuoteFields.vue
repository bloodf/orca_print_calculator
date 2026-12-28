<script setup lang="ts">
// What the quote is called and who it is for: title, customer, a note for the customer behind "Add a note", and an optional
// photo of the part that only helps find the quote again in Quotes (never priced, never on the quote sheet or CSV).
import Button from "@orca-plugins/ui-foundation/src/ui/Button.vue";
import InputText from "@orca-plugins/ui-foundation/src/ui/InputText.vue";
import Textarea from "@orca-plugins/ui-foundation/src/ui/Textarea.vue";
import { computed, nextTick, ref } from "vue";
import { OuiIcon, OuiThumb, showToast } from "@orca-plugins/ui-foundation/src/components";
import * as I from "@orca-plugins/ui-foundation/src/icons";
import { t } from "../../i18n";
import { pieceImageFromFile } from "../../logoFile";
import { patchDraft, store } from "../../state/store";
import { elOf } from "../base/el";

const draft = computed(() => store.draft);
const open = ref(false);
const showNote = computed(() => open.value || !!draft.value.note);
const note = ref<HTMLElement | null>(null);
async function reveal(): Promise<void> { open.value = true; await nextTick(); note.value?.focus(); }
const onInput = (key: "title" | "customer" | "note", e: Event): void => patchDraft({ [key]: (e.target as HTMLInputElement).value });

const file = ref<HTMLInputElement | null>(null);
const busy = ref(false);
async function onPick(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const f = el.files?.[0];
  el.value = ""; // the same file can be picked again; neither it nor its path is kept
  if (!f) return;
  const gen = draft.value.gen;
  busy.value = true;
  const r = await pieceImageFromFile(f);
  busy.value = false;
  if (!r.ok) { showToast({ title: t(`sheet.logoError.${r.error}`), tone: "error" }); return; }
  if (store.draft.gen === gen) patchDraft({ image: r.image }); // another quote opened meanwhile: the photo was for this one
}
function removeImage(): void {
  const { gen, image } = draft.value;
  patchDraft({ image: undefined });
  showToast({ title: t("quote.photoRemoved"), action: { label: t("common.undo"), run: () => { if (store.draft.gen === gen && !store.draft.image) patchDraft({ image }); } } });
}
</script>

<template>
  <div class="qf">
    <div class="oui-field">
      <label for="qa-title">{{ t("quote.title") }}</label>
      <InputText id="qa-title" type="text" :model-value="draft.title" fluid @input="onInput('title', $event)" />
    </div>
    <div class="oui-field">
      <label for="qa-customer">{{ t("quote.customer") }}</label>
      <InputText id="qa-customer" type="text" :model-value="draft.customer" fluid @input="onInput('customer', $event)" />
    </div>
    <div v-if="showNote" class="oui-field wide">
      <label for="qa-note">{{ t("quote.note") }}</label>
      <Textarea id="qa-note" :ref="(c) => (note = elOf(c))" rows="2" auto-resize :model-value="draft.note" fluid @input="onInput('note', $event)" />
    </div>
    <Button v-else text severity="secondary" size="small" type="button" class="add wide" @click="reveal"><OuiIcon :icon="I.plus" :size="14" /><span>{{ t("quote.addNote") }}</span></Button>
    <div class="photo wide" role="group" aria-labelledby="qa-photo">
      <OuiThumb :src="draft.image" :size="56" :alt="draft.image ? t('quote.photo') : ''" :icon="I.upload" data-testid="quote-photo-thumb" />
      <div class="photo-text">
        <span id="qa-photo" class="sm oui-strong">{{ t("quote.photo") }}</span>
        <div class="photo-btns">
          <Button severity="secondary" size="small" type="button" :aria-busy="busy ? 'true' : undefined" data-testid="quote-photo-pick" @click="file?.click()"><OuiIcon :icon="I.upload" :size="14" /><span>{{ t(draft.image ? "quote.photoReplace" : "quote.photoAdd") }}</span></Button>
          <Button v-if="draft.image" text severity="secondary" size="small" type="button" data-testid="quote-photo-remove" @click="removeImage"><OuiIcon :icon="I.trash" :size="14" /><span>{{ t("quote.photoRemove") }}</span></Button>
        </div>
        <p class="sm oui-muted help">{{ t("quote.photoHelp") }}</p>
      </div>
      <input ref="file" type="file" accept="image/png,image/jpeg,image/webp" class="hidden" tabindex="-1" aria-hidden="true" data-testid="quote-photo-file" @change="onPick">
    </div>
  </div>
</template>

<style scoped>
.qf { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--oui-s3); }
.wide { grid-column: 1 / -1; }
.add { justify-self: start; }
.photo { display: flex; align-items: flex-start; gap: var(--oui-s3); min-width: 0; }
.photo-text { display: grid; gap: 4px; min-width: 0; }
.photo-btns { display: flex; flex-wrap: wrap; gap: 8px; }
.help { margin: 0; }
</style>
