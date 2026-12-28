// The optional part photo on the production page with the local host mock, in English and Brazilian Portuguese: add a manual
// entry, pick a large photo (drawn in the page, never a file from disk), save, check the stored thumbnail and the price, find it in
// Quotes, reopen it in a fresh page beside an older quote without a photo, refuse an SVG, remove the photo and save again.
// node ui/e2e/verify-piece-photo.mjs ui/dist/index.html dist/audit-hostmock/hostmock.js [shots-dir]
// Chrome comes from ui-foundation's shared launcher (--use-mock-keychain --password-store=basic, throw-away profile).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import catalog from "../src/i18n/catalog.ts";
import { launch, problemsSince, waitFor } from "./cdp.mjs";

const [, , html, mock, shots] = process.argv;
const host = await readFile(mock, "utf8");
if (shots) await mkdir(shots, { recursive: true });

function install(lang, quotes) {
  window.__opcInstall("noSpoolman");
  const deliver = window.__orcaDispatch, post = window.orca.postMessage.bind(window.orca);
  window.__orcaDispatch = (res) => {
    if (res.data?.host) {
      res.data.settings.language = lang;
      res.data.settings.currency = "BRL";
      res.data.quotes = quotes;
      res.data.plates = [];
    }
    deliver(res);
  };
  window.quoteWrites = [];
  window.orca.postMessage = (msg) => {
    if (msg.cmd === "save_quotes") window.quoteWrites.push(JSON.parse(JSON.stringify(msg.args.quotes)));
    post(msg);
  };
}

async function open(browser, lang, quotes) {
  const page = await browser.newPage();
  const { call } = page;
  await call("Log.enable");
  await call("Network.enable");
  await call("Network.setBlockedURLs", { urls: ["http://*", "https://*", "ws://*", "wss://*"] });
  await page.size(1280, 900, 1);
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page.init(`${host}\n;(${install})(${JSON.stringify(lang)}, ${JSON.stringify(quotes)});`);
  await page.goto(pathToFileURL(html).href);
  await waitFor(call, `document.documentElement.lang === "${lang}" && document.querySelector("#plates-title")`);
  return page;
}

async function fill(page, selector, text) {
  await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select(); return true; })()`);
  await page.call("Input.insertText", { text });
}
const click = (page, selector) => page.evaluate(`(() => { document.querySelector(${JSON.stringify(selector)}).click(); return true; })()`);
const text = (page, selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText.trim() ?? null`);

/** Hand the hidden picker a file made in the page: a 2400×1600 photo-like PNG, or an SVG. */
const pick = (page, kind) => page.evaluate(`(async () => {
  let file;
  if (${JSON.stringify(kind)} === "svg") file = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "vase.svg", { type: "image/svg+xml" });
  else {
    const c = document.createElement("canvas"); c.width = 2400; c.height = 1600;
    const x = c.getContext("2d");
    for (let i = 0; i < 400; i++) { x.fillStyle = "hsl(" + (i * 37 % 360) + " 70% 50%)"; x.fillRect((i * 53) % 2400, (i * 97) % 1600, 180, 140); }
    const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
    file = new File([blob], "vase.png", { type: "image/png" });
  }
  const dt = new DataTransfer(); dt.items.add(file);
  const input = document.querySelector("[data-testid=quote-photo-file]");
  input.files = dt.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return file.size;
})()`);

async function shot(page, name) {
  if (shots) await writeFile(join(shots, name), await page.screenshot());
}

