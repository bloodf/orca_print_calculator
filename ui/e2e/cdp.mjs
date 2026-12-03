// Helpers for the MOCK visual/behaviour checks. Chrome comes from ui-foundation's shared launcher (testing/chrome.mjs):
// --use-mock-keychain --password-store=basic, at most 4 browsers on the machine, a throw-away profile removed on any exit.
import { launch, workers } from "@orca-plugins/ui-foundation/testing/chrome.mjs";

export { launch, workers };
export const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** One browser (the shared launcher: machine-wide cap, cleanup on any exit) with one page, for the single-page scripts. */
export async function openBrowser() {
  const browser = await launch({ args: ["--hide-scrollbars"] });
  try { return { ...(await browser.newPage()), close: browser.close, browser }; } catch (e) { await browser.close(); throw e; }
}

/** A page error, console error/warning or log error/warning as { kind, text }, else null. */
export function problemOf(m) {
  if (m.method === "Runtime.exceptionThrown") return { kind: "exception", text: m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text };
  if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) return { kind: "console." + m.params.type, text: m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 400) };
  if (m.method === "Log.entryAdded" && ["error", "warning"].includes(m.params.entry.level)) return { kind: "log." + m.params.entry.level, text: m.params.entry.text + " " + (m.params.entry.url ?? "") };
  return null;
}
export const problemsSince = (events, from) => events.slice(from).map(problemOf).filter(Boolean);

/** Evaluate an async function body in the page; throws on exception. */
export async function evaluate(call, body) {
  const r = await call("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => { ${body} })()` });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
export const waitFor = (call, test, ms = 8000) => evaluate(call, `const t0 = performance.now(); while (!(${test})) { if (performance.now() - t0 > ${ms}) throw new Error("timeout: " + ${JSON.stringify(test)}); await new Promise(r => setTimeout(r, 25)); } return true;`);
