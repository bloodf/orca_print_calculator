// "Refresh": read the slice again from the host, then Spoolman. One place, so the app bar and the plates panel share the busy state.
import { ref } from "vue";
import { call, errorCode } from "../../bridge";
import { t } from "../../i18n";
import { fetchSpoolman, noteDamaged, offerPlates, store } from "../../state/store";
import { showToast } from "@orca-plugins/ui-foundation/src/components";

export const refreshing = ref(false);

export async function refresh(): Promise<void> {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    const s = await call("get_state", {});
    store.host = s.host ?? store.host;
    noteDamaged(s); // the host tells a damaged file once, whichever get_state asks
    offerPlates(s.plates ?? []);
    if ("spooler" in s) { // Spooler may have synced presets, started or stopped since the page loaded
      store.spooler = s.spooler ?? null;
      store.spoolerLooked = s.spoolerLooked ?? [];
      store.spoolerState = s.spoolerState ?? "";
    }
    void fetchSpoolman(true);
  } catch (e) {
    showToast({ title: t("host.cmdFailed", { action: t("plates.refresh") }), tone: "error" });
    console.error("get_state", errorCode(e));
  } finally {
    refreshing.value = false;
  }
}
