// Toasts only count down while the page has focus (foundation 4.2.1); jsdom never has it. Stubbed here, before any test imports
// the toast module (it reads focus once at load), so timed toasts leave as they would for someone looking at the page.
if (typeof document !== "undefined") document.hasFocus = () => true;
// jsdom gaps that the overlays (Select, Menu, Popover) read at mount time. These are browser APIs the real WebView has; nothing
// here changes component behaviour, it only gives jsdom something to observe.
class ResizeObserverStub { observe(): void {} unobserve(): void {} disconnect(): void {} }
if (typeof globalThis.ResizeObserver === "undefined") globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
}
// jsdom has no scrollIntoView; reka-ui's lists call it when they move the highlight.
if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") Element.prototype.scrollIntoView = () => undefined;
// A closed banner is remembered for the session (OuiBanner dismissKey, sessionStorage): every test starts with none closed.
import { beforeEach } from "vitest";
beforeEach(() => { try { sessionStorage.clear(); } catch { /* no storage in this environment */ } });
// The popover family of reka-ui (Popover, Menu, the filtering Select, ColorPicker) loads its content as an async chunk on first use.
// Under fake timers a test cannot wait for that real import, so the first open would never render. Load it once, with real timers.
import { beforeAll } from "vitest";
beforeAll(async () => {
  if (typeof document === "undefined") return; // a test file that runs in the node environment
  const { createApp, h } = await import("vue");
  const { PopoverRoot, PopoverPortal, PopoverContent } = await import("reka-ui");
  const host = document.body.appendChild(document.createElement("div"));
  const app = createApp({ render: () => h(PopoverRoot, { open: true }, () => h(PopoverPortal, null, () => h(PopoverContent, null, () => h("i", { id: "oui-preload" })))) });
  app.mount(host);
  for (let i = 0; i < 100 && !document.getElementById("oui-preload"); i++) await new Promise((r) => setTimeout(r, 20));
  app.unmount();
  host.remove();
});
