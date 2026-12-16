// Deliver real bridge responses. Each test controls the other window's revision and the order of replies.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { nextTick, watch } from "vue";
import { clearToasts, toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";
import QuoteActions from "../src/components/quotes/QuoteActions.vue";
import { LOCALES, setLocale, t } from "../src/i18n";
import { exportBlock, exportQuote, isDirty, previewDraft, printQuote } from "../src/quoteFlow";
import { closeQuote, deleteQuote, duplicateQuote, openQuote, saveQuote } from "../src/state/quotes";
import { closePreview, patchDraft, recoverState, seen, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import QuotesView from "../src/views/QuotesView.vue";
import { mount, txt } from "./priceKit";
import { plate, sale } from "./saleKit";

type Write = { quotes: SavedQuote[]; base: SavedQuote[] };
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const writes: Write[] = [];
const commands: string[] = [];
let first: SavedQuote, second: SavedQuote, disk: SavedQuote[];
let error: string, readError: string;
let readState: Record<string, unknown>;
let hold: "save_quotes" | "get_state" | null;
let release: () => void;
let onWrite: (rows: SavedQuote[]) => SavedQuote[];
let mounted: ReturnType<typeof mount> | undefined;
const latest = () => toasts.list[toasts.list.length - 1]!;
const action = (label: string) => {
  const toast = toasts.list.find((x) => x.action?.label === t(label));
  expect(toast, label).toBeTruthy();
  return toast!.action!.run;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const change = () => ({ ...first, title: "Peer revision" }); // deliberately the same updatedAt
const resetLog = () => { commands.length = writes.length = 0; clearToasts(); };

beforeEach(async () => {
  sale();
  closePreview();
  store.unreadable = store.unloaded = store.busy = store.noLock = [];
  store.pendingPlates = null;
  seen.quotes = [];
  disk = [];
  error = readError = "";
  readState = {};
  hold = null;
  onWrite = (rows) => rows;
  let deliver!: (msg: unknown) => void;
  window.orca = {
    onMessage(fn) { deliver = fn; },
    postMessage(msg) {
      const { id, cmd, args } = msg as { id: number; cmd: string; args: Write };
      commands.push(cmd);
      const send = (data: unknown, code = "") => {
        const response = JSON.stringify({ type: "res", id, ok: !code, data, error: code });
        if (hold === cmd) { hold = null; release = () => deliver(response); }
        else deliver(response);
      };
      if (cmd === "get_state") return send({ quotes: disk, settings: null, plates: [], spooler: null, ...readState }, readError);
      if (cmd !== "save_quotes") return send({});
      writes.push(copy(args));
      const code = error;
      error = "";
      if (!code) disk = onWrite(copy(args.quotes));
      send({ quotes: disk }, code);
    },
  };
  patchDraft({ title: "Original" });
  first = (await saveQuote())!;
  second = (await saveQuote(true))!;
  openQuote(first.id);
  resetLog();
});
afterEach(() => {
  if (mounted) { mounted.app.unmount(); mounted.root.remove(); mounted = undefined; }
  delete window.orca;
  clearToasts();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("a host conflict reloads only quotes, keeps the draft and offers a new number in every language", async () => {
  const bad = { id: "quarantine", no: 80, junk: true };
  disk = [change(), second, bad as unknown as SavedQuote];
  store.pendingPlates = [plate(200)];
  store.settings.sheet.shopName = "Local shop";
  patchDraft({ title: "Local edit", note: "Do not lose", quantity: 4 });
  const draft = copy(store.draft), settings = copy(store.settings), pending = copy(store.pendingPlates);
  error = "conflict";
  expect(await saveQuote()).toBeNull();
  expect(commands).toEqual(["save_quotes", "get_state"]);
  expect(store.draft).toEqual(draft);
  expect(store.pendingPlates).toEqual(pending);
  expect(store.settings.sheet.shopName).toBe(settings.sheet.shopName);
  expect(store.quotes).toEqual(disk.slice(0, 2));
  expect(store.quarantined).toEqual([bad]);
  expect(store.skippedQuotes).toBe(1);
  expect(seen.quotes).toEqual(disk);
  expect(isDirty()).toBe(true);
  expect(latest().tone).toBe("error");
  expect(latest().title).toMatch(/changed|deleted/i);
  expect(latest().action?.label).not.toBe(t("host.tryAgain"));
  mounted = mount(QuoteActions);
  const root = mounted.root;
  for (const lang of LOCALES) {
    setLocale(lang);
    await nextTick();
    expect(txt(root)).toContain(t("quote.saveAsNew"));
    expect(txt(root)).not.toContain(t("quote.saveChanges"));
    expect(txt(root)).toContain(t("quote.openList"));
    expect(txt(root.querySelector("#qa-block"))).toBe(t("quote.conflictDraft"));
    for (const el of root.querySelectorAll<HTMLButtonElement>("[data-testid]")) {
      expect(el.disabled).toBe(true);
      expect(el.getAttribute("aria-describedby")).toBe("qa-block");
    }
  }
  setLocale("en");
  await nextTick();
  const base = copy(disk);
  onWrite = (rows) => rows.map((q) => q.title === "Local edit" ? { ...q, no: 99 } : q);
  root.querySelector<HTMLButtonElement>("#qa-save")!.click();
  await vi.waitFor(() => expect(store.draft.quoteId).not.toBe(first.id));
  expect(writes[1]!.base).toEqual(base);
  expect(writes[1]!.quotes.find((q) => q.title === "Local edit")!.no).toBeGreaterThan(80);
  expect(disk).toContainEqual(change());
  expect(disk).toContainEqual(bad);
  expect(disk.find((q) => q.id === store.draft.quoteId)).toMatchObject({ no: 99, title: "Local edit", note: "Do not lose", input: { quantity: 4 } });
  expect(store.settings.sheet.nextNo).toBe(100);
  expect(isDirty()).toBe(false);
  expect(toasts.list.some((x) => x.tone === "error")).toBe(false);
});

test("when a peer deleted the row, a refused CSV save cannot recreate it, export it or offer Retry", async () => {
  disk = [second];
  patchDraft({ title: "Local" });
  error = "conflict";
  await exportQuote("csv");
  expect(latest().title).toMatch(/changed|deleted/i);
  expect(store.quotes).toEqual([second]);
  expect(await saveQuote()).toBeNull();
  await previewDraft();
  expect(store.preview).toBe(false);
  expect(commands).not.toContain("export_file");
  expect(writes).toHaveLength(1);
  expect(store.draft.title).toBe("Local");
  const copy = await saveQuote(true);
  expect(copy!.id).not.toBe(first.id);
  expect(copy!.no).toBeGreaterThan(second.no);
});

test("a stale delete refreshes the list without granting Undo or changing the open draft", async () => {
  disk = [change(), second];
  patchDraft({ customer: "Local" });
  error = "conflict";
  await deleteQuote(first.id);
  expect(toasts.list.some((x) => x.action?.label === t("host.tryAgain") || x.action?.label === t("common.undo"))).toBe(false);
  expect(store.quotes).toEqual(disk);
  expect(store.draft.customer).toBe("Local");
  expect(writes).toHaveLength(1);
  openQuote(first.id); // explicit review of the other version
  expect(store.draft.title).toBe("Peer revision");
  expect(toasts.list.some((x) => x.tone === "error")).toBe(false);
  patchDraft({ note: "Reviewed" });
  const saved = await saveQuote();
  expect(saved).toMatchObject({ title: "Peer revision", note: "Reviewed", no: first.no });
  expect(writes[1]!.base[0]).toEqual(change());
});

test("a rejected Undo cannot restore a quote or overwrite the peer's version", async () => {
  await deleteQuote(first.id);
  const undo = action("common.undo");
  resetLog();
  disk = [change(), second];
  error = "conflict";
  undo();
  await settle();
  expect(store.quotes).toEqual(disk);
  expect(writes).toHaveLength(1);
  expect(writes[0]!.quotes[0]).toEqual(first);
  expect(latest().action?.label).not.toBe(t("host.tryAgain"));
  expect(latest().title).toMatch(/changed|deleted/i);
});

test.each(["edit", "delete"] as const)("Retry of a failed %s never borrows the revision returned by a different save", async (kind) => {
  patchDraft({ title: "Mine" });
  error = "io";
  if (kind === "edit") await saveQuote();
  else await deleteQuote(first.id);
  const retry = action("host.tryAgain");
  onWrite = (rows) => rows.map((x) => x.id === first.id ? change() : x);
  await duplicateQuote(second.id);
  onWrite = (rows) => rows;
  resetLog();
  retry();
  await settle();
  expect(writes).toHaveLength(0);
  expect(disk[0]).toEqual(change());
  expect(store.draft.title).toBe("Mine");
  expect(latest().title).toMatch(/changed|deleted/i);
});

test.each(["edit", "delete"] as const)("an unreadable %s can retry after recovery only against the original revision", async (kind) => {
  disk = [change(), second];
  patchDraft({ title: "Mine" });
  error = "unreadable";
  if (kind === "edit") expect(await saveQuote()).toBeNull();
  else await deleteQuote(first.id);
  expect(commands).toEqual(["save_quotes", "get_state"]);
  expect(store.quotes).toEqual(disk);
  expect(disk[0]).toEqual(change());
  expect(store.draft.title).toBe("Mine");
  expect(latest().action?.label).not.toBe(t("host.tryAgain"));
});

test("a queued delete checks what was visible before a concurrent write brought in a newer row", async () => {
  onWrite = (rows) => rows.map((x) => x.id === first.id ? change() : x);
  const another = duplicateQuote(second.id);
  const delayed = deleteQuote(first.id);
  await Promise.all([another, delayed]);
  expect(writes).toHaveLength(1);
  expect(disk[0]).toEqual(change());
  expect(latest().action?.label).not.toBe(t("common.undo"));
});

test.each(["merge", "recover", "undo draft"] as const)("%s cannot rebase a local edit, even with an identical timestamp", async (how) => {
  patchDraft({ title: "Keep my draft" });
  if (how === "undo draft") closeQuote();
  if (how === "merge") {
    onWrite = (rows) => rows.map((x) => x.id === first.id ? change() : x);
    await duplicateQuote(second.id);
    onWrite = (rows) => rows;
  } else {
    disk = [change(), second];
    await recoverState(true);
  }
  if (how === "undo draft") action("common.undo")();
  resetLog();
  expect(await saveQuote()).toBeNull();
  expect(writes).toHaveLength(0);
  expect(store.draft.title).toBe("Keep my draft");
  expect(store.quotes[0]).toEqual(change());
});

test("recovery closes a stale numbered preview and cancels the delayed print", async () => {
  vi.useFakeTimers();
  const send = vi.spyOn(window, "print").mockImplementation(() => undefined);
  printQuote(first);
  expect(store.preview).toBe(true);
  disk = [change(), second];
  await recoverState(true);
  await vi.advanceTimersByTimeAsync(60);
  expect(send).not.toHaveBeenCalled();
  expect(store.preview).toBe(false);
  expect(store.previewQuote).toBeNull();
  printQuote(first); // a menu may still hold a reference to yesterday's row
  expect(store.preview).toBe(false);
});

test("a failed list read offers a read-only reload and never resubmits the rejected save", async () => {
  disk = [change(), second];
  patchDraft({ note: "Local" });
  error = "conflict";
  readError = "io";
  expect(await saveQuote()).toBeNull();
  expect(commands).toEqual(["save_quotes", "get_state"]);
  expect(store.quotes[0]).toEqual(first);
  store.view = "quotes";
  mounted = mount(QuotesView);
  const reload = [...mounted.root.querySelectorAll("button")].find((b) => txt(b) === t("quote.reload"));
  expect(reload).toBeTruthy(); // still available after dismissing the toast
  expect(mounted.root.querySelector<HTMLButtonElement>("[data-quote-title]")?.disabled).toBe(true);
  readError = "";
  expect(latest().action?.label).toBe(t("quote.reload"));
  clearToasts();
  reload!.click();
  await settle();
  expect(commands).toEqual(["save_quotes", "get_state", "get_state"]);
  expect(store.quotes[0]).toEqual(change());
  expect(store.draft.note).toBe("Local");
  expect(txt(mounted.root)).toContain("Peer revision");
  expect(txt(mounted.root)).not.toContain(t("quote.reloadFailed"));
});

test("a late recovery cannot replace a newer successful save and its merge base", async () => {
  hold = "get_state";
  const delayed = recoverState(true);
  patchDraft({ title: "Just saved" });
  const saved = await saveQuote();
  release();
  await delayed;
  expect(store.quotes[0]).toEqual(saved);
  expect(seen.quotes).toEqual(disk);
});

test("a conflict received after another draft opens never detaches or rewrites that draft", async () => {
  patchDraft({ title: "Local" });
  disk = [change(), second];
  hold = "save_quotes";
  error = "conflict";
  const save = saveQuote();
  await settle();
  openQuote(second.id);
  patchDraft({ note: "Still here" });
  release();
  expect(await save).toBeNull();
  expect(store.draft).toMatchObject({ quoteId: second.id, note: "Still here" });
  expect(store.quotes).toEqual(disk);
  expect((await saveQuote())?.id).toBe(second.id);
});

test("a lost delete response followed by a missing row cannot earn Undo from a no-op", async () => {
  error = "timeout";
  await deleteQuote(first.id);
  const retry = action("host.tryAgain");
  expect(store.quotes).toEqual([second]); // it may have landed
  disk = [second]; // the new read alone cannot say who deleted it
  await recoverState(true);
  resetLog();
  retry();
  await settle();
  expect(writes).toHaveLength(0);
  expect(toasts.list.some((x) => x.action?.label === t("common.undo"))).toBe(false);
});

test("a lost delete response can still retry when a fresh read proves the original is present", async () => {
  error = "timeout";
  await deleteQuote(first.id);
  const retry = action("host.tryAgain");
  await recoverState(true);
  resetLog();
  retry();
  await settle();
  expect(writes[0]).toEqual({ quotes: [second], base: [first, second] });
  action("common.undo")();
  await settle();
  expect(disk).toEqual([first, second]);
});

test("an expired Undo cannot restore the same revision after a second deletion", async () => {
  await deleteQuote(first.id);
  const old = action("common.undo");
  old();
  await settle();
  expect(disk[0]).toEqual(first);
  resetLog();
  await deleteQuote(first.id);
  const current = action("common.undo");
  old();
  await settle();
  expect(writes).toHaveLength(1);
  expect(disk).toEqual([second]);
  current();
  await settle();
  expect(disk).toEqual([first, second]);
});

test("Retry of a failed Undo cannot adopt or replace a newer revision", async () => {
  await deleteQuote(first.id);
  error = "io";
  action("common.undo")();
  await settle();
  const retry = action("host.tryAgain");
  disk = [change(), second];
  await recoverState(true);
  resetLog();
  retry();
  await settle();
  expect(writes).toHaveLength(0);
  expect(store.quotes).toEqual([change(), second]);
});

test("an unrelated change still allows a refused edit to recover against the same row", async () => {
  const peer = { ...second, note: "Another window" };
  disk = [Object.fromEntries(Object.entries(first).reverse()) as SavedQuote, peer];
  error = "unreadable";
  patchDraft({ note: "Local" });
  expect(await saveQuote()).toMatchObject({ id: first.id, no: first.no, note: "Local" });
  expect(commands).toEqual(["save_quotes", "get_state", "save_quotes"]);
  expect(writes[1]!.base).toEqual([first, peer]);
  expect(disk[1]).toEqual(peer);
});

test("a row menu opened before a recovery cannot delete the newer row", async () => {
  store.view = "quotes";
  mounted = mount(QuotesView);
  const button = mounted.root.querySelector<HTMLButtonElement>('tbody tr [aria-haspopup="menu"]')!;
  button.click();
  await nextTick();
  const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"] .mi')].find((x) => txt(x) === t("quotes.delete"))!;
  expect(remove).toBeTruthy();
  disk = [change(), { ...second, title: "Also changed" }];
  await recoverState(true);
  remove.click();
  await settle();
  expect(writes).toHaveLength(0);
  expect(store.quotes).toEqual(disk);
  expect(latest().action?.label).toBe(t("quote.reload"));
});

test("a peer change to only the frozen sheet invalidates a preview even when the timestamp matches", async () => {
  await previewDraft();
  expect(store.preview).toBe(true);
  await duplicateQuote(second.id);
  expect(store.previewQuote).toEqual(first);
  const newer = { ...first, sheet: { ...first.sheet!, shopName: "Revised" } };
  onWrite = (rows) => rows.map((x) => x.id === first.id ? newer : x);
  await duplicateQuote(second.id);
  expect(store.previewQuote).toBeNull();
  expect(store.preview).toBe(false);
  resetLog();
  await previewDraft();
  await exportQuote("html", first);
  expect(commands).toEqual([]);
  expect(isDirty()).toBe(true);
});

test("a merge reply with a different body never announces the peer's row as this draft's save", async () => {
  patchDraft({ title: "Mine" });
  onWrite = (rows) => rows.map((x) => x.id === first.id ? change() : x);
  expect(await saveQuote()).toBeNull();
  expect(store.quotes[0]).toEqual(change());
  expect(store.draft.title).toBe("Mine");
  expect(latest().tone).toBe("error");
  expect(await saveQuote()).toBeNull();
  expect(writes).toHaveLength(1);
});

test("a timed-out create cannot double as Undo after a later deletion on this page", async () => {
  closeQuote();
  patchDraft({ title: "Late create" });
  error = "timeout";
  expect(await saveQuote()).toBeNull();
  const oldRetry = action("host.tryAgain");
  const late = store.quotes.find((q) => q.title === "Late create")!;
  await deleteQuote(second.id); // publishes the unacknowledged create without advancing the UI counter
  expect(disk).toContainEqual(late);
  resetLog();
  await deleteQuote(late.id);
  const undo = action("common.undo");
  resetLog();
  oldRetry();
  await settle();
  expect(writes).toHaveLength(0);
  expect(disk).not.toContainEqual(late);
  undo();
  await settle();
  expect(disk).toContainEqual(late);
});

test("a pre-conflict read cannot displace the newer reload while both reads are in flight", async () => {
  hold = "get_state";
  const earlier = recoverState(true);
  const deliverEarlier = release;
  disk = [change(), second];
  patchDraft({ title: "Mine" });
  error = "conflict";
  hold = "get_state";
  const save = saveQuote();
  await settle();
  deliverEarlier();
  await earlier;
  release();
  expect(await save).toBeNull();
  expect(store.quotes).toEqual(disk);
  expect(seen.quotes).toEqual(disk);
  expect(store.draft.title).toBe("Mine");
});

test("a delayed save reply cannot rewind a newer read or show a superseded sheet", async () => {
  patchDraft({ title: "Mine" });
  hold = "save_quotes";
  const preview = previewDraft();
  await settle();
  disk = [change(), second];
  await recoverState(true);
  release();
  await preview;
  expect(store.previewQuote).toBeNull();
  expect(store.preview).toBe(false);
  expect(store.quotes).toEqual(disk);
  expect(seen.quotes).toEqual(disk);
  expect(store.draft.title).toBe("Mine");
});

test("an acknowledged edit never flashes a conflict to the user", async () => {
  const states: string[] = [];
  const stop = watch(exportBlock, (value) => states.push(value));
  try {
    patchDraft({ title: "Mine" });
    expect((await saveQuote())?.no).toBe(first.no);
    await nextTick();
    expect(states).not.toContain("quote.conflictDraft");
  } finally { stop(); }
});

test("a blocked reload keeps the old list and settings flags until a readable reply arrives", async () => {
  store.unreadable = ["settings"];
  store.noLock = ["settings"];
  error = "conflict";
  readState = { quotes: null, unreadable: ["quotes"] };
  patchDraft({ note: "Local" });
  expect(await saveQuote()).toBeNull();
  expect(store.quotes).toEqual([first, second]);
  expect(seen.quotes).toEqual([first, second]);
  expect(store.unreadable).toEqual(["settings", "quotes"]);
  const reload = action("quote.reload");
  readState = { quotes: null }; // absent file is a valid empty list
  hold = "get_state";
  reload();
  patchDraft({ note: "Typed during reload" });
  release();
  await settle();
  expect(store.unreadable).toEqual(["settings"]);
  expect(store.noLock).toEqual(["settings"]);
  expect(store.quotes).toEqual([]);
  expect(seen.quotes).toBeNull();
  expect(store.draft.note).toBe("Typed during reload");
  expect(store.view).toBe("quotes");
  expect(toasts.list.some((x) => x.tone === "error")).toBe(false);
  expect(writes).toHaveLength(1);
});

test("Undo never inserts a duplicate id over a newly quarantined row", async () => {
  await deleteQuote(first.id);
  const undo = action("common.undo");
  const bad = { id: first.id, no: first.no, damaged: true };
  readState = { quotes: [bad, second] };
  await recoverState(true);
  resetLog();
  undo();
  await settle();
  expect(writes).toHaveLength(0);
  expect(store.quarantined).toEqual([bad]);
  expect(store.quotes).toEqual([second]);
});

test.each(["delete", "duplicate"] as const)("a timed-out %s keeps only confirmed rows until an explicit reload", async (op) => {
  store.view = "quotes";
  mounted = mount(QuotesView);
  const list = mounted.root;
  const titles = () => list.querySelectorAll<HTMLButtonElement>("[data-quote-title]");
  error = "timeout";
  if (op === "delete") await deleteQuote(first.id);
  else await duplicateQuote(first.id);
  clearToasts();
  await nextTick();
  expect(disk).toEqual([first, second]);
  expect(titles()).toHaveLength(2);
  expect([...titles()].filter((b) => b.disabled)).toHaveLength(op === "delete" ? 1 : 0);
  const reload = [...list.querySelectorAll("button")].find((b) => txt(b) === t("quote.reload"));
  expect(reload).toBeTruthy();
  reload!.click();
  await settle();
  expect(commands).toEqual(["save_quotes", "get_state"]);
  expect([...titles()].every((b) => !b.disabled)).toBe(true);
  expect(store.quotes).toEqual(disk);
  expect(writes).toHaveLength(1);
});
