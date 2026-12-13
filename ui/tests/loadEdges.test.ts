// Saved data a user can reach by hand edits or long use: negative quote numbers and quote numbers past 999,999.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import SheetSettings from "../src/components/settings/SheetSettings.vue";
import { buildScenario } from "../src/mock/scenarios";
import { migrateSettings } from "../src/state/defaults";
import { store } from "../src/state/store";
import { isSavedQuote } from "../src/state/validate";
import { flush, installHost, mountComponent, resetStore, unmountComponent } from "./settings-helpers";

describe("quote number on load", () => {
  const good = () => JSON.parse(JSON.stringify(buildScenario("ok").state.quotes![0]));
  test.each([0, -1, -42])("no %d is rejected (kept on disk as unreadable)", (no) => {
    const q = good(); q.no = no;
    expect(isSavedQuote(q)).toBe(false);
  });
  test("no 1 is accepted", () => { const q = good(); q.no = 1; expect(isSavedQuote(q)).toBe(true); });
});

describe("next quote number limit", () => {
  beforeEach(() => { installHost(); resetStore(); });
  afterEach(() => unmountComponent());

  const input = (root: HTMLElement): HTMLInputElement => {
    const label = [...root.querySelectorAll("label")].find((l) => l.textContent?.trim() === "Next quote number")!;
    return root.querySelector<HTMLInputElement>("#" + CSS.escape(label.htmlFor))!;
  };

  test("a saved next number above 999,999 loads and ArrowUp raises it, never lowers it to the field cap", async () => {
    expect(migrateSettings({ sheet: { nextNo: 1_234_567 } })?.sheet?.nextNo).toBe(1_234_567);
    store.settings = { ...store.settings, sheet: { ...store.settings.sheet, nextNo: 1_234_567 } };
    const el = input(mountComponent(SheetSettings));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await flush();
    expect(store.settings.sheet.nextNo).toBe(1_234_568);
  });

  test("typing a next number above 999,999 is kept, up to the saved-settings limit", async () => {
    const el = input(mountComponent(SheetSettings));
    el.value = "5000000"; el.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    expect(store.settings.sheet.nextNo).toBe(5_000_000);
    el.value = "1000000000"; el.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    expect(store.settings.sheet.nextNo).toBe(5_000_000); // past 999,999,999 the saved file would reject it
  });
});

describe("accent colour text field (CALC-017)", () => {
  beforeEach(() => { resetStore(); installHost(); });
  afterEach(() => { unmountComponent(); });
  test("a value that isn't #RRGGBB is marked invalid with a message, keeps the stored colour, and goes back on blur", async () => {
    const root = mountComponent(SheetSettings);
    const el = root.querySelector<HTMLInputElement>("#sheet-accent")!;
    const before = store.settings.sheet.accent;
    el.value = "#12"; el.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    expect(el.getAttribute("aria-invalid")).toBe("true");
    const msg = root.querySelector(`#${el.getAttribute("aria-describedby")}`);
    expect(msg?.textContent).toContain("#RRGGBB");
    expect(store.settings.sheet.accent).toBe(before);
    el.dispatchEvent(new Event("blur"));
    await flush();
    expect(el.value).toBe(before);
    expect(el.getAttribute("aria-invalid")).not.toBe("true");
    el.value = "#123456"; el.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    expect(store.settings.sheet.accent).toBe("#123456");
    expect(el.getAttribute("aria-invalid")).not.toBe("true");
  });
});
