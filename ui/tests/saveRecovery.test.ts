import { beforeEach, expect, test, vi } from "vitest";
import { clearToasts, toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { BridgeError, call } from "../src/bridge";
import { isDirty } from "../src/state/dirty";
import { deleteQuote, duplicateQuote, openQuote, saveQuote } from "../src/state/quotes";
import { resetDraft, store } from "../src/state/store";
import type { SavedQuote } from "../src/state/types";
import { sale } from "./saleKit";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn() }));
let fail: "io" | "timeout" | null;
let writes: SavedQuote[][];
let disk: SavedQuote[];
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const retry = async () => {
  const t = toasts.list.find((x) => x.action?.label === "Try again");
  expect(t).toBeTruthy();
  t!.action!.run();
  await new Promise((resolve) => setTimeout(resolve, 0));
};
beforeEach(() => {
  sale();
  clearToasts();
  writes = [];
  disk = [];
  fail = null;
  vi.mocked(call).mockImplementation((async (cmd: string, args: { quotes: SavedQuote[] }) => {
    if (cmd !== "save_quotes") return {};
    const rows = copy(args.quotes);
    writes.push(rows);
    if (fail === "io") throw new BridgeError(fail);
    // The host owns numbering. Another window already used the first six numbers.
    disk = rows.map((q, i) => ({ ...q, no: disk.find((x) => x.id === q.id)?.no ?? i + 7 }));
    if (fail === "timeout") throw new BridgeError(fail);
    return { quotes: copy(disk) };
  }) as never);
});

test.each(["io", "timeout"] as const)("Try again after %s attaches exactly the saved id and advances the returned number", async (reason) => {
  fail = reason;
  expect(await saveQuote()).toBeNull();
  const id = writes[0]![0]!.id;
  expect(disk).toHaveLength(reason === "timeout" ? 1 : 0);
  fail = null;
  await retry();
  expect(disk[0]!.id).toBe(id);
  expect(store.draft.quoteId).toBe(id);
  expect(isDirty()).toBe(false);
  expect(store.settings.sheet.nextNo).toBe(8);
  store.draft.title = "Revised";
  await saveQuote();
  expect(disk).toHaveLength(1);
  expect(disk[0]).toMatchObject({ id, no: 7, title: "Revised" });
});

test("a successful retry after another draft opens never takes it over", async () => {
  const old = (await saveQuote())!;
  resetDraft();
  store.draft.title = "Failed";
  fail = "io";
  await saveQuote();
  const failed = writes[1]![1]!.id;
  openQuote(old.id);
  fail = null;
  await retry();
  expect(store.draft.quoteId).toBe(old.id);
  expect(disk[1]).toMatchObject({ id: failed, no: 8, title: "Failed" });
  expect(store.settings.sheet.nextNo).toBe(9);
});

test("duplicate retry keeps the same id and leaves the original attached", async () => {
  const old = (await saveQuote())!;
  fail = "io";
  await duplicateQuote(old.id);
  const failed = writes[1]![1]!.id;
  fail = null;
  await retry();
  expect(disk.map((q) => q.id)).toEqual([old.id, failed]);
  expect(store.settings.sheet.nextNo).toBe(9);
  expect(store.draft.quoteId).toBe(old.id);
});

test("retrying a delete still provides Undo", async () => {
  const q = (await saveQuote())!;
  fail = "io";
  await deleteQuote(q.id);
  fail = null;
  await retry();
  expect(disk).toHaveLength(0);
  const undo = toasts.list.find((x) => x.action?.label === "Undo");
  expect(undo).toBeTruthy();
  undo!.action!.run();
  await vi.waitFor(() => expect(disk[0]?.id).toBe(q.id));
});

test("Save after a lost reply updates the pending identity and an older toast cannot revert it", async () => {
  fail = "timeout";
  await saveQuote();
  const id = disk[0]!.id;
  store.draft.title = "Edited while offline";
  fail = null;
  await saveQuote();
  await retry();
  expect(disk).toHaveLength(1);
  expect(disk[0]).toMatchObject({ id, title: "Edited while offline" });
  expect(store.draft.quoteId).toBe(id);
});
