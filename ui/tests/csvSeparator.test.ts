// CALC-009: Excel splits a double-clicked CSV on the system list separator, ";" in pt-BR, es, de, pl and ru. The separator
// and decimal mark follow the page language unless Settings › General picks one.
import { beforeEach, describe, expect, test } from "vitest";
import { computeQuote } from "../src/engine/quote";
import { setLocale } from "../src/i18n";
import { savedQuotes } from "../src/mock/fixtures";
import { COMMA, SEMICOLON, buildCsv, buildQuoteListCsv, csvFormat, csvMoney, csvText } from "../src/quoteCsv";
import { mergeSettings, defaultSettings, resetNames } from "../src/state/defaults";

beforeEach(() => { setLocale("en"); });

describe("csvFormat", () => {
  test("auto follows the page language", () => {
    for (const l of ["pt-BR", "es", "de", "pl", "ru", "it"] as const) expect(csvFormat("auto", l), l).toEqual(SEMICOLON);
    for (const l of ["en", "zh-CN"] as const) expect(csvFormat("auto", l), l).toEqual(COMMA);
    expect(csvFormat(undefined, "de")).toEqual(SEMICOLON); // older settings files: auto
  });
  test("a choice wins over the language", () => {
    expect(csvFormat("comma", "pt-BR")).toEqual(COMMA);
    expect(csvFormat("semicolon", "en")).toEqual(SEMICOLON);
  });
});

describe("semicolon CSV", () => {
  test("cells with ; are quoted, money and percentages use a decimal comma", () => {
    expect(csvText("a;b", SEMICOLON)).toBe('"a;b"');
    expect(csvText("a,b", SEMICOLON)).toBe("a,b");
    expect(csvMoney(123456, 2, SEMICOLON)).toBe("1234,56");
  });
  test("a quote CSV has the same cells, split by ;", () => {
    const q = savedQuotes()[1]!;
    const result = computeQuote(q.input);
    if (!result.ok) throw new Error("fixture does not price");
    const selected = result.channels.find((c) => c.id === q.channelId);
    if (!selected?.ok) throw new Error("fixture channel");
    const src = { no: q.no, dateIso: "2026-11-10T12:00:00Z", customer: "Ana; Souza", title: q.title, currency: q.currency, digits: 2, input: q.input, result, selected };
    const comma = buildCsv(src).split("\r\n").filter(Boolean);
    const semi = buildCsv(src, SEMICOLON).split("\r\n").filter(Boolean);
    expect(semi[0]).toBe(comma[0]!.replace(/,/g, ";"));
    expect(semi).toHaveLength(comma.length);
    expect(semi[1]).toContain(';"Ana; Souza";');
    const price = semi.find((l) => l.includes(";price;"))!;
    expect(price).toMatch(/;\d+,\d{2};\d+,\d{2}$/);
  });
  test("the quote list too", () => {
    const [a] = savedQuotes();
    const line = buildQuoteListCsv([a!], () => true, SEMICOLON).split("\r\n").filter(Boolean)[1]!.split(";");
    expect(line[7]).toBe(csvMoney(a!.summary.price, 2, SEMICOLON));
    expect(line[9]).toMatch(/^-?\d+,\d$/);
  });
});

describe("csvSeparator setting", () => {
  test("is kept when valid and reset when damaged", () => {
    const base = defaultSettings(null, "Direct");
    expect(mergeSettings({ csvSeparator: "semicolon" } as never, base).csvSeparator).toBe("semicolon");
    expect(mergeSettings({ csvSeparator: "tab" } as never, base).csvSeparator).toBe("auto");
    expect(resetNames({ csvSeparator: "tab" })).toContain("csvSeparator");
  });
});
