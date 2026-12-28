// The optional part photo of a quote: validation, the local thumbnail, save/open/remove/duplicate, old quotes, the list
// thumbnail, and that it never changes the price or reaches a customer document.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import QuoteFields from "../src/components/quotes/QuoteFields.vue";
import QuotesView from "../src/views/QuotesView.vue";
import { mount } from "./priceKit";
import { setLocale, t } from "../src/i18n";
import { pieceImageFromFile } from "../src/logoFile";
import { HOST, plates, settings, spoolman } from "../src/mock/fixtures";
import { exportText, sheetFor } from "../src/quoteFlow";
import { isDirty } from "../src/state/dirty";
import { MAX_PIECE_IMAGE_CHARS, validPieceImage } from "../src/state/pieceImage";
import { duplicateQuote, openQuote, saveQuote } from "../src/state/quotes";
import { defaultSettings, mergeSettings, newDraft } from "../src/state/defaults";
import { patchDraft, store } from "../src/state/store";
import { isSavedQuote, parseQuotes } from "../src/state/validate";
import { clearToasts, toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";

const calls: { cmd: string; args: unknown }[] = [];
vi.mock("../src/bridge", async (orig) => ({
  ...(await orig<typeof import("../src/bridge")>()),
  call: vi.fn(async (cmd: string, args: unknown) => { calls.push({ cmd, args }); return cmd === "export_file" ? { path: "/out/x" } : {}; }),
}));

// The real thumbnailer, wrapped so a page test can stand in for the canvas.
vi.mock("../src/logoFile", async (orig) => {
  const real = await orig<typeof import("../src/logoFile")>();
  return { ...real, pieceImageFromFile: vi.fn(real.pieceImageFromFile) };
});

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
const sentQuotes = () => (calls.filter((c) => c.cmd === "save_quotes").pop()!.args as { quotes: Record<string, unknown>[] }).quotes;

beforeEach(() => {
  setLocale("en");
  calls.length = 0;
  clearToasts();
  store.settings = mergeSettings(settings(), defaultSettings(null, "Direct"));
  store.status = "ready";
  store.host = HOST;
  store.plates = plates();
  store.spoolman = { state: "ok", data: spoolman(), error: null };
  store.quotes = [];
  store.draft = { ...newDraft(store.settings), quantity: 4, title: "Vase", customer: "Ana" };
  store.view = "calc";
});

describe("validPieceImage (same rules as core.valid_quote_image)", () => {
  test("accepts a PNG or JPEG data URI of our own", () => {
    expect(validPieceImage(PNG)).toBe(true);
    expect(validPieceImage(JPEG)).toBe(true);
    expect(validPieceImage(`data:image/jpeg;base64,/9j/${"A".repeat(MAX_PIECE_IMAGE_CHARS - 28)}`)).toBe(true); // base64 comes in fours
  });
  test.each([
    ["too long", `data:image/jpeg;base64,/9j/${"A".repeat(MAX_PIECE_IMAGE_CHARS)}`],
    ["not whole base64", "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ"],
    ["SVG", "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="],
    ["GIF", "data:image/gif;base64,R0lGODlhAQABAAAAACw="],
    ["remote URL", "https://example.com/vase.jpg"],
    ["file path", "/media/photos/vase.jpg"],
    ["file URL", "file:///C:/vase.png"],
    ["PNG label on JPEG bytes", "data:image/png;base64,/9j/4AAQSkZJRgABAQ=="],
    ["markup after the data", `${JPEG}"><script>`],
    ["empty", ""],
  ])("refuses %s", (_why, v) => { expect(validPieceImage(v)).toBe(false); });
  test.each([null, 1, {}, ["x"], undefined])("refuses a non-string %s", (v) => { expect(validPieceImage(v)).toBe(false); });
});

describe("pieceImageFromFile", () => {
  const file = (type: string, size = 10) => new File([new Uint8Array(size)], "vase.png", { type });
  let nextImage: { w: number; h: number; fail?: boolean };
  let dataUrl: (type: string, q?: number) => string;
  let ctx: object | null;
  let size: { w: number; h: number };
  beforeEach(() => {
    nextImage = { w: 4000, h: 3000 };
    dataUrl = () => "data:image/jpeg;base64,/9j/AAAA";
    ctx = { drawImage: vi.fn(), fillRect: vi.fn(), globalCompositeOperation: "", fillStyle: "" };
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null; onerror: (() => void) | null = null; naturalWidth = nextImage.w; naturalHeight = nextImage.h;
      set src(_v: string) { queueMicrotask(() => (nextImage.fail ? this.onerror?.() : this.onload?.())); }
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement, t: string, q?: number) {
      size = { w: this.width, h: this.height };
      return dataUrl(t, q);
    } as never);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  test("wrong type and too big are refused before reading", async () => {
    expect(await pieceImageFromFile(file("image/svg+xml"))).toEqual({ ok: false, error: "type" });
    expect(await pieceImageFromFile(file("image/heic"))).toEqual({ ok: false, error: "type" });
    expect(await pieceImageFromFile(file("image/jpeg", 5 * 1024 * 1024 + 1))).toEqual({ ok: false, error: "size" });
  });
  test("a photo becomes a JPEG thumbnail at most 160 px on its longest side", async () => {
    expect(await pieceImageFromFile(file("image/png"))).toEqual({ ok: true, image: "data:image/jpeg;base64,/9j/AAAA" });
    expect(size).toEqual({ w: 160, h: 120 });
    nextImage = { w: 90, h: 300 };
    await pieceImageFromFile(file("image/webp"));
    expect(size).toEqual({ w: 48, h: 160 });
  });
  test("a busy photo is compressed harder; still too big is a size error", async () => {
    dataUrl = (_t, q) => (q === 0.82 ? `data:image/jpeg;base64,/9j/${"A".repeat(MAX_PIECE_IMAGE_CHARS)}` : "data:image/jpeg;base64,/9j/BBBB");
    expect(await pieceImageFromFile(file("image/jpeg"))).toEqual({ ok: true, image: "data:image/jpeg;base64,/9j/BBBB" });
    dataUrl = () => `data:image/jpeg;base64,/9j/${"A".repeat(MAX_PIECE_IMAGE_CHARS)}`;
    expect(await pieceImageFromFile(file("image/jpeg"))).toEqual({ ok: false, error: "size" });
  });
  test("no 2d context, an empty canvas or an undecodable image is a read error", async () => {
    ctx = null;
    expect(await pieceImageFromFile(file("image/png"))).toEqual({ ok: false, error: "read" });
    ctx = { drawImage: vi.fn(), fillRect: vi.fn() };
    dataUrl = () => "data:,";
    expect(await pieceImageFromFile(file("image/png"))).toEqual({ ok: false, error: "read" });
    nextImage = { w: 10, h: 10, fail: true };
    expect(await pieceImageFromFile(file("image/png"))).toEqual({ ok: false, error: "read" });
  });
});

describe("a quote's part photo", () => {
  test("is saved with the quote, read back on open, and never changes the price", async () => {
    const plain = (await saveQuote())!;
    store.draft = { ...newDraft(store.settings), quantity: 4, title: "Vase", customer: "Ana", image: JPEG };
    const withPhoto = (await saveQuote())!;
    expect(withPhoto.image).toBe(JPEG);
    expect(sentQuotes().find((q) => q.id === withPhoto.id)!.image).toBe(JPEG);
    expect(plain).not.toHaveProperty("image");
    expect(withPhoto.summary).toEqual(plain.summary);
    expect(withPhoto.input).toEqual(plain.input);
    store.draft = newDraft(store.settings);
    openQuote(withPhoto.id);
    expect(store.draft.image).toBe(JPEG);
    expect(isDirty()).toBe(false);
    openQuote(plain.id);
    expect(store.draft.image).toBeUndefined();
  });

  test("changing or removing it marks the quote edited; saving again writes the change", async () => {
    store.draft = { ...store.draft, image: JPEG };
    const rec = (await saveQuote())!;
    patchDraft({ image: PNG });
    expect(isDirty()).toBe(true);
    expect((await saveQuote())!.image).toBe(PNG);
    patchDraft({ image: undefined });
    expect(isDirty()).toBe(true);
    const removed = (await saveQuote())!;
    expect(removed.id).toBe(rec.id);
    expect(removed.no).toBe(rec.no);
    expect(removed).not.toHaveProperty("image");
    expect(sentQuotes()[0]).not.toHaveProperty("image");
  });

  test("Duplicate keeps the photo", async () => {
    store.draft = { ...store.draft, image: JPEG };
    const rec = (await saveQuote())!;
    await duplicateQuote(rec.id);
    expect(store.quotes).toHaveLength(2);
    expect(store.quotes[1]!.image).toBe(JPEG);
    expect(store.quotes[1]!.id).not.toBe(rec.id);
  });

  test("stays off the quote sheet, its HTML and CSV", async () => {
    store.draft = { ...store.draft, image: JPEG };
    const rec = (await saveQuote())!;
    expect(JSON.stringify(sheetFor(rec))).not.toContain("/9j/");
    expect(exportText(rec, "html")!.text).not.toContain("/9j/");
    expect(exportText(rec, "csv")!.text).not.toContain("/9j/");
  });

  test("an older quote without a photo still loads; a damaged photo keeps the row aside, untouched", async () => {
    const rec = (await saveQuote())!;
    const old = JSON.parse(JSON.stringify(rec)) as Record<string, unknown>;
    expect(isSavedQuote(old)).toBe(true);
    const bad = { ...old, id: "q-bad", image: "https://example.com/x.jpg" };
    const { quotes, bad: aside } = parseQuotes([old, bad, { ...old, id: "q-ok", image: PNG }]);
    expect(quotes.map((q) => q.id)).toEqual([rec.id, "q-ok"]);
    expect(aside).toEqual([bad]);
  });
});

describe("the photo in the page", () => {
  const flush = async () => { for (let i = 0; i < 4; i++) { await Promise.resolve(); await nextTick(); } };

  test("Quotes shows a thumbnail only on quotes that have a photo", async () => {
    store.draft = { ...store.draft, image: JPEG };
    await saveQuote();
    store.draft = { ...newDraft(store.settings), quantity: 2, title: "Bowl" };
    await saveQuote();
    store.view = "quotes";
    const { root, app } = mount(QuotesView);
    await flush();
    const photos = [...root.querySelectorAll<HTMLImageElement>("[data-testid=quote-row-photo] img")];
    expect(photos).toHaveLength(1);
    expect(photos[0]!.getAttribute("src")).toBe(JPEG);
    expect(photos[0]!.alt).toBe(t("quote.photoOf", { title: "Vase" }));
    app.unmount();
  });

  test("Add, change and remove (with Undo) in the quote form, in Portuguese", async () => {
    setLocale("pt-BR");
    vi.mocked(pieceImageFromFile).mockResolvedValueOnce({ ok: true, image: JPEG }).mockResolvedValueOnce({ ok: false, error: "type" });
    const { root, app } = mount(QuoteFields);
    await flush();
    const pick = () => root.querySelector<HTMLElement>("[data-testid=quote-photo-pick]")!;
    expect(root.textContent).toContain("Foto da peça");
    expect(pick().textContent).toContain("Adicionar foto");
    expect(root.querySelector("[data-testid=quote-photo-remove]")).toBeNull();
    const input = root.querySelector<HTMLInputElement>("[data-testid=quote-photo-file]")!;
    expect(input.accept).toBe("image/png,image/jpeg,image/webp");
    const choose = async () => {
      Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array(4)], "vaso.jpg", { type: "image/jpeg" })] });
      input.dispatchEvent(new Event("change"));
      await flush();
    };
    await choose();
    expect(store.draft.image).toBe(JPEG);
    expect(pick().textContent).toContain("Trocar foto");
    await choose(); // a refused file leaves the photo as it was
    expect(store.draft.image).toBe(JPEG);
    expect(toasts.list[toasts.list.length - 1]!.title).toBe(t("sheet.logoError.type"));
    root.querySelector<HTMLElement>("[data-testid=quote-photo-remove]")!.click();
    await flush();
    expect(store.draft.image).toBeUndefined();
    const toast = toasts.list[toasts.list.length - 1]!;
    expect(toast.title).toBe("Foto removida");
    toast.action!.run();
    expect(store.draft.image).toBe(JPEG);
    app.unmount();
  });

  test("a photo read for a quote that was replaced meanwhile is not put on the new one", async () => {
    let finish: (v: { ok: true; image: string }) => void = () => undefined;
    vi.mocked(pieceImageFromFile).mockReturnValueOnce(new Promise((ok) => { finish = ok; }));
    const { root, app } = mount(QuoteFields);
    await flush();
    const input = root.querySelector<HTMLInputElement>("[data-testid=quote-photo-file]")!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array(4)], "a.jpg", { type: "image/jpeg" })] });
    input.dispatchEvent(new Event("change"));
    store.draft = newDraft(store.settings);
    finish({ ok: true, image: JPEG });
    await flush();
    expect(store.draft.image).toBeUndefined();
    app.unmount();
  });
});
