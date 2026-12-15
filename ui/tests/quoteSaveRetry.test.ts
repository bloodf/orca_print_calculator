// Hold the reply separately from the write. The host may already have assigned a different number.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clearToasts, toastList } from "@orca-plugins/ui-foundation/src/components/toast";
import { BridgeError, call } from "../src/bridge";
import QuoteActions from "../src/components/quotes/QuoteActions.vue";
import { draftConflict, hasUnsavedWork, isDirty, savedOf, stable } from "../src/state/dirty";
import { openQuote, saveBusy, saveQuote } from "../src/state/quotes";
import { acceptQuotes, patchDraft, recoverState, resetDraft, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import { mount, txt } from "./priceKit";
import { plate, sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn() }));
type Write = { quotes: SavedQuote[]; base: SavedQuote[] };
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const writes: Write[] = [];
let disk: SavedQuote[], first: SavedQuote, other: SavedQuote;
let outcome: "io" | "timeout" | "conflict" | undefined;
let hold: Promise<void> | undefined;
let mounted: ReturnType<typeof mount> | undefined;
const action = (label: string) => {
  const item = toastList.list.find((x) => x.action?.label === label);
  expect(item, label).toBeDefined();
  return item!.action!.run;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
function delayReply() {
  let release!: () => void;
  hold = new Promise<void>((resolve) => { release = resolve; });
  return release;
}

beforeEach(async () => {
  sale();
  acceptQuotes([]);
  store.pendingPlates = null;
  disk = [];
  hold = outcome = undefined;
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  vi.mocked(call).mockImplementation((async (cmd: string, args: Write) => {
    if (cmd === "get_state") return { quotes: copy(disk) };
    if (cmd !== "save_quotes") return {};
    const request = copy(args);
    writes.push(request);
    const error = outcome, gate = hold;
    outcome = hold = undefined;
    // As in prepare_quotes, only the issued number can differ on an already committed retry.
    let stale = false;
    for (const row of request.quotes) {
      const base = request.base.find((x) => x.id === row.id);
      const current = disk.find((x) => x.id === row.id);
      if (stable(row) !== stable(base) && stable(current) !== stable(base)
        && (!current || stable({ ...row, no: current.no }) !== stable(current))) stale = true;
    }
    if (!stale && (!error || error === "timeout")) {
      disk = request.quotes.map((q) => ({ ...q, no: disk.find((x) => x.id === q.id)?.no ?? q.no + 3 }));
    }
    const reply = copy(disk);
    await gate;
    if (stale || error) throw new BridgeError(stale ? "conflict" : error!);
    return { quotes: reply };
  }) as never);
  patchDraft({ title: "Original" });
  first = (await saveQuote())!;
  patchDraft({ title: "Other" });
  other = (await saveQuote(true))!;
  openQuote(first.id);
  writes.length = 0;
  clearToasts();
});
afterEach(() => {
  if (mounted) { mounted.app.unmount(); mounted.root.remove(); mounted = undefined; }
  clearToasts();
  vi.useRealTimers();
});

test.each(["conflict", "io", "timeout", "success"] as const)("a pending edit remains undoable across a switch and late %s", async (result) => {
  mounted = mount(QuoteActions);
  patchDraft({ title: "Local", quantity: 3, customer: "Studio", note: "Keep me" });
  store.pendingPlates = [plate(250)];
  if (result === "conflict") disk[0] = { ...first, title: "Peer" };
  else if (result !== "success") outcome = result;
  const release = delayReply();
  const save = saveQuote();
  await settle();
  const { root } = mounted;
  const whileHeld = {
    dirty: isDirty(), protected: hasUnsavedWork(), badge: txt(root.querySelector(".saved")),
    link: [...root.querySelectorAll("button")].some((b) => txt(b) === "See in Quotes" && !b.disabled),
    busy: root.querySelector("#qa-save")?.getAttribute("aria-busy"), saved: copy(savedOf()),
  };
  const original = copy(store.draft);
  openQuote(other.id);
  const active = copy(store.draft);
  release();
  const saved = await save;
  expect(whileHeld).toEqual({ dirty: true, protected: true, badge: "", link: true, busy: "true", saved: first });
  expect(store.draft).toEqual(active);
  action("Undo")();
  expect(store.draft).toEqual(saved ? { ...original, quoteRevision: stable(saved) } : original);
  expect(store.pendingPlates).toEqual([plate(250)]);
  expect(isDirty()).toBe(!saved);
  expect(draftConflict.value).toBe(result === "conflict");
  if (result === "conflict") {
    expect(await saveQuote()).toBeNull();
    expect(writes).toHaveLength(1);
    expect(disk[0]!.title).toBe("Peer");
  } else if (!saved) {
    expect((await saveQuote())!.id).toBe(first.id);
    expect(writes[1]).toEqual(writes[0]);
  }
});

test.each(["new", "edit", "copy"] as const)("the primary action replays the full timed-out %s request once", async (kind) => {
  if (kind === "new") resetDraft();
  patchDraft({ title: "Invoice" });
  outcome = "timeout";
  expect(await saveQuote(kind === "copy")).toBeNull();
  const issued = copy(disk);
  const old = action("Try again");
  expect(isDirty()).toBe(true);
  vi.setSystemTime(new Date("2026-01-01T00:01:00Z"));
  const save = saveQuote(kind === "copy");
  old();
  const saved = await save;
  old();
  await settle();
  expect(writes).toEqual([writes[0], writes[0]]);
  expect(disk).toEqual(issued);
  expect(saved).toEqual(issued.find((x) => x.title === "Invoice"));
  expect(store.draft.quoteRevision).toBe(stable(saved));
  expect(isDirty()).toBe(false);
  expect(draftConflict.value).toBe(false);
});

test.each(["io", "timeout"] as const)("a revised copy after %s keeps the user's edits and the reserved id", async (code) => {
  patchDraft({ title: "Copy" });
  outcome = code;
  const release = delayReply();
  const saving = saveQuote(true);
  await settle();
  patchDraft({ note: "Changed in flight", quantity: 7 });
  release();
  expect(await saving).toBeNull();
  const stale = action("Try again");
  const sent = writes[0]!.quotes[2]!;
  vi.setSystemTime(new Date("2026-01-01T00:02:00Z"));
  const saved = await saveQuote(true);
  const count = writes.length;
  stale();
  await settle();
  expect(writes).toHaveLength(count);
  expect(saved).toMatchObject({ id: sent.id, createdAt: sent.createdAt, note: "Changed in flight", input: { quantity: 7 } });
  expect(disk).toEqual([first, other, saved]);
  expect(store.draft.quoteId).toBe(sent.id);
  expect(isDirty()).toBe(false);
});

test("the new draft retains edits and its issued identity when Undo follows a late success", async () => {
  resetDraft();
  patchDraft({ title: "First version" });
  const release = delayReply();
  const save = saveQuote();
  await settle();
  patchDraft({ note: "Typed after Save" });
  openQuote(other.id);
  release();
  const published = (await save)!;
  expect(store.draft.quoteId).toBe(other.id);
  action("Undo")();
  expect(store.draft).toMatchObject({ quoteId: published.id, note: "Typed after Save", quoteRevision: stable(published) });
  expect(isDirty()).toBe(true);
  expect((await saveQuote())!.id).toBe(published.id);
  expect(disk).toHaveLength(3);
  expect(disk[2]!.note).toBe("Typed after Save");
});

test("a retained copy retry is spent as soon as the next attempt starts, even if that also fails", async () => {
  outcome = "io";
  await saveQuote(true);
  const old = action("Try again");
  const release = delayReply();
  outcome = "io";
  const save = saveQuote(true);
  await settle();
  old();
  release();
  await save;
  await settle();
  expect(writes).toHaveLength(2);
  expect(disk).toEqual([first, other]);
  const retry = action("Try again");
  retry();
  retry();
  await settle();
  expect(saveBusy.value).toBe(false);
  expect(disk).toEqual([first, other, expect.objectContaining({ id: writes[0]!.quotes[2]!.id })]);
  expect(writes).toHaveLength(3);
});

test("an unrelated refresh confirming a renumbered create cannot cause a second create", async () => {
  resetDraft();
  patchDraft({ title: "Renumbered" });
  outcome = "timeout";
  await saveQuote();
  const issued = disk[2]!;
  await recoverState("quotes");
  expect(await saveQuote()).toEqual(issued);
  expect(store.draft.quoteId).toBe(issued.id);
  expect(writes).toHaveLength(1);
  expect(isDirty()).toBe(false);
});

test("a peer revision after a lost create requires explicit conflict recovery", async () => {
  resetDraft();
  patchDraft({ title: "Keep local" });
  outcome = "timeout";
  await saveQuote();
  const peer = { ...disk[2]!, title: "Peer" };
  disk[2] = peer;
  expect(await saveQuote()).toBeNull();
  expect(store.draft.title).toBe("Keep local");
  expect(draftConflict.value).toBe(true);
  expect(await saveQuote()).toBeNull();
  expect(writes).toHaveLength(2);
  expect(disk).toEqual([first, other, peer]);
  const saved = await saveQuote(true);
  expect(saved!.id).not.toBe(peer.id);
  expect(disk).toEqual([first, other, peer, saved]);
});

test.each(["io", "timeout"] as const)("the visible primary retires its %s error after saving changed fields", async (code) => {
  mounted = mount(QuoteActions);
  patchDraft({ title: "Unconfirmed" });
  outcome = code;
  await saveQuote(true);
  const old = action("Try again");
  patchDraft({ title: "Publish this version" });
  const button = mounted.root.querySelector<HTMLButtonElement>("#qa-save")!;
  expect(txt(button)).toBe("Save as new");
  button.click();
  await settle();
  const count = writes.length;
  expect(disk[2]!.title).toBe("Publish this version");
  expect(toastList.list.some((x) => x.action?.label === "Try again")).toBe(false);
  old();
  await settle();
  expect(writes).toHaveLength(count);
});

test("temporarily unreadable storage does not consume a lost create's identity", async () => {
  resetDraft();
  patchDraft({ title: "Slow save" });
  outcome = "timeout";
  await saveQuote();
  const issued = disk[2]!;
  store.unreadable = ["quotes"];
  try { expect(await saveQuote()).toBeNull(); } finally { store.unreadable = []; }
  expect(writes).toHaveLength(1);
  expect(await saveQuote()).toEqual(issued);
  expect(writes[1]).toEqual(writes[0]);
  expect(disk).toEqual([first, other, issued]);
});

test("a retry started from another quote is still single-flight after Undo", async () => {
  patchDraft({ note: "Recover this copy" });
  outcome = "io";
  await saveQuote(true);
  const again = action("Try again");
  openQuote(other.id);
  const release = delayReply();
  again();
  await settle();
  action("Undo")();
  const busy = saveBusy.value;
  const save = saveQuote(true);
  release();
  const issued = await save;
  await settle();
  expect(busy).toBe(true);
  expect(writes).toHaveLength(2);
  expect(disk).toEqual([first, other, issued]);
  expect(store.draft.quoteId).toBe(issued!.id);
  expect(toastList.list.some((x) => x.title.includes("changed or was deleted"))).toBe(false);
});

test("more typing while resolving an unknown outcome stays dirty against the actual issued row", async () => {
  resetDraft();
  patchDraft({ title: "Sent" });
  outcome = "timeout";
  await saveQuote();
  const issued = disk[2]!;
  patchDraft({ title: "Requested revision" });
  const release = delayReply();
  const save = saveQuote();
  await settle();
  patchDraft({ title: "Later change", quantity: 9 });
  release();
  const record = await save;
  expect(record).toMatchObject({ id: issued.id, no: issued.no, title: "Requested revision" });
  expect(disk).toEqual([first, other, record]);
  expect(store.draft).toMatchObject({ quoteId: issued.id, quoteRevision: stable(record), title: "Later change", quantity: 9 });
  expect(isDirty()).toBe(true);
  expect((await saveQuote())!.id).toBe(issued.id);
  expect(disk).toHaveLength(3);
  expect(disk[2]!.input.quantity).toBe(9);
});

test.each(["edit", "new", "copy", "switched copy"] as const)("reopening a provisional %s keeps the working draft until the host replies", async (kind) => {
  mounted = mount(QuoteActions);
  if (kind === "new") resetDraft();
  patchDraft({ title: "Sent" });
  const release = delayReply();
  const saving = saveQuote(kind.endsWith("copy"));
  await settle();
  const id = writes[0]!.quotes.find((q) => q.title === "Sent")!.id;
  patchDraft({ note: "Still typing", quantity: 8 });
  const local = copy(store.draft);
  if (kind === "switched copy") openQuote(other.id);
  openQuote(id);
  await settle();
  const shown = { draft: copy(store.draft), protected: hasUnsavedWork(), badge: txt(mounted.root.querySelector(".saved")) };
  release();
  const issued = await saving;
  expect(shown).toEqual({ draft: local, protected: true, badge: "" });
  expect(store.draft).toMatchObject({ quoteId: id, quoteRevision: stable(issued), note: "Still typing", quantity: 8 });
  expect(isDirty()).toBe(true);
  expect((await saveQuote())!.id).toBe(id);
  expect(disk).toHaveLength(kind === "edit" ? 2 : 3);
});

test("resolving a timeout never announces the older revision as success for a failed update", async () => {
  patchDraft({ title: "Sent" });
  outcome = "timeout";
  await saveQuote(true);
  const issued = disk[2]!;
  patchDraft({ title: "Latest" });
  const release = delayReply();
  const saving = saveQuote(true);
  await settle();
  outcome = "io";
  release();
  expect(await saving).toBeNull();
  expect(disk).toEqual([first, other, issued]);
  expect(store.draft).toMatchObject({ quoteId: issued.id, quoteRevision: stable(issued), title: "Latest" });
  expect(isDirty()).toBe(true);
  expect(toastList.list.some((x) => /^Quote #\d+ saved$/.test(x.title))).toBe(false);
  action("Try again")();
  await settle();
  expect(writes[3]).toEqual(writes[2]);
  expect(disk[2]).toMatchObject({ id: issued.id, no: issued.no, title: "Latest" });
  expect(isDirty()).toBe(false);
});

test.each(["before", "after"])("Undo %s the lost receipt cannot reactivate a revised write across a switch", async (timing) => {
  patchDraft({ title: "Sent" });
  outcome = "timeout";
  await saveQuote(true);
  const issued = disk[2]!;
  patchDraft({ title: "Revised" });
  const reply = delayReply();
  const saving = saveQuote(true);
  await settle();
  openQuote(other.id);
  let release!: () => void;
  const settings = new Promise<void>((resolve) => { release = resolve; });
  let flushing = false;
  vi.mocked(call).mockImplementationOnce((async (cmd: string) => {
    flushing = cmd === "save_settings";
    await settings;
    return {};
  }) as never);
  if (timing === "before") action("Undo")();
  reply();
  await settle();
  if (timing === "after") action("Undo")();
  const busy = saveBusy.value;
  release();
  const result = await saving;
  expect(flushing).toBe(true);
  expect(writes).toEqual([writes[0], writes[0]]);
  expect(result).toBeNull();
  expect(busy).toBe(false);
  expect(store.draft).toMatchObject({ title: "Revised", quoteId: issued.id, quoteRevision: stable(issued) });
  expect(isDirty()).toBe(true);
  expect((await saveQuote())!.id).toBe(issued.id);
  expect(disk[2]).toMatchObject({ title: "Revised", id: issued.id, no: issued.no });
  expect(writes).toHaveLength(3);
});
