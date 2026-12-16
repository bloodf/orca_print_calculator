// Drive the real app and bridge. The fake host records save_quotes without applying it or sending a reply.
// Only confirm() changes the host's copy. A timeout here is not a successful write with a lost reply.
import { afterEach, expect, test, vi } from "vitest";
import { clearToasts } from "@orca-plugins/ui-foundation/src/components/toast";
import App from "../src/App.vue";
import type { Commands } from "../src/bridge";
import { quoteNo } from "../src/format";
import { intlLocale, t } from "../src/i18n";
import { HOST, savedQuotes, settings } from "../src/mock/fixtures";
import { closePreview, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import { mount, txt } from "./priceKit";
import { settle } from "./pv";
import { plate } from "./saleKit";

type Request = { [K in keyof Commands]: { id: number; cmd: K; args: Commands[K]["args"] } }[keyof Commands];
const kinds = ["new", "edit", "copy"] as const;
type Kind = typeof kinds[number];
const saveKey = { new: "quote.save", edit: "quote.saveChanges", copy: "quote.saveAsNew" } as const;
const proposedNo = (kind: Kind) => kind === "edit" ? 42 : 43;
const title = "Local prototype", customer = "Local workshop";
const writes: Extract<Request, { cmd: "save_quotes" }>[] = [];
const files: Commands["export_file"]["args"][] = [];
const printed: ReturnType<typeof sheet>[] = [];
let disk: SavedQuote[];
let deliver: (message: unknown) => void;
let page: ReturnType<typeof mount>;

const el = (selector: string) => page.root.querySelector<HTMLElement>(selector)!;
const button = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].find((b) => txt(b) === label);
const formatted = (no: number) => quoteNo(no, intlLocale());
const badge = () => txt(el("#oui-tab-quotes .oui-appbar-count"));
const count = () => txt(el(".q-panel .oui-panel-meta"));
const newestFirst = () => [...disk].reverse(); // the only added row follows the older fixtures
const tab = async (name: "calc" | "quotes") => { el("#oui-tab-" + name).click(); await settle(); };

