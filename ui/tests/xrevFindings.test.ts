// Outside review findings (2026-12), one test each: settings merge base while an edit is in flight, the quote preview
// currency after "Use current slice", a typed price on a pinned unpriced spool, the unreadable-rows count after a save.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import QuotePreview from "../src/components/quotes/QuotePreview.vue";
import { setLocale } from "../src/i18n";
import { HOST, plates, savedQuotes, settings as fxSettings, spoolman, spooler } from "../src/mock/fixtures";
import { deriveQuote, slotSpoolKey, type DeriveInput } from "../src/state/derive";
import { newDraft } from "../src/state/defaults";
import { deleteQuote, useCurrentSlice } from "../src/state/quotes";
import * as S from "../src/state/store";
import { clearToasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { load, mount, txt } from "./priceKit";

const flush = async () => { for (let i = 0; i < 8; i++) { await vi.advanceTimersByTimeAsync(50); await nextTick(); } };
let stop: (() => void) | null = null;
type Ans = (args: Record<string, unknown>) => unknown;
function boot(state: Record<string, unknown>, answers: Record<string, Ans>, delay = 5): void {
  const handlers: ((m: unknown) => void)[] = [];
  window.orca = {
    onMessage: (cb) => { handlers.push(cb); },
    postMessage: (m) => {
      const x = m as { type: string; id: number; cmd: string; args: Record<string, unknown> };
      if (x.type !== "cmd") return;
      const data = x.cmd === "get_state" ? state : (answers[x.cmd]?.(x.args) ?? {});
      setTimeout(() => handlers.forEach((fn) => fn({ type: "res", id: x.id, ok: true, data })), x.cmd === "get_state" ? 5 : delay);
    },
  };
  stop = S.init();
}
const base = () => ({ host: HOST, plates: plates(), settings: fxSettings(), quotes: savedQuotes(), spooler: null, unreadable: [], unloaded: [] });

describe("with a host", () => {
  beforeEach(() => { vi.useFakeTimers(); setLocale("en"); clearToasts(); S.store.status = "loading"; });
  afterEach(() => { stop?.(); stop = null; delete window.orca; vi.useRealTimers(); });

  test("1: an edit during a settings save never turns the other window's change into this page's edit", async () => {
    const sent: Record<string, unknown>[] = [];
    boot(base(), { save_settings: (args) => {
      sent.push(args);
      const s = args.settings as { sheet: object };
      return { settings: { ...s, sheet: { ...s.sheet, shopName: "Shop B" } } }; // another window renamed the shop meanwhile
    } }, 300);
    await flush();
    S.patchSettings({ onboarded: true });
    await vi.advanceTimersByTimeAsync(700);   // the save is sent...
    S.patchSettings({ language: "de" });       // ...and the user edits while it is in flight
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    const second = sent[1]!;
    const shop = (x: unknown) => (x as { sheet: { shopName: string } }).sheet.shopName;
    expect(shop(second.settings)).toBe(shop(second.base)); // unchanged here: the host keeps "Shop B"
  });

  test("6: unreadable rows in the saved list are counted after a save", async () => {
    boot(base(), { save_quotes: (args) => ({ quotes: [...(args.quotes as unknown[]), { id: "broken" }] }) });
    await flush();
    expect(S.store.skippedQuotes).toBe(0);
    const done = deleteQuote(S.store.quotes[0]!.id); await flush(); await done;
    expect(S.store.skippedQuotes).toBe(1);
  });
});

describe("without a host", () => {
  // Review round 2: a quote in another currency is no longer moved to today's by Use current slice (its amounts would be
  // misread), so it keeps pricing in its own currency, never a mix.
  test("4: Use current slice leaves a quote in another currency in its own currency", async () => {
    load("savedQuote");
    expect(S.currency.value).toBe(S.store.quotes[0]!.currency);
    S.store.spoolman = { ...S.store.spoolman, data: { ...S.store.spoolman.data, currency: null } };
    S.store.settings = { ...S.store.settings, currency: "JPY" };
    useCurrentSlice();
    expect(S.currency.value).toBe(S.store.quotes[0]!.currency);
    S.store.preview = true;
    const m = mount(QuotePreview);
    for (let i = 0; i < 5; i++) await nextTick();
    expect(txt(m.root)).toContain("R$");
    expect(txt(m.root)).not.toMatch(/¥|JP¥/);
    m.app.unmount(); m.root.remove();
  });

  test("5: a typed price on a slot pinned to an unpriced spool keeps the pinned spool", () => {
    const s = fxSettings();
    const sm = spoolman();
    const unpriced = { filaments: sm.filaments.map((f) => ({ ...f, price: null })), spools: sm.spools.map((x) => ({ ...x, price: null })) };
    const slot = plates()[0]!.slots[0]!;
    const pin = { [slotSpoolKey(HOST.printerPreset, slot.n)!]: { filamentId: 2, spoolId: 2 } };
    const settings = { ...s, slotSpools: pin, manualPrices: { [slot.preset]: 5000 } };
    const input: DeriveInput = { settings, draft: newDraft(settings), plates: plates(), host: HOST, spoolman: unpriced, spooler: spooler(), currency: "BRL" };
    const v = deriveQuote(input).slotMatches[0]![0]!;
    expect(v.priceSource).toBe("manual");
    expect(v).toMatchObject({ spoolId: 2, spoolPinned: true });
  });
});
