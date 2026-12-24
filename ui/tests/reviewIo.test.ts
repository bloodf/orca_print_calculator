// Review 2026-12: formatting, export, refresh and logo-file edges.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn() }));
import { BridgeError, call } from "../src/bridge";
import { bytes, count, date, decimalString, duration, grams, moneyPlain, percent, perKwh, perUnit, quoteNo, slicedTime, currencySymbol } from "../src/format";
import { buildQuoteListCsv } from "../src/quoteCsv";
import { brandOf, sampleSheetModel, splitLargestRemainder } from "../src/quoteExport";
import { refresh, refreshing } from "../src/components/plates/refresh";
import { logoFromFile } from "../src/logoFile";
import { store } from "../src/state/store";
import { setLocale } from "../src/i18n";
import { buildScenario } from "../src/mock/scenarios";
import { clearToasts, toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { load } from "./priceKit";

beforeEach(() => { setLocale("en"); clearToasts(); vi.mocked(call).mockReset(); });

describe("format edges", () => {
  test("decimalString is exact for negatives, zero and small values", () => {
    expect(decimalString(-5, 2)).toBe("-0.05");
    expect(decimalString(0, 3)).toBe("0.000");
    expect(decimalString(-123456, 0)).toBe("-123456");
    expect(decimalString(Number.MAX_SAFE_INTEGER, 2)).toBe("90071992547409.91");
  });
  test("money text in the zero- and three-digit currencies", () => {
    expect(moneyPlain(123456, 2, "pt-BR")).toBe("1.234,56");
    expect(moneyPlain(-5, 3, "en-US")).toBe("-0.005");
    expect(perUnit(95, "BRL", "en-US", "kWh")).toMatch(/0\.95\/kWh$/);
    expect(perKwh(9512, "BRL", "en-US")).toMatch(/0\.9512\/kWh$/);
    expect(perKwh(9500, "BRL", "en-US")).toMatch(/0\.95\/kWh$/);
    expect(perKwh(95, "JPY", "en-US")).toMatch(/0\.95\/kWh$/);
    expect(currencySymbol("BRL", "pt-BR")).toBe("R$");
  });
  test("percent uses a typographic minus for losses", () => {
    expect(percent(-1234, "en-US")).toBe("−12.3%");
    expect(percent(0, "en-US")).toBe("0%");
  });
  test("duration clamps negatives and rounds to whole seconds", () => {
    expect(duration(-5, "en")).toBe("0s");
    expect(duration(59.6, "en")).toBe("1m");
    expect(duration(86400, "en")).toBe("1d");
    expect(duration(90000, "de-DE")).toBe("1 d 1 h");
    expect(duration(3600, "zh-CN")).toBe("1小时");
    expect(duration(3660, "pt-BR")).toBe("1h 1min");
  });
  test("grams, counts and bytes at their thresholds", () => {
    expect(grams(9.96, "en-US")).toBe("10 g");
    expect(grams(1000, "en-US")).toBe("1 kg");
    expect(grams(0, "en-US")).toBe("0 g");
    expect(count(1234567, "de-DE")).toBe("1.234.567");
    expect(bytes(0, "en-US")).toBe("1 KB");
    expect(bytes(1_048_576, "en-US")).toBe("1 MB");
  });
  test("quote numbers per locale, padded", () => {
    expect(quoteNo(42, "en")).toBe("#0042");
    expect(quoteNo(42, "pl-PL")).toBe("nr 0042");
    expect(quoteNo(123456, "de-DE")).toBe("Nr. 123456");
  });
  test("bad dates render empty, never 'Invalid Date'", () => {
    expect(date("not a date", "en-US")).toBe("");
    expect(date("", "en-US")).toBe("");
    expect(slicedTime("garbage", "en-US")).toBe("");
    const now = new Date(2026, 11, 4, 15, 0);
    expect(slicedTime(new Date(2026, 11, 4, 9, 5).toISOString(), "en-US", now)).not.toMatch(/2026|12\/4/);
    expect(slicedTime(new Date(2026, 11, 3, 23, 59).toISOString(), "en-US", now)).toMatch(/12\/3\/26/);
  });
});

describe("export edges", () => {
  test("splitLargestRemainder with a single weight and an empty total", () => {
    expect(splitLargestRemainder(7, [5])).toEqual([7]);
    expect(splitLargestRemainder(0, [1, 2])).toEqual([0, 0]);
  });
  test("brand fields of the wrong type are dropped, not rendered", () => {
    const b = brandOf({ logo: "javascript:alert(1)", accent: "red", taxId: 5 as never, phone: " 1 ", email: "", website: " w ", address: "a\n\n b ", payment: "  " });
    expect(b).toEqual({ logo: "", accent: "#446600", contact: ["a", "b", "1 · w"], payment: null });
  });
  test("sample sheet: no validity line when the days are 0 or junk; made line can be hidden", () => {
    expect(sampleSheetModel({ shopName: "S", footer: "", validityDays: 0 }, "BRL").validValue).toBe("");
    expect(sampleSheetModel({ shopName: "S", footer: "", validityDays: Number.NaN }, "BRL").validValue).toBe("");
    expect(sampleSheetModel({ shopName: "S", footer: "", validityDays: 1e20 }, "BRL").validValue).toBe("");
    expect(sampleSheetModel({ shopName: "S", footer: "", validityDays: 15, showMade: false }, "BRL").made).toBe("");
  });
  test("quote list CSV: zero-digit currency, blocked rows, empty list", () => {
    const q = buildScenario("ok").state.quotes![0]!;
    const out = buildQuoteListCsv([{ ...q, currency: "JPY", summary: { ...q.summary, price: 1234, marginBp: -250 } }], () => false);
    const row = out.split("\r\n")[1]!.split(",");
    expect(row[7]).toBe("1234");
    expect(row[9]).toBe("-2.5");
    expect(row[10]).toBe("no");
    // Margin rounds half away from zero like the on-screen percent (835 bp shows 8.4%), never "-0.0".
    const margin = (bp: number) => buildQuoteListCsv([{ ...q, summary: { ...q.summary, marginBp: bp } }], () => false).split("\r\n")[1]!.split(",")[9];
    expect([835, 845, -835, 0, -4, 4, -5].map(margin)).toEqual(["8.4", "8.5", "-8.4", "0.0", "0.0", "0.0", "-0.1"]);
    expect(buildQuoteListCsv([], () => true).split("\r\n").filter(Boolean)).toHaveLength(1);
  });
});

describe("refresh", () => {
  beforeEach(() => load("ok"));
  test("reads the slice again; missing host and plates keep host, clear plates", async () => {
    vi.mocked(call).mockImplementation((async (cmd: string) => (cmd === "get_state" ? {} : { currency: null, filaments: [], spools: [] })) as never);
    const host = store.host;
    await refresh();
    expect(store.host).toBe(host);
    expect(store.plates).toEqual([]);
    expect(refreshing.value).toBe(false);
  });
  test("a failed read shows an error toast and frees the button; a second click while busy is ignored", async () => {
    let fail!: (e: unknown) => void;
    vi.mocked(call).mockImplementation((() => new Promise((_ok, bad) => { fail = bad; })) as never);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = refresh();
    expect(refreshing.value).toBe(true);
    await refresh();
    expect(call).toHaveBeenCalledTimes(1);
    fail(new BridgeError("timeout"));
    await a;
    expect(refreshing.value).toBe(false);
    expect(toasts.list.some((x) => x.tone === "error")).toBe(true);
    err.mockRestore();
  });
});

describe("logoFromFile", () => {
  const file = (type: string, size = 10) => new File([new Uint8Array(size)], "logo", { type });
  let nextImage: { w: number; h: number; fail?: boolean };
  let dataUrl: (type: string) => string;
  let ctx: object | null;
  beforeEach(() => {
    nextImage = { w: 960, h: 240 };
    dataUrl = (type) => `data:${type};base64,AAAA`;
    ctx = { drawImage: vi.fn(), fillRect: vi.fn(), globalCompositeOperation: "", fillStyle: "" };
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null; onerror: (() => void) | null = null; naturalWidth = nextImage.w; naturalHeight = nextImage.h;
      set src(_v: string) { queueMicrotask(() => (nextImage.fail ? this.onerror?.() : this.onload?.())); }
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(((t: string) => dataUrl(t)) as never);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  test("wrong type and too big are refused before reading", async () => {
    expect(await logoFromFile(file("image/svg+xml"))).toEqual({ ok: false, error: "type" });
    expect(await logoFromFile(file("image/gif"))).toEqual({ ok: false, error: "type" });
    expect(await logoFromFile(file("image/png", 5 * 1024 * 1024 + 1))).toEqual({ ok: false, error: "size" });
  });
  test("a small picture becomes a PNG data URI, scaled to fit", async () => {
    const r = await logoFromFile(file("image/png"));
    expect(r).toEqual({ ok: true, logo: "data:image/png;base64,AAAA" });
  });
  test("a big PNG falls back to JPEG; still too big is a size error", async () => {
    dataUrl = (t) => (t === "image/png" ? `data:image/png;base64,${"A".repeat(400_001)}` : "data:image/jpeg;base64,BBBB");
    expect(await logoFromFile(file("image/jpeg"))).toEqual({ ok: true, logo: "data:image/jpeg;base64,BBBB" });
    dataUrl = (t) => `data:${t};base64,${"A".repeat(400_001)}`;
    expect(await logoFromFile(file("image/jpeg"))).toEqual({ ok: false, error: "size" });
  });
  test("no 2d context, an empty canvas or an undecodable image is a read error", async () => {
    ctx = null;
    expect(await logoFromFile(file("image/webp"))).toEqual({ ok: false, error: "read" });
    ctx = { drawImage: vi.fn() };
    dataUrl = () => "data:,";
    nextImage = { w: 0, h: 0 };
    expect(await logoFromFile(file("image/png"))).toEqual({ ok: false, error: "read" });
    nextImage = { w: 10, h: 10, fail: true };
    expect(await logoFromFile(file("image/png"))).toEqual({ ok: false, error: "read" });
  });
});
