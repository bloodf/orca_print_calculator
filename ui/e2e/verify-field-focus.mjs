// WORKERS=1 node ui/e2e/verify-field-focus.mjs ui/dist/index.html dist/audit-hostmock/hostmock.js [--native-scrollbars] [--resize-only]
// Exercise the production page. Never move focus or scroll a target into view from the test.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { launch, problemsSince, waitFor } from "./cdp.mjs";

const [, , html, mock] = process.argv;
const host = await readFile(mock, "utf8");
const failures = [];

function install(lang) {
  window.__opcInstall("noSpoolman");
  const dispatch = window.__orcaDispatch, post = window.orca.postMessage.bind(window.orca);
  window.__orcaDispatch = (result) => {
    if (result.data?.host) {
      result.data.settings.language = lang;
      result.data.quotes = [];
    }
    dispatch(result);
  };
  window.writes = [];
  window.orca.postMessage = (msg) => {
    if (msg.cmd === "save_quotes") window.writes.push(msg.args.quotes.map(({ id, title, customer, note }) => ({ id, title, customer, note })));
    post(msg);
  };
}

// A focused control can still be behind either sticky bar. Check both edges and the outline.
function inspect(selector) {
  const el = document.querySelector(selector), rect = el.getBoundingClientRect(), css = getComputedStyle(el);
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const ring = Math.max(0, parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset));
  const above = el.matches(".skip-link") ? 0 : Math.max(0, document.querySelector(".app-header").getBoundingClientRect().bottom);
  const below = document.querySelector("[data-price-bar]:not([hidden])")?.getBoundingClientRect().top ?? innerHeight;
  const hit = (u, v) => el.contains(document.elementFromPoint(u, v));
  const view = document.documentElement;
  const inside = rect.top - ring >= above && rect.bottom + ring <= below && rect.left >= ring && rect.right + ring <= view.clientWidth;
  const edges = hit(x, rect.top + 1) && hit(x, rect.bottom - 1) && hit(rect.left + 1, y) && hit(rect.right - 1, y);
  const focused = el.matches(":focus-visible:enabled") && css.outlineStyle !== "none" && parseFloat(css.outlineWidth) > 0;
  return { x, y, hit: hit(x, y), inside, visible: focused && inside && edges && hit(x, y), overflow: view.scrollWidth - view.clientWidth };
}

