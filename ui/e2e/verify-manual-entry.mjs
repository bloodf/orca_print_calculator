// Manual entry on the production page with the local host mock, in English and Brazilian Portuguese: add from the empty state,
// price, save the quote, load the saved file in a fresh page, reopen it, edit the entry and remove a second one.
// node ui/e2e/verify-manual-entry.mjs ui/dist/index.html dist/audit-hostmock/hostmock.js
// Chrome comes from ui-foundation's shared launcher (--use-mock-keychain --password-store=basic, throw-away profile).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import catalog from "../src/i18n/catalog.ts";
import { launch, problemsSince, waitFor } from "./cdp.mjs";

const [, , html, mock] = process.argv;
const host = await readFile(mock, "utf8");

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

/** Type into a dialog field as a person would: focus, select, insert text. */
async function fill(page, selector, text) {
  await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select(); return true; })()`);
  await page.call("Input.insertText", { text });
}
const click = (page, selector) => page.evaluate(`(() => { document.querySelector(${JSON.stringify(selector)}).click(); return true; })()`);

async function check(browser, [lang, labels]) {
  const L = (k) => labels[catalog.keys.indexOf(k)];
  const comma = lang === "pt-BR";
  // 1. Empty state: add an entry and price it.
  let page = await open(browser, lang, []);
  assert.equal(await page.evaluate(`document.querySelector("[data-testid=manual-add]").innerText.trim()`), L("plates.addManual"));
  await click(page, "[data-testid=manual-add]");
  await waitFor(page.call, `document.querySelector("#me-grams")`);
  assert.equal(await page.evaluate(`document.querySelector(".manual-entry").innerText.includes(${JSON.stringify(L("manual.titleAdd"))})`), true);
  await fill(page, "[data-testid=manual-name] input", "Vase");
  await fill(page, "#me-grams", comma ? "125,5" : "125.5");
  await fill(page, "#me-hours", "2");
  await fill(page, "#me-minutes", "30");
  await fill(page, "#me-price", "120");
  await click(page, "[data-testid=manual-save]");
  await waitFor(page.call, `!document.querySelector("#me-grams") && document.querySelector("[data-testid=manual-chip]")`);
  const card = await page.evaluate(`document.querySelector(".plates article").innerText`);
  assert.match(card, /Vase/);
  assert.match(card, new RegExp(L("manual.chip")));
  const price = await page.evaluate(`document.querySelector("[data-testid=hero-price]").innerText`);
  assert(price && /\d/.test(price), `${lang}: no price`);
  // 2. Save the quote.
  await click(page, "#qa-save");
  await waitFor(page.call, "window.quoteWrites.length === 1");
  const [saved] = (await page.evaluate("window.quoteWrites"))[0];
  assert.equal(saved.plates.length, 1);
  assert.equal(saved.plates[0].manual, true);
  assert.equal(saved.plates[0].slots[0].gramsMg, 125500);
  assert.equal(saved.plates[0].slots[0].pricePerKgMinor, 12000);
  assert.equal(saved.plates[0].seconds, 9000);
  assert.deepEqual(problemsSince(page.events, 0), []);
  await page.close();

  // 3. A fresh page reads the saved file: the quote lists, reopens with the same price, the entry edits and a second one is removed.
  page = await open(browser, lang, [{ ...saved, no: 1 }]);
  await page.evaluate(`(() => { [...document.querySelectorAll("[role=tab]")].find((b) => b.innerText.includes(${JSON.stringify(L("nav.quotes"))})).click(); return true; })()`);
  await waitFor(page.call, `document.querySelector("[data-quote-title]")`);
  await click(page, "[data-quote-title]");
  await waitFor(page.call, `document.querySelector("[data-testid=manual-chip]")`);
  assert.equal(await page.evaluate(`document.querySelector("[data-testid=hero-price]").innerText`), price);
  await click(page, "[data-testid=manual-edit]");
  await waitFor(page.call, `document.querySelector("#me-grams")`);
  assert.equal(await page.evaluate(`document.querySelector("#me-grams").value`), comma ? "125,5" : "125.5");
  assert.equal(await page.evaluate(`document.querySelector("#me-minutes").value`), "30");
  await fill(page, "#me-grams", "250");
  await click(page, "[data-testid=manual-save]");
  await waitFor(page.call, `!document.querySelector("#me-grams")`);
  await waitFor(page.call, `document.querySelector("[data-testid=hero-price]").innerText !== ${JSON.stringify(price)}`);
  await click(page, ".plates [data-testid=manual-add]"); // the toolbar button
  await waitFor(page.call, `document.querySelector("#me-hours")`);
  await fill(page, "#me-hours", "1");
  await click(page, "[data-testid=manual-save]");
  await waitFor(page.call, `document.querySelectorAll("[data-testid=manual-chip]").length === 2`);
  await page.evaluate(`(() => { document.querySelectorAll("[data-testid=manual-edit]")[1].click(); return true; })()`);
  await waitFor(page.call, `document.querySelector("[data-testid=manual-remove]")`);
  await click(page, "[data-testid=manual-remove]");
  await waitFor(page.call, `document.querySelectorAll("[data-testid=manual-chip]").length === 1`);
  await click(page, "#qa-save");
  await waitFor(page.call, "window.quoteWrites.length === 1");
  const [again] = (await page.evaluate("window.quoteWrites"))[0];
  assert.equal(again.id, saved.id);
  assert.equal(again.plates.length, 1);
  assert.equal(again.plates[0].slots[0].gramsMg, 250000);
  assert.deepEqual(problemsSince(page.events, 0), []);
  assert(!page.events.some((e) => e.method === "Network.requestWillBeSent" && /^(https?|wss?):/i.test(e.params.request.url)));
  await page.close();
  console.log(lang, "OK");
}

const browser = await launch({ args: ["--hide-scrollbars"] });
try {
  for (const locale of catalog.columns.filter(([lang]) => lang === "en" || lang === "pt-BR")) await check(browser, locale);
} finally { await browser.close(); }
