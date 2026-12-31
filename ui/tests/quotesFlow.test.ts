import { beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import QuotesView from "../src/views/QuotesView.vue";
import { mount, txt } from "./priceKit";
import { BridgeError } from "../src/bridge";
import { copyText } from "../src/clipboard";
import { intlLocale, setLocale, t } from "../src/i18n";
import { date, quoteNo } from "../src/format";
import { HOST, plates, savedQuotes, settings, spoolman } from "../src/mock/fixtures";
import { exportQuote, exportQuoteList, exportText, sheetFor } from "../src/quoteFlow";
import { deleteQuote, openQuote, saveQuote } from "../src/state/quotes";
import { defaultSettings, mergeSettings, newDraft } from "../src/state/defaults";
import { derived, patchDefaults, store } from "../src/state/store";
import { clearToasts, toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";

const calls: { cmd: string; args: unknown }[] = [];
vi.mock("../src/clipboard", () => ({ copyText: vi.fn(async () => true) }));
let failExport: string | null = null;
let failSave: string | null = null;
vi.mock("../src/bridge", async (orig) => ({
  ...(await orig<typeof import("../src/bridge")>()),
  call: vi.fn(async (cmd: string, args: unknown) => {
    calls.push({ cmd, args });
    if (cmd === "save_quotes" && failSave) throw new (await orig<typeof import("../src/bridge")>()).BridgeError(failSave);
    if (cmd === "export_file" && failExport) throw new (await orig<typeof import("../src/bridge")>()).BridgeError(failExport);
    if (cmd !== "export_file") return {};
    const { name } = args as { name: string };
    const count = calls.filter((c) => c.cmd === cmd && (c.args as { name: string }).name === name).length;
    return { path: `/out/${count === 1 ? name : name.replace(/\.(csv|html)$/, `-${count}.$1`)}` };
  }),
}));

beforeEach(() => {
  calls.length = 0;
  failExport = null;
  failSave = null;
  clearToasts();
  store.settings = mergeSettings(settings(), defaultSettings(null, "Direct"));
  store.status = "ready";
  store.host = HOST;
  store.plates = plates();
  store.spoolman = { state: "ok", data: spoolman(), error: null };
  store.quotes = [];
  store.draft = { ...newDraft(store.settings), quantity: 10, title: "Desk organizer", customer: "Ana Souza" };
  store.view = "calc";
});

describe("saved quotes", () => {
  test("save -> list -> reopen reproduces the snapshot even after settings change", async () => {
    const rec = await saveQuote();
    expect(rec).not.toBeNull();
    expect(store.quotes).toHaveLength(1);
    expect(calls.find((c) => c.cmd === "save_quotes")).toBeTruthy();
    const before = JSON.stringify(sheetFor(store.quotes[0]!));
    const sel = derived.value.selected;
    expect(sel?.ok && sel.price).toBe(rec!.summary.price);

    patchDefaults({ targetMarginBp: 9000, laborMinutes: 600, minOrderMinor: 99999 });
    store.draft = newDraft(store.settings);
    expect(JSON.stringify(sheetFor(store.quotes[0]!))).toBe(before);

    openQuote(rec!.id);
    const re = derived.value.selected;
    expect(re?.ok && re.price).toBe(rec!.summary.price);
    expect(re?.ok && re.grandTotal).toBe(rec!.summary.grandTotal);
    expect(store.draft.frozenPlates).toEqual(rec!.plates);
  });

  test("a save that timed out stays in the list (the host may still write it), so the next save keeps it", async () => {
    failSave = "timeout";
    expect(await saveQuote()).toBeNull();
    expect(store.quotes).toHaveLength(1);
    failSave = "denied"; // any other failure rolls back
    store.draft = { ...store.draft, quoteId: null };
    expect(await saveQuote(true)).toBeNull();
    expect(store.quotes).toHaveLength(1);
    failSave = null;
    await saveQuote(true);
    const last = calls.filter((c) => c.cmd === "save_quotes").pop()!.args as { quotes: unknown[] };
    expect(last.quotes).toHaveLength(2);
  });

  test("numbering advances and save-as-new keeps the old record", async () => {
    const a = (await saveQuote())!;
    const b = (await saveQuote(true))!;
    expect(b.no).toBe(a.no + 1);
    expect(store.quotes.map((q) => q.id)).toEqual([a.id, b.id]);
  });

  test("delete shows an undo toast; undo restores the exact record at its index", async () => {
    const a = (await saveQuote())!;
    const b = (await saveQuote(true))!;
    const c = (await saveQuote(true))!;
    clearToasts();
    await deleteQuote(b.id);
    expect(store.quotes.map((q) => q.id)).toEqual([a.id, c.id]);
    const undo = toasts.list[toasts.list.length - 1]!.action!;
    expect(undo.label).toBe(t("common.undo"));
    undo.run();
    await vi.waitFor(() => expect(store.quotes.map((q) => q.id)).toEqual([a.id, b.id, c.id]));
    expect(store.quotes[1]).toEqual(b);
  });
});

describe("export", () => {
  test("csv of an unsaved draft saves first, writes quote-NNNN.csv and offers Copy path", async () => {
    await exportQuote("csv");
    expect(store.quotes).toHaveLength(1);
    const ex = calls.find((c) => c.cmd === "export_file")!.args as { name: string; text: string };
    expect(ex.name).toBe("quote-0043.csv");
    expect(ex.text.startsWith("﻿")).toBe(true);
    const last = toasts.list[toasts.list.length - 1]!;
    expect(last.title).toBe(t("export.saved", { path: "/out/quote-0043.csv" }));
    expect(last.action?.label).toBe(t("export.copyPath"));
  });

  test("html export carries the sheet and never the internals", async () => {
    const rec = (await saveQuote())!;
    const f = exportText(rec, "html")!;
    expect(f.name).toBe("quote-0043.html");
    expect(f.text).toContain("Desk organizer");
    expect(f.text).not.toContain(rec.summary.channelName);
  });

  test.each(["disk_full", "permission_denied", "host_error"])("host error %s shows the generic failure copy, no raw code", async (code) => {
    failExport = code;
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rec = (await saveQuote())!;
    await exportQuote("html", rec);
    const last = toasts.list[toasts.list.length - 1]!;
    expect(last.tone).toBe("error");
    expect(last.title).toBe(t("export.failed"));
    expect(last.title).not.toContain(code);
    expect(err).toHaveBeenCalledWith("export_file", code);
    err.mockRestore();
    expect(new BridgeError(code).code).toBe(code);
  });
});

describe("export the quote list", () => {
  test("writes the shown quotes as one CSV through export_file and offers the path", async () => {
    await saveQuote(true);
    store.draft = { ...store.draft, customer: "Bruno" };
    await saveQuote(true);
    calls.length = 0;
    await exportQuoteList(store.quotes.filter((q) => q.customer === "Bruno"), new Date(2026, 10, 14, 9));
    const sent = calls.find((c) => c.cmd === "export_file")!.args as { name: string; text: string };
    expect(sent.name).toBe("quotes-2026-11-14-0900.csv");
    expect(sent.text.split("\r\n").filter(Boolean)).toHaveLength(2); // header + Bruno's quote only
    expect(sent.text).toContain(",Bruno,");
    expect(toasts.list[toasts.list.length - 1]?.title).toBe(t("export.saved", { path: "/out/quotes-2026-11-14-0900.csv" }));
  });
  test("CSV exports use the separator setting; auto follows the page language (CALC-009)", async () => {
    await saveQuote(true);
    store.settings = { ...store.settings, csvSeparator: "semicolon" };
    await exportQuoteList(store.quotes, new Date(2026, 10, 14, 9));
    await exportQuote("csv", store.quotes[0]!);
    const sent = calls.filter((c) => c.cmd === "export_file").map((c) => (c.args as { text: string }).text);
    for (const text of sent) expect(text.split("\r\n")[0]).toContain("quote_no;date;customer");
    calls.length = 0;
    store.settings = { ...store.settings, csvSeparator: "auto" };
    setLocale("de");
    try {
      await exportQuoteList(store.quotes, new Date(2026, 10, 14, 9));
      expect((calls.find((c) => c.cmd === "export_file")!.args as { text: string }).text).toContain("quote_no;date");
    } finally { setLocale("en"); }
    calls.length = 0;
    await exportQuoteList(store.quotes, new Date(2026, 10, 14, 9));
    expect((calls.find((c) => c.cmd === "export_file")!.args as { text: string }).text).toContain("quote_no,date");
  });
  test("the quote list is named to the minute, so a second export the same day keeps the first (CALC-014)", async () => {
    await saveQuote(true);
    await exportQuoteList(store.quotes, new Date(2026, 10, 14, 9, 5));
    await exportQuoteList(store.quotes, new Date(2026, 10, 14, 16, 42));
    expect(calls.filter((c) => c.cmd === "export_file").map((c) => (c.args as { name: string }).name)).toEqual(["quotes-2026-11-14-0905.csv", "quotes-2026-11-14-1642.csv"]);
  });
  test("two filters in the same minute offer the distinct path returned by the host", async () => {
    const a = (await saveQuote(true))!;
    store.draft = { ...store.draft, customer: "B" };
    const b = (await saveQuote(true))!;
    await exportQuoteList([a], new Date(2026, 11, 14, 9, 15, 0));
    expect(store.lastExport).toBe("/out/quotes-2026-12-14-0915.csv");
    await exportQuoteList([b], new Date(2026, 11, 14, 9, 15, 59));
    const sent = calls.filter((c) => c.cmd === "export_file").map((c) => (c.args as { text: string }).text);
    expect(sent[0]).toContain(",Ana Souza,");
    expect(sent[1]).toContain(",B,");
    expect(store.lastExport).toBe("/out/quotes-2026-12-14-0915-2.csv");
    toasts.list[toasts.list.length - 1]!.action!.run();
    expect(copyText).toHaveBeenCalledWith(store.lastExport);
  });

  test("an export made before the host knew its storage folder fills in the exports folder (CALC-014)", async () => {
    await saveQuote(true);
    store.exportsDir = null;
    await exportQuote("csv", store.quotes[0]!);
    expect(store.exportsDir).toBe("/out");
  });
  test("the last export's path stays in the store after the toast is gone (CALC-014)", async () => {
    await saveQuote(true);
    store.lastExport = null;
    await exportQuote("csv", store.quotes[0]!);
    expect(store.lastExport).toBe(`/out/quote-${String(store.quotes[0]!.no).padStart(4, "0")}.csv`);
    failExport = "denied";
    await exportQuoteList(store.quotes);
    expect(store.lastExport).toMatch(/quote-\d{4}\.csv$/); // a failed export does not replace it
  });
  test("a host failure says so", async () => {
    await saveQuote(true);
    failExport = "denied";
    await exportQuoteList(store.quotes);
    expect(toasts.list[toasts.list.length - 1]?.tone).toBe("error");
  });
});

describe("Quotes view: order", () => {
  const rowNos = (root: HTMLElement) => [...root.querySelectorAll("tbody td.no")].map((td) => txt(td));
  test("saving changes to an older quote keeps it in its numbered place; the list and its export stay newest number first", async () => {
    let first = 0;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-28T10:00:00Z"));
      const a = (await saveQuote(true))!;
      first = a.no;
      vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
      await saveQuote(true);
      vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
      await saveQuote(true);
      vi.setSystemTime(new Date("2026-12-31T10:00:00Z"));
      openQuote(a.id);
      store.draft = { ...store.draft, note: "edited" };
      const edited = (await saveQuote())!;
      expect(edited.no).toBe(a.no);
      expect(edited.createdAt).toBe(a.createdAt);
      expect(edited.updatedAt).toBe("2026-12-31T10:00:00.000Z"); // the quote's date still follows the edit
    } finally { vi.useRealTimers(); }
    const m = mount(QuotesView);
    await nextTick();
    const want = [first + 2, first + 1, first];
    expect(rowNos(m.root)).toEqual(want.map((n) => quoteNo(n, intlLocale())));
    calls.length = 0;
    [...m.root.querySelectorAll("button")].find((b) => txt(b) === t("quotes.exportList"))!.click();
    await new Promise((r) => setTimeout(r, 0));
    const sent = calls.find((c) => c.cmd === "export_file")!.args as { text: string };
    expect(sent.text.split("\r\n").filter(Boolean).slice(1).map((l) => Number(l.split(",")[0]))).toEqual(want);
    m.app.unmount(); m.root.remove();
  });

  test("a newer number edited long ago, or a repeated number in a hand-edited file, keeps number order then creation", async () => {
    const [x, y] = savedQuotes();
    const rows = [
      { ...x!, id: "low", no: 41, customer: "Low", updatedAt: "2026-12-31T09:00:00Z" },
      { ...y!, id: "twin-old", no: 42, customer: "Twin old", createdAt: "2026-11-01T12:00:00Z", updatedAt: "2026-11-01T12:00:00Z" },
      { ...y!, id: "twin-new", no: 42, customer: "Twin new", createdAt: "2026-11-02T12:00:00Z", updatedAt: "2026-11-02T12:00:00Z" },
    ];
    store.quotes = store.confirmedQuotes = rows;
    const m = mount(QuotesView);
    await nextTick();
    const cells = [...m.root.querySelectorAll("tbody tr")].map((tr) => [txt(tr.querySelector(".cust")), txt(tr.querySelectorAll("td")[2]!)]);
    expect(cells).toEqual([
      ["Twin new", date("2026-11-02T12:00:00Z", intlLocale())],
      ["Twin old", date("2026-11-01T12:00:00Z", intlLocale())],
      ["Low", date("2026-12-31T09:00:00Z", intlLocale())], // the Date column still shows the last save
    ]);
    expect(store.confirmedQuotes.map((r) => r.id)).toEqual(["low", "twin-old", "twin-new"]); // storage order untouched
    m.app.unmount(); m.root.remove();
  });
});

describe("Quotes view: Export list", () => {
  test("exports what the search shows", async () => {
    await saveQuote(true);
    store.draft = { ...store.draft, customer: "Bruno" };
    await saveQuote(true);
    const m = mount(QuotesView);
    await nextTick();
    const search = m.root.querySelector<HTMLInputElement>("input[type=search]")!;
    search.value = "bruno";
    search.dispatchEvent(new Event("input"));
    await nextTick();
    calls.length = 0;
    const btn = [...m.root.querySelectorAll("button")].find((b) => txt(b) === t("quotes.exportList"))!;
    btn.click();
    await new Promise((r) => setTimeout(r, 0));
    const sent = calls.find((c) => c.cmd === "export_file")!.args as { text: string };
    expect(sent.text.split("\r\n").filter(Boolean)).toHaveLength(2);
    expect(sent.text).toContain(",Bruno,");
    m.app.unmount(); m.root.remove();
  });
});
