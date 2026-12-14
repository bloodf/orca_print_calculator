// Review loop round 2 (2026-12): one test per confirmed finding in the page.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn(async () => ({})) }));
import ExtrasEditor from "../src/components/costs/ExtrasEditor.vue";
import OrderControls from "../src/components/price/OrderControls.vue";
import PriceFlags from "../src/components/price/PriceFlags.vue";
import GapList from "../src/components/quotes/GapList.vue";
import { useSpoolmanUrl } from "../src/components/settings/useSpoolmanUrl";
import { t } from "../src/i18n";
import { savedQuotes } from "../src/mock/fixtures";
import { closeQuote, openQuote, useCurrentSlice } from "../src/state/quotes";
import * as S from "../src/state/store";
import { clearToasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { en, load, mount, txt } from "./priceKit";

const mounted: { app: { unmount(): void }; root: HTMLElement }[] = [];
const flush = async () => { for (let i = 0; i < 5; i++) { await nextTick(); await Promise.resolve(); } };
const show = async (c: Parameters<typeof mount>[0]) => { const m = mount(c); mounted.push(m); await flush(); return m.root; };
beforeEach(() => { en(); clearToasts(); });
afterEach(() => { for (const m of mounted.splice(0)) { m.app.unmount(); m.root.remove(); } closeQuote(); document.body.innerHTML = ""; });

const openSaved = () => { load("ok"); S.store.quotes = savedQuotes(); openQuote(S.store.quotes[0]!.id); };
/** The open quote's first filament lost its price: a "price" gap and a "no price" flag. */
const unpriceFirstSlot = () => {
  const plates = S.store.draft.frozenPlates!.map((p, i) => (i === 0 ? { ...p, slots: p.slots.map((s, j) => (j === 0 ? { ...s, priceKnown: false, pricePerKgMinor: 0 } : s)) } : p));
  S.store.draft = { ...S.store.draft, frozenPlates: plates };
};

describe("an open saved quote in another currency", () => {
  test("Use current slice keeps the quote as it is (its amounts are not today's currency)", () => {
    openSaved();
    S.patchDraft({ currency: "JPY" });
    useCurrentSlice();
    expect(S.store.draft.frozenPlates).not.toBeNull();
    expect(S.store.draft.currency).toBe("JPY");
  });

  test("the gap list does not offer Use current slice", async () => {
    openSaved();
    unpriceFirstSlot();
    S.patchDraft({ currency: "JPY" });
    const root = await show(GapList);
    expect(root.querySelector("[data-gaps]")).not.toBeNull();
    expect(txt(root)).not.toContain(t("quote.useCurrent"));
    S.patchDraft({ currency: S.liveCurrency.value });
    await flush();
    expect(txt(root)).toContain(t("quote.useCurrent"));
  });

  test("the + Extra menu offers no catalog item (priced in today's currency)", async () => {
    openSaved();
    S.patchSettings(() => ({ extrasCatalog: [{ key: "c1", label: "Magnet pack", unitMinor: 500, qtyE3: 1000, per: "piece" }] }));
    S.patchDraft({ currency: "JPY" });
    const root = await show(ExtrasEditor);
    const toggle = root.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!;
    expect(toggle.hasAttribute("aria-controls")).toBe(false);
    toggle.click();
    await flush();
    expect(toggle.getAttribute("aria-controls")).toBe("extras-menu");
    expect(document.getElementById("extras-menu")).toBeTruthy();
    expect(txt(document.body)).toContain(t("extras.custom"));
    expect(txt(document.body)).not.toContain("Magnet pack");
  });
});

describe("an open saved quote offers no spool pick (its filament rows are read-only)", () => {
  test("gap list", async () => {
    openSaved();
    unpriceFirstSlot();
    const root = await show(GapList);
    expect(root.querySelector("[data-gap^=price]")).not.toBeNull();
    expect(root.querySelector("[data-gap-pick]")).toBeNull();
  });
  test("price flags", async () => {
    openSaved();
    unpriceFirstSlot();
    const root = await show(PriceFlags);
    expect(root.querySelector("[data-flag^=slotNoPrice]")).not.toBeNull();
    expect(txt(root)).not.toContain(t("flag.pickSpool"));
  });
});

test("the channel picker follows the open quote's own channels, not today's", async () => {
  openSaved();
  const frozen = S.store.draft.frozenInput!.channels;
  expect(frozen.length).toBeGreaterThanOrEqual(2);
  S.store.settings = { ...S.store.settings, channels: [S.store.settings.channels[0]!] };
  const root = await show(OrderControls);
  expect(root.querySelector(".channel-select")).not.toBeNull();
});

describe("switching Spoolman servers (owner decision 2026-12-09)", () => {
  const picks = () => {
    load("ok");
    S.store.settings = {
      ...S.store.settings, spoolman: { ...S.store.settings.spoolman, url: "http://spoolman.example:7912" },
      slotSpools: { "MyPrinter#1": { filamentId: 3, spoolId: 7, preset: "Any PLA" } },
      slotOverrides: { "Any PETG": { filamentId: 4 } }, manualPrices: { "Any ABS": 9000 },
    };
  };
  test("another server clears the per-slot spool picks; typed prices stay", () => {
    picks();
    expect(useSpoolmanUrl().use("http://other.example:7912")).toBe(true);
    expect(S.store.settings.slotSpools).toEqual({});
    expect(S.store.settings.slotOverrides).toEqual({});
    expect(S.store.settings.manualPrices).toEqual({ "Any ABS": 9000 });
  });
  test.each(["http://spoolman.example:7912/", "HTTP://Spoolman.Example:7912", "http://spoolman.example:7912//", ""])("the same server written as %s keeps them", (same) => {
    picks();
    useSpoolmanUrl().use(same);
    expect(S.store.settings.spoolman.url).toBe(same);
    expect(Object.keys(S.store.settings.slotSpools)).toEqual(["MyPrinter#1"]);
    expect(Object.keys(S.store.settings.slotOverrides)).toEqual(["Any PETG"]);
  });
  test("the default port is the same server", () => {
    picks();
    S.store.settings = { ...S.store.settings, spoolman: { ...S.store.settings.spoolman, url: "http://spoolman.example" } };
    useSpoolmanUrl().use("http://spoolman.example:80/");
    expect(Object.keys(S.store.settings.slotSpools)).toEqual(["MyPrinter#1"]);
  });
  test("cleared, then the same server again keeps them; then another server clears them", () => {
    picks();
    useSpoolmanUrl().use("");
    useSpoolmanUrl().use("http://spoolman.example:7912/");
    expect(Object.keys(S.store.settings.slotSpools)).toEqual(["MyPrinter#1"]);
    useSpoolmanUrl().use("");
    useSpoolmanUrl().use("http://other.example:7912");
    expect(S.store.settings.slotSpools).toEqual({});
    expect(S.store.settings.slotOverrides).toEqual({});
    expect(S.store.settings.spoolman.picksUrl).toBeUndefined();
  });
});
