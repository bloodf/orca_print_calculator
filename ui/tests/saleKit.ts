// One exact, zero-overhead sale. Change one assumption at a time.
import { defaultSettings, newDraft } from "../src/state/defaults";
import { setPlates, store } from "../src/state/store";
import type { HostPlate } from "../src/state/types";
import { en, load } from "./priceKit";

export const plate = (grams = 100, costPerKg = 20): HostPlate => ({
  index: 0, name: null, seconds: 3600, stale: false, thumb: null, slicedAt: null, source: "slice", fileName: null,
  consumption: "known", slots: [{ n: 1, preset: "PETG", grams, costPerKg, notes: "", color: null, material: "PETG" }],
});
export function sale(currency = "USD", grams = 100): void {
  load("noSpoolman");
  en();
  store.host = { ...store.host, projectName: null };
  store.quotes = [];
  store.quarantined = [];
  store.preview = false;
  store.settings = defaultSettings(currency, "Direct");
  Object.assign(store.settings.defaults, { failureBp: 0, energyPerKwh: "0", laborMinutes: 0, laborPerHourMinor: 0, pretty: "none", depreciationEnabled: false });
  store.draft = newDraft(store.settings);
  setPlates([plate(grams)]);
}
