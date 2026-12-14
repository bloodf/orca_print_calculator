import { beforeEach, expect, test, vi } from "vitest";
import steps from "../../tests/contract/slice_integrity.json";
import { clearSlot, hasSlotChoice, setManualPrice, setSlotSpool } from "../src/components/plates/slots";
import { exportBlock, exportText, savedExportBlock } from "../src/quoteFlow";
import { openQuote, saveQuote } from "../src/state/quotes";
import { derived, setPlates, store } from "../src/state/store";
import type { HostPlate } from "../src/state/types";
import { parseQuotes } from "../src/state/validate";
import { sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...await orig(), call: vi.fn(async () => ({})) }));
const plates = steps.flatMap((step) => step.out.flatMap((m) => m.data.plates as HostPlate[]));
const views = () => derived.value.slotMatches[0];
beforeEach(() => { sale(); });

test.each(["constructor", "toString", "__proto__"])("a real preset named %s uses only its own saved price", (preset) => {
  store.plates[0]!.slots[0]!.preset = preset;
  expect(hasSlotChoice(views()[0]!)).toBe(false);
  setManualPrice(views()[0]!, 3150);
  expect(hasSlotChoice(views()[0]!)).toBe(true);
  expect(views()[0]).toMatchObject({ priceSource: "manual", pricePerKg: 31.5 });
  clearSlot(views()[0]!);
  expect(hasSlotChoice(views()[0]!)).toBe(false);
  expect(views()[0]).toMatchObject({ priceSource: "preset", pricePerKg: 20 });
});

test.each([
  ["bad second weight", 0, true], ["complete split", 1, false], ["missing split", 2, true],
  ["independent rounding", 3, false], ["mismatched mass", 4, true],
  ["3MF zero plus unreadable", 7, true], ["3MF explicit zero", 8, false],
] as const)("%s survives the host, save, reload and reopen", async (_name, index, blocked) => {
  setPlates([plates[index]]);
  const why = blocked ? "quote.blockedUnknown" : "";
  expect(exportBlock()).toBe(why);
  const q = (await saveQuote())!;
  expect(q).toBeTruthy();
  if (index === 1) expect(q.summary.price).toBe(400);
  store.quotes = parseQuotes(JSON.parse(JSON.stringify([q]))).quotes;
  openQuote(q.id);
  expect(exportBlock()).toBe(why);
  expect(savedExportBlock(store.quotes[0])).toBe(why);
  for (const kind of ["csv", "html"] as const) expect(exportText(store.quotes[0], kind) === null).toBe(blocked);
});

function stock(price: number | null): void {
  store.settings.spoolman.url = "https://stock.example";
  store.spoolman = { state: "ok", error: null, data: { currency: "USD",
    filaments: [{ id: 3, name: "Budget PLA", vendor: null, material: "PLA", price: null, weight: 1000, colorHex: null }],
    spools: [{ id: 1, filamentId: 3, price, initialWeight: 1000, remainingWeight: 20, archived: false, lastUsed: null }],
  } };
}

test.each([undefined, null, 10])("a different live preset cannot price PETG with stock price %s", (price) => {
  if (price !== undefined) stock(price);
  setPlates([plates[5]]);
  expect(views()[0]).toMatchObject({ source: "preset", pricePerKg: 100, filamentId: null });
  expect(derived.value.selected).toMatchObject({ price: 2000 });
  setPlates([plates[6]]);
  expect(exportBlock()).toBe("quote.blockedIncomplete");
});

test.each([undefined, null, 10])("matching preset backfill respects explicit slice notes with stock price %s", async (price) => {
  if (price !== undefined) stock(price);
  // The name is identical in both captures. Only a missing notes field may inherit the matching preset link.
  setPlates([plates[10]]);
  expect(views()[0]).toMatchObject({ source: "preset", pricePerKg: 100, filamentId: null });
  expect(derived.value.selected).toMatchObject({ price: 2000 });
  setPlates([plates[11]]);
  expect(views()[0]).toMatchObject({
    source: price === undefined ? "preset" : "notes", priceSource: price ? "spool" : "preset",
    pricePerKg: price ?? 24, filamentId: price === undefined ? null : 3,
  });
  const q = (await saveQuote())!;
  expect(q.summary.price).toBe(price ? 200 : 480);
  openQuote(q.id);
  expect(derived.value.selected).toMatchObject({ price: q.summary.price });
  expect(exportBlock()).toBe("");
});

test("unnamed manual prices belong to one imported row even with a legacy blank key", async () => {
  const p = plates[9];
  store.settings.manualPrices[""] = 50;
  setPlates([p, { ...p, index: 1 }]);
  expect(exportBlock()).toBe("quote.blockedIncomplete");
  setManualPrice(views()[0], 2000);
  expect(views().map((v) => v.pricePerKg)).toEqual([20, null]);
  expect(derived.value.slotMatches[1][0].pricePerKg).toBeNull();
  expect(exportBlock()).toBe("quote.blockedIncomplete");
  setManualPrice(views()[1], 3000);
  expect(views()[0].key).not.toBe(views()[1].key);
  expect(store.settings.manualPrices).toEqual({ "": 50 });
  clearSlot(views()[0]);
  expect(views().map((v) => v.pricePerKg)).toEqual([null, 30]);
  setPlates([p]);
  expect(views().map((v) => v.pricePerKg)).toEqual([null, null]);
  setManualPrice(views()[0], 2000);
  setManualPrice(views()[1], 3000);
  expect(exportBlock()).toBe("");
  expect((await saveQuote())?.summary.price).toBe(1000);
});

test("unnamed picks stay with one row and ignore old anonymous links", () => {
  stock(10);
  store.settings.slotOverrides[""] = { filamentId: 3 };
  setPlates([plates[9]]);
  expect(exportBlock()).toBe("quote.blockedIncomplete");
  setSlotSpool(views()[0], { filamentId: 3, spoolId: 1 });
  expect(views().map((v) => v.pricePerKg)).toEqual([10, null]);
  setPlates([plates[9]]);
  expect(views()[0].pricePerKg).toBeNull();
});
