// Manual entries (a part already printed, a custom quote): typed weight and time priced by the same engine as a slice,
// kept beside new slices, saved with a quote, reopened, edited and removed.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick, type App } from "vue";

const calls: { cmd: string; args: unknown }[] = [];
vi.mock("../src/bridge", async (orig) => ({
  ...(await orig<typeof import("../src/bridge")>()),
  call: vi.fn(async (cmd: string, args: unknown) => { calls.push({ cmd, args }); return {}; }),
}));
import PlateList from "../src/components/plates/PlateList.vue";
import { setLocale } from "../src/i18n";
import { plates as fixturePlates } from "../src/mock/fixtures";
import { deriveQuote } from "../src/state/derive";
import { dropManual, entryOf, keepManual, manualEntryError, manualPlate, manualSnapshot, putManual, type ManualEntry } from "../src/state/manual";
import { openQuote, saveQuote, useCurrentSlice } from "../src/state/quotes";
import { derived, setPlates, store } from "../src/state/store";
import { parseQuotes } from "../src/state/validate";
import type { HostPlate } from "../src/state/types";
import { clearToasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { load, mount, txt } from "./priceKit";

const entry = (o: Partial<ManualEntry> = {}): ManualEntry => ({ name: "Vase", grams: 125.5, seconds: 2 * 3600 + 30 * 60, material: "PETG", priceMinor: 12000, ...o });
const mounted: { app: App; root: HTMLElement }[] = [];
const flush = async () => { for (let i = 0; i < 5; i++) { await nextTick(); await Promise.resolve(); } };
const type = (el: HTMLInputElement, v: string) => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); };
const field = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
const byTestId = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;

beforeEach(() => { setLocale("en"); clearToasts(); calls.length = 0; });
afterEach(() => { mounted.splice(0).forEach((m) => { m.app.unmount(); m.root.remove(); }); document.body.innerHTML = ""; });

describe("entry rules", () => {
  test("a weight or a time is needed; negatives, fractions of a second and a zero price are refused", () => {
    expect(manualEntryError(entry())).toBeNull();
    expect(manualEntryError(entry({ grams: 0 }))).toBeNull();
    expect(manualEntryError(entry({ seconds: 0 }))).toBeNull();
    expect(manualEntryError(entry({ grams: 0, seconds: 0 }))).toBe("manual.needSome");
    expect(manualEntryError(entry({ grams: -1 }))).toBe("manual.invalid");
    expect(manualEntryError(entry({ seconds: 1.5 }))).toBe("manual.invalid");
    expect(manualEntryError(entry({ grams: Number.NaN }))).toBe("manual.invalid");
    expect(manualEntryError(entry({ priceMinor: 0 }))).toBe("manual.invalid");
    expect(manualEntryError(entry({ priceMinor: null }))).toBeNull();
  });
  test("an entry is one unnamed slot priced in its currency; 0 g is no slot and no missing usage", () => {
    const p = manualPlate(3, entry(), "BRL");
    expect(p).toMatchObject({ index: 3, name: "Vase", seconds: 9000, source: "manual", consumption: "known" });
    expect(p.slots).toEqual([{ n: 1, preset: "", grams: 125.5, color: null, costPerKg: null, notes: "", material: "PETG", manual: { minor: 12000, currency: "BRL" } }]);
    const timeOnly = manualPlate(0, entry({ grams: 0 }), "BRL");
    expect(timeOnly.slots).toEqual([]);
    expect(timeOnly.consumption).toBe("zero");
    expect(entryOf(p, "BRL")).toEqual(entry());
    expect(entryOf(p, "USD").priceMinor).toBeNull(); // a price typed in another currency is not today's
    expect(entryOf(manualSnapshot(3, entry()), "BRL")).toEqual(entry());
  });
});

