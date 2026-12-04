// Review 2026-12: store and saved-quote edges (malformed host state and events, unreadable files, missing ids, schema junk).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const listeners = new Map<string, (d: unknown) => void>();
vi.mock("../src/bridge", async (orig) => ({
  ...(await orig<typeof import("../src/bridge")>()),
  call: vi.fn(),
  ready: vi.fn(),
  on: vi.fn((name: string, fn: (d: unknown) => void) => { listeners.set(name, fn); return () => listeners.delete(name); }),
}));
import { BridgeError, call } from "../src/bridge";
import { buildScenario } from "../src/mock/scenarios";
import * as S from "../src/state/store";
import { deleteQuote, duplicateQuote, hasOlderCalc, openQuote, repriceWithCurrentCalc, saveQuote } from "../src/state/quotes";
import { isSavedQuote, parseQuotes } from "../src/state/validate";
import { mergeSettings, defaultSettings, resetNames, migrateSettings, shiftPlateControls } from "../src/state/defaults";
import { clearToasts, toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { setLocale } from "../src/i18n";
import { load } from "./priceKit";

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const answer = (map: Record<string, unknown>) => vi.mocked(call).mockImplementation((async (cmd: string) => {
  if (!(cmd in map)) return {};
  const v = map[cmd];
  if (v instanceof Error) throw v;
  return v;
}) as never);
let stop: (() => void) | null = null;
beforeEach(() => { clearToasts(); setLocale("en"); vi.mocked(call).mockReset(); listeners.clear(); });
afterEach(() => { stop?.(); stop = null; });

describe("boot with junk host state", () => {
  test("a null state ends in the error screen, not a crash", async () => {
    answer({ get_state: null });
    stop = S.init();
    await flush();
    expect(S.store.status).toBe("error");
  });
  test("a get_state that fails shows its code", async () => {
    answer({ get_state: new BridgeError("timeout") });
    stop = S.init();
    await flush();
    expect(S.store).toMatchObject({ status: "error", error: "timeout" });
  });

  test("every field missing or the wrong type: built-ins, ready, nothing thrown", async () => {
    answer({ get_state: { host: null, settings: 5, quotes: "x", plates: undefined, unreadable: "settings", unloaded: [1, "quotes"] } });
    stop = S.init();
    await flush();
    expect(S.store.status).toBe("ready");
    expect(S.store.quotes).toEqual([]);
    expect(S.store.plates).toEqual([]);
    expect(S.store.unloaded).toEqual(["quotes"]);
    expect(S.store.unreadable).toEqual([]);
    expect(S.derived.value).toBeTruthy();
  });

  test("malformed plates and host events are ignored", async () => {
    answer({ get_state: buildScenario("ok").state });
    stop = S.init();
    await flush();
    const before = S.store.plates;
    for (const junk of [null, undefined, 5, "x", {}, { plates: "no" }]) listeners.get("plates")!(junk);
    expect(S.store.plates).toBe(before);
    for (const junk of [null, undefined, 5, {}, { kind: "Unknown" }]) listeners.get("host")!(junk);
    expect(S.store.plates).toBe(before);
    listeners.get("plates")!([]);
    expect(S.store.plates).toEqual([]);
  });
});

describe("saved quotes: unreadable, unloaded and missing", () => {
  beforeEach(() => load("ok"));

  test("an unreadable quotes file is never written over", async () => {
    answer({});
    S.store.unreadable = ["quotes"];
    expect(await saveQuote()).toBeNull();
    expect(vi.mocked(call).mock.calls.some(([c]) => c === "save_quotes")).toBe(false);
    expect(toasts.list.some((x) => x.tone === "error")).toBe(true);
    S.store.unreadable = [];
  });

  test("a file not loaded yet is read before the first write", async () => {
    const state = buildScenario("ok").state;
    answer({ get_state: { ...state, unreadable: [], unloaded: [] } });
    S.store.unloaded = ["quotes"];
    const saved = await saveQuote();
    expect(saved).not.toBeNull();
    const cmds = vi.mocked(call).mock.calls.map(([c]) => c);
    expect(cmds.indexOf("get_state")).toBeLessThan(cmds.indexOf("save_quotes"));
  });

  test("before the host state was read nothing is saved", async () => {
    answer({});
    S.store.status = "loading";
    expect(await saveQuote()).toBeNull();
    expect(call).not.toHaveBeenCalled();
    S.store.status = "ready";
  });

  test("ids that do not exist are no-ops", async () => {
    answer({});
    const draft = S.store.draft;
    openQuote("nope");
    await deleteQuote("nope");
    await duplicateQuote("nope");
    expect(S.store.draft).toBe(draft);
    expect(call).not.toHaveBeenCalled();
    repriceWithCurrentCalc();
    expect(hasOlderCalc()).toBe(false);
  });

  test("a timed-out write keeps the list as sent (it may have landed)", async () => {
    answer({ save_quotes: new BridgeError("timeout") });
    const n = S.store.quotes.length;
    expect(await saveQuote()).toBeNull();
    expect(S.store.quotes).toHaveLength(n + 1);
  });

  test("a refused write rolls back", async () => {
    answer({ save_quotes: new BridgeError("denied") });
    const n = S.store.quotes.length;
    expect(await saveQuote()).toBeNull();
    expect(S.store.quotes).toHaveLength(n);
  });
});

describe("saved quote schema", () => {
  const good = () => JSON.parse(JSON.stringify(buildScenario("ok").state.quotes![0]));
  test("the fixture quote is valid", () => expect(isSavedQuote(good())).toBe(true));
  test.each([
    ["no id", (q: any) => { delete q.id; }],
    ["fractional no", (q: any) => { q.no = 1.5; }],
    ["numeric customer", (q: any) => { q.customer = 5; }],
    ["bad currency", (q: any) => { q.currency = "€"; }],
    ["lowercase-ish currency with digits", (q: any) => { q.currency = "US1"; }],
    ["plate slot missing key", (q: any) => { delete q.plates[0].slots[0].key; }],
    ["bad consumption", (q: any) => { q.plates[0].consumption = "lots"; }],
    ["NaN quantity", (q: any) => { q.input.quantity = Number.NaN; }],
    ["extras not a list", (q: any) => { q.input.extras = {}; }],
    ["discount tier text", (q: any) => { q.input.discountTiers = [{ minQty: "5", discountBp: 0 }]; }],
    ["channel tier missing fee", (q: any) => { delete q.input.channels[0].tiers[0].pctBp; }],
    ["pretty unknown", (q: any) => { q.input.pretty = "fancy"; }],
    ["calc text", (q: any) => { q.input.calc = "3"; }],
    ["summary missing", (q: any) => { delete q.summary; }],
    ["selected channel gone", (q: any) => { q.channelId = "gone"; }],
    ["engine cannot price it", (q: any) => { q.input.quantity = 0; }],
  ])("%s -> rejected", (_n, f) => { const q = good(); f(q); expect(isSavedQuote(q)).toBe(false); });

  test("bad rows are quarantined, never dropped; non-lists read as empty", () => {
    const bad = { ...good(), id: 5 };
    expect(parseQuotes([good(), bad, null])).toMatchObject({ quotes: [expect.anything()], bad: [bad, null] });
    expect(parseQuotes({})).toEqual({ quotes: [], bad: [] });
  });
});

describe("settings migration junk", () => {
  const base = defaultSettings(null, "Direct");
  test.each([null, 5, "x", []])("%j settings file -> built-ins", (raw) => {
    expect(mergeSettings(raw, base)).toEqual(base);
    expect(resetNames(raw)).toEqual([]);
    expect(migrateSettings(raw)).toBeNull();
  });
  test("bad scalars and nested groups are reset and named", () => {
    const raw = { currency: "eur", language: "xx", sheet: 5, spoolman: { url: 1, refreshS: 5 }, ui: { open: { a: "yes" } }, defaults: { failureBp: 9999, pretty: "x" } };
    const s = mergeSettings(raw, base);
    expect(s.currency).toBe(base.currency);
    expect(s.language).toBe(base.language);
    expect(s.sheet).toEqual(base.sheet);
    expect(s.spoolman).toEqual(base.spoolman);
    expect(s.defaults.failureBp).toBe(base.defaults.failureBp);
    expect(resetNames(raw)).toEqual(expect.arrayContaining(["currency", "language", "sheet", "spoolman.url", "spoolman.refreshS", "ui.open", "failureBp", "pretty"]));
  });
  test("a defaultChannelId that names no channel falls back to the first", () => {
    expect(mergeSettings({ defaultChannelId: "ghost" }, base).defaultChannelId).toBe(base.channels[0]!.id);
  });
  test("shiftPlateControls drops the deleted plate and moves later ones down", () => {
    expect(shiftPlateControls({ 0: { include: true, copies: 1 }, 1: { include: false, copies: 2 }, 2: { include: true, copies: 3 } }, 1))
      .toEqual({ 0: { include: true, copies: 1 }, 1: { include: true, copies: 3 } });
  });
});
