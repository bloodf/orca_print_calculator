// Normal form, successful writes only. Run against the production page with the local host mock.
// node ui/e2e/verify-quote-save.mjs ui/dist/index.html dist/audit-hostmock/hostmock.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import catalog from "../src/i18n/catalog.ts";
import { launch, problemsSince, waitFor } from "./cdp.mjs";

const [, , html, mock] = process.argv;
const host = await readFile(mock, "utf8");

function install(lang) {
  window.__opcInstall("noSpoolman");
  const deliver = window.__orcaDispatch, post = window.orca.postMessage.bind(window.orca);
  window.__orcaDispatch = (res) => {
    if (res.data?.host) {
      res.data.settings.language = lang;
      res.data.quotes = [];
    }
    deliver(res);
  };
  window.quoteWrites = [];
  window.orca.postMessage = (msg) => {
    if (msg.cmd === "save_quotes") window.quoteWrites.push(msg.args.quotes.map(({ id, title }) => ({ id, title })));
    post(msg);
  };
}

// Observe the position chosen by Tab. Scrolling the target into view here would mask the bug.
function inspect() {
  const el = document.querySelector("#qa-save"), r = el.getBoundingClientRect(), css = getComputedStyle(el);
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const ring = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
  const top = document.querySelector(".oui-appbar").getBoundingClientRect().bottom;
  const bottom = document.querySelector("[data-price-bar]:not([hidden])")?.getBoundingClientRect().top ?? innerHeight;
  const visible = el.matches(":focus-visible:enabled") && css.outlineStyle !== "none" && parseFloat(css.outlineWidth) > 0
    && r.top - ring >= Math.max(0, top) && r.bottom + ring <= bottom && r.left >= ring && r.right + ring <= innerWidth;
  const exposed = [r.top + 1, y, r.bottom - 1].every((v) => el.contains(document.elementFromPoint(x, v)))
    && [r.left + 1, r.right - 1].every((u) => el.contains(document.elementFromPoint(u, y)));
  return { x, y, visible, exposed, label: el.innerText.trim() };
}

async function check(page, [lang, labels], width, height, scale) {
  const { call, evaluate, events } = page;
  const key = async (code, shift = false) => {
    const [n, text] = { Tab: [9], Enter: [13, "\r"], Space: [32, " "] }[code];
    const params = { key: code === "Space" ? " " : code, code, windowsVirtualKeyCode: n, modifiers: shift ? 8 : 0 };
    await call("Input.dispatchKeyEvent", { ...params, type: text ? "keyDown" : "rawKeyDown", text });
    await call("Input.dispatchKeyEvent", { ...params, type: "keyUp" });
  };
  const tabTo = async (selector, reverse = false) => {
    for (let n = 0; n < 160; n++) {
      if (await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`)) return;
      await key("Tab", reverse);
    }
    assert.fail(`Tab did not reach ${selector}`);
  };
  await call("Log.enable");
  await call("Network.enable");
  await call("Network.setBlockedURLs", { urls: ["http://*", "https://*", "ws://*", "wss://*"] });
  await page.size(width, height, scale);
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page.init(`${host}\n;(${install})(${JSON.stringify(lang)});`);
  await page.goto(pathToFileURL(html).href);
  await waitFor(call, `document.documentElement.lang === "${lang}" && document.querySelector("#qa-title")`);
  await evaluate("document.fonts.ready.then(() => true)");
  assert.deepEqual(await evaluate("[innerWidth, innerHeight, devicePixelRatio]"), [width, height, scale]);
  const price = () => evaluate('document.querySelector("[data-testid=hero-price]").innerText');
  const initial = await price();
  assert(initial);
  const edit = async (title, again) => {
    await tabTo("#qa-title", again);
    await evaluate("document.activeElement.select()");
    await call("Input.insertText", { text: title });
    await tabTo("#qa-save");
    const button = await evaluate(`(${inspect})()`);
    assert.equal(button.label, labels[catalog.keys.indexOf(again ? "quote.saveChanges" : "quote.save")]);
    return button;
  };
  // Enter can still submit a covered button. Check both positions once the edit exists.
  const close = '[role="status"] .oui-toast-close';
  const saved = `document.querySelector('.qa .saved') && document.querySelector('${close}')`;
  const first = await edit("Original", false);
  await key("Enter");
  await waitFor(call, saved);
  await tabTo(close);
  await key("Space");
  await waitFor(call, `!document.querySelector('${close}')`);
  const change = await edit("Updated", true);
  for (const button of [change, first]) {
    assert(button.visible && button.exposed, `${lang} ${width}x${height} ${button.label} obscured`);
  }
  const { x, y } = change;
  for (const type of ["mousePressed", "mouseReleased"]) {
    await call("Input.dispatchMouseEvent", { type, button: "left", x, y, clickCount: 1 });
  }
  await waitFor(call, saved);
  const writes = await evaluate("window.quoteWrites");
  assert.deepEqual(writes.map((rows) => rows.map((q) => q.title)), [["Original"], ["Updated"]]);
  assert(writes[0][0].id);
  assert.equal(writes[1][0].id, writes[0][0].id);
  assert.equal(await price(), initial);
  assert.deepEqual(problemsSince(events, 0), []);
  assert(!events.some((e) => e.method === "Network.requestWillBeSent" && /^(https?|wss?):/i.test(e.params.request.url)));
  console.log(lang, width, height, "OK");
}

const browser = await launch({ args: ["--hide-scrollbars"] });
try {
  for (const size of [[320, 225, 4], [320, 284, 2], [320, 568, 1], [1440, 900, 1]]) {
    for (const locale of catalog.columns) {
      const page = await browser.newPage();
      try { await check(page, locale, ...size); } finally { await page.close(); }
    }
  }
} finally { await browser.close(); }
