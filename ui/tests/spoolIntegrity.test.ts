import { describe, expect, test, vi } from "vitest";
import MaterialRow from "../src/components/plates/MaterialRow.vue";
import PriceFlags from "../src/components/price/PriceFlags.vue";
import { pricedByText } from "../src/components/plates/slots";
import { computeQuote, type QuoteOk } from "../src/engine/quote";
import { exportText } from "../src/quoteFlow";
import { filamentShortages } from "../src/state/extrasDemand";
import { openQuote, saveQuote } from "../src/state/quotes";
import { derived, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import { parseQuotes } from "../src/state/validate";
import { mount, txt } from "./priceKit";
import { settle } from "./pv";
import { sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...await orig(), call: vi.fn(async () => ({})) }));

function pinned(currency = "USD", grams = 100, price: number | null = 32, filamentPrice = 36): void {
  sale(currency, grams);
  store.host.printerPreset = "Printer";
  store.settings.spoolman.url = "https://Inventory.example:443/room/api/v1/";
  store.settings.slotSpools["Printer#1"] = { filamentId: 3, spoolId: 1 };
  const spool = { id: 1, filamentId: 3, price, initialWeight: 2000, remainingWeight: 20, archived: false, lastUsed: null };
  store.spoolman = { state: "ok", error: null, data: { currency,
    filaments: [{ id: 3, price: filamentPrice, weight: 2000, name: "Blue", vendor: "Vendor", material: "PETG", colorHex: null }],
    spools: [spool, { ...spool, id: 2, remainingWeight: 500, price: 12 }],
  } };
}

const match = () => derived.value.slotMatches[0]![0]!;
const result = (): QuoteOk => {
  const r = derived.value.result;
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r;
};
const shortages = () => filamentShortages(derived.value.quoteInput, derived.value.slotMatches, store.spoolman.data);
function reopen(q: SavedQuote): void {
  store.quotes = parseQuotes(JSON.parse(JSON.stringify([q]))).quotes;
  expect(store.quotes).toHaveLength(1);
  openQuote(q.id);
  expect(store.draft.frozenPlates).toBeTruthy();
}