function typeInto(selector: string, text: string) {
  const input = el(selector) as HTMLInputElement;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function checkForm(kind: Kind, busy: boolean) {
  expect((el("#qa-title") as HTMLInputElement).value).toBe(title);
  expect((el("#qa-customer") as HTMLInputElement).value).toBe(customer);
  expect(el(".qa .saved")).toBeNull();
  expect(txt(el("#qa-save"))).toBe(t(saveKey[kind]));
  expect((el("#qa-save") as HTMLButtonElement).disabled).toBe(busy);
}

async function start(kind: Kind, initial?: SavedQuote[]) {
  vi.useFakeTimers({ now: new Date("2026-12-01T12:00:00Z") });
  disk = initial ?? (kind === "new" ? [] : savedQuotes().slice(-1));
  window.orca = {
    onMessage(cb) { deliver = cb; },
    postMessage(raw) {
      const msg = JSON.parse(JSON.stringify(raw)) as Request;
      const ok = (data: unknown) => deliver(JSON.stringify({ type: "res", id: msg.id, ok: true, data }));
      switch (msg.cmd) {
        case "get_state": return ok({ host: HOST, plates: [plate()], quotes: disk, settings: settings({ language: "en", spoolman: { url: "" } }) });
        case "save_quotes": writes.push(msg); return;
        case "save_settings": return ok({});
        case "export_file": files.push(msg.args); return ok({ path: "/mock/" + msg.args.name });
      }
    },
  };
  vi.spyOn(window, "print").mockImplementation(() => { printed.push(sheet()); });
  page = mount(App);
  await settle();
  if (kind !== "new") {
    await tab("quotes");
    button(el("tbody"), t("quotes.open"))!.click();
    await settle();
  }
  typeInto("#qa-title", title);
  typeInto("#qa-customer", customer);
  await settle();
  button(el(".qa"), t(saveKey[kind]))!.click();
  await settle();
  expect(writes).toHaveLength(1);
  const { quotes, base } = writes[0]!.args;
  expect(base).toEqual(disk);
  const candidate = quotes.find((q) => q.title === title)!;
  expect(candidate).toMatchObject({ no: proposedNo(kind), customer });
  if (kind === "edit") expect(candidate.id).toBe(disk[0]!.id);
  else expect(quotes.filter((q) => q.id !== candidate.id)).toEqual(disk);
  expect(quotes).toHaveLength(disk.length + (kind === "edit" ? 0 : 1));
  checkForm(kind, true);
}

afterEach(async () => {
  page?.app.unmount();
  page?.root.remove();
  await vi.advanceTimersByTimeAsync(25_000); // release the save queue even if an assertion interrupted the test
  clearToasts();
  closePreview();
  store.view = "calc";
  store.lastExport = null;
  delete window.orca;
  writes.length = files.length = printed.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function timeout() {
  await vi.advanceTimersByTimeAsync(25_000);
  expect(txt(el(".oui-toast[role=alert]"))).toContain(t("host.error.timeout"));
}

async function dismiss() {
  el(".oui-toast[role=alert] .oui-toast-close").click();
  await settle();
  expect(el(".oui-toast[role=alert]")).toBeNull();
}

async function retry(control: HTMLElement) {
  control.click();
  await settle();
  expect(writes).toHaveLength(2);
  expect(writes[1]!.args).toEqual(writes[0]!.args);
}

async function refuse() {
  deliver({ type: "res", id: writes[writes.length - 1]!.id, ok: false, error: "io" });
  await settle();
  expect(txt(el(".oui-toast[role=alert]"))).toContain(t("host.error.io"));
  await dismiss();
}

async function confirm() {
  const { id, args } = writes[writes.length - 1]!;
  // The host can assign a different number to a create, including Save as new.
  disk = args.quotes.map((q) => q.no === 43 ? { ...q, no: 47 } : q);
  deliver(JSON.stringify({ type: "res", id, ok: true, data: { quotes: disk } }));
  await settle();
}

function checkList(phase: string) {
  const rows = [...page.root.querySelectorAll(".quotes tbody tr")].map((row) => ({
    no: txt(row.querySelector(".no")), title: txt(row.querySelector("[data-quote-title]")),
    customer: txt(row.querySelector(".cust")), open: button(row, t("quotes.open"))?.disabled === false,
  }));
  const n = disk.length;
  expect.soft({ badge: badge(), count: count(), rows }, phase).toEqual({
    badge: n ? String(n) : "", count: t("quotes.count", { n }),
    rows: newestFirst().map((q) => ({ no: formatted(q.no), title: q.title, customer: q.customer, open: true })),
  });
}

async function rowAction(no: number, label: string) {
  const row = [...page.root.querySelectorAll(".quotes tbody tr")].find((r) => txt(r.querySelector(".no")) === formatted(no));
  const menu = row?.querySelector<HTMLButtonElement>("[aria-haspopup=menu]");
  if (!menu || menu.disabled) return false;
  menu.click();
  await settle();
  const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem] .mi")].find((i) => txt(i) === label);
  item!.click();
  await settle();
  return true;
}

// No commas in these fixture fields. A row CSV repeats the same identity on every cost line.
function csvRows() {
  return files.splice(0).flatMap(({ text }) => text.trim().split("\r\n").slice(1).map((line) => {
    const [no, , who, what] = line.split(",");
    return [no, who, what].join(" / ");
  }));
}
const csvRow = (q: SavedQuote) => [String(q.no).padStart(4, "0"), q.customer, q.title].join(" / ");

async function checkExports(kind: Kind, phase: string) {
  button(el(".quotes"), t("quotes.exportList"))?.click();
  await settle();
  expect.soft(csvRows(), "Export list " + phase).toEqual(newestFirst().map(csvRow));
  const no = proposedNo(kind);
  const clicked = await rowAction(no, t("quote.csv"));
  const approved = disk.find((q) => q.no === no);
  expect.soft([...new Set(csvRows())], "row CSV " + phase).toEqual(clicked && approved ? [csvRow(approved)] : []);
}

function sheet() {
  if (!el(".quote-sheet")) return null;
  return { heading: txt(el(".quote-sheet .no")), title: txt(el(".quote-sheet .title")), customer: txt(el(".quote-sheet .meta p")) };
}
const sheetOf = (q: SavedQuote) => ({ heading: t("sheet.quote", { no: formatted(q.no) }), title: q.title, customer: t("sheet.for") + " " + q.customer });

test.each(kinds)("%s shows only confirmed rows and counts across a timeout, dismissal and retry", async (kind) => {
  await start(kind);
  expect.soft(badge(), "badge in calculator").toBe(disk.length ? String(disk.length) : "");
  await tab("quotes");
  checkList("no reply");
  await timeout();
  checkList("timeout");
  await dismiss();
  checkList("notice dismissed");
  await tab("calc");
  checkForm(kind, false);
  await retry(el("#qa-save"));
  await tab("quotes");
  checkList("retry awaiting reply");
  await timeout();
  checkList("second timeout");
});

test("a new quote joins an active search only when the host confirms its number", async () => {
  await start("new", savedQuotes());
  await tab("quotes");
  checkList("two confirmed quotes");
  typeInto("input[type=search]", title);
  await settle();
  const matches = () => [...page.root.querySelectorAll(".quotes tbody .no")].map(txt);
  expect.soft(matches(), "pending search result").toEqual([]);
  expect.soft(txt(el(".oui-toolbar-summary")), "pending search count").toBe("");
  await confirm();
  expect(badge()).toBe("3");
  expect(count()).toBe(t("quotes.count", { n: 3 }));
  expect(txt(el(".oui-toolbar-summary"))).toBe(t("quotes.count", { n: 1 }));
  expect(matches()).toEqual([formatted(47)]);
});

test.each(kinds)("%s keeps unconfirmed data out of both CSV actions in Quotes", async (kind) => {
  await start(kind);
  await tab("quotes");
  await checkExports(kind, "while pending");
  await timeout();
  await dismiss();
  await checkExports(kind, "after timeout");
});

for (const phase of ["while pending", "after timeout"]) {
  test.each(kinds)("%s cannot preview or print unconfirmed fields from the row menu " + phase, async (kind) => {
    await start(kind);
    await tab("quotes");
    if (phase === "after timeout") { await timeout(); await dismiss(); }
    const clicked = await rowAction(proposedNo(kind), t("quote.print"));
    const approved = disk.find((q) => q.no === proposedNo(kind));
    const expected = clicked && approved ? sheetOf(approved) : null;
    expect({ preview: sheet(), printed }).toEqual({ preview: expected, printed: expected ? [expected] : [] });
  });
}

test.each(kinds)("%s restores confirmed rows and keeps the form editable on an explicit write error", async (kind) => {
  await start(kind);
  await tab("quotes");
  await refuse();
  checkList("explicit refusal");
  await tab("calc");
  checkForm(kind, false);
});

test("an explicit rejection of a retry still does not confirm the original create", async () => {
  await start("new");
  await timeout();
  await retry(button(el(".oui-toast[role=alert]"), t("host.tryAgain"))!);
  await refuse();
  checkForm("new", false);
  await tab("quotes");
  checkList("refused retry");
});

test("confirmation publishes the submitted title and leaves later typing in the form", async () => {
  await start("new");
  typeInto("#qa-title", "Still editing");
  await tab("quotes");
  await confirm();
  checkList("first save confirmed");
  await tab("calc");
  expect((el("#qa-title") as HTMLInputElement).value).toBe("Still editing");
  expect(el(".qa .saved")).toBeNull();
  expect(txt(el("#qa-save"))).toBe(t("quote.saveChanges"));
});

test.each(kinds)("%s publishes one confirmed retry with the host's number, including CSV and print", async (kind) => {
  await start(kind);
  await tab("quotes");
  await timeout();
  await retry(button(el(".oui-toast[role=alert]"), t("host.tryAgain"))!);
  await confirm();
  checkList("host confirmed retry");
  const no = kind === "edit" ? 42 : 47;
  const saved = disk.find((q) => q.no === no)!;
  expect(saved).toMatchObject({ title, customer });
  await tab("calc");
  expect(txt(el(".qa .saved"))).toBe(t("quote.savedAs", { no: formatted(no) }));
  expect((el("#qa-title") as HTMLInputElement).value).toBe(title);
  await tab("quotes");
  button(el(".quotes"), t("quotes.exportList"))!.click();
  await settle();
  expect(csvRows()).toEqual(newestFirst().map(csvRow));
  await rowAction(no, t("quote.csv"));
  expect(files.map((f) => f.name)).toEqual(["quote-" + String(no).padStart(4, "0") + ".csv"]);
  expect([...new Set(csvRows())]).toEqual([csvRow(saved)]);
  await rowAction(no, t("quote.print"));
  expect({ preview: sheet(), printed }).toEqual({ preview: sheetOf(saved), printed: [sheetOf(saved)] });
  expect(writes).toHaveLength(2);
});

test.each(["during save", "after timeout"])("Open returns to the working edit %s without treating it as confirmed", async (phase) => {
  await start("edit");
  const changed = title + " revised";
  typeInto("#qa-title", changed);
  await settle();
  await tab("quotes");
  if (phase === "after timeout") { await timeout(); await dismiss(); }
  const row = el(".quotes tbody tr");
  expect(txt(row)).toContain(disk[0]!.title);
  expect(txt(row)).not.toContain(changed);
  expect(row.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")?.disabled).toBe(true);
  button(row, t("quotes.open"))!.click();
  await settle();
  expect(store.view).toBe("calc");
  expect((el("#qa-title") as HTMLInputElement).value).toBe(changed);
  expect(el(".qa .saved")).toBeNull();
  expect(writes).toHaveLength(1);
  expect(files).toHaveLength(0);
  expect(printed).toHaveLength(0);
});
