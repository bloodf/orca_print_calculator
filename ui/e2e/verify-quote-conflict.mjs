// Run the production page with the same offline mock and Chrome launcher as verify-artifact.mjs.
// node ui/e2e/verify-quote-conflict.mjs ui/dist/index.html dist/audit-hostmock/hostmock.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { column } from "../src/i18n/messages.ts";
import { de } from "../src/i18n/de.ts";
import { es } from "../src/i18n/es.ts";
import { it } from "../src/i18n/it.ts";
import { pl } from "../src/i18n/pl.ts";
import { ru } from "../src/i18n/ru.ts";
import { zhCN } from "../src/i18n/zh-CN.ts";
import { delay, launch, problemsSince, waitFor } from "./cdp.mjs";

const [, , html, mock] = process.argv;
const host = await readFile(mock, "utf8");
const labels = { en: column(0), "pt-BR": column(1), de, es, pl, ru, "zh-CN": zhCN, it };
const controls = {
  save: "#qa-save", inline: ".qa .actions #qa-save + button",
  reload: '[role="alert"] .oui-toast-action', close: '[role="alert"] .oui-toast-close',
};

// Another window revises the first quote. Reject our edit and fail only the automatic re-read.
function install(lang) {
  window.__opcInstall("noSpoolman");
  const post = window.orca.postMessage.bind(window.orca), deliver = window.__orcaDispatch;
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const log = window.conflictTest = { reads: 0, writes: [], rows: [] };
  window.__orcaDispatch = (res) => {
    if (res.data?.host) {
      res.data.settings.language = lang;
      res.data.quotes = copy(log.rows);
    }
    deliver(res);
  };
  window.orca.postMessage = (m) => {
    if (m.type !== "cmd") return post(m);
    const reply = (data) => setTimeout(() => deliver({ type: "res", id: m.id, ...data }), 50);
    if (m.cmd === "get_state" && ++log.reads === 2) return reply({ ok: false, error: "host_error" });
    if (m.cmd !== "save_quotes") return post(m);
    log.writes.push(copy(m.args));
    if (log.writes.length === 2) {
      log.rows[0].title = "Remote";
      return reply({ ok: false, error: "conflict" });
    }
    log.rows = copy(m.args.quotes);
    reply({ ok: true, data: { quotes: copy(log.rows) } });
  };
}

// A button under a fixed card is still focusable. Check the centre and the four inside edges.
function inspect(selector) {
  const el = document.querySelector(selector), r = el.getBoundingClientRect(), css = getComputedStyle(el);
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const exposed = [[x, y], [r.left + 1, y], [r.right - 1, y], [x, r.top + 1], [x, r.bottom - 1]]
    .every(([a, b]) => el.contains(document.elementFromPoint(a, b)));
  const ring = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
  return {
    x, y, exposed: exposed && !el.disabled, label: (el.getAttribute("aria-label") || el.innerText).trim(),
    focus: el.matches(":focus-visible") && css.outlineStyle !== "none" && parseFloat(css.outlineWidth) > 0
      && r.left >= ring && r.top >= ring && r.right <= innerWidth - ring && r.bottom <= innerHeight - ring,
  };
}

