// The batch table keeps Order profit and Margin (the loss signal) visible at every panel width: 7 columns only where the panel is wide.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { h, nextTick, type App } from "vue";
import { createOrcaApp as createApp } from "../src/orcaUi";
import BatchTable from "../src/components/price/BatchTable.vue";
import { LOCALES, setLocale, t } from "../src/i18n";
import { setSectionOpen, store } from "../src/state/store";
import { load, txt } from "./priceKit";
import { sale } from "./saleKit";
import OrderControls from "../src/components/price/OrderControls.vue";

let app: App | null = null;
let root: HTMLElement | null = null;
/** matchMedia for the one query shape the panel uses: a comma list of (min-width) / (max-width) conditions. */
function fakeMedia(width: number): void {
  window.matchMedia = ((q: string) => {
    const ok = q.split(",").some((part) => [...part.matchAll(/\((min|max)-width:\s*(\d+)px\)/g)].every((m) => (m[1] === "min" ? width >= Number(m[2]) : width <= Number(m[2]))));
    return { matches: ok, media: q, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
}
async function headers(width: number, lang: "en" | "pt-BR" = "en"): Promise<string[]> {
  setLocale(lang);
  fakeMedia(width);
  load("ok", { settings: (st) => ({ ...st, language: lang }), draft: (d) => ({ ...d, quantity: 10, discountTiers: [{ minQty: 5, discountBp: 1000 }, { minQty: 10, discountBp: 2000 }, { minQty: 20, discountBp: 6000 }] }) });
  setSectionOpen("batch", true);
  root = document.createElement("div");
  document.body.appendChild(root);
  app = createApp({ render: () => h(BatchTable) });
  app.mount(root);
  await nextTick(); await nextTick();
  return [...root.querySelectorAll("thead th")].map((th) => (th.firstElementChild?.textContent ?? th.textContent)!.trim()); // the visible text (a short header also carries its full name for screen readers)
}
afterEach(() => { app?.unmount(); root?.remove(); app = null; root = null; store.settings = { ...store.settings }; });
beforeEach(() => setLocale("en"));

describe("batch table columns by width", () => {
  test.each([340, 599, 900, 1100, 1439, 1440, 1920])("panel at viewport %ipx: five columns and visible secondary values", async (w) => {
    const h5 = await headers(w);
    expect(h5).toEqual(["Qty", "Discount", "Price", "Profit", "Unit margin"]);
  });
  test.each([600, 760, 899])("the wide narrow-layout panel (%ipx) keeps all seven", async (w) => {
    expect(await headers(w)).toHaveLength(7);
  });
  test("short headers keep their full name for assistive tech", async () => {
    await headers(1440);
    const th = [...root!.querySelectorAll("thead th")];
    expect(th[3]!.getAttribute("title") ?? th[3]!.querySelector("[title]")?.getAttribute("title")).toBe("Order profit");
    expect(th[3]!.textContent).toContain("Order profit"); // sr-only full text
  });
  test("pt-BR short headers", async () => {
    expect(await headers(1440, "pt-BR")).toEqual(["Qtd", "Desconto", "Preço", "Lucro", "Margem unitária"]);
  });
  test("every compact quantity button describes its visible cost and total", async () => {
    await headers(1440);
    const triggers = root!.querySelectorAll("tbody .qbtn");
    expect(triggers).toHaveLength(3);
    for (const button of triggers) {
      const details = document.getElementById(button.getAttribute("aria-describedby")!);
      expect(details?.closest("tbody")).toBe(button.closest("tbody"));
      expect(txt(details)).toMatch(/Unit cost.*Order total/s);
      expect(details!.closest("[hidden], [aria-hidden=true], .oui-sr")).toBeNull();
    }
  });
  test.each([340, 599, 600, 899, 900, 1440])("unit margin stays positive when only the order loses at %ipx", async (width) => {
    sale();
    fakeMedia(width);
    store.draft.unitsPerSet = 10;
    store.draft.quantity = 3;
    setSectionOpen("batch", true);
    root = document.createElement("div");
    document.body.appendChild(root);
    app = createApp({ render: () => h(BatchTable) });
    app.mount(root);
    await nextTick();
    const body = root.querySelector("tbody")!;
    const profit = body.querySelector("[data-cell=orderProfit]")!;
    const margin = body.querySelector("[data-cell=margin]")!;
    expect(txt(profit)).toBe("−$0.80 loss");
    expect(profit.classList.contains("bad")).toBe(true);
    expect(txt(margin)).toBe("50%");
    expect(margin.classList.contains("bad")).toBe(false);
    expect(txt(root.querySelector("thead th:last-child"))).toBe("Unit margin");
    expect(txt(body)).toContain("$0.20");
    expect(txt(body)).toContain("$1.20");
    expect(body.querySelector("dl") !== null).toBe(width < 600 || width >= 900);
    store.draft.quantity = 10;
    await nextTick();
    expect(txt(root.querySelector("tbody [data-cell=orderProfit]"))).toContain("$2.00");
    expect(txt(root.querySelector("tbody"))).not.toContain("loss");
    expect(txt(root.querySelector("tbody"))).toContain("$4.00");
  });

  test.each(LOCALES)("order, total production and spare quantities in %s", async (locale) => {
    sale();
    setLocale(locale);
    store.draft.unitsPerSet = 10;
    store.draft.quantity = 3;
    root = document.createElement("div");
    document.body.appendChild(root);
    app = createApp({ render: () => h(OrderControls) });
    app.mount(root);
    await nextTick();
    const summary = () => txt(root!.querySelector("[data-testid=qty-summary]"));
    expect(summary()).toContain(t("qty.pieces", { n: 3 }));
    expect(summary().split(t("qty.pieces", { n: 10 }))).toHaveLength(3);
    expect(summary()).toContain(t("qty.runs", { n: 1 }));
    expect(summary()).not.toContain("=");
    expect(txt(root)).toContain(t("price.spare", { n: 7 }));
    store.draft.quantity = 20;
    await nextTick();
    expect(summary().split(t("qty.pieces", { n: 20 }))).toHaveLength(3);
    expect(summary()).toContain(t("price.spare", { n: 0 }));
    expect(summary()).not.toContain("=");
  });
});

describe("channel comparison follows the same widths", () => {
  test.each([[340, 4], [900, 4], [1440, 4], [1920, 4], [760, 7]])("viewport %ipx has %i columns", async (w, n) => {
    const { default: ChannelComparison } = await import("../src/components/price/ChannelComparison.vue");
    setLocale("en");
    fakeMedia(w);
    load("ok");
    setSectionOpen("compare", true);
    root = document.createElement("div");
    document.body.appendChild(root);
    app = createApp({ render: () => h(ChannelComparison) });
    app.mount(root);
    await nextTick(); await nextTick();
    expect(root.querySelectorAll("thead th")).toHaveLength(n);
  });
});
