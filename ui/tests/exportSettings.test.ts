// CALC-009 and CALC-014 in Settings › General: the CSV separator, and the folder exports are written to.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import ExportSettings from "../src/components/settings/ExportSettings.vue";
import LastExport from "../src/components/quotes/LastExport.vue";
import { t } from "../src/i18n";
import { store } from "../src/state/store";
import { choose, selectedLabel } from "./pv";
import { flush, installHost, mountComponent, resetStore, unmountComponent } from "./settings-helpers";

beforeEach(() => { resetStore(); installHost(); });
afterEach(() => { unmountComponent(); });

describe("Settings › General: exports", () => {
  test("the CSV separator starts on Auto and saves a choice", async () => {
    const root = mountComponent(ExportSettings);
    expect(selectedLabel(root)).toBe(t("export.sep.auto"));
    await choose(root, t("export.sep.semicolon"));
    expect(store.settings.csvSeparator).toBe("semicolon");
  });
  test("the exports folder is shown with Copy path, or a note while the host doesn't know it yet", async () => {
    store.exportsDir = "/data/orca_plugins/plugin_data/calc/exports";
    const root = mountComponent(ExportSettings);
    expect(root.textContent).toContain("/data/orca_plugins/plugin_data/calc/exports");
    expect(root.querySelector(`[aria-label="${t("export.copyPath")}"]`)).not.toBeNull();
    store.exportsDir = null;
    await flush();
    expect(root.textContent).toContain(t("export.folderUnknown"));
  });
});

describe("last export", () => {
  test("shows the last export's path with Copy path, nothing before one", async () => {
    store.lastExport = null;
    const root = mountComponent(LastExport);
    expect(root.textContent?.trim()).toBe("");
    store.lastExport = "/x/exports/quote-0007.csv";
    await flush();
    expect(root.textContent).toContain(t("export.last"));
    expect(root.textContent).toContain("/x/exports/quote-0007.csv");
    expect(root.querySelector(`[aria-label="${t("export.copyPath")}"]`)).not.toBeNull();
  });
});