async function check(page, lang, [flow, width, height, dpr, endWidth = width, endHeight = 225]) {
  const { call, evaluate, events } = page;
  const id = [flow, lang, width + "x" + height].join(" ");
  const expect = (ok, what) => { if (!ok) failures.push(id + " " + what); };
  const key = async (code, modifiers = 0) => {
    const [n, text] = { Tab: [9], Enter: [13, "\r"], Space: [32, " "], KeyA: [65] }[code];
    const value = code === "Space" ? " " : code === "KeyA" ? "a" : code;
    const params = { code, key: value, modifiers, windowsVirtualKeyCode: n };
    // CDP does not apply the platform's Select All shortcut consistently in textareas.
    const commands = code === "KeyA" ? ["selectAll"] : undefined;
    await call("Input.dispatchKeyEvent", { ...params, type: text ? "keyDown" : "rawKeyDown", text, commands });
    await call("Input.dispatchKeyEvent", { ...params, type: "keyUp" });
  };
  const active = (selector) => `document.activeElement.matches(${JSON.stringify(selector)})`;
  const tabTo = async (selector, reverse = false) => {
    for (let n = 0; n < 160; n++) {
      if (await evaluate(active(selector))) return;
      await key("Tab", reverse ? 8 : 0);
    }
    assert.fail(id + " Tab did not reach " + selector);
  };
  const measure = (selector) => evaluate(`(${inspect})(${JSON.stringify(selector)})`);
  const visible = async (selector, step) => {
    assert(await evaluate(active(selector)), id + " focus lost at " + step);
    const r = await measure(selector);
    expect(r.visible && !r.overflow, step + " clipped or covered");
    if (flow === "fields" && (selector === "#qa-title" || selector === "#qa-customer")) {
      const label = await measure(`label[for="${selector.slice(1)}"]`);
      expect(label.inside, step + " label covered");
    }
  };
  const type = async (text) => {
    await key("KeyA", process.platform === "darwin" ? 4 : 2);
    assert(await evaluate("document.activeElement.selectionStart === 0 && document.activeElement.selectionEnd === document.activeElement.value.length"), id + " select all");
    await call("Input.insertText", { text });
    assert.equal(await evaluate("document.activeElement.value"), text);
  };
  await call("Log.enable");
  await call("Network.enable");
  await call("Network.setBlockedURLs", { urls: ["http://*", "https://*", "ws://*", "wss://*"] });
  await page.size(width, height, dpr);
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page.init(`${host}\n;(${install})(${JSON.stringify(lang)});`);
  await page.goto(pathToFileURL(html).href);
  await waitFor(call, `document.documentElement.lang === "${lang}" && document.querySelector("#qa-save")`);
  await evaluate("document.fonts.ready.then(() => true)");
  assert.deepEqual(await evaluate("[innerWidth, innerHeight, devicePixelRatio]"), [width, height, dpr]);
  const wheelToTop = async () => {
    // An unfinished wheel gesture can undo the next click even after scrollY first reaches zero.
    const distance = await evaluate("document.addEventListener('scrollend', () => window.wheelEnded = true, { once: true }); scrollY");
    assert(distance > 0, id + " no room to scroll up");
    await call("Input.dispatchMouseEvent", { type: "mouseWheel", x: 8, y: height / 2, deltaX: 0, deltaY: -distance });
    await waitFor(call, "window.wheelEnded && scrollY === 0");
  };
  const price = () => evaluate('document.querySelector("[data-testid=hero-price]").innerText');
  const initial = await price();
  assert(initial);
  if (flow === "price") {
    const arrived = async (via) => {
      await waitFor(call, active("#price") + ' && !document.querySelector("[data-price-bar]:not([hidden])")');
      const hero = await measure("[data-testid=hero-price]");
      expect((await measure("#price-title")).inside, "price heading hidden after " + via);
      expect(hero.hit && hero.inside && !hero.overflow, "price hidden after " + via);
      await key("Tab");
      await visible("#price .cur", "currency after " + via);
    };
    await key("Tab");
    await visible(".skip-link", "skip link");
    await key("Enter");
    await arrived("skip link");
    if (width === 320) {
      await wheelToTop();
      await waitFor(call, 'scrollY === 0 && document.querySelector("[data-price-bar]:not([hidden]) .details")');
      const { x, y, hit } = await measure("[data-price-bar] .details");
      assert(hit, id + " Details covered");
      for (const type of ["mousePressed", "mouseReleased"]) {
        await call("Input.dispatchMouseEvent", { type, button: "left", x, y, clickCount: 1 });
      }
      await arrived("Details");
    }
    assert.deepEqual(await evaluate("window.writes"), []);
  } else {
    const close = "[role=status] .oui-toast-close";
    const saved = `document.querySelector(".qa .saved") && document.querySelector("${close}")`;
    const note = flow === "note";
    await tabTo("#qa-title");
    await type("Initial");
    if (note) {
      await tabTo(".qf .add");
      await key("Space");
      await waitFor(call, active("#qa-note"));
      await type("Existing note");
      await visible("#qa-note", "first note");
    }
    await tabTo("#qa-save");
    await visible("#qa-save", "first save");
    if (flow === "fields") {
      // The price bar can appear a frame after keyboard navigation has scrolled to the bottom.
      await evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
      await visible("#qa-save", "first save after price observer");
    }
    await key("Enter");
    await waitFor(call, saved);
    await tabTo(close);
    await key("Space");
    await waitFor(call, `!document.querySelector("${close}")`);
    await tabTo("#qa-title", true);
    await visible("#qa-title", "edit title");
    await type("Revised");
    await key("Tab");
    await visible("#qa-customer", "edit customer");
    if (flow === "fields") await type("Client");
    if (note) {
      await key("Tab");
      assert.equal(await evaluate("document.activeElement.value"), "Existing note");
      await visible("#qa-note", "return to filled note");
      await type("Revised note");
      await visible("#qa-note", "edited note");
    }
    await tabTo("#qa-save");
    await visible("#qa-save", "save changes");
    if (note) {
      // A wrapped second row must stay reachable when Save has already scrolled into view.
      const actions = ["#qa-save", ".qa .actions > button:nth-of-type(2)", ".qa [data-testid=print]", ".qa [data-testid=csv]"];
      for (const selector of actions.slice(1)) {
        await key("Tab");
        await visible(selector, "action " + selector);
      }
      for (const selector of actions.slice(0, -1).reverse()) {
        await key("Tab", 8);
        await visible(selector, "reverse action " + selector);
      }
    }
    if (flow.startsWith("resize-")) {
      const away = flow === "resize-away";
      if (away) await wheelToTop();
      // The shared app bar measures on the next frame. Catch overflow before its second layout.
      await evaluate(`
        window.resizeOverflow = 0;
        addEventListener("resize", () => {
          const view = document.documentElement;
          window.resizeOverflow = Math.max(window.resizeOverflow, view.scrollWidth - view.clientWidth);
        });
      `);
      const steps = flow === "resize-drag" ? 32 : 1;
      for (let i = 1; i <= steps; i++) {
        const w = Math.round(width + (endWidth - width) * i / steps);
        const h = Math.round(height + (endHeight - height) * i / steps);
        await page.size(w, h, dpr);
        await waitFor(call, `innerWidth === ${w} && innerHeight === ${h}`);
        // Let the resize event run, without waiting for visibility or using Tab to restore it.
        const overflow = await evaluate("new Promise(done => requestAnimationFrame(() => done(window.resizeOverflow)))");
        expect(!overflow, "horizontal overflow in first frame " + i);
        if (away) {
          assert(await evaluate(active("#qa-save") + " && scrollY === 0"), id + " stole scroll");
        } else {
          await visible("#qa-save", "save changes immediately after resize " + i);
        }
        await evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
        if (away) {
          assert(await evaluate(active("#qa-save") + " && scrollY === 0"), id + " stole scroll after price observer");
          assert(!(await measure("#qa-save")).inside, id + " Save followed intentional scroll");
        } else {
          await visible("#qa-save", "save changes after price observer " + i);
        }
      }
      await key("Tab");
      await visible(".qa .actions > button:nth-of-type(2)", "next action");
      await key("Tab", 8);
      await visible("#qa-save", "return to save changes");
    }
    await key("Space");
    await waitFor(call, saved);
    const writes = await evaluate("window.writes");
    assert.deepEqual(writes.map((rows) => rows.map((q) => q.title)), [["Initial"], ["Revised"]]);
    assert(writes[0][0].id && writes[0][0].id === writes[1][0].id);
    if (note) assert.deepEqual(writes.map(([q]) => q.note), ["Existing note", "Revised note"]);
    if (flow === "fields") assert.equal(writes[1][0].customer, "Client");
  }
  assert.equal(await price(), initial);
  assert.deepEqual(problemsSince(events, 0), []);
  assert(!events.some((e) => e.method === "Network.requestWillBeSent" && /^(https?|wss?):/i.test(e.params.request.url)));
  console.log(id, failures.some((line) => line.startsWith(id + " ")) ? "FAIL" : "OK");
}