async function check(browser, [lang, labels]) {
  const L = (k) => labels[catalog.keys.indexOf(k)];
  // 1. A manual entry, priced, then a photo.
  let page = await open(browser, lang, []);
  await click(page, "[data-testid=manual-add]");
  await waitFor(page.call, `document.querySelector("#me-grams")`);
  await fill(page, "[data-testid=manual-name] input", "Vaso");
  await fill(page, "#me-grams", "80");
  await fill(page, "#me-hours", "3");
  await fill(page, "#me-price", "120");
  await click(page, "[data-testid=manual-save]");
  await waitFor(page.call, `!document.querySelector("#me-grams") && document.querySelector("[data-testid=manual-chip]")`);
  await fill(page, "#qa-title", "Vaso espiral");
  const price = await text(page, "[data-testid=hero-price]");
  assert.equal(await text(page, "#qa-photo"), L("quote.photo"));
  assert.equal(await text(page, "[data-testid=quote-photo-pick]"), L("quote.photoAdd"));
  assert.equal(await page.evaluate(`!!document.querySelector("[data-testid=quote-photo-remove]")`), false);
  const bytes = await pick(page, "png");
  assert(bytes > 40_000, `${lang}: the test photo is too small to prove the reduction (${bytes} B)`);
  await waitFor(page.call, `document.querySelector("[data-testid=quote-photo-thumb] img")`);
  assert.equal(await text(page, "[data-testid=quote-photo-pick]"), L("quote.photoReplace"));
  assert.equal(await text(page, "[data-testid=quote-photo-remove]"), L("quote.photoRemove"));
  assert.equal(await text(page, "[data-testid=hero-price]"), price, `${lang}: the photo changed the price`);
  await shot(page, `photo-form-${lang}.png`);

  // 2. Save: a small JPEG, no file name or path, same price.
  await click(page, "#qa-save");
  await waitFor(page.call, "window.quoteWrites.length === 1");
  const [saved] = (await page.evaluate("window.quoteWrites"))[0];
  assert.match(saved.image, /^data:image\/jpeg;base64,\/9j\//);
  assert(saved.image.length <= 40_000, `${lang}: ${saved.image.length} chars`);
  assert(!JSON.stringify(saved).includes("vase.png"), `${lang}: the file name was stored`);
  const dims = await page.evaluate(`new Promise((ok) => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]); i.src = ${JSON.stringify(saved.image)}; })`);
  assert.deepEqual(dims, [160, 107]);
  assert.equal(await text(page, "[data-testid=hero-price]"), price);
  assert.deepEqual(problemsSince(page.events, 0), []);
  await page.close();

  // 3. A fresh page with that quote and an older one without a photo: one thumbnail, alt names the quote.
  const older = { ...saved, id: "q-older", no: 1, title: "Vaso liso" };
  delete older.image;
  page = await open(browser, lang, [older, { ...saved, no: 2 }]);
  await page.evaluate(`(() => { [...document.querySelectorAll("[role=tab]")].find((b) => b.innerText.includes(${JSON.stringify(L("nav.quotes"))})).click(); return true; })()`);
  await waitFor(page.call, `document.querySelectorAll("[data-quote-title]").length === 2`);
  assert.equal(await page.evaluate(`document.querySelectorAll("[data-testid=quote-row-photo] img").length`), 1);
  assert.equal(await page.evaluate(`document.querySelector("[data-testid=quote-row-photo] img").alt`), L("quote.photoOf").replace("{title}", "Vaso espiral"));
  assert.equal(await page.evaluate(`document.querySelector("[data-testid=quote-row-photo] img").naturalWidth`), 160);
  await shot(page, `photo-quotes-${lang}.png`);

  // 4. Reopen: the photo is there, the price is the saved one; an SVG is refused; remove and save.
  await page.evaluate(`(() => { [...document.querySelectorAll("[data-quote-title]")].find((b) => b.innerText.includes("Vaso espiral")).click(); return true; })()`);
  await waitFor(page.call, `document.querySelector("[data-testid=quote-photo-thumb] img")`);
  assert.equal(await text(page, "[data-testid=hero-price]"), price);
  await pick(page, "svg");
  await waitFor(page.call, `document.body.innerText.includes(${JSON.stringify(L("sheet.logoError.type"))})`);
  assert.equal(await page.evaluate(`document.querySelector("[data-testid=quote-photo-thumb] img").getAttribute("src")`), saved.image);
  await click(page, "[data-testid=quote-photo-remove]");
  await waitFor(page.call, `!document.querySelector("[data-testid=quote-photo-thumb] img")`);
  assert(await page.evaluate(`document.body.innerText.includes(${JSON.stringify(L("quote.photoRemoved"))})`));
  await click(page, "#qa-save");
  await waitFor(page.call, "window.quoteWrites.length === 1");
  const rows = (await page.evaluate("window.quoteWrites"))[0];
  const again = rows.find((q) => q.id === saved.id);
  assert.equal(again.no, 2);
  assert.equal("image" in again, false);
  assert.deepEqual(again.summary, saved.summary);
  assert.deepEqual(rows.find((q) => q.id === "q-older"), older);
  assert.deepEqual(problemsSince(page.events, 0), []);
  assert(!page.events.some((e) => e.method === "Network.requestWillBeSent" && /^(https?|wss?):/i.test(e.params.request.url)));
  await page.close();
  console.log(lang, "OK");
}

const browser = await launch({ args: ["--hide-scrollbars"] });
try {
  for (const locale of catalog.columns.filter(([lang]) => lang === "en" || lang === "pt-BR")) await check(browser, locale);
} finally { await browser.close(); }
