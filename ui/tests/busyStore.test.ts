// Another OrcaSlicer window holds the store lock while this page loads: the files are busy, not unreadable. The page says
// so (never "can't be read"), keeps what it shows, asks again by itself, and saves nothing until the file is read.
// A folder that cannot lock gets words that say what to do.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { h, nextTick, type App } from "vue";
import PlateNotices from "../src/components/plates/PlateNotices.vue";
import { failText } from "../src/hostError";
import { setLocale, t } from "../src/i18n";
import { createOrcaApp as createApp } from "../src/orcaUi";
import { HOST, plates, savedQuotes, settings as fxSettings } from "../src/mock/fixtures";
import { deleteQuote } from "../src/state/quotes";
import * as S from "../src/state/store";
import { clearToasts, toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";

const flush = async () => { for (let i = 0; i < 8; i++) { await vi.advanceTimersByTimeAsync(50); await nextTick(); } };
const READY = () => ({ host: HOST, plates: plates(), settings: fxSettings(), quotes: savedQuotes(), spooler: null, unreadable: [], unloaded: [], busy: [], noLock: [] });
const BUSY = () => ({ ...READY(), quotes: null, unreadable: ["quotes"], unloaded: ["quotes"], busy: ["quotes"] });
let stop: (() => void) | null = null, app: App | null = null, root: HTMLElement | null = null;
function boot(states: unknown[]): string[] {
  const sent: string[] = [];
  const handlers: ((m: unknown) => void)[] = [];
  window.orca = {
    onMessage: (cb) => { handlers.push(cb); },
    postMessage: (m) => {
      const x = m as { type: string; id: number; cmd: string };
      if (x.type !== "cmd") return;
      sent.push(x.cmd);
      const data = x.cmd === "get_state" ? (states.length > 1 ? states.shift() : states[0]) : {};
      setTimeout(() => handlers.forEach((fn) => fn({ type: "res", id: x.id, ok: true, data })), 5);
    },
  };
  stop = S.init();
  return sent;
}
const notices = async (): Promise<HTMLElement> => {
  root = document.createElement("div"); document.body.appendChild(root);
  app = createApp({ render: () => h(PlateNotices) }); app.mount(root); await flush(); return root;
};
beforeEach(() => { vi.useFakeTimers(); setLocale("en"); clearToasts(); S.store.status = "loading"; });
afterEach(() => { app?.unmount(); root?.remove(); app = null; stop?.(); stop = null; delete window.orca; vi.useRealTimers(); });

describe("a store busy in another window", () => {
  test("is said to be in use, never unreadable or waiting for the network", async () => {
    boot([BUSY()]);
    await flush();
    const r = await notices();
    expect(r.querySelector("[data-unreadable]")).toBeNull();
    expect(r.querySelector("[data-not-loaded]")).toBeNull();
    expect(r.querySelector("[data-busy]")?.textContent).toContain(t("host.busy", { files: "quotes" }).slice(0, 20));
  });

  test("is read again by itself, and the page then shows the file", async () => {
    const sent = boot([BUSY(), BUSY(), READY()]);
    await flush();
    expect(S.store.quotes).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    expect(sent.filter((c) => c === "get_state").length).toBeGreaterThanOrEqual(3);
    expect(S.store.quotes.length).toBe(savedQuotes().length);
    expect(S.store.busy).toEqual([]);
  });

  test("a save while still busy is refused with the in-use words and sends nothing", async () => {
    const sent = boot([BUSY()]);
    await flush();
    S.store.quotes = savedQuotes();
    const done = deleteQuote(S.store.quotes[0]!.id);
    await flush();
    await done;
    expect(sent).not.toContain("save_quotes");
    const last = toasts.list[toasts.list.length - 1];
    expect(last?.title).toBe(t("host.busy", { files: "quotes" }));
    expect(last?.title).not.toBe(t("host.unreadable", { files: "quotes" }));
  });
});

describe("polling a busy store", () => {
  test("keeps asking after a get_state that failed", async () => {
    const handlers: ((m: unknown) => void)[] = [];
    const answers: unknown[] = [BUSY(), "fail", READY()];
    let asked = 0;
    window.orca = {
      onMessage: (cb) => { handlers.push(cb); },
      postMessage: (m) => {
        const x = m as { type: string; id: number; cmd: string };
        if (x.type !== "cmd" || x.cmd !== "get_state") return;
        asked += 1;
        const a = answers.length > 1 ? answers.shift() : answers[0];
        const msg = a === "fail" ? { type: "res", id: x.id, ok: false, error: "host_error" } : { type: "res", id: x.id, ok: true, data: a };
        setTimeout(() => handlers.forEach((fn) => fn(msg)), 5);
      },
    };
    stop = S.init();
    await flush();
    await vi.advanceTimersByTimeAsync(3_100); await flush();   // second ask: fails
    await vi.advanceTimersByTimeAsync(3_100); await flush();   // third ask: must still happen
    expect(asked).toBeGreaterThanOrEqual(3);
    expect(S.store.busy).toEqual([]);
    expect(S.store.quotes.length).toBe(savedQuotes().length);
  });
});

test("a folder that cannot lock says what to do", () => {
  const text = failText("Saving failed.", "no_lock");
  expect(text).not.toBe("Saving failed.");
  expect(text).toMatch(/local/i);
});