describe("pricing", () => {
  test("an entry costs exactly what the same plate costs when sliced with that price", () => {
    load("ok");
    const sliced: HostPlate = { ...manualPlate(0, entry(), "BRL"), source: "slice", slicedAt: "2026-12-18T10:00:00Z", slots: [{ n: 1, preset: "Shop PETG", grams: 125.5, color: null, costPerKg: 120, notes: "", material: "PETG" }] };
    const base = { settings: store.settings, draft: store.draft, host: store.host, spoolman: { filaments: [], spools: [] }, spooler: null, currency: "BRL" };
    const a = deriveQuote({ ...base, plates: [manualPlate(0, entry(), "BRL")] });
    const b = deriveQuote({ ...base, plates: [sliced] });
    expect(a.result.ok && b.result.ok).toBe(true);
    if (!a.result.ok || !b.result.ok) return;
    expect(a.result.plates[0]!.totalMinor).toBe(b.result.plates[0]!.totalMinor);
    expect(a.selected?.ok && a.selected.price).toBe(b.selected?.ok && b.selected.price);
    expect(a.notCounted.filter((n) => n.kind !== "energy" && n.kind !== "labor" && n.kind !== "wear")).toEqual([]);
    expect(a.snapshots[0]).toMatchObject({ manual: true, secondsKnown: true, consumption: "known" });
  });
  test("without a price the slot is unpriced (never free), and a time-only entry is complete", () => {
    load("ok");
    const base = { settings: store.settings, draft: store.draft, host: store.host, spoolman: { filaments: [], spools: [] }, spooler: null, currency: "BRL" };
    const unpriced = deriveQuote({ ...base, plates: [manualPlate(0, entry({ priceMinor: null }), "BRL")] });
    expect(unpriced.slotMatches[0]![0]!.pricePerKg).toBeNull();
    expect(unpriced.snapshots[0]!.slots[0]!.priceKnown).toBe(false);
    const timeOnly = deriveQuote({ ...base, plates: [manualPlate(0, entry({ grams: 0 }), "BRL")] });
    expect(timeOnly.snapshots[0]!.slots).toEqual([]);
    expect(timeOnly.notCounted.some((n) => n.kind === "consumption" || n.kind === "time")).toBe(false);
  });
});

describe("with sliced plates", () => {
  test("a new slice replaces the sliced plates; entries stay after them with their copies", () => {
    load("ok");
    const i = putManual(store, entry(), null, "BRL");
    expect(i).toBe(3);
    store.draft = { ...store.draft, plates: { ...store.draft.plates, 3: { include: true, copies: 4 } } };
    setPlates(fixturePlates().slice(0, 2));
    expect(store.plates.map((p) => [p.index, p.source])).toEqual([[0, "slice"], [1, "slice"], [2, "manual"]]);
    expect(store.draft.plates[2]).toEqual({ include: true, copies: 4 });
    expect(store.draft.plates[3]).toBeUndefined();
  });
  test("keepManual follows a deleted host plate and leaves identity alone without entries", () => {
    const host = fixturePlates();
    expect(keepManual(host, host, {}).plates).toBe(host);
    const cur = [...host, manualPlate(3, entry(), "BRL")];
    const out = keepManual(host.slice(0, 2), cur, { 2: { include: false, copies: 2 } }, 1); // plate 1 deleted: the entry was at 3, its control shifted to 2
    expect(out.plates[out.plates.length - 1]!.index).toBe(2);
    expect(out.controls[2]).toEqual({ include: false, copies: 2 });
  });
  test("removing an entry closes the gap among later entries only", () => {
    load("ok");
    putManual(store, entry({ name: "A" }), null, "BRL");
    putManual(store, entry({ name: "B" }), null, "BRL");
    store.draft = { ...store.draft, plates: { 4: { include: true, copies: 3 } } };
    dropManual(store, 3);
    expect(store.plates.map((p) => p.name ?? p.index)).toEqual([0, 1, 2, "B"]);
    expect(store.plates[store.plates.length - 1]!.index).toBe(3);
    expect(store.draft.plates[3]).toEqual({ include: true, copies: 3 });
    dropManual(store, 0); // a sliced plate is never removed here
    expect(store.plates).toHaveLength(4);
  });
});

describe("saved quotes", () => {
  test("save, reopen, edit, save again and remove: the entry and its price survive the round trip", async () => {
    load("noSpoolman");
    store.plates = [];
    putManual(store, entry(), null, "BRL");
    const first = await saveQuote();
    expect(first).not.toBeNull();
    expect(first!.plates).toHaveLength(1);
    expect(first!.plates[0]).toMatchObject({ manual: true, name: "Vase", seconds: 9000, slots: [{ gramsMg: 125500, pricePerKgMinor: 12000, priceSource: "manual", material: "PETG" }] });
    // the host's file round trip
    const written = (calls.filter((c) => c.cmd === "save_quotes").pop()!.args as { quotes: unknown[] }).quotes;
    const parsed = parseQuotes(JSON.parse(JSON.stringify(written)));
    expect(parsed.bad).toEqual([]);
    store.plates = [];
    openQuote(first!.id);
    expect(store.draft.frozenPlates?.[0]?.manual).toBe(true);
    expect(derived.value.selected?.ok && derived.value.selected.price).toBe(first!.summary.price);

    putManual(store, entry({ grams: 251, priceMinor: 15000 }), 0, "BRL");
    const priced = derived.value.selected;
    expect(priced?.ok && priced.price).toBeGreaterThan(first!.summary.price);
    const second = await saveQuote();
    expect(second!.id).toBe(first!.id);
    expect(second!.plates[0]!.slots[0]).toMatchObject({ gramsMg: 251000, pricePerKgMinor: 15000 });

    putManual(store, entry({ name: "Lid", grams: 0, seconds: 1800 }), null, "BRL");
    expect(store.draft.frozenPlates!.map((p) => p.name)).toEqual(["Vase", "Lid"]);
    dropManual(store, 0);
    expect(store.draft.frozenPlates!.map((p) => [p.index, p.name])).toEqual([[0, "Lid"]]);
  });
  test("Use current slice brings the live plates, entries included", () => {
    load("savedQuote");
    putManual(store, entry(), null, "BRL"); // into the open quote's snapshot
    store.plates = [...fixturePlates(), manualPlate(3, entry({ name: "Live" }), "BRL")];
    useCurrentSlice();
    expect(store.draft.frozenPlates).toBeNull();
    expect(derived.value.snapshots.filter((s) => s.manual).map((s) => s.name)).toEqual(["Live"]);
  });
});

