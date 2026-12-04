// Spooler as the plugin mesh sees it (host spoolerState): turned off, installed but not loaded, or not installed.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import RequirementsSettings from "../src/components/settings/RequirementsSettings.vue";
import { t } from "../src/i18n";
import { checkRequirements, store } from "../src/state/store";
import { flush, installHost, mountComponent, resetStore, unmountComponent } from "./settings-helpers";

beforeEach(() => { resetStore(); });
afterEach(() => { unmountComponent(); });
const row = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-req='spooler']")!;

describe("Spooler on the plugin mesh", () => {
  test("installed but turned off: says to turn it on, never 'not found'", () => {
    store.spooler = null; store.spoolerLooked = ["/x"]; store.spoolerState = "off";
    installHost();
    const r = row(mountComponent(RequirementsSettings));
    expect(r.textContent).toContain(t("req.spooler.off"));
    expect(r.textContent).not.toContain(t("req.spooler.notFound"));
  });

  test("installed and on but not loaded: connected, with a restart hint", () => {
    store.spooler = { url: null, presetToFilament: {}, presetToSpool: {} }; store.spoolerState = "not_loaded";
    installHost();
    const r = row(mountComponent(RequirementsSettings));
    expect(r.dataset.status).toBe("found");
    expect(r.textContent).toContain(t("req.spooler.notLoaded"));
  });

  test("not installed: says so", () => {
    store.spooler = null; store.spoolerLooked = ["/x"]; store.spoolerState = "missing";
    installHost();
    expect(row(mountComponent(RequirementsSettings)).textContent).toContain(t("req.spooler.notFound"));
    expect(t("req.spooler.notFound")).not.toMatch(/open its tab/);
  });

  test.each(["newer", "incompatible", "update"])("a Spooler on another mesh version (%s) is never said to be missing", (state) => {
    store.spooler = null; store.spoolerLooked = ["/x"]; store.spoolerState = state;
    installHost();
    const r = row(mountComponent(RequirementsSettings));
    expect(r.textContent).toContain(t("req.spooler.version"));
    expect(r.textContent).not.toContain(t("req.spooler.notFound"));
  });

  test("the dev mock host answers Check again with the mesh state", async () => {
    const { createMockHost } = await import("../src/mock/host");
    const host = createMockHost("ok");
    const got = new Promise<unknown>((res) => host.onMessage((m) => res((m as { data: unknown }).data)));
    host.postMessage({ type: "cmd", id: 1, cmd: "check_requirements", args: {} });
    expect(await got).toHaveProperty("spoolerState");
  });

  test("Check again takes the mesh state", async () => {
    installHost({ check_requirements: () => ({ spooler: null, spoolerLooked: ["/x"], spoolerState: "off" }) });
    await checkRequirements();
    await flush();
    expect(store.spoolerState).toBe("off");
  });
});
