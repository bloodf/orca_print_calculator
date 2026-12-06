// Calc 4 on the page: each plate's share of a piece, the run and the order as their own numbers, and the price that would
// charge the spare pieces beside the real per-piece price. Quotes priced before calc 4 keep the old wording.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { nextTick, type App } from "vue";
import OrderControls from "../src/components/price/OrderControls.vue";
import PlateList from "../src/components/plates/PlateList.vue";
import { m } from "../src/components/price/priceState";
import { CALC_VERSION, MARKUP_CALC, type QuoteOk } from "../src/engine/quote";
import { setLocale } from "../src/i18n";
import { migrateDefaults, defaultDefaults } from "../src/state/defaults";
import { derived, result, store } from "../src/state/store";
import SectionsArea from "../src/views/SectionsArea.vue";
import { en, load, mount, txt } from "./priceKit";

let app: App | null = null;
let root: HTMLElement | null = null;
const show = async (c: Parameters<typeof mount>[0]): Promise<HTMLElement> => {
  const x = mount(c); app = x.app; root = x.root; await nextTick(); return x.root;
};
beforeEach(() => en());
afterEach(() => { app?.unmount(); root?.remove(); app = null; root = null; });

const r = (): QuoteOk => { const x = result.value; if (!x.ok) throw new Error("expected a quote"); return x; };
const pieces = (unitsPerSet: number, quantity: number) => load("ok", { draft: (d) => ({ ...d, unitsPerSet, quantity }) });
const olderCalc = () => { store.draft.frozenInput = { ...JSON.parse(JSON.stringify(derived.value.quoteInput)), calc: MARKUP_CALC }; };

describe("Costs panel totals", () => {
  test("several pieces per run: per run, the spare pieces and this order, each with its own amount", async () => {
    pieces(4, 1);
    expect(derived.value.quoteInput.calc).toBe(CALC_VERSION);
    const el = await show(SectionsArea);
    expect(txt(el.querySelector("[data-testid=cost-per-piece]"))).toBe(m(r().unitCostAtQuantity));
    expect(txt(el.querySelector("[data-row=runCost] dt"))).toBe("Cost per run all plates once · makes 4 pieces");
    expect(txt(el.querySelector("[data-row=runCost] dd"))).toBe(m(r().runCost));
    expect(txt(el.querySelector("[data-row=spareCost] dt"))).toBe("3 spare pieces");
    expect(txt(el.querySelector("[data-row=spareCost] dd"))).toBe(m(r().spareCost));
    expect(txt(el.querySelector("[data-row=orderCost] dd"))).toBe(m(r().orderCost));
    expect(r().unitCostAtQuantity + r().spareCost - r().orderCost).toBeGreaterThanOrEqual(0);
    expect(r().unitCostAtQuantity + r().spareCost - r().orderCost).toBeLessThanOrEqual(2);
  });
  test("pt-BR", async () => {
    setLocale("pt-BR");
    pieces(4, 4);
    const el = await show(SectionsArea);
    expect(txt(el.querySelector("[data-row=runCost] dt"))).toBe("Custo por rodada todas as placas uma vez · rende 4 peças");
    expect(el.querySelector("[data-row=spareCost]")).toBeNull(); // a whole run: nothing spare
    expect(txt(el.querySelector("[data-row=orderCost] dt"))).toBe("Custo deste pedido");
  });
  test("one piece per run, or a quote priced before calc 4: no extra totals", async () => {
    pieces(1, 3);
    expect((await show(SectionsArea)).querySelector("[data-testid=cost-totals]")).toBeNull();
    app?.unmount(); root?.remove();
    pieces(4, 1); olderCalc();
    expect((await show(SectionsArea)).querySelector("[data-testid=cost-totals]")).toBeNull();
  });
});

describe("Plates: each plate's share of one piece", () => {
  test("shown under the plate's cost when a run makes several pieces", async () => {
    pieces(4, 1);
    const el = await show(PlateList);
    const shown = [...el.querySelectorAll("[data-testid=plate-per-piece]")].map(txt);
    expect(shown).toEqual(r().plates.filter((p) => p.include).map((p) => `${m(p.pieceMinor)} per piece`));
  });
  test("not with one piece per run", async () => {
    pieces(1, 1);
    expect((await show(PlateList)).querySelector("[data-testid=plate-per-piece]")).toBeNull();
  });
});

describe("price with the spare pieces charged", () => {
  test("shown beside the spares note, priced on the whole order", async () => {
    pieces(4, 1);
    const el = await show(OrderControls);
    const ws = r().channelsWithSpares.find((c) => c.id === derived.value.selectedChannelId)!;
    expect(ws.ok).toBe(true);
    expect(txt(el.querySelector("[data-testid=price-with-spares]"))).toBe(`Charging the spare pieces: ${ws.ok ? m(ws.price) : ""} per piece`);
    expect(txt(el.querySelector("[data-testid=spare-note]"))).toContain(m(r().spareCost));
  });
  test("an older quote keeps the old note and offers no second price", async () => {
    pieces(4, 1); olderCalc();
    const el = await show(OrderControls);
    expect(el.querySelector("[data-testid=price-with-spares]")).toBeNull();
    expect(txt(el.querySelector(".oc-spare"))).toContain("Their costs, including extras set to Each piece, are included in this order.");
  });
});

test("settings accept the whole-plate failure choice", () => {
  const base = defaultDefaults("BRL");
  expect(base.failureMode).toBe("expected_waste"); // reprint only the failed part
  expect(migrateDefaults({ ...base, failureMode: "plate_waste" }, base).value.failureMode).toBe("plate_waste");
  expect(migrateDefaults({ ...base, failureMode: "bogus" }, base).value.failureMode).toBe("expected_waste");
});