describe("the price and the reel are separate facts on a saved quote", () => {
  test.each([[32, "Spoolman spool"], [null, "Spoolman filament (picked spool)"]] as const)("price %s with a pin", async (price, by) => {
    pinned("USD", 100, price);
    const short = [{ filamentId: 3, spoolId: 1, name: "Vendor Blue", haveG: 20, needG: 100 }];
    expect(shortages()).toEqual(short);
    expect(pricedByText(match())).toBe(by);
    const q = (await saveQuote())!;
    store.settings.spoolman.url = "https://inventory.example/room";
    store.spoolman.data.spools[0]!.price = 999;
    reopen(q);
    expect(derived.value.selected).toMatchObject({ price: q.summary.price });
    expect(shortages()).toEqual(short);
    expect(match()).toMatchObject({ spoolId: 1, spoolPinned: true, source: "assigned" });
    expect(pricedByText(match())).toBe(by);
    const flags = mount(PriceFlags);
    const row = mount(MaterialRow, { match: match() });
    expect(flags.root.querySelector('[data-flag="spoolShort-1"]')?.textContent).toMatch(/20.*100/);
    expect(txt(row.root)).toContain(by);
    expect(flags.root.querySelector('[data-flag="stockUnverified"]')).toBeNull();
    flags.app.unmount();
    row.app.unmount();
    for (const kind of ["html", "csv"] as const) expect(exportText(q, kind)!.text).not.toMatch(/inventory\.example|Vendor Blue/i);
  });

  test.each(["legacy", "different host", "different base path", "offline", "archived", "reassigned", "missing weight", "deleted"])("unverified stock for %s", async (reason) => {
    pinned();
    const q = (await saveQuote())!;
    const data = store.spoolman.data;
    const snapshot = q.plates[0]!;
    if (reason === "legacy") {
      Reflect.deleteProperty(snapshot, "server");
      for (const k of ["spoolPinned", "spoolId", "priceSource"]) Reflect.deleteProperty(snapshot.slots[0]!, k);
    }
    if (reason === "different host") store.settings.spoolman.url = "https://other.example/room";
    if (reason === "different base path") store.settings.spoolman.url = "https://inventory.example/other";
    if (reason === "offline") store.spoolman.state = "offline";
    if (reason === "archived") data.spools[0]!.archived = true;
    if (reason === "reassigned") data.spools[0]!.filamentId = 78;
    if (reason === "missing weight") data.spools[0]!.remainingWeight = null;
    if (reason === "deleted") data.spools.shift();
    data.filaments[0]!.name = "Unrelated";
    reopen(q);
    expect(derived.value.selected).toMatchObject({ price: q.summary.price });
    expect(shortages()).toEqual([]);
    expect(pricedByText(match())).toBe(reason === "legacy" ? "Saved price" : "Spoolman spool");
    const flags = mount(PriceFlags);
    const row = mount(MaterialRow, { match: match() });
    expect(flags.root.querySelector('[data-flag="stockUnverified"]')?.textContent).toContain("stock");
    expect(txt(row.root)).not.toContain("Unrelated");
    flags.app.unmount();
    row.app.unmount();
    store.draft.plates[0] = { include: false, copies: 1 };
    const excluded = mount(PriceFlags);
    expect(excluded.root.querySelector('[data-flag="stockUnverified"]')).toBeNull();
    excluded.app.unmount();
  });

  test("a price from the latest spool without a pin still checks the whole filament", async () => {
    pinned("USD", 600);
    store.settings.slotSpools["Printer#1"] = { filamentId: 3 };
    const q = (await saveQuote())!;
    reopen(q);
    expect(match()).toMatchObject({ spoolPinned: false, spoolId: 2, priceSource: "spool" });
    expect(shortages()).toEqual([{ filamentId: 3, name: "Vendor Blue", haveG: 520, needG: 600 }]);
  });

  test.each(["bad address", "https://inventory.example/path?extra=test", "https://sample@inventory.example/path", "file:///path"])("no private connection details from an invalid address %s", async (url) => {
    pinned();
    store.settings.spoolman.url = url;
    const q = (await saveQuote())!;
    expect(q.plates[0]).not.toHaveProperty("server");
    expect(JSON.stringify(q)).not.toContain(url);
    reopen(q);
    expect(shortages()).toEqual([]);
  });

  test("an unnamed material keeps its label without storing a server reference or a preset choice", async () => {
    sale();
    store.plates[0]!.slots[0]!.preset = "";
    const q = (await saveQuote())!;
    reopen(q);
    expect(match().slot.material).toBe("PETG");
    expect(q.plates[0]).not.toHaveProperty("server");
    expect(store.settings.slotSpools).toEqual({});
  });
});

