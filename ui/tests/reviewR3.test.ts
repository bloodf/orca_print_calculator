// Review loop round 3 (2026-12): one test per confirmed finding in the page.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";

const calls: { cmd: string; args: Record<string, unknown> }[] = [];
let reply: (cmd: string, args: Record<string, unknown>) => unknown = () => ({});
vi.mock("../src/bridge", async (orig) => ({
  ...(await orig<typeof import("../src/bridge")>()),
  call: vi.fn(async (cmd: string, args: Record<string, unknown>) => { calls.push({ cmd, args }); return reply(cmd, args); }),
}));
import MachineSection from "../src/components/costs/MachineSection.vue";
import SalesSection from "../src/components/costs/SalesSection.vue";
import { useSpoolmanUrl } from "../src/components/settings/useSpoolmanUrl";
import { t } from "../src/i18n";
import { HOST, plates, settings, spooler, spoolman } from "../src/mock/fixtures";
import { newDraft } from "../src/state/defaults";
import { deriveQuote } from "../src/state/derive";
import { closeQuote, openQuote, useCurrentSettings } from "../src/state/quotes";
import { serverOf } from "../src/state/server";
import * as S from "../src/state/store";
import { savedQuotes } from "../src/mock/fixtures";
import { field, mount, openAll, seed, unmount } from "./costsHarness";
import { en, load } from "./priceKit";

const flush = async () => { for (let i = 0; i < 5; i++) { await nextTick(); await Promise.resolve(); } };
beforeEach(() => { en(); calls.length = 0; reply = () => ({}); });
afterEach(() => { unmount(); closeQuote(); });

describe("one Spoolman server, however its address is written", () => {
  test("the /api/v1 the host strips is the same server", () => {
    expect(serverOf("http://spoolman.example:7912/api/v1")).toBe(serverOf("http://spoolman.example:7912"));
    expect(serverOf("http://spoolman.example:7912/API/V1/")).toBe(serverOf("http://spoolman.example:7912/"));
  });
  test("dropping /api/v1 from the address keeps the spool picks", () => {
    load("ok");
    S.store.settings = { ...S.store.settings, spoolman: { ...S.store.settings.spoolman, url: "http://spoolman.example:7912/api/v1" }, slotSpools: { "MyPrinter#1": { filamentId: 3 } } };
    useSpoolmanUrl().use("http://spoolman.example:7912");
    expect(Object.keys(S.store.settings.slotSpools)).toEqual(["MyPrinter#1"]);
  });
});

describe("Spooler's preset links", () => {
  const input = (url: string) => {
    const s = { ...settings(), spoolman: { ...settings().spoolman, url } };
    return { settings: s, draft: newDraft(s), plates: plates(), host: HOST, spoolman: spoolman(), spooler: spooler(), currency: "BRL" };
  };
  test("apply on Spooler's own server", () => {
    expect(deriveQuote(input(spooler()!.url!)).slotMatches[0]![0]!.source).toBe("spooler");
  });
  test("never price a slot from another server's records", () => {
    expect(deriveQuote(input("http://other.example:7912")).slotMatches[0]![0]!.source).not.toBe("spooler");
  });
  test("nor when Spooler names no Spoolman server", () => {
    expect(deriveQuote({ ...input(spooler()!.url!), spooler: { ...spooler()!, url: null } }).slotMatches[0]![0]!.source).not.toBe("spooler");
  });
});

test("a save that merges in another window's new Spoolman address reads that server now", async () => {
  load("ok");
  S.store.settings = { ...S.store.settings, spoolman: { ...S.store.settings.spoolman, url: "http://a.example:7912", refreshS: 0 } };
  reply = (cmd, args) => (cmd === "save_settings"
    ? { settings: { ...(args.settings as object), spoolman: { ...S.store.settings.spoolman, url: "http://b.example:7912" } } }
    : { currency: "EUR", filaments: [], spools: [] });
  await S.flushSettings(true);
  await flush();
  expect(S.store.settings.spoolman.url).toBe("http://b.example:7912");
  expect(calls.filter((c) => c.cmd === "spoolman_fetch").map((c) => c.args.url)).toEqual(["http://b.example:7912"]);
  expect(S.store.spoolman.data.currency).toBe("EUR");
});

describe("an open quote in another currency than today's", () => {
  const openForeign = () => { load("ok"); S.store.quotes = savedQuotes(); openQuote(S.store.quotes[0]!.id); };
  test("Use current settings refuses (today's amounts are in another currency)", () => {
    openForeign();
    S.patchDraft({ currency: "JPY" });
    useCurrentSettings();
    expect(S.store.draft.frozenInput).not.toBeNull();
  });
  test("after Use current settings, a later currency change locks today's printer price and channel fixed fee", async () => {
    seed({ settings: openAll() });
    S.store.quotes = savedQuotes();
    openQuote(S.store.quotes[0]!.id);
    S.patchDraft({ currency: S.liveCurrency.value });
    useCurrentSettings();
    expect(S.store.draft.frozenInput).toBeNull();
    S.patchDraft({ currency: "JPY" });
    await flush();
    expect(field(mount(MachineSection), t("field.printerPrice")).readOnly).toBe(true);
    expect(field(mount(SalesSection), t("field.fixedFee")).readOnly).toBe(true);
  });
});
