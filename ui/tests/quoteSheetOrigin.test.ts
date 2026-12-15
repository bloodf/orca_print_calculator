import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import QuotePreview from "../src/components/quotes/QuotePreview.vue";
import { date } from "../src/format";
import { intlLocale, LOCALES, setLocale, t } from "../src/i18n";
import { closePreview, store } from "../src/state/store";
import type { SheetDetails } from "../src/state/types";
import { parseQuotes } from "../src/state/validate";
import { load, mount, txt } from "./priceKit";

const saved: Required<SheetDetails> = {
  shopName: "Shop A", footer: "Footer A", taxId: "ID A", address: "Street A", phone: "111", email: "a@example.org",
  website: "a.example.org", payment: "Deposit A", validityDays: 7, accent: "#112233",
};
const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
let view: ReturnType<typeof mount>;
const paper = () => view.root.querySelector<HTMLElement>(".quote-sheet")!;
const note = () => view.root.querySelector(".preview > .app-chrome[role=note]");
function expectOrigin(hint: string, ...inherited: string[]) {
  expect(txt(note())).toContain(t(hint));
  expect(txt(note())).toContain(t("sheet.fromSettings"));
  const fields = [...inherited, "logo", "appCredit", "detailLevel"].map((key) => t("sheet." + key));
  expect(txt(note()?.querySelector("strong") ?? null).split(" · ").sort()).toEqual([...fields, t("header.language")].sort());
  expect(txt(paper())).not.toContain(t("sheet.fromSettings"));
}

// Pass older rows through the real reader, including ones missing normally required fields.
function preview(sheet?: Partial<SheetDetails>) {
  const rows = parseQuotes(JSON.parse(JSON.stringify([{ ...store.quotes[0], sheet }]))).quotes;
  expect(rows).toHaveLength(1);
  store.previewQuote = rows[0]!;
}

beforeEach(() => {
  vi.spyOn(window, "print").mockImplementation(() => {});
  load("savedQuote");
  setLocale("en");
  store.settings.sheet = {
    ...store.settings.sheet, logo, showMade: true, shopName: "Shop B", footer: "Footer B",
    phone: "222", email: "b@example.org", payment: "Full payment B", validityDays: 30, accent: "#445566",
  };
  store.settings.ui.sheetMode = "summary";
  store.preview = true;
  view = mount(QuotePreview);
});
afterEach(() => {
  view.app.unmount();
  view.root.remove();
  closePreview();
  setLocale("en");
  expect(window.print).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

test.each(LOCALES)("%s distinguishes saved, partial and absent sheet data outside the customer sheet", async (locale) => {
  expect(note()).toBeNull(); // draft
  setLocale(locale);
  preview(saved);
  await nextTick();
  expectOrigin("sheet.frozenHint");
  expect(paper().lang).toBe(locale);
  expect(txt(paper())).toContain(saved.payment);
  expect(txt(paper())).toContain(t("sheet.made"));
  expect(paper().style.getPropertyValue("--rule")).toBe(saved.accent);
  expect(paper().querySelector("img")?.getAttribute("src")).toBe(logo);

  preview({ shopName: saved.shopName, footer: saved.footer, validityDays: 7 });
  await nextTick();
  expectOrigin("sheet.partialHint", "payment", "taxId", "phone", "email", "website", "address", "accent");
  expect(txt(paper())).toContain("Shop A");
  expect(txt(paper())).toContain("Full payment B");
  expect(txt(paper())).toContain("b@example.org");
  expect(txt(paper())).toContain(date("2026-11-10T12:00:00Z", intlLocale()));
  expect(paper().style.getPropertyValue("--rule")).toBe("#445566");

  preview();
  await nextTick();
  expectOrigin("sheet.noSheetHint", "payment", "validityPeriod", "shopName", "taxId", "phone", "email", "website", "address", "footer", "accent");
  expect(txt(paper())).toContain("Shop B");
  expect(txt(paper())).toContain("Full payment B");
  expect(txt(paper())).toContain(date("2026-12-03T12:00:00Z", intlLocale()));
});

test("the same saved quote follows the current credit and layout with the logo unchanged", async () => {
  preview(saved);
  await nextTick();
  const before = JSON.stringify(store.previewQuote);
  expect(txt(paper())).toContain("Made with Orca Print Calculator");
  expect(paper().querySelectorAll("th")).toHaveLength(4);
  store.settings.sheet = { ...store.settings.sheet, showMade: false };
  await nextTick();
  expect(txt(paper())).not.toContain("Made with Orca Print Calculator");
  expect(paper().querySelector("img")?.getAttribute("src")).toBe(logo);
  expectOrigin("sheet.frozenHint");
  store.settings.ui.sheetMode = "itemized";
  await nextTick();
  expect(paper().querySelectorAll("th")).toHaveLength(2);
  expect(JSON.stringify(store.previewQuote)).toBe(before);
});

test("missing validity and email are inherited independently of saved empty fields and zero days", async () => {
  const partial: Partial<SheetDetails> = { ...saved, payment: "", phone: "", footer: "" };
  delete partial.validityDays;
  delete partial.email;
  preview(partial);
  await nextTick();
  expectOrigin("sheet.partialHint", "validityPeriod", "email");
  expect(txt(paper())).toContain("b@example.org");
  expect(txt(paper())).toContain(date("2026-12-03T12:00:00Z", intlLocale()));
  expect(txt(paper())).not.toMatch(/Full payment B|222|Footer B/);

  preview({ ...saved, payment: "", validityDays: 0 });
  await nextTick();
  expectOrigin("sheet.frozenHint");
  expect(txt(paper())).not.toContain(t("sheet.validUntil"));
  expect(txt(paper())).not.toContain(t("sheet.payment"));
});
