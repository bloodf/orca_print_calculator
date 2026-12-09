// Review loop round 1 (2026-12): one test per confirmed finding in the page.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn(async () => ({})) }));
import { call } from "../src/bridge";
import CostDefaults from "../src/components/settings/CostDefaults.vue";
import PlateCard from "../src/components/plates/PlateCard.vue";
import { refresh } from "../src/components/plates/refresh";
import { foreignCurrency, saveSectionDefaults, useDefault } from "../src/components/costs/shared";
import { t } from "../src/i18n";
import { savedQuotes } from "../src/mock/fixtures";
import { isDirty } from "../src/quoteFlow";
import { openQuote } from "../src/state/quotes";
import * as S from "../src/state/store";
import type { PlateSnapshot } from "../src/state/types";
import { clearToasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { en, load, mount, txt } from "./priceKit";

beforeEach(() => { en(); clearToasts(); vi.mocked(call).mockClear(); });
afterEach(() => { S.store.status = "ready"; });

const openSaved = () => { load("ok"); S.store.quotes = savedQuotes(); openQuote(S.store.quotes[0]!.id); };

describe("an open saved quote", () => {
  test("switching to another compared channel is an edit (Save and export follow it)", () => {
    openSaved();
    expect(isDirty()).toBe(false);
    const other = S.store.settings.comparedChannelIds.find((id) => id !== S.store.quotes[0]!.channelId)!;
    S.patchDraft({ channelId: other });
    expect(S.derived.value.selectedChannelId).toBe(other);
    expect(isDirty()).toBe(true);
  });

  test("a changed currency is an edit", () => {
    openSaved();
    S.patchDraft({ currency: "USD" });
    expect(isDirty()).toBe(true);
  });

  test("Settings show and edit today's currency, not the open quote's", async () => {
    openSaved();
    S.patchDraft({ currency: "JPY" });
    expect(S.currency.value).toBe("JPY");
    expect(S.liveDigits.value).toBe(2);
    const m = mount(CostDefaults);
    await nextTick();
    expect(txt(m.root)).not.toMatch(/¥/);
    m.app.unmount(); m.root.remove();
  });

  test("Reset goes back to the quote's own value, and shows only for a real override", () => {
    openSaved();
    const own = S.store.draft.frozenDefaults!.laborMinutes;
    S.patchDefaults({ laborMinutes: own + 10 });
    const labor = useDefault("laborMinutes");
    expect(labor.base.value).toBe(own);
    labor.set(own + 5);
    expect(S.store.draft.overrides.laborMinutes).toBe(own + 5);
    labor.reset();
    expect(labor.value.value).toBe(own);
  });
});

test("a quote in another currency never writes its amounts into today's defaults", () => {
  openSaved();
  S.patchDraft({ currency: "JPY" });
  expect(foreignCurrency.value).toBe(true);
  const before = S.store.settings.defaults.laborPerHourMinor ?? 0;
  useDefault("laborPerHourMinor").set(before + 1234);
  saveSectionDefaults(["laborPerHourMinor"]);
  expect(S.store.settings.defaults.laborPerHourMinor ?? 0).toBe(before);
  S.patchDraft({ currency: null });
  expect(foreignCurrency.value).toBe(false);
});

describe("plate card", () => {
  const snap = (over: Partial<PlateSnapshot>): PlateSnapshot => ({ index: 0, name: null, seconds: 0, slots: [], ...over });
  const card = async (plate: PlateSnapshot) => {
    load("ok");
    const m = mount(PlateCard, { plate, row: null, matches: [], include: true, copies: 1, stale: false, frozen: true });
    await nextTick();
    const text = txt(m.root);
    m.app.unmount(); m.root.remove();
    return text;
  };
  test("a saved plate whose time was not known says so, not 0s", async () => {
    expect(await card(snap({ secondsKnown: false, consumption: "zero" }))).toContain(t("breakdown.unknown.time"));
  });
  test("a plate that used no filament weighs 0 g, not unknown", async () => {
    const text = await card(snap({ seconds: 60, secondsKnown: true, consumption: "zero" }));
    expect(text).not.toContain(t("breakdown.unknown.grams"));
  });
  test("a plate whose usage the file did not report is unknown weight", async () => {
    expect(await card(snap({ seconds: 60, secondsKnown: true, consumption: "missing" }))).toContain(t("breakdown.unknown.grams"));
  });
});

test("Refresh takes Spooler's mapping as the host reads it now", async () => {
  load("ok");
  const fresh = { url: "http://spoolman.example:7912", presetToFilament: { "Any PLA": 9 } };
  vi.mocked(call).mockImplementation(async (cmd: string) => (cmd === "get_state" ? { host: S.store.host, plates: S.store.plates, spooler: fresh, spoolerLooked: ["x"], spoolerState: "running" } : {}) as never);
  await refresh();
  expect(S.store.spooler).toEqual(fresh);
  expect(S.store.spoolerState).toBe("running");
  vi.mocked(call).mockImplementation(async () => ({}) as never);
});

test("plate totals: unreported usage is unknown, a zero plate is 0 g, an unflagged saved 0 s is unknown", async () => {
  const { plateGrams, plateSeconds } = await import("../src/state/completeness");
  expect(plateGrams({ consumption: "missing", slots: [] } as never, [])).toBeNull();
  expect(plateGrams({ consumption: "zero", slots: [] } as never, [])).toBe(0);
  expect(plateGrams({ consumption: "known", slots: [{}] } as never, [])).toBeNull(); // no match for a slot
  expect(plateSeconds({ index: 0, name: null, seconds: 0, slots: [] })).toBeNull();
  expect(plateSeconds({ index: 0, name: null, seconds: 0, secondsKnown: true, slots: [] })).toBe(0);
});
