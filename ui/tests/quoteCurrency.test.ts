import { afterEach, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import LanguageCurrency from "../src/components/settings/LanguageCurrency.vue";
import CostDefaults from "../src/components/settings/CostDefaults.vue";
import MachineSection from "../src/components/costs/MachineSection.vue";
import SalesSection from "../src/components/costs/SalesSection.vue";
import { t } from "../src/i18n";
import { exportBlock, exportText, sheetFor } from "../src/quoteFlow";
import { openQuote, saveQuote, useCurrentSettings, useCurrentSlice } from "../src/state/quotes";
import { currency, derived, flushSettings, liveCurrency, store } from "../src/state/store";
import { field, mount, type, unmount } from "./costsHarness";
import { sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn(async () => ({})) }));
afterEach(async () => { unmount(); await flushSettings(true); });

async function applied(code: string, rate: number) {
  sale(code);
  store.settings.defaultsCurrency = code;
  store.host.printerModel = "Test";
  store.settings.printers.Test = { acquisitionMinor: 1000, lifetimeHours: 100, watts: 150 };
  store.settings.ui.open = { machine: true, sales: true };
  store.settings.defaults.laborMinutes = 60;
  store.settings.defaults.laborPerHourMinor = 0;
  const original = (await saveQuote())!;
  openQuote(original.id);
  store.settings.defaults.laborPerHourMinor = rate;
  useCurrentSettings();
  expect(derived.value.quoteInput.costs.labor.perHourCents).toBe(rate);
  return JSON.parse(JSON.stringify(derived.value.quoteInput));
}

test.each([
  ["USD", 2000, "JPY"], ["USD", 2000, "KWD"],
  ["JPY", 20, "USD"], ["JPY", 20, "KWD"],
  ["KWD", 20000, "USD"], ["KWD", 20000, "JPY"],
] as const)(
  "an applied %s rate of %i minor units stays frozen when the shop moves to %s",
  async (original, rate, changed) => {
    const input = await applied(original, rate);
    const lang = mount(LanguageCurrency);
    await type(lang.querySelector<HTMLInputElement>("input")!, changed);
    await nextTick();
    const ack = [...lang.querySelectorAll("button")].find((b) => b.textContent?.trim() === t("currency.fine"));
    expect(ack).toBeTruthy();
    ack!.click();
    await nextTick();
    expect(store.settings.defaultsCurrency).toBe(changed);
    const hourly = field(mount(CostDefaults), t("field.laborRate"));
    await type(hourly, "3000");
    hourly.blur();
    await nextTick();
    expect(store.settings.defaults.laborPerHourMinor).toBe(changed === "JPY" ? 3000 : changed === "KWD" ? 3000000 : 300000);
    store.settings.printers.Test!.acquisitionMinor = 900000;
    store.settings.channels[0]!.tiers[0]!.fixedMinor = 9900;
    store.settings.channels[0]!.name = "Different";
    expect(liveCurrency.value).toBe(changed);
    expect(currency.value).toBe(original);
    expect(derived.value.quoteInput).toEqual(input);
    expect(field(mount(SalesSection), t("field.fixedFee")).readOnly).toBe(true);
    expect(field(mount(MachineSection), t("field.printerPrice")).readOnly).toBe(true);
    useCurrentSettings();
    useCurrentSlice();
    expect(derived.value.quoteInput).toEqual(input);
    const saved = (await saveQuote())!;
    expect(saved.currency).toBe(original);
    expect(saved.input).toEqual(input);
    expect(exportText(saved, "html")!.text).toContain(sheetFor(saved)!.total.value);
    expect(saved.summary.grandTotal).toBe(44 * (original === "JPY" ? 1 : original === "KWD" ? 1000 : 100));
    if (original === "USD") expect(sheetFor(saved)!.total.value).toBe("$44.00");
    // Switching the code back does not acknowledge the settings or replace the applied snapshot.
    store.settings.currency = original;
    useCurrentSettings();
    expect(derived.value.quoteInput).toEqual(input);
  },
);

test("a Spoolman currency switch cannot introduce foreign amounts or unfreeze a saved record", async () => {
  const input = await applied("KWD", 24000);
  store.spoolman.data.currency = "JPY";
  store.settings.defaultsCurrency = "JPY";
  store.settings.defaults.laborPerHourMinor = 6700;
  store.settings.channels = [];
  store.settings.printers = {};
  useCurrentSettings();
  useCurrentSlice();
  expect(exportBlock()).toBe("");
  expect((await saveQuote())!.input).toEqual(input);
  expect(currency.value).toBe("KWD");
});

test("applied settings still allow intentional same-currency calculator edits, isolated from later Settings edits", async () => {
  await applied("USD", 2000);
  const fixed = field(mount(SalesSection), t("field.fixedFee"));
  await type(fixed, "2");
  fixed.blur();
  await nextTick();
  expect(derived.value.quoteInput.channels[0]!.tiers[0]!.fixedCents).toBe(200);
  const price = field(mount(MachineSection), t("field.printerPrice"));
  await type(price, "123");
  price.blur();
  await nextTick();
  expect(derived.value.quoteInput.costs.machine.acquisitionCents).toBe(12300);
  store.settings.printers.Test!.acquisitionMinor = 9;
  store.settings.channels[0]!.tiers[0]!.fixedMinor = 35;
  expect(derived.value.quoteInput.costs.machine.acquisitionCents).toBe(12300);
  expect(derived.value.quoteInput.channels[0]!.tiers[0]!.fixedCents).toBe(200);
  const refresh = [...mount(SalesSection).querySelectorAll("button")].find((b) => b.textContent?.trim() === t("quote.useSettings"));
  refresh!.click();
  expect(derived.value.quoteInput.costs.machine.acquisitionCents).toBe(9);
  expect(derived.value.quoteInput.channels[0]!.tiers[0]!.fixedCents).toBe(35);
});

test("unacknowledged live defaults and overrides carried from a different currency cannot be saved or sent", async () => {
  await applied("USD", 2000);
  useCurrentSlice();
  store.spoolman.data.currency = "JPY";
  expect(exportBlock()).toBeTruthy();
  expect(await saveQuote()).toBeNull();
  store.settings.defaultsCurrency = "JPY";
  expect(exportBlock()).toBeTruthy();
  expect(await saveQuote()).toBeNull();
});
