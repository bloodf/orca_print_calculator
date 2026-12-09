// Spoolman address editing shared by Settings and the first-run checklist: validate, save, refetch.
import { computed, ref, watch } from "vue";
import { t } from "../../i18n";
import { fetchSpoolman, patchSettings, store } from "../../state/store";
import { urlProblem } from "./spoolmanError";

export function useSpoolmanUrl() {
  const url = ref(store.settings.spoolman.url);
  const touched = ref(false);
  watch(() => store.settings.spoolman.url, (v) => { url.value = v; });
  const problem = computed(() => urlProblem(url.value));
  const error = computed(() => (touched.value && problem.value ? t(`spoolman.error.${problem.value}`) : ""));

  /** Saves a valid address (or an empty one) and asks the store to fetch. Returns whether it was saved. */
  function commit(): boolean {
    touched.value = true;
    if (problem.value) return false;
    const next = url.value.trim();
    url.value = next;
    if (next !== store.settings.spoolman.url) {
      // Spool and filament ids belong to one Spoolman: picks made on another server would point at unrelated spools.
      // The same server written differently (case, trailing slash, default port) keeps them; so does clearing the address.
      const other = !!next && !!store.settings.spoolman.url.trim() && serverOf(next) !== serverOf(store.settings.spoolman.url);
      patchSettings((s) => ({ spoolman: { ...s.spoolman, url: next }, ...(other ? { slotSpools: {}, slotOverrides: {} } : {}) }));
      void fetchSpoolman(true);
    }
    return true;
  }
  const use = (next: string): boolean => { url.value = next; return commit(); };
  return { url, touched, problem, error, commit, use };
}

/** One server, however its address is written: scheme, host and port (lower case, default port dropped) and the path without trailing slashes. */
export function serverOf(url: string): string {
  try {
    const u = new URL(url.trim());
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return url.trim().replace(/\/+$/, "").toLowerCase();
  }
}

export const EXAMPLE_URL = "http://192.168.1.10:7912";
