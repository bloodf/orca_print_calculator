// Quotes keep their numbered place after Save changes, on the production page with the local host mock, in English and
// Brazilian Portuguese: three saved quotes, reopen the oldest, change its title, save, and check Quotes and Export list.
// node ui/e2e/verify-quote-order.mjs ui/dist/index.html dist/audit-hostmock/hostmock.js [shots-dir]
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
  window.exports = [];
  window.orca.postMessage = (msg) => {
    if (msg.cmd === "save_quotes") window.quoteWrites.push(JSON.parse(JSON.stringify(msg.args.quotes)));
    if (msg.cmd === "export_file") window.exports.push(msg.args.text);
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
const tab = (page, label) => page.evaluate(`(() => { [...document.querySelectorAll("[role=tab]")].find((b) => b.innerText.includes(${JSON.stringify(label)})).click(); return true; })()`);
/** Each row as [number, title, date], top to bottom. */
const rows = (page) => page.evaluate(`[...document.querySelectorAll(".quotes tbody tr")].map((tr) => [tr.querySelector("td.no").innerText.trim(), tr.querySelector("[data-quote-title]").innerText.trim(), tr.querySelectorAll("td")[2].innerText.trim()])`);

async function check(browser, [lang, labels]) {
  const L = (k) => labels[catalog.keys.indexOf(k)];
  // 1. One real saved quote from the page, to copy into three numbered quotes made on different days.
  let page = await open(browser, lang, []);
  await click(page, "[data-testid=manual-add]");
  await waitFor(page.call, `document.querySelector("#me-grams")`);
  await fill(page, "[data-testid=manual-name] input", "Vaso");
  await fill(page, "#me-grams", "80");
  await fill(page, "#me-hours", "3");
  await fill(page, "#me-price", "120");
  await click(page, "[data-testid=manual-save]");
  await waitFor(page.call, `!document.querySelector("#me-grams") && document.querySelector("[data-testid=manual-chip]")`);
  await click(page, "#qa-save");
  await waitFor(page.call, "window.quoteWrites.length === 1");
  const [base] = (await page.evaluate("window.quoteWrites"))[0];
  await page.close();
  const day = (d) => `2026-12-${d}T12:00:00.000Z`;
  const quotes = [1, 2, 3].map((no) => ({ ...base, id: `q-${no}`, no, title: `Peça ${no}`, createdAt: day(27 + no), updatedAt: day(27 + no) }));

  // 2. Quotes lists them newest number first.
  page = await open(browser, lang, quotes);
  await tab(page, L("nav.quotes"));
  await waitFor(page.call, `document.querySelectorAll("[data-quote-title]").length === 3`);
  assert.equal(await page.evaluate(`document.querySelectorAll(".quotes thead th")[2].textContent.trim()`), L("quotes.col.date"));
  const before = await rows(page);
  assert.deepEqual(before.map((r) => r[1]), ["Peça 3", "Peça 2", "Peça 1"]);
  if (shots) await writeFile(join(shots, `order-before-${lang}.png`), await page.screenshot());

  // 3. Reopen the oldest, change its title and press Save changes.
  await page.evaluate(`(() => { [...document.querySelectorAll("[data-quote-title]")].find((b) => b.innerText.includes("Peça 1")).click(); return true; })()`);
  await waitFor(page.call, `document.querySelector("#qa-title")?.value === "Peça 1"`);
  await fill(page, "#qa-title", "Peça 1 revisada");
  await waitFor(page.call, `document.querySelector("#qa-save")?.innerText.trim() === ${JSON.stringify(L("quote.saveChanges"))}`);
  await click(page, "#qa-save");
  await waitFor(page.call, "window.quoteWrites.length === 1");
  const written = (await page.evaluate("window.quoteWrites"))[0];
  const edited = written.find((q) => q.id === "q-1");
  assert.equal(edited.no, 1);
  assert.equal(edited.createdAt, quotes[0].createdAt);
  assert.notEqual(edited.updatedAt, quotes[0].updatedAt);
  assert.deepEqual(written.map((q) => q.id), ["q-1", "q-2", "q-3"], `${lang}: storage order changed`);

  // 4. Back in Quotes: same order, the edited row shows its new title and the date of this save.
  await tab(page, L("nav.quotes"));
  await waitFor(page.call, `[...document.querySelectorAll("[data-quote-title]")].some((b) => b.innerText.includes("revisada"))`);
  const after = await rows(page);
  assert.deepEqual(after.map((r) => r[0]), before.map((r) => r[0]), `${lang}: ${JSON.stringify(after)}`);
  assert.deepEqual(after.map((r) => r[1]), ["Peça 3", "Peça 2", "Peça 1 revisada"]);
  assert.deepEqual(after.slice(0, 2), before.slice(0, 2));
  assert.notEqual(after[2][2], before[2][2], `${lang}: the date did not follow the save`);
  if (shots) await writeFile(join(shots, `order-after-${lang}.png`), await page.screenshot());

  // 5. Export list writes the rows in the order shown.
  await page.evaluate(`(() => { [...document.querySelectorAll(".quotes button")].find((b) => b.innerText.trim() === ${JSON.stringify(L("quotes.exportList"))}).click(); return true; })()`);
  await waitFor(page.call, "window.exports.length === 1");
  const csv = (await page.evaluate("window.exports"))[0].replace(/^\uFEFF/, "").split("\r\n").filter(Boolean).slice(1);
  assert.deepEqual(csv.map((l) => l.slice(0, 4)), ["0003", "0002", "0001"]);
  assert.deepEqual(problemsSince(page.events, 0), []);
  assert(!page.events.some((e) => e.method === "Network.requestWillBeSent" && /^(https?|wss?):/i.test(e.params.request.url)));
  await page.close();
  console.log(lang, JSON.stringify({ tab: L("nav.quotes"), save: L("quote.saveChanges"), date: L("quotes.col.date"), exportList: L("quotes.exportList") }), "OK");
}

const browser = await launch({ args: ["--hide-scrollbars"] });
try {
  for (const locale of catalog.columns.filter(([lang]) => lang === "en" || lang === "pt-BR")) await check(browser, locale);
} finally { await browser.close(); }
