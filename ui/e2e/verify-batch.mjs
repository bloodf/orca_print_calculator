// Run through the workspace Chrome wrapper, with the same production page and fake host as verify-artifact.mjs.
// Usage: node ui/e2e/verify-batch.mjs ui/dist/index.html dist/audit-hostmock/hostmock.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { column } from "../src/i18n/messages.ts";
import { es } from "../src/i18n/es.ts";
import { de } from "../src/i18n/de.ts";
import { zhCN } from "../src/i18n/zh-CN.ts";
import { pl } from "../src/i18n/pl.ts";
import { ru } from "../src/i18n/ru.ts";
import { it } from "../src/i18n/it.ts";
import { delay, evaluate, openBrowser, problemsSince, waitFor } from "./cdp.mjs";

const [, , html, mock] = process.argv;
const host = await readFile(mock, "utf8");
const browser = await openBrowser();
const { call, events } = browser;
const run = (body) => evaluate(call, body);
const widths = [340, 599, 600, 899, 900, 1024, 1440];
const resize = async (width) => {
  await call("Emulation.setDeviceMetricsOverride", { width, height: 940, deviceScaleFactor: 1, mobile: false });
  await delay(100);
};
const change = async (selector, value) => {
  await run(`const field = document.querySelector("${selector}"); field.focus(); field.select();`);
  await call("Input.insertText", { text: String(value) });
  await run("document.activeElement.blur();");
};
const accessible = async (selector) => {
  const { root } = await call("DOM.getDocument");
  const { nodeId } = await call("DOM.querySelector", { nodeId: root.nodeId, selector });
  assert.ok(nodeId, selector);
  const { nodes } = await call("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
  assert.equal(nodes[0].ignored, false, selector);
  return nodes[0];
};
try {
  for (const domain of ["Page", "Runtime", "Log", "Network", "Accessibility"]) await call(`${domain}.enable`);
  await call("Network.setBlockedURLs", { urls: ["http://*", "https://*"] });
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await resize(1024);
  const start = events.length;
  // A single 100 g, $20/kg plate, no overhead or discounts, direct sales at 100% markup.
  await call("Page.addScriptToEvaluateOnNewDocument", { source: `${host}
    window.__opcInstall("noSpoolman");
    const dispatch = window.__orcaDispatch;
    window.__orcaDispatch = msg => {
      if (msg.data?.host) {
        const { settings: s, plates } = msg.data;
        Object.assign(s, { currency: "USD", language: new URL(location.href).searchParams.get("lang"), channels: [s.channels[0]], defaultChannelId: "direct", comparedChannelIds: ["direct"] });
        Object.assign(s.defaults, { targetMarginBp: 5000, pretty: "none", failureBp: 0, energyPerKwh: "0", laborMinutes: 0, laborPerHourMinor: 0, depreciationEnabled: false });
        msg.data.plates = [{ ...plates[0], seconds: 3600, slots: [{ ...plates[0].slots[0], grams: 100, costPerKg: 20 }] }];
      }
      dispatch(msg);
    };` });
  for (const [lang, dict] of Object.entries({ en: column(0), "pt-BR": column(1), es, de, "zh-CN": zhCN, pl, ru, it })) {
    const url = pathToFileURL(html);
    url.searchParams.set("lang", lang);
    await browser.goto(url.href);
    await waitFor(call, "document.querySelector('.units input') && document.querySelector('.oc-qty input')");
    assert.equal(await run("return document.documentElement.lang"), lang);
    const plurals = new Intl.PluralRules(lang);
    const counted = (key, n) => (dict[key + "_" + plurals.select(n)] ?? dict[key + "_other"]).replace("{n}", n);
    const money = new Intl.NumberFormat(lang, { style: "currency", currency: "USD" });
    const norm = (s) => s.replace(/\s+/gu, " ").trim();
    const amount = (n) => norm(money.format(n));
    await change(".units input", 10);
    await change(".oc-qty input", 3);
    await run(`const b = document.querySelector('[data-section=batch] .sec-btn'); if (b.getAttribute('aria-expanded') !== 'true') b.click();`);
    await waitFor(call, "document.querySelector('.batch tr[data-q=\"3\"]')");
    for (const width of widths) {
      await resize(width);
      const compact = width < 600 || width >= 900;
      for (const q of [3, 10]) {
        await change(".oc-qty input", q);
        await waitFor(call, `document.querySelector('.batch tr[data-q="${q}"]')`);
        const row = `.batch tr[data-q="${q}"]`;
        await run(`document.querySelector('${row} .qbtn').focus();`);
        const button = await accessible(`${row} .qbtn`);
        const total = amount(q === 3 ? 1.20 : 4);
        const header = await accessible(".batch thead th:last-child");
        assert.equal(norm(header.name.value).toLowerCase(), dict["batch.unitMargin"].toLowerCase());
        assert.equal((await accessible(`${row} [data-cell=margin]`)).name.value.replace(/\s/g, ""), "50%");
        const order = norm((await accessible(`${row} [data-cell=orderProfit]`)).name.value);
        assert.equal(order, q === 3 ? `−${amount(0.8)} ${dict["batch.loss"]}` : amount(2));
        if (compact) {
          const desc = norm(button.description?.value ?? "");
          for (const text of [dict["batch.unitCost"], amount(0.20), dict["batch.orderTotal"], total]) assert.ok(desc.includes(text), desc);
        } else {
          assert.equal(norm((await accessible(`${row} td:nth-child(3)`)).name.value), amount(0.20));
          assert.equal(norm((await accessible(`${row} td:nth-child(5)`)).name.value), total);
        }
        const layout = await run(`const table = document.querySelector(".batch"), wrap = table.parentElement;
          return { note: document.querySelector(".oc-note").innerText, detail: table.querySelector("dl")?.innerText ?? null,
            overflow: wrap.scrollWidth - wrap.clientWidth, pageOverflow: document.documentElement.scrollWidth - innerWidth,
            unresolved: [...document.querySelectorAll(".sec-btn[aria-controls]")].map(el => el.getAttribute("aria-controls")).filter(id => !document.getElementById(id)) };`);
        assert.equal(layout.pageOverflow, 0, JSON.stringify({ width, layout }));
        assert.equal(layout.overflow, 0, JSON.stringify({ width, layout }));
        assert.deepEqual(layout.unresolved, []);
        const summary = dict["qty.summary"].replace("{pieces}", counted("qty.pieces", q)).replace("{produced}", counted("qty.pieces", 10))
          .replace("{runs}", counted("qty.runs", 1)).replace("{per}", counted("qty.pieces", 10));
        assert.ok(norm(layout.note).includes(norm(summary)), layout.note);
        assert.ok(norm(layout.note).includes(counted("price.spare", 10 - q)), layout.note);
        if (compact) assert.ok(norm(layout.detail).includes(total) && norm(layout.detail).includes(amount(0.20)));
        else assert.equal(layout.detail, null);
        console.log(`${lang} ${width}px, ${q} ordered, 10 printed, ${total} total, ${order} order profit, 50% unit margin`);
      }
    }
  }
  assert.deepEqual(problemsSince(events, start), []);
} finally {
  await browser.close();
}
