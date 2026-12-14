import { describe, expect, test, vi } from "vitest";
import MaterialRow from "../src/components/plates/MaterialRow.vue";
import PriceFlags from "../src/components/price/PriceFlags.vue";
import { pricedByText } from "../src/components/plates/slots";
import { exportText } from "../src/quoteFlow";
import { filamentShortages } from "../src/state/extrasDemand";
import { openQuote, saveQuote } from "../src/state/quotes";
import { derived, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import { parseQuotes } from "../src/state/validate";
import { mount, txt } from "./priceKit";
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
