// Each production dictionary must round-trip through the same compact data embedded by Vite.
import { expect, test } from "vitest";
import catalog from "../src/i18n/catalog";
import { de } from "../src/i18n/de";
import { es } from "../src/i18n/es";
import { it as itIT } from "../src/i18n/it";
import { column } from "../src/i18n/messages";
import { pl } from "../src/i18n/pl";
import { ru } from "../src/i18n/ru";
import { zhCN } from "../src/i18n/zh-CN";

test("one shared key list preserves every translation including extra plural forms", () => {
  const { keys, columns } = JSON.parse(JSON.stringify(catalog)) as typeof catalog;
  const restored = Object.fromEntries(columns.map(([lang, values, extra]) => [lang, { ...Object.fromEntries(values.map((v, j) => [keys[j], v])), ...extra }]));
  const source = { en: column(0), "pt-BR": column(1), de, es, pl, ru, "zh-CN": zhCN, it: itIT };
  expect(restored).toEqual(source);
  expect(JSON.stringify(catalog).length).toBeLessThan(JSON.stringify(source).length);
});
