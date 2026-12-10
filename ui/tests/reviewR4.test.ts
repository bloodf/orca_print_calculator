// Review loop round 4 (2026-12): one test per confirmed finding in the page.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";

let reply: (cmd: string) => unknown = () => ({});
vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn(async (cmd: string) => reply(cmd)) }));
import PlateNotices from "../src/components/plates/PlateNotices.vue";
import { refresh } from "../src/components/plates/refresh";
import { closeQuote, openQuote, saveQuote } from "../src/state/quotes";
import * as S from "../src/state/store";
import { mount, unmount } from "./costsHarness";
import { en, load } from "./priceKit";

beforeEach(() => { en(); reply = () => ({}); });
afterEach(() => { unmount(); closeQuote(); });
const show = async (c: unknown): Promise<HTMLElement> => { const el = mount(c); for (let i = 0; i < 5; i++) { await nextTick(); await Promise.resolve(); } return el; };

describe("plates read on request never rewrite an open saved quote", () => {
  const open = async () => {
    load("ok");
    const [first] = S.store.plates;
    S.store.draft = { ...S.store.draft, plates: Object.fromEntries(S.store.plates.map((p) => [p.index, { include: p.index !== first!.index, copies: 2 }])) };
    const q = await saveQuote();
    openQuote(q!.id);
    const before = S.store.draft.plates;
    expect(Object.keys(before).length).toBeGreaterThan(0);
    return { before, other: [{ ...first!, index: 99, source: "file" as const }] };
  };
  test("an import that lands while a saved quote is open waits behind Use it", async () => {
    const { before, other } = await open();
    S.applyImported(other);
    expect(S.store.draft.plates).toEqual(before);
    expect(S.store.pendingPlates).toEqual(other);
  });
  test("the open quote's banner names the imported file that waits", async () => {
    const { other } = await open();
    S.applyImported([{ ...other[0]!, fileName: "cube.gcode.3mf" }]);
    const el = await show(PlateNotices);
    expect(el.querySelector("[data-quote-banner]")?.textContent).toContain("Plates from cube.gcode.3mf are ready.");
  });
  test("Refresh while a saved quote is open keeps its plate controls", async () => {
    const { before, other } = await open();
    reply = (cmd) => (cmd === "get_state" ? { plates: other } : {});
    await refresh();
    expect(S.store.draft.plates).toEqual(before);
    expect(S.store.pendingPlates).toEqual(other);
  });
  test("with no saved quote open, an import still replaces the plates", () => {
    load("ok");
    const other = [{ ...S.store.plates[0]!, index: 99, source: "file" as const }];
    S.applyImported(other);
    expect(S.store.plates).toEqual(other);
    expect(S.store.pendingPlates).toBeNull();
  });
});
