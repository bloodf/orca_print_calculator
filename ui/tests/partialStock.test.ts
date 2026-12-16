import { expect, test, vi } from "vitest";
import { buildFlags } from "../src/components/price/flagList";
import { CALC_VERSION } from "../src/engine/quote";
import { isDirty } from "../src/state/dirty";
import { filamentShortages } from "../src/state/extrasDemand";
import { openQuote, saveQuote } from "../src/state/quotes";
import { derived, store } from "../src/state/store";
import { parseQuotes } from "../src/state/validate";
import { sale } from "./saleKit";
import MaterialRow from "../src/components/plates/MaterialRow.vue";
import PriceFlags from "../src/components/price/PriceFlags.vue";
import { mount, txt } from "./priceKit";

vi.mock("../src/bridge", async (orig) => ({ ...await orig(), call: vi.fn(async () => ({})) }));

function stock(second: number | null | undefined) {
  sale("USD", 80);
  store.host.printerPreset = "Printer";
  store.settings.spoolman.url = "https://inventory.example";
  store.settings.slotSpools["Printer#1"] = { filamentId: 3 };
  const spool = { id: 11, filamentId: 3, price: 20, initialWeight: 1000, remainingWeight: 35, archived: false, lastUsed: null };
  store.spoolman = { state: "ok", error: null, data: { currency: "USD",
    filaments: [{ id: 3, price: 30, weight: 1000, name: "Blue", vendor: "Vendor", material: "PETG", colorHex: null }],
    spools: [spool, { ...spool, id: 12, price: 25, remainingWeight: second }],
  } };
  return store.spoolman.data;
}

const shortages = () => filamentShortages(derived.value.quoteInput, derived.value.slotMatches, store.spoolman.data);
const stockFlags = () => buildFlags(derived.value, { m: String, pct: String }, {
  short: shortages(), spoolman: true, frozen: !!store.draft.frozenPlates,
}).map((f) => f.id).filter((id) => id === "stockUnverified" || id.startsWith("filamentShort-") || id.startsWith("spoolShort-"));
const short = { filamentId: 3, name: "Vendor Blue", needG: 80, haveG: 35 };

test("an unknown weight preserves the current material and pricing reel without claiming a saved quote", () => {
  stock(null);
  const row = mount(MaterialRow, { match: derived.value.slotMatches[0]![0]! });
  const flags = mount(PriceFlags);
  try {
    expect(txt(row.root)).toContain("Vendor Blue");
    expect(row.root.querySelector(".oui-spool")).not.toBeNull();
    expect(flags.root.querySelector('[data-flag="stockUnverified"]')?.textContent).toContain("Could not verify filament stock.");
  } finally {
    row.app.unmount();
    flags.app.unmount();
    row.root.remove();
    flags.root.remove();
  }
});

test("an offline inventory snapshot does not establish current stock", () => {
  stock(50);
  expect(stockFlags()).toEqual([]);
  store.spoolman.state = "offline";
  expect(stockFlags()).toEqual(["stockUnverified"]);
});

test("80 g against 35 g plus an unknown reel is unverified both live and reopened, with the same price and snapshot", async () => {
  const data = stock(45);
  const complete = derived.value;
  expect(stockFlags()).toEqual([]);
  data.spools[1]!.remainingWeight = null;
  const live = derived.value;
  const liveFlags = stockFlags();
  expect(live.slotMatches[0]![0]).toMatchObject({ spoolId: 12, spoolPinned: false, priceSource: "spool", pricePerKg: 25 });
  expect(live.quoteInput).toEqual(complete.quoteInput);
  expect(live.result).toEqual(complete.result);
  const q = (await saveQuote())!;
  expect(q.input.calc).toBe(CALC_VERSION);
  expect(q.summary).toMatchObject({ price: 400, grandTotal: 400 });
  expect(q.plates).toEqual(complete.snapshots);
  expect(q.plates[0]!.slots[0]).not.toHaveProperty("stockUnverified");
  store.quotes = parseQuotes(JSON.parse(JSON.stringify([q]))).quotes;
  expect(store.quotes).toEqual([q]);
  data.spools[1]!.price = 999;
  openQuote(q.id);
  expect(store.draft.frozenPlates).toBeTruthy();
  expect(isDirty()).toBe(false);
  expect(derived.value.result).toEqual(live.result);
  expect(stockFlags()).toEqual(["stockUnverified"]);
  expect(liveFlags).toEqual(["stockUnverified"]);
  expect(live.slotMatches[0]![0]!.stockUnverified).toBe(true);
  data.spools[1]!.remainingWeight = 40;
  expect(shortages()).toEqual([{ ...short, haveG: 75 }]);
  data.spools[1]!.remainingWeight = 45;
  expect(stockFlags()).toEqual([]);
  expect(derived.value.result).toEqual(live.result);
  expect(isDirty()).toBe(false);
});

