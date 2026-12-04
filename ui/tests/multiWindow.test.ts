// Two OrcaSlicer windows share one store. The host merges each save with the other window's changes and answers the
// quotes as saved; the page shows that list (another window's quotes, a renumbered quote). A damaged store the host
// restored from its .bak, or had to start empty, is said, never passed off as a first run.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { setLocale } from "../src/i18n";
import { HOST, plates, savedQuotes, settings as fxSettings } from "../src/mock/fixtures";
import { deleteQuote, duplicateQuote } from "../src/state/quotes";
import { refresh } from "../src/components/plates/refresh";
import * as S from "../src/state/store";
import { clearToasts, toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";

const flush = async () => { for (let i = 0; i < 8; i++) { await vi.advanceTimersByTimeAsync(50); await nextTick(); } };
let stop: (() => void) | null = null;
function boot(state: Record<string, unknown>, saveAnswer: (args: Record<string, unknown>) => unknown = () => ({}), settingsAnswer: (args: Record<string, unknown>) => unknown = () => ({})): void {
  const handlers: ((m: unknown) => void)[] = [];
  window.orca = {
    onMessage: (cb) => { handlers.push(cb); },
    postMessage: (m) => {
      const x = m as { type: string; id: number; cmd: string; args: Record<string, unknown> };
      if (x.type !== "cmd") return;
      const data = x.cmd === "get_state" ? state : x.cmd === "save_quotes" ? saveAnswer(x.args) : x.cmd === "save_settings" ? settingsAnswer(x.args) : {};
      setTimeout(() => handlers.forEach((fn) => fn({ type: "res", id: x.id, ok: true, data })), 5);
    },
  };
  stop = S.init();
}
const base = () => ({ host: HOST, plates: plates(), settings: fxSettings(), quotes: savedQuotes(), spooler: null, unreadable: [], unloaded: [] });
beforeEach(() => { vi.useFakeTimers(); setLocale("en"); clearToasts(); S.store.status = "loading"; });
afterEach(() => { stop?.(); stop = null; delete window.orca; vi.useRealTimers(); });

describe("two windows", () => {
  test("after a save the page shows the quotes as the host saved them", async () => {
    const other = { ...savedQuotes()[0]!, id: "from-other-window", no: 777 };
    boot(base(), (args) => ({ quotes: [...(args.quotes as unknown[]), other] }));
    await flush();
    const first = S.store.quotes[0]!;
    const done = deleteQuote(first.id);
    await flush();
    await done;
    expect(S.store.quotes.some((q) => q.id === first.id)).toBe(false);
    expect(S.store.quotes.find((q) => q.id === "from-other-window")?.no).toBe(777);
  });
});

describe("merge base", () => {
  test("each save sends the file as this page last took it: the loaded list, then the host's answer", async () => {
    const sent: Record<string, unknown>[] = [];
    const answer = [...savedQuotes(), { ...savedQuotes()[0]!, id: "other", no: 900 }];
    boot(base(), (args) => { sent.push(args); return { quotes: answer.filter((q) => (args.quotes as { id: string }[]).some((x) => x.id === q.id) || q.id === "other") }; });
    await flush();
    const loaded = JSON.parse(JSON.stringify(savedQuotes()));
    let done = deleteQuote(S.store.quotes[0]!.id); await flush(); await done;
    expect(sent[0]!.base).toEqual(loaded);
    const after = JSON.parse(JSON.stringify(S.store.quotes));
    done = deleteQuote(S.store.quotes[0]!.id); await flush(); await done;
    expect(sent[1]!.base).toEqual(after);
  });
});

describe("host answers", () => {
  test("a duplicated quote the host renumbered is announced with its new number", async () => {
    boot(base(), (args) => ({ quotes: (args.quotes as { id: string; no: number }[]).map((q, i, all) => (i === all.length - 1 ? { ...q, no: 4242 } : q)) }));
    await flush();
    const done = duplicateQuote(S.store.quotes[0]!.id); await flush(); await done;
    expect(toasts.list.some((x) => x.title.includes("4242"))).toBe(true);
  });

  test("settings saved by another window meanwhile show up after this page saves", async () => {
    boot(base(), undefined, (args) => ({ settings: { ...(args.settings as object), currency: "JPY" } }));
    await flush();
    S.patchSettings({ onboarded: true });
    await vi.advanceTimersByTimeAsync(700);
    await flush();
    expect(S.store.settings.currency).toBe("JPY");
    expect(S.store.settings.onboarded).toBe(true);
  });

  test("a damage notice that arrives with Refresh is shown", async () => {
    boot({ ...base(), restored: ["settings"], reset: [] });
    await flush();
    clearToasts();
    const done = refresh(); await flush(); await done;
    expect(toasts.list.some((x) => /damaged/i.test(x.title))).toBe(true);
  });
});

describe("damaged store", () => {
  test("restored from the last good copy: said once, as a warning", async () => {
    boot({ ...base(), restored: ["quotes"], reset: [] });
    await flush();
    const msg = toasts.list.find((x) => /damaged/i.test(x.title));
    expect(msg?.tone).toBe("warn");
    expect(msg?.title).toMatch(/saved quotes/i);
    expect(msg?.title).toMatch(/last good copy/i);
  });

  test("no copy to restore: said, not shown as a first run", async () => {
    boot({ ...base(), settings: null, quotes: null, reset: ["settings", "quotes"], restored: [] });
    await flush();
    const msg = toasts.list.find((x) => /damaged/i.test(x.title));
    expect(msg?.tone).toBe("warn");
    expect(msg?.title).toMatch(/start empty|defaults/i);
  });
});
