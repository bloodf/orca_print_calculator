import { afterEach, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import SalesSection from "../src/components/costs/SalesSection.vue";
import OrderControls from "../src/components/price/OrderControls.vue";
import { currencyDigits, formatMoney, parseMoney, parseScaled } from "../src/engine/money";
import { moneyPlain } from "../src/format";
import { t } from "../src/i18n";
import { derived, flushSettings, store } from "../src/state/store";
import { field, mount, type, unmount } from "./costsHarness";
import { sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn(async () => ({})) }));
afterEach(async () => { unmount(); await flushSettings(true); });

test.each(["en-US", "pt-BR", "de-DE", "es", "zh-CN", "pl-PL", "ru-RU", "it-IT"])("copied currency, grouping and negatives in %s", (loc) => {
  for (const code of ["USD", "JPY", "KWD", "BRL", "EUR", "CNY", "PLN", "RUB"]) {
    const digits = currencyDigits(code);
    for (const minor of [0, 1, 5, 37, 100, 999, 1234, 2500123, 234567890]) {
      const plain = moneyPlain(minor, digits, loc);
      const formatted = formatMoney(minor, code, loc);
      expect(parseMoney(plain, digits, loc)).toBe(minor);
      expect(parseMoney(formatted, digits, loc, code), formatted).toBe(minor);
      expect(parseMoney(`${code} ${plain}`, digits, loc, code)).toBe(minor);
      expect(parseMoney(`−${formatted}`, digits, loc, code)).toBeNull();
    }
  }
  for (const value of ["−12.50", "－12", "﹣12", "‒12", "–12", "—12", "12−", "−$12", "$−12", "-12", "cat12dogs", "cat12", "12dogs", "USD 12 EUR", "(12)", "12%", "1e2", "R$ $12"]) {
    expect(parseMoney(value, 2, loc), value).toBeNull();
  }
  expect(parseMoney("EUR 12", 2, loc, "USD")).toBeNull();
  expect(parseMoney("€12", 2, loc, "USD")).toBeNull();
  expect(parseScaled("−12", 100, loc)).toBeNull();
});

test("a Unicode negative pasted into Fixed fee stays invalid and never raises the quote", async () => {
  sale();
  store.settings.ui.open.sales = true;
  const input = field(mount(SalesSection), t("field.fixedFee"));
  await type(input, "−12.50");
  input.blur();
  await nextTick();
  expect(input.value).toBe("−12.50");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(derived.value.quoteInput.channels[0]!.tiers[0]!.fixedCents).toBe(0);
  expect(derived.value.selected).toMatchObject({ ok: true, price: 400 });
});

test("markup cannot display a third decimal as though it were applied", async () => {
  sale();
  const root = mount(OrderControls);
  const input = root.querySelector<HTMLInputElement>(".nf-input")!;
  await type(input, "100.018");
  input.blur();
  await nextTick();
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(derived.value.quoteInput.targetMarkupBp).not.toBe(10002);
});
