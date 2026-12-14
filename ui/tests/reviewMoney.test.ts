// Review 2026-12: locale money parsing edges (mixed group spaces, whitespace inside numbers).
import { describe, expect, test } from "vitest";
import { kwhE4, parseMoney, parseScaled } from "../src/engine/money";
import { moneyError } from "../src/format";

describe("locale parse never throws on mixed group marks", () => {
  // A number pasted from one app and finished by hand can mix a typed space with the NBSP / NNBSP Intl prints.
  test.each([
    ["1 234 567,89", "pl-PL", 123456789],
    ["1 234 567,89", "pl-PL", 123456789],
    ["1 234 567,89", "pl-PL", 123456789],
    ["1 234 567.89", "en-US", 123456789],
  ])("%j (%s) -> %i", (text, locale, v) => expect(parseMoney(text, 2, locale)).toBe(v));

  test.each([
    ["1 234\t567,89", "pl-PL"],
    ["1.234 567,89", "pt-BR"],
    ["1’234 567.5", "en-US"],
  ])("%j (%s) is garbage, not a crash", (text, locale) => {
    expect(() => parseMoney(text, 2, locale)).not.toThrow();
    expect(parseMoney(text, 2, locale)).toBeNull();
    expect(moneyError(text, 2, locale)).toBe("number");
  });

  test("scaled and energy parsers share the guard", () => {
    expect(() => parseScaled("1 234 567", 100, "de-DE")).not.toThrow();
    expect(parseScaled("1 234 567", 100, "de-DE")).toBe(123456700);
    expect(() => kwhE4("1 234\t567", 2, "de-DE")).not.toThrow();
  });
});

describe("locale parse edges", () => {
  test.each([
    ["", "pt-BR"], ["R$", "pt-BR"], [",", "pt-BR"], ["1,", "pt-BR"], ["1,2,3", "pt-BR"], ["Infinity", "en-US"], ["NaN", "en-US"],
    ["1e3", "en-US"], ["١٢٣", "en-US"], ["１２", "zh-CN"], ["-1", "de-DE"], ["(5)", "en-US"], ["0.1.2", "en-US"],
  ])("%j (%s) -> null", (text, locale) => expect(parseMoney(text, 2, locale)).toBeNull());

  test.each([
    ["0.5", "pt-BR", 50], ["1.5", "pt-BR", 150], ["1.500", "pt-BR", 150000], [",5", "pt-BR", 50], ["1 234,5", "pt-BR", 123450],
    ["+5", "en-US", 500], ["1,500", "en-US", 150000], ["1’234.5", "en-US", 123450],
  ])("%j (%s) -> %i", (text, locale, v) => expect(parseMoney(text, 2, locale)).toBe(v));

  test("a percent sign belongs to percentage fields only", () => {
    expect(parseMoney("5%", 2, "en-US")).toBeNull();
    expect(parseScaled("5%", 100, "en-US")).toBe(500);
  });

  test("more fraction digits than the currency is a decimals error, a huge value is null", () => {
    expect(moneyError("1,234", 2, "pt-BR")).toBe("decimals");
    expect(parseMoney("9".repeat(40), 2, "en-US")).toBeNull();
  });
});
