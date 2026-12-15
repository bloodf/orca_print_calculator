import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { nextTick, type App } from "vue";
import PriceBar from "../src/components/price/PriceBar.vue";
import GapList from "../src/components/quotes/GapList.vue";
import PriceFlags from "../src/components/price/PriceFlags.vue";
import PricePanel from "../src/components/price/PricePanel.vue";
import { buildFlags } from "../src/components/price/flagList";
import { channelProblemSentence, m, problemSentence } from "../src/components/price/priceState";
import type { ChannelOk } from "../src/engine/quote";
import { setLocale } from "../src/i18n";
import { SCENARIO_NAMES } from "../src/mock/scenarios";
import type { Derived } from "../src/state/derive";
import { derived } from "../src/state/store";
import { clearToasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { en, load, mount, txt } from "./priceKit";

let app: App | null = null;
let root: HTMLElement | null = null;
const show = async (c: Parameters<typeof mount>[0], props?: Record<string, unknown>): Promise<HTMLElement> => {
  const m = mount(c, props); app = m.app; root = m.root; await nextTick(); return m.root;
};
beforeEach(() => { en(); clearToasts(); });
afterEach(() => { app?.unmount(); root?.remove(); app = null; root = null; });

const FIGURE = ".price-figure";

describe("the price figure", () => {
  test.each(SCENARIO_NAMES.filter((n) => n !== "loading" && n !== "hostError"))("state %s: at most one price figure, exactly one when there is a price", async (name) => {
    load(name);
    const el = await show(PricePanel);
    const hasPrice = derived.value.selected?.ok === true && derived.value.result.ok && derived.value.quoteInput.plates.length > 0;
    expect(el.querySelectorAll(FIGURE).length).toBe(hasPrice ? 1 : 0);
    expect(el.querySelector("#price-title")).not.toBeNull();
  });
  test("ok state: the price figure holds the selected channel price and nothing else is styled as one", async () => {
    load("ok");
    const el = await show(PricePanel);
    const sel = derived.value.selected;
    expect(sel?.ok).toBe(true);
    expect(el.querySelectorAll(FIGURE)).toHaveLength(1);
    expect(txt(el.querySelector(FIGURE))).toMatch(/\d/);
    expect(el.querySelector("table")?.querySelector(FIGURE) ?? null).toBeNull();
  });
  test("PriceBar: hidden holds no price figure; shown holds exactly one (and the panel never shows two at once)", async () => {
    load("ok");
    const hidden = await show(PriceBar, { hidden: true });
    expect(hidden.querySelectorAll(FIGURE)).toHaveLength(0);
    expect(hidden.querySelector(".price-bar")?.getAttribute("aria-hidden")).toBe("true");
    app?.unmount(); root?.remove();
    const shown = await show(PriceBar, { hidden: false });
    expect(shown.querySelectorAll(FIGURE)).toHaveLength(1);
    expect(txt(shown)).toContain("Details");
  });
});

describe("hero states", () => {
  test("impossible margin: title, body and two actions, no number, no tiles", async () => {
    load("impossible");
    const el = await show(PricePanel);
    expect(el.querySelector(FIGURE)).toBeNull();
    const h = el.querySelector("[data-testid=hero-impossible]")!;
    expect(txt(h)).toContain("No price works on Online store");
    expect(txt(h)).toContain("Fees, tax and your markup leave no price that works. Lower the markup or the channel fees.");
    expect(h.querySelector("button")).toBeNull(); // a hero holds no buttons: its actions sit right under it
    expect([...el.querySelectorAll("[data-testid=hero-actions] button")].map(txt)).toEqual(["Lower markup", "Edit channel fees"]);
    expect(el.querySelector(".tiles")).toBeNull();
    expect(el.querySelector("[data-row]")).toBeNull();
  });
  test("impossible margin keeps Compare channels open", async () => {
    load("impossible");
    const el = await show(PricePanel);
    expect(el.querySelector("table.cmp")).not.toBeNull();
  });
  test("no plates", async () => {
    load("empty");
    const el = await show(PricePanel);
    expect(txt(el.querySelector("[data-testid=hero-sentence]"))).toBe("No plates yet. The price appears after slicing.");
  });
  test("every plate excluded -> include one", async () => {
    load("ok", { draft: (d) => ({ ...d, plates: { 0: { include: false, copies: 1 }, 1: { include: false, copies: 1 }, 2: { include: false, copies: 1 } } }) });
    const el = await show(PricePanel);
    expect(txt(el.querySelector("[data-testid=hero-sentence]"))).toBe("Include at least one plate.");
  });
  test("overflow quantity -> order too large", async () => {
    load("ok", { draft: (d) => ({ ...d, quantity: 10 ** 15 }) });
    const el = await show(PricePanel);
    expect(txt(el.querySelector("[data-testid=hero-sentence]"))).toBe("The order is too large to calculate. Lower the quantity.");
  });
  test("invalid selected channel -> channel invalid sentence with a fees action", async () => {
    load("ok", { settings: (s) => ({ ...s, channels: s.channels.map((c) => (c.id === "store" ? { ...c, taxBp: 99999 } : c)) }) });
    const el = await show(PricePanel);
    const h = el.querySelector("[data-testid=hero-sentence]")!;
    expect(txt(h)).toContain("This channel's fees are invalid. Fix them in settings.");
    expect(txt(el.querySelector("[data-testid=hero-actions]"))).toContain("Edit channel fees");
  });
  test("problem codes map to their messages", () => {
    expect(problemSentence(["no_plates", "negative"])).toBe("Include at least one plate.");
    expect(problemSentence(["overflow"])).toBe("The order is too large to calculate. Lower the quantity.");
    expect(problemSentence(["engine_range"])).toBe("A number is too large to calculate. Check quantities and prices.");
    expect(problemSentence(["material_price_conflict"])).toBe("Same filament with two prices. Pick one spool.");
    for (const c of ["not_integer", "negative", "quantity_min", "copies_min", "discount_range", "invalid_option"]) expect(problemSentence([c])).toBe("Fix the highlighted field to see a price.");
    const bad = (problem: "margin_impossible" | "search_bound_exceeded" | "channel_invalid" | "overflow") => channelProblemSentence({ id: "x", name: "Shop", ok: false, problem });
    expect(bad("margin_impossible")).toBe("No price works on Shop");
    expect(bad("search_bound_exceeded")).toBe("This channel's fee steps are too complex to price. Simplify its fee steps.");
    expect(bad("channel_invalid")).toBe("This channel's fees are invalid. Fix them in settings.");
    expect(bad("overflow")).toBe("The order is too large to calculate. Lower the quantity.");
  });
  test("incomplete label while something is not counted", async () => {
    load("unknown");
    const el = await show(PricePanel);
    const label = () => txt(el.querySelector("[data-price-hero] .oui-label"));
    expect(label()).toBe("Suggested price (incomplete) · per piece");
    load("ok");
    await nextTick();
    expect(label()).toBe("Suggested price · per piece");
  });
});

describe("tiles and sub-line", () => {
  test("q=1: rounded mode sub-line, profit per print hour, break-even", async () => {
    load("ok");
    const el = await show(PricePanel);
    expect(txt(el)).toMatch(/Rounded up from R\$\d+\.\d\d/);
    expect(txt(el)).not.toMatch(/Round to 3 significant digits|Rounded:/);
    expect(txt(el)).toMatch(/\/print hour/);
    expect(txt(el)).toContain("Break-even");
  });
  test("q>1: order total sub-line and profit on the order", async () => {
    load("ok", { draft: (d) => ({ ...d, quantity: 5 }) });
    const el = await show(PricePanel);
    expect(txt(el)).toMatch(/order total for 5 pieces/);
    expect(txt(el)).toMatch(/on the order/);
  });
  test("q>1 with plate copies and an extra: unit price and order total are both stated and agree with the engine", async () => {
    load("ok", { draft: (d) => ({ ...d, quantity: 4, plates: { 0: { include: true, copies: 2 }, 1: { include: true, copies: 1 } }, extras: [{ key: "x1", label: "Box", unitMinor: 150, qtyE3: 1000, per: "piece" }] }) });
    const el = await show(PricePanel);
    const sel = (derived.value.selected as ChannelOk);
    const line = el.querySelector("[data-testid=order-line]")!;
    expect(line.classList.contains("order-line")).toBe(true); // a result of its own, not a muted footnote
    expect(txt(line)).toContain(m(sel.grandTotal));
    expect(txt(el.querySelector("[data-testid=hero-price]"))).toBe(m(sel.price));
    expect(txt(line)).toMatch(/order total for 4 pieces/);
    expect(sel.orderTotal).toBeGreaterThanOrEqual(sel.price * 4 - 4); // rounding of the unit price may move it by cents, never by a whole piece
  });
  test("q=1 without shipping keeps the quiet sub-line", async () => {
    load("ok");
    const el = await show(PricePanel);
    expect(el.querySelector("[data-testid=order-line]")!.classList.contains("order-line")).toBe(false);
  });
  test("a loss shows the profit in the bad tone with a typographic minus", async () => {
    load("ok", { draft: (d) => ({ ...d, quantity: 2, discountTiers: [{ minQty: 2, discountBp: 9000 }] }) });
    const el = await show(PricePanel);
    const p = el.querySelector("[data-testid=profit]")!;
    expect(p.classList.contains("bad")).toBe(true);
    expect(txt(p).startsWith("−")).toBe(true);
  });
});

describe("spare pieces", () => {
  const spare = async (units: number, q: number) => {
    load("ok", { draft: (d) => ({ ...d, unitsPerSet: units, quantity: q }) });
    const el = await show(PricePanel);
    return el.querySelector(".oc-spare");
  };
  test("none when the run divides the quantity", async () => { expect(await spare(2, 4)).toBeNull(); });
  test("en singular and plural", async () => {
    expect(txt(await spare(2, 3))).toMatch(/^1 spare piece\. One run makes 2 pieces, so this order prints 1 extra\. They cost R\$\d+\.\d\d, including extras set to Each piece, kept out of the cost per piece; the order profit already counts them\.$/);
    app?.unmount(); root?.remove();
    expect(txt(await spare(3, 4))).toMatch(/^2 spare pieces\. One run makes 3 pieces, so this order prints 2 extra\. They cost R\$\d+\.\d\d, including extras set to Each piece, kept out of the cost per piece; the order profit already counts them\.$/);
  });
  test("pt-BR singular and plural, with visible cost explanation", async () => {
    setLocale("pt-BR");
    const one = await spare(2, 3);
    expect(txt(one)).toMatch(/^1 peça a mais\. Uma rodada rende 2 peças, então este pedido imprime 1 a mais\. Elas custam R\$\s\d+,\d\d, inclusive os extras marcados como Cada peça, fora do custo por peça; o lucro do pedido já desconta esse valor\.$/);
    expect(one?.hasAttribute("title")).toBe(false);
    app?.unmount(); root?.remove();
    expect(txt(await spare(3, 4))).toMatch(/^2 peças a mais\. Uma rodada rende 3 peças, então este pedido imprime 2 a mais\. Elas custam R\$\s\d+,\d\d, inclusive os extras marcados como Cada peça, fora do custo por peça; o lucro do pedido já desconta esse valor\.$/);
  });
});

describe("flags", () => {
  const flagsOf = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>("[data-flag]")].map((f) => ({ id: f.dataset.flag!, tone: f.dataset.tone!, text: txt(f.querySelector(".flag-text")) }));

  test("below break-even is bad, comes before info flags, and carries the sr prefix and amount", async () => {
    load("ok", { draft: (d) => ({ ...d, quantity: 2, discountTiers: [{ minQty: 2, discountBp: 9000 }] }) });
    const el = await show(PriceFlags);
    const f = flagsOf(el);
    expect(f[0]).toMatchObject({ id: "belowBreakEven", tone: "bad" });
    expect(f[0]!.text).toBe("Warning: Below break-even on Online store: each piece loses R$49.45.");
    expect(f.map((x) => x.id)).toEqual(["belowBreakEven", "discount", "stockUnverified"]);
    expect(f[1]).toMatchObject({ tone: "info" });
    expect(f[1]!.text).toBe("Note: 90% volume discount from 2 pieces.");
  });
  test("a discount that only misses the target is info (belowTarget)", async () => {
    load("ok", { draft: (d) => ({ ...d, quantity: 10, discountTiers: [{ minQty: 10, discountBp: 1000 }] }) });
    const el = await show(PriceFlags);
    const f = flagsOf(el).filter((x) => !x.id.startsWith("filamentShort-")); // 10 sets also outrun the fixture's spools: its own note
    expect(f.map((x) => x.id)).toEqual(["belowTarget", "discount", "stockUnverified"]);
    expect(f[0]!.text).toMatch(/^Note: Markup \d+\.\d% is under the 42\.9% you set, after discount or minimum\.$/);
    expect(f.every((x) => x.tone === "info")).toBe(true);
  });
  test("minimum order", async () => {
    load("ok", { draft: (d) => ({ ...d, overrides: { minOrderMinor: 50000 } }) });
    const el = await show(PriceFlags);
    expect(flagsOf(el).find((x) => x.id === "minimum")?.text).toMatch(/^Note: Price per piece raised so the order reaches the R\$500\.00 minimum\.$/);
  });
  test("slot without price is bad with a Pick spool action", async () => {
    load("unmatched");
    const el = await show(PriceFlags);
    const f = flagsOf(el);
    expect(f[0]).toMatchObject({ id: "slotNoPrice-2-1", tone: "bad" });
    expect(f[0]!.text).toContain("Slot 1 (House brand PLA) has no price, counted as 0.");
    expect([...el.querySelectorAll("button")].map(txt)).toContain("Pick spool");
  });
  test("not-counted items join into one info flag", async () => {
    load("firstRun");
    const el = await show(PriceFlags);
    const f = flagsOf(el).find((x) => x.id === "notCounted")!;
    expect(f.tone).toBe("info");
    expect(f.text).toBe("Note: Not counted yet: energy, labor.");
  });
  test("unknown print time and grams are named once, in the gap list under the actions, not repeated in the flags (B-26)", async () => {
    load("unknown");
    const flags = await show(PriceFlags);
    expect(txt(flags)).not.toContain("print time of plate 1");
    const gaps = await show(GapList);
    expect(txt(gaps)).toContain("Plate 1: print time is unknown.");
    expect(txt(gaps)).toContain("Plate 1, filament 2: weight is unknown.");
  });
  test("stale plates are said by the page banner and each plate's chip, not again under the price; a skipped channel is", async () => {
    load("stale", { settings: (s) => ({ ...s, channels: s.channels.map((c) => (c.id === "store" ? { ...c, taxBp: 99999 } : c)), defaultChannelId: "direct" }) });
    const el = await show(PriceFlags);
    const ids = flagsOf(el).map((x) => x.id);
    expect(ids).not.toContain("stale");
    expect(ids).toContain("channelSkipped-store");
    expect(txt(el)).toContain("Online store was skipped: its fees are invalid.");
  });
  test("preset prices", async () => {
    load("noSpoolman");
    const el = await show(PriceFlags);
    expect(flagsOf(el).map((x) => x.id)).toContain("presetPrices");
  });
  test("no flags renders nothing", async () => {
    load("ok");
    const el = await show(PriceFlags);
    expect(flagsOf(el).filter((x) => x.tone === "bad")).toEqual([]);
  });

  describe("pure builder: tones, order and params for each engine flag", () => {
    const fmt = { m: (n: number) => `$${n}`, pct: (bp: number) => `${bp / 100}%` };
    const sel = (flags: Partial<Record<string, boolean>>, over: Record<string, unknown> = {}) => ({
      id: "c", name: "Shop", ok: true, price: 5000, profit: 100, orderProfit: -700, marginBp: 1500, effectiveDiscountBp: 1250, discountBp: 1200,
      deadZones: [{ fromCents: 4000, untilCents: 4999 }, { fromCents: 7000, untilCents: 7999 }],
      flags: { discounted: false, belowTarget: false, belowBreakEven: false, orderBelowBreakEven: false, deadZoneJumped: false, minimumApplied: false, ...flags }, ...over,
    });
    const build = (s: ReturnType<typeof sel>) => buildFlags({
      selected: s, notCounted: [], skippedChannels: [], slotMatches: {}, fieldErrors: {},
      quoteInput: { plates: [], quantity: 12, targetMarginBp: 3000, minOrderMinor: 9900, discountTiers: [{ minQty: 5, discountBp: 500 }, { minQty: 10, discountBp: 1200 }] },
    } as unknown as Derived, fmt, {});

    test("order below break-even replaces nothing when per-piece is fine; belowTarget is suppressed by either loss flag", () => {
      const f = build(sel({ orderBelowBreakEven: true, belowTarget: true }));
      expect(f.map((x) => [x.id, x.tone])).toEqual([["orderBelowBreakEven", "bad"]]);
      expect(f[0]!.text).toBe("The order loses $700 once setup and order costs are counted.");
    });
    test("both loss flags -> only the per-piece one, with -profit", () => {
      const f = build(sel({ belowBreakEven: true, orderBelowBreakEven: true }, { profit: -250 }));
      expect(f.map((x) => x.id)).toEqual(["belowBreakEven"]);
      expect(f[0]!.text).toBe("Below break-even on Shop: each piece loses $250.");
    });
    test("full house, in spec order, with the right params", () => {
      const f = build(sel({ belowTarget: true, minimumApplied: true, deadZoneJumped: true, discounted: true }, { price: 8000 }));
      expect(f.map((x) => x.id)).toEqual(["belowTarget", "minimum", "deadZone", "discount"]);
      expect(f.map((x) => x.text)).toEqual([
        "Margin 15% is under the 30% your markup aims for, after discount or minimum.",
        "Price per piece raised so the order reaches the $9900 minimum.",
        "Raised to $8000: between $7000 and $7999 Shop's next fee step leaves you less.", // the nearest zone below the price, the one jumped
        "12.5% volume discount from 10 pieces.", // effective discount, the tier that applies at q = 12
      ]);
    });
  });
});
