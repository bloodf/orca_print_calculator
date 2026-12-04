// Spooler as the plugin mesh sees it (host spoolerState). OrcaSlicer 2.5 denies plugins its install records, so a Spooler
// that isn't running is "absent": the page says it isn't running here and offers it, never "installed but off".
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import RequirementsSettings from "../src/components/settings/RequirementsSettings.vue";
import { t } from "../src/i18n";
import { messages } from "../src/i18n/messages";
import { checkRequirements, store } from "../src/state/store";
import { flush, installHost, mountComponent, resetStore, unmountComponent } from "./settings-helpers";

beforeEach(() => { resetStore(); });
afterEach(() => { unmountComponent(); });
const row = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-req='spooler']")!;

describe("Spooler on the plugin mesh", () => {
  test("absent: says it isn't running in this OrcaSlicer, with how to get it", () => {
    store.spooler = null; store.spoolerLooked = ["/x"]; store.spoolerState = "absent";
    installHost();
    const root = mountComponent(RequirementsSettings);
    expect(row(root).textContent).toContain("Spooler isn't running in this OrcaSlicer.");
    expect(row(root).dataset.optional).toBe("true");
    expect(root.querySelector("[data-req-link=spooler]")).not.toBeNull();
  });

  test("running here or in another window: connected", () => {
    for (const state of ["running", "stale", "other_process"]) {
      store.spooler = { url: null, presetToFilament: {}, presetToSpool: {} }; store.spoolerState = state;
      installHost();
      expect(row(mountComponent(RequirementsSettings)).dataset.status, state).toBe("found");
      unmountComponent();
    }
  });

  test.each(["newer", "incompatible", "update"])("a Spooler on another mesh version (%s) is never said to be absent", (state) => {
    store.spooler = null; store.spoolerLooked = ["/x"]; store.spoolerState = state;
    installHost();
    const r = row(mountComponent(RequirementsSettings));
    expect(r.textContent).toContain(t("req.spooler.version"));
    expect(r.textContent).not.toContain(t("req.spooler.notFound"));
  });

  test("no 'turned off' or 'not loaded' words remain: they can't be known", () => {
    expect(Object.keys(messages)).not.toContain("req.spooler.off");
    expect(Object.keys(messages)).not.toContain("req.spooler.notLoaded");
  });

  test("Check again takes the mesh state", async () => {
    installHost({ check_requirements: () => ({ spooler: null, spoolerLooked: ["/x"], spoolerState: "absent" }) });
    await checkRequirements();
    await flush();
    expect(store.spoolerState).toBe("absent");
  });

  test("the dev mock host answers Check again with the mesh state", async () => {
    const { createMockHost } = await import("../src/mock/host");
    const host = createMockHost("noSpoolman");
    const got = new Promise<unknown>((res) => host.onMessage((m) => res((m as { data: unknown }).data)));
    host.postMessage({ type: "cmd", id: 1, cmd: "check_requirements", args: {} });
    expect(await got).toHaveProperty("spoolerState", "absent");
  });
});