async function check(page, lang, width, height, scale, exit) {
  const { call, evaluate, events } = page, t = labels[lang];
  const read = (sel) => evaluate(`(${inspect})(${JSON.stringify(sel)})`);
  const key = async (code, n, shift = false) => {
    const text = code === "Enter" ? "\r" : code === "Space" ? " " : "";
    const params = { code, key: code === "Space" ? " " : code, windowsVirtualKeyCode: n, modifiers: shift ? 8 : 0 };
    await call("Input.dispatchKeyEvent", { ...params, type: text ? "keyDown" : "rawKeyDown", text });
    await call("Input.dispatchKeyEvent", { ...params, type: "keyUp" });
  };
  const click = async (sel) => {
    const { x, y, exposed } = await read(sel);
    assert(exposed, sel);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await call("Input.dispatchMouseEvent", { type, button: "left", x, y, clickCount: 1 });
    }
  };
  await call("Log.enable");
  await call("Network.enable");
  await call("Network.setBlockedURLs", { urls: ["http://*", "https://*", "ws://*", "wss://*"] });
  await page.size(width, height, scale);
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page.init(`${host}\n;(${install})(${JSON.stringify(lang)});`);
  await page.goto(pathToFileURL(html).href);
  await waitFor(call, 'document.querySelector("#qa-title")');
  await evaluate("document.fonts.ready.then(() => true)");
  const submit = async (title) => {
    await evaluate('document.querySelector("#qa-title").select()');
    await call("Input.insertText", { text: title });
    for (let i = 0; i < 8 && !await evaluate('document.activeElement.id === "qa-save"'); i++) await key("Tab", 9);
    assert.equal(await evaluate("document.activeElement.id"), "qa-save");
    await key("Enter", 13);
  };
  await submit("Original");
  const dismiss = '[role="status"] .oui-toast-close';
  await waitFor(call, `document.querySelector('${dismiss}')`);
  await click(dismiss);
  await waitFor(call, `!document.querySelector('${dismiss}')`);
  await submit("Draft");
  await waitFor(call, 'document.querySelector(".oui-toast[role=alert]") && !document.querySelector("#qa-save").disabled');
  await delay(100);

  const expected = { save: t["quote.saveAsNew"], inline: t["quote.reload"], reload: t["quote.reload"], close: t["common.close"] };
  const draft = () => evaluate('document.querySelector("#qa-title").value');
  const before = () => evaluate("[conflictTest.reads, conflictTest.writes.length]");
  const text = await evaluate('document.querySelector(".oui-toast[role=alert]").innerText');
  assert(text.includes(t["quote.conflict"]) && text.includes(t["quote.reloadFailed"]));
  assert.equal(await draft(), "Draft");
  for (const [name, sel] of Object.entries(controls)) {
    const result = await read(sel);
    assert.equal(result.label, expected[name]);
    assert(result.exposed, `${lang} ${width}px: ${name} is obscured`);
  }
  const focused = async (name) => {
    const result = await read(controls[name]);
    assert(result.focus && result.exposed, `${lang} ${width}px: no visible focus on ${name}`);
  };
  await focused("save");
  if (exit === "close" && width === 320) {
    await page.size(width, 225, scale);
    await delay(100);
    await focused("save");
  }
  for (const name of ["inline", "reload", "close"]) {
    await key("Tab", 9);
    await focused(name);
  }
  if (exit === "save") {
    for (const name of ["reload", "inline", "save"]) {
      await key("Tab", 9, true);
      await focused(name);
    }
    if (width === 320) {
      for (const [w, h] of [[320, 284], [568, 320], [width, height]]) {
        await page.size(w, h, scale);
        await delay(100);
        await focused("save");
      }
    }
  }
  assert.deepEqual(await before(), [2, 2]);
  if (exit === "save") await key("Enter", 13);
  else if (exit === "close") await key("Space", 32);
  else await click(controls[exit]);
  await waitFor(call, '!document.querySelector(".oui-toast[role=alert]")');
  if (exit === "save") {
    await waitFor(call, 'document.querySelector(".qa .saved")');
    const { writes, rows } = await evaluate("conflictTest");
    assert.deepEqual(await before(), [3, 3]);
    assert.equal(rows.length, 2);
    assert.deepEqual(writes[2].base, [{ ...writes[0].quotes[0], title: "Remote" }]);
    assert.deepEqual(rows.find((r) => r.title === "Remote"), writes[2].base[0]);
    assert.notEqual(rows.find((r) => r.title === "Draft").id, writes[2].base[0].id);
  } else if (exit === "close") {
    await focused("inline");
    assert.deepEqual(await before(), [2, 2]);
  } else {
    await waitFor(call, 'document.activeElement.matches("[data-view-title]") && document.querySelector("#oui-tab-quotes[aria-selected=true]")');
    assert.deepEqual(await before(), [3, 2]);
    await click("#oui-tab-calc");
    await waitFor(call, 'document.querySelector("#qa-title")');
  }
  assert.equal(await draft(), "Draft");
  assert.deepEqual(problemsSince(events, 0), [{ kind: "console.error", text: "get_state host_error" }]);
  assert(!events.some((e) => e.method === "Network.requestWillBeSent" && /^https?:|^wss?:/.test(e.params.request.url)));
  console.log(lang, width, height, scale, exit, "OK");
}

const browser = await launch({ args: ["--hide-scrollbars"] });
try {
  for (const lang of Object.keys(labels)) {
    const screens = [[320, 568, 1]];
    if (lang === "pt-BR" || lang === "ru") screens.push([640, 450, 2], [1440, 900, 1]);
    for (const size of screens) for (const exit of Object.keys(controls)) {
      const page = await browser.newPage();
      try { await check(page, lang, ...size, exit); } finally { await page.close(); }
    }
  }
} finally { await browser.close(); }