test("a known spool used only for its price cannot verify an automatic filament match", () => {
  const data = stock(null);
  store.settings.slotSpools = {};
  store.plates[0]!.slots[0]!.preset = "PETG (#3)";
  data.spools[0]!.lastUsed = "2026-01-01T00:00:00Z";
  expect(derived.value.slotMatches[0]![0]).toMatchObject({ source: "name", spoolId: 11, spoolPinned: false, pricePerKg: 20 });
  expect(stockFlags()).toEqual(["stockUnverified"]);
});

test.each([null, undefined, NaN, Infinity])("a caller without a verification flag cannot treat %s as zero", (weight) => {
  const data = stock(weight);
  const matches = { 0: [{ slot: { n: 1 }, filamentId: 3, spoolId: 11, spoolPinned: false }] };
  expect(filamentShortages(derived.value.quoteInput, matches, data)).toEqual([]);
  expect(stockFlags()).toEqual(["stockUnverified"]);
});

test("only the active spools of this filament matter, and zero is known", () => {
  const data = stock(null);
  data.spools[1]!.archived = true;
  data.spools.push({ ...data.spools[0]!, id: 13, filamentId: 4, remainingWeight: null });
  expect(shortages()).toEqual([short]);
  expect(stockFlags()).toEqual(["filamentShort-3"]);
  data.spools[1]!.archived = false;
  data.spools[1]!.remainingWeight = 0;
  expect(shortages()).toEqual([short]);
  data.spools[1]!.remainingWeight = 45;
  expect(stockFlags()).toEqual([]);
});

test("a known pin can be short even when the other slot is unverified, and its grams are reserved first", () => {
  const data = stock(null);
  store.settings.slotSpools["Printer#1"] = { filamentId: 3, spoolId: 11 };
  expect(stockFlags()).toEqual(["spoolShort-11"]);
  const slots = store.plates[0]!.slots;
  slots.push({ ...slots[0]!, n: 2 });
  store.settings.slotSpools["Printer#2"] = { filamentId: 3 };
  expect(shortages()).toEqual([{ ...short, spoolId: 11 }]);
  expect(stockFlags()).toEqual(["stockUnverified", "spoolShort-11"]);
  slots[0]!.grams = 20;
  data.spools[1]!.remainingWeight = 64.5;
  expect(shortages()).toEqual([{ ...short, haveG: 79.5 }]);
  data.spools[1]!.remainingWeight = 65;
  expect(stockFlags()).toEqual([]);
});

test("a manual price cannot verify a pinned reel with missing weight, and excluded plates do not warn", () => {
  const data = stock(null);
  store.settings.slotSpools["Printer#1"] = { filamentId: 3, spoolId: 12 };
  data.spools[1]!.price = null;
  data.filaments[0]!.price = null;
  store.settings.manualPrices.PETG = 2100;
  expect(derived.value.slotMatches[0]![0]).toMatchObject({ priceSource: "manual", pricePerKg: 21, spoolPinned: true });
  expect(stockFlags()).toEqual(["stockUnverified"]);
  store.draft.plates[0] = { include: false, copies: 1 };
  expect(stockFlags()).toEqual([]);
});
