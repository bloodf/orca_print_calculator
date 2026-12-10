// Review loop round 5 (2026-12): one test per confirmed finding in the page.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";

type Call = { cmd: string; args: Record<string, unknown>; done: (v: unknown) => void };
let calls: Call[] = [];
let held = false;
vi.mock("../src/bridge", async (orig) => ({
  ...(await orig<typeof import("../src/bridge")>()),
  call: vi.fn((cmd: string, args: Record<string, unknown> = {}) => new Promise((done) => { calls.push({ cmd, args, done }); if (!held) done({}); })),
}));
import PlateNotices from "../src/components/plates/PlateNotices.vue";
import { maxEnergyUnits, energyUnits } from "../src/components/costs/shared";
import { newCustomChannel } from "../src/engine/channels";
import { closeQuote, openQuote, saveQuote } from "../src/state/quotes";
import * as S from "../src/state/store";
import { mount, unmount } from "./costsHarness";
import { en, load } from "./priceKit";

const tick = async (): Promise<void> => { for (let i = 0; i < 5; i++) { await nextTick(); await Promise.resolve(); } };
beforeEach(() => { en(); calls = []; held = false; });
afterEach(() => { unmount(); closeQuote(); });

describe("overlapping settings saves", () => {
  test("a second save waits for the first and sends what the first merged as its base", async () => {
    load("ok");
    held = true;
    const d0 = S.store.settings.defaults;
    S.patchSettings({ defaults: { ...d0, laborMinutes: 20 } });
    const first = S.flushSettings(true);
    await tick();
    S.patchSettings({ defaults: { ...d0, laborMinutes: d0.laborMinutes } }); // reverted before the first save answered
    const second = S.flushSettings(true);
    await tick();
    const saves = () => calls.filter((c) => c.cmd === "save_settings");
    expect(saves()).toHaveLength(1);
    const sent = saves()[0]!.args.settings;
    saves()[0]!.done({ settings: sent });
    await first;
    await tick();
    expect(saves()).toHaveLength(2);
    expect((saves()[1]!.args.base as typeof S.store.settings).defaults.laborMinutes).toBe(20);
    expect((saves()[1]!.args.settings as typeof S.store.settings).defaults.laborMinutes).toBe(d0.laborMinutes);
    saves()[1]!.done({});
    await second;
  });
});

test("channels added in two windows from the same list get different ids", () => {
  const ids = ["direct", "custom-1"];
  const a = newCustomChannel("Etsy", ids), b = newCustomChannel("Shopify", ids);
  expect(a.id).not.toBe(b.id);
  expect(ids).not.toContain(a.id);
});

test("energy price fields take tariffs of thousands per kWh (COP, IDR, VND)", () => {
  expect(energyUnits("3500", 0)!).toBeLessThanOrEqual(maxEnergyUnits(0));
  expect(energyUnits("1500", 2)!).toBeLessThanOrEqual(maxEnergyUnits(2));
  expect(maxEnergyUnits(3)).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
});

test("closing a saved quote keeps naming the imported file that waits", async () => {
  load("ok");
  const q = await saveQuote();
  openQuote(q!.id);
  S.applyImported([{ ...S.store.plates[0]!, index: 99, source: "file" as const, fileName: "cube.gcode.3mf" }]);
  closeQuote();
  const el = mount(PlateNotices);
  await tick();
  const text = [...el.querySelectorAll("[data-origin]")].map((n) => n.textContent).join(" ");
  expect(text).toContain("cube.gcode.3mf");
  expect(text).not.toContain("New slice from OrcaSlicer");
});