const cases = [
  ["note", 320, 225, 4], ["note", 320, 284, 2], ["note", 320, 568, 1], ["note", 1440, 900, 1],
  ["fields", 521, 320, 1], ["fields", 568, 320, 1], ["price", 320, 568, 1], ["price", 1440, 900, 1], ["resize-return", 320, 568, 1],
  ["resize-return", 521, 320, 1], ["resize-return", 568, 568, 1],
  ["resize-diagonal", 568, 568, 1, 320], ["resize-diagonal", 521, 320, 1, 320], ["resize-diagonal", 320, 568, 1, 568],
  ["resize-drag", 568, 568, 1, 320], ["resize-drag", 521, 320, 1, 320],
  ["resize-width", 568, 568, 1, 320, 568], ["resize-diagonal", 960, 720, 1, 320],
  ["resize-width", 960, 720, 1, 810, 720], ["resize-width", 932, 568, 1, 931, 568], ["resize-away", 568, 568, 1, 320],
];
const browser = await launch({ args: process.argv.includes("--native-scrollbars") ? [] : ["--hide-scrollbars"] });
try {
  for (const size of cases) {
    if (process.argv.includes("--resize-only") && !size[0].startsWith("resize-")) continue;
    for (const lang of ["pt-BR", "ru", "en"]) {
      const page = await browser.newPage();
      try { await check(page, lang, size); } finally { await page.close(); }
    }
  }
} finally { await browser.close(); }
assert.equal(failures.length, 0, failures.join("\n"));