describe("dialog", () => {
  test("empty state and toolbar both open it; typed values add a priced plate; Edit and Remove change it", async () => {
    load("empty");
    const m = mount(PlateList); mounted.push(m); await flush();
    expect(txt(m.root)).toContain("Add manual entry");
    m.root.querySelector<HTMLButtonElement>('[data-testid="manual-add"]')!.click();
    await flush();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    byTestId("manual-save").click(); // nothing typed
    await flush();
    expect(txt(byTestId("manual-error"))).toBe("Enter a filament weight or a print time.");
    expect(store.plates).toEqual([]);
    type(document.querySelector<HTMLInputElement>('[data-testid="manual-name"] input')!, "Bracket");
    type(field("me-grams"), "42.5");
    type(field("me-hours"), "1");
    type(field("me-minutes"), "15");
    type(field("me-price"), "130");
    byTestId("manual-save").click();
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(store.plates).toHaveLength(1);
    expect(store.plates[0]).toMatchObject({ source: "manual", name: "Bracket", seconds: 4500, slots: [{ grams: 42.5, manual: { minor: 13000, currency: "BRL" } }] });
    expect(m.root.querySelector('[data-testid="manual-chip"]')).not.toBeNull();
    expect(m.root.querySelector('.oui-panel-actions [data-testid="manual-add"]')).not.toBeNull(); // the toolbar button

    m.root.querySelector<HTMLButtonElement>('[data-testid="manual-edit"]')!.click();
    await flush();
    expect(field("me-grams").value).toBe("42.5");
    expect(field("me-minutes").value).toBe("15");
    type(field("me-minutes"), "75"); // over 59: the field refuses it and nothing is saved
    byTestId("manual-save").click();
    await flush();
    expect(txt(byTestId("manual-error"))).toBe("Correct the marked fields first.");
    expect(store.plates[0]!.seconds).toBe(4500);
    type(field("me-minutes"), "30");
    byTestId("manual-save").click();
    await flush();
    expect(store.plates[0]!.seconds).toBe(5400);

    m.root.querySelector<HTMLButtonElement>('[data-testid="manual-edit"]')!.click();
    await flush();
    byTestId("manual-remove").click();
    await flush();
    expect(store.plates).toEqual([]);
  });
  test("Portuguese labels read naturally", async () => {
    load("empty");
    setLocale("pt-BR");
    const m = mount(PlateList); mounted.push(m); await flush();
    expect(txt(m.root)).toContain("Adicionar entrada manual");
    m.root.querySelector<HTMLButtonElement>('[data-testid="manual-add"]')!.click();
    await flush();
    const dlg = txt(document.querySelector('[role="dialog"]'));
    for (const s of ["Entrada manual", "Peso do filamento", "Tempo de impressão", "Horas", "Minutos", "Preço do filamento por kg", "Adicionar às placas"]) expect(dlg).toContain(s);
  });
});

describe("what an unpriced entry asks for", () => {
  test("the flag names the slot without an empty preset, and the gap list points at Edit, not at slicing", async () => {
    const { buildFlags } = await import("../src/components/price/flagList");
    const GapList = (await import("../src/components/quotes/GapList.vue")).default;
    load("noSpoolman");
    store.plates = [];
    putManual(store, entry({ priceMinor: null }), null, "BRL");
    const flags = buildFlags(derived.value, { m: String, p: String } as never, {});
    expect(flags.map((f) => f.text)).toContain("Slot 1 has no price, counted as 0.");
    const m = mount(GapList); mounted.push(m); await flush();
    expect(txt(m.root)).toContain("Type a price per kg with Edit on the manual entry, or pick a spool.");
    expect(txt(m.root)).not.toContain("Slice again");
  });
});