describe("exact material rates through line rounding", () => {
  test.each([["JPY", 1699], ["USD", 16.99], ["KWD", 1.699]] as const)("%s full reel, half tie and partial", async (code, purchase) => {
    for (const grams of [2000, 1000, 500, 1500, 999.999, 1000.001]) {
      const minor = Math.round(grams * 1699 / 2000);
      pinned(code, grams, purchase);
      expect(result().orderCost).toBe(minor);
      expect(result().plates[0]!.unitMinor).toBe(minor);
      expect(derived.value.quoteInput.plates[0]!.slots[0]!.pricePerKgMinor).toBe(850);
      const q = (await saveQuote())!;
      store.spoolman.data.spools[0]!.price = 1;
      reopen(q);
      expect(result().orderCost).toBe(minor);
      expect(derived.value.selected).toMatchObject({ price: minor * 2 });
      expect(exportText(q, "html")!.text).toBeTruthy();
    }
  });

  test.each(["filament", "spool without initial weight", "automatic", "fractional preset"])("purchase basis for %s", (basis) => {
    pinned("USD", 2000, basis === "filament" ? null : 16.99, 16.99);
    if (basis === "spool without initial weight") store.spoolman.data.spools[0]!.initialWeight = null;
    if (basis === "automatic") {
      store.settings.slotSpools["Printer#1"] = { filamentId: 3 };
      store.spoolman.data.spools[1]!.price = 16.99;
    }
    if (basis === "fractional preset") {
      sale("USD", 2000);
      store.plates[0]!.slots[0]!.costPerKg = 8.495;
    }
    expect(result().orderCost).toBe(1699);
    const row = mount(MaterialRow, { match: match() });
    expect(txt(row.root)).toContain("$8.50/kg");
    row.app.unmount();
  });

  test("the picker previews the same half-up per-kg price as the chosen row", async () => {
    pinned("USD", 2000, 16.99);
    const row = mount(MaterialRow, { match: match() });
    expect(txt(row.root)).toContain("$8.50/kg");
    row.root.querySelector<HTMLButtonElement>(".actions button")!.click();
    await settle();
    expect(txt(document.querySelector(".oui-listbox-option [data-spool='1']"))).toContain("$8.50");
    row.app.unmount();
  });

  test("an inconsistent snapshot cannot silently discard the price used by the sheet", async () => {
    pinned("USD", 2000, 16.99);
    const q = (await saveQuote())!;
    Reflect.deleteProperty(q.plates[0]!.slots[0]!, "rate");
    expect(parseQuotes([q]).quotes).toEqual([]);
  });

  test("legacy inputs keep the rounded per-kg value they saved", async () => {
    pinned("USD", 2000, 16.99);
    const q = (await saveQuote())!;
    q.input.calc = 6;
    for (const p of [q.input.plates[0]!, q.plates[0]!]) {
      Reflect.deleteProperty(p.slots[0]!, "rate");
      p.slots[0]!.pricePerKgMinor = 849;
    }
    reopen(q);
    expect(result().orderCost).toBe(1698);
  });

  test.each(["runs", "copies", "slots", "plates"])("two halves across %s round together", (split) => {
    pinned("USD", 1000, 16.99);
    const plate = store.plates[0]!;
    if (split === "runs") store.draft.quantity = 2;
    if (split === "copies") store.draft.plates[0] = { include: true, copies: 2 };
    if (split === "slots") {
      plate.slots.push({ ...plate.slots[0]!, n: 2 });
      store.settings.slotSpools["Printer#2"] = { filamentId: 3, spoolId: 1 };
    }
    if (split === "plates") store.plates.push({ ...plate, index: 1 });
    expect(result().orderCost).toBe(1699);
    store.draft.overrides = { failureMode: "plate_waste", failureBp: 5000 };
    expect(result().orderCost).toBe(3398);
  });

  test("two different rates displaying the same rounded price cannot merge", () => {
    pinned("USD", 1000, 16.99);
    const input = derived.value.quoteInput;
    store.spoolman.data.spools[0]!.price = 17;
    const second = { ...derived.value.quoteInput.plates[0]!, index: 1 };
    expect(input.plates[0]!.slots[0]!.pricePerKgMinor).toBe(second.slots[0]!.pricePerKgMinor);
    expect(computeQuote({ ...input, plates: [...input.plates, second] })).toMatchObject({ ok: false, problems: [{ code: "material_price_conflict" }] });
  });

  test.each([0, -1, 1.1, "2000000", null])("an invalid material denominator %s cannot change a saved price", async (mg) => {
    pinned("USD", 2000, 16.99);
    const q = (await saveQuote())!;
    Object.assign(q.input.plates[0]!.slots[0]!, { rate: { minor: 1699, mg } });
    expect(computeQuote(q.input).ok).toBe(false);
    expect(parseQuotes([q]).quotes).toEqual([]);
  });
});
