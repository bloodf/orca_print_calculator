// node ui/e2e/verify-extra-pointer.mjs ui/dist/index.html dist/audit-hostmock/hostmock.js [width] [light|dark]
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { column } from "../src/i18n/messages.ts";
import { delay, launch, problemsSince, waitFor } from "./cdp.mjs";

const [, , html, mock, width = "640", theme = "light"] = process.argv;
const host = await readFile(mock, "utf8");
assert(["light", "dark"].includes(theme));

async function prepare({ call, init, goto, size, evaluate }, lang) {
  await call("Log.enable");
  await call("Network.enable");
  await call("Network.setBlockedURLs", { urls: ["http://*", "https://*", "ws://*", "wss://*"] });
  await size(Number(width), 450, 2);
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await init(`new MutationObserver((_, obs) => {
    if (document.documentElement) {
      document.documentElement.setAttribute("data-orca-theme", "${theme}");
      obs.disconnect();
    }
  }).observe(document, { childList: true });
  ${host}
  window.__opcInstall("ok");`);
  await goto(pathToFileURL(html).href);
  await waitFor(call, "document.querySelector('[data-price-panel]')");
  await delay(400);
  const step = async (expr, ms) => { await evaluate(expr); await delay(ms); };
  if (lang === "pt-BR") {
    await step("document.getElementById('oui-tab-settings').click()", 400);
    await step(`[...document.querySelectorAll("label")].find(l => l.textContent.trim() === "Language").closest(".sf").querySelector(".oui-select").click()`, 300);
    await step(`[...document.querySelectorAll("[role=option]")].find(o => o.textContent.includes("Português")).click()`, 400);
    await step("document.getElementById('oui-tab-calc').click()", 500);
  }
  assert.deepEqual(await evaluate("[innerWidth,innerHeight,devicePixelRatio,document.documentElement.lang,document.documentElement.classList.contains('orca-dark')]"),
    [Number(width), 450, 2, lang, theme === "dark"]);
  await step("document.querySelector('#price .oui-select').click()", 300);
  await step("Array.from(document.querySelectorAll('[role=option]')).at(-1).click()", 400);
  await step("document.getElementById('qa-save').click()", 900);
  await step("document.querySelector('[data-section=extras] .sec-btn[aria-expanded=false]')?.click()", 400);
  await step("document.querySelector('[data-section=extras] button[aria-haspopup=menu]').click()", 400);
  await step("Array.from(document.querySelectorAll('#extras-menu [role=menuitem] .mi')).at(-1).click()", 500);
}

function observe() {
  const row = document.querySelector("[data-section=extras] .xrow");
  const field = row.querySelector("[data-extra-name]"), select = row.querySelector(".oui-select");
  const combo = select.querySelector("[role=combobox]"), toast = document.querySelector(".oui-toast[role=status]");
  const target = el => select.contains(el) ? "select" : toast.contains(el) ? "toast" : el?.localName;
  const events = [];
  for (const type of ["pointerdown", "pointerup", "click"]) {
    document.addEventListener(type, e => events.push([type, target(e.target), e.isTrusted]), true);
  }
  window.readExtra = () => {
    const r = select.getBoundingClientRect(), s = toast.getBoundingClientRect();
    const icon = select.querySelector(".oui-select-dropdown svg").getBoundingClientRect();
    const error = row.querySelector("[role=alert]");
    return {
      box: [r.x, r.y, r.width, r.height], arrow: [icon.x + icon.width / 2, icon.y + icon.height / 2],
      // Just inside the lower edge, under the original save notice at 640px.
      edge: [r.right - 35, r.bottom - 2],
      overlap: r.left < s.right && r.right > s.left && r.bottom > s.top && r.top < s.bottom,
      notice: toast.isConnected && toast.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && toast.textContent.trim(),
      blank: field === document.activeElement && !field.value, label: field.labels[0].textContent.trim(),
      invalid: field.getAttribute("aria-invalid"),
      error: error?.innerText, linked: !!error && document.getElementById(field.getAttribute("aria-describedby")) === error,
      open: combo.getAttribute("aria-expanded") === "true", focused: combo === document.activeElement,
      value: combo.textContent.trim(), events,
    };
  };
}

async function check(page, lang, mode, trace) {
  const { call, evaluate, events } = page, t = column(lang === "en" ? 0 : 1);
  await prepare(page, lang);
  await evaluate(`(${observe})()`);
  const read = () => evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(readExtra()))))");
  const key = async (code, n) => {
    const params = { code, key: code === "Space" ? " " : code, windowsVirtualKeyCode: n };
    for (const type of ["rawKeyDown", "keyUp"]) await call("Input.dispatchKeyEvent", { ...params, type });
  };
  const mouse = (type, [x, y]) => call("Input.dispatchMouseEvent", {
    type, x, y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1,
  });
  const before = await read();
  trace.before = before;
  assert(before.blank && !before.error && !before.open && before.invalid !== "true");
  assert.equal(before.value, t["extra.per.piece"]);
  assert.equal(before.notice, t["quote.saved"].replace("{no}", lang === "en" ? "#0043" : "nº 0043"));
  if (mode === "keyboard") {
    for (let i = 0; i < 3; i++) await key("Tab", 9);
    trace.held = await read();
    assert(trace.held.focused);
    await key("Space", 32);
  } else {
    // A new page per target. Do not retarget the release after the blank input blurs.
    const point = before[mode];
    await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: point[0], y: point[1] });
    await mouse("mousePressed", point);
    trace.held = await read();
    await mouse("mouseReleased", point);
  }
  const opened = await read();
  trace.opened = opened;
  for (const state of [trace.held, opened]) assert.equal(state.notice, before.notice);
  if (mode !== "keyboard") {
    assert.deepEqual(trace.held.events, [["pointerdown", "select", true]], "first press intercepted");
    assert.deepEqual(trace.held.box, before.box, "Applies to moved during the press");
    assert.deepEqual(opened.box, before.box, "Applies to moved on release");
    assert.deepEqual(opened.events, ["pointerdown", "pointerup", "click"].map(type => [type, "select", true]), "missed first click");
    assert([before, trace.held, opened].every(s => !s.overlap), "saved notice covers the control");
    assert(opened.linked, "missing error description");
  }
  assert(opened.open, "first activation did not open the list");
  assert.equal(opened.label, t["field.extraName"]);
  assert.equal(opened.invalid, "true");
  assert.equal(opened.error, t["field.extraNameRequired"]);
  if (mode === "keyboard") {
    await key("ArrowDown", 40);
    await key("Enter", 13);
  } else {
    const option = await evaluate(`(() => {
      const r = document.querySelectorAll("[role=option]")[1].getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, option);
  }
  const chosen = await read();
  trace.chosen = chosen;
  assert.equal(chosen.value, t["extra.per.plate"]);
  assert(!chosen.open && chosen.focused);
  assert.equal(chosen.notice, before.notice);
  assert.deepEqual(problemsSince(events, 0), []);
  assert(!events.some(e => e.method === "Network.requestWillBeSent" && /^(https?|wss?):/.test(e.params.request.url)));
}

const browser = await launch({ args: ["--hide-scrollbars"] });
try {
  for (const lang of ["en", "pt-BR"]) for (const mode of ["arrow", "edge", "keyboard"]) {
    const page = await browser.newPage(), trace = { lang, mode, width: Number(width), theme };
    try { await check(page, lang, mode, trace); }
    catch (e) { trace.failure = e.message; process.exitCode = 1; }
    finally { console.log(JSON.stringify(trace)); await page.close(); }
  }
} finally { await browser.close(); }
