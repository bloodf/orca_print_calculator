// Review 2026-12: malformed host messages, missing host, timeouts, listener bookkeeping.
import { afterEach, describe, expect, test, vi } from "vitest";
import { BridgeError, call, errorCode, on } from "../src/bridge";

type Deliver = (m: unknown) => void;
function install(onPost: (m: Record<string, unknown>, deliver: Deliver) => void): Deliver {
  const handlers: Deliver[] = [];
  const deliver: Deliver = (m) => handlers.forEach((h) => h(m));
  window.orca = { postMessage: (m: unknown) => onPost(m as Record<string, unknown>, deliver), onMessage: (cb: Deliver) => { handlers.push(cb); } } as never;
  return deliver;
}
afterEach(() => { delete window.orca; vi.useRealTimers(); });

describe("bridge edges", () => {
  test("no host: call rejects with no_host, never hangs", async () => {
    delete window.orca;
    await expect(call("get_state", {})).rejects.toMatchObject({ code: "no_host" });
  });

  test("garbage, non-objects, unknown ids and stray types are ignored; the real answer still lands", async () => {
    let id = 0;
    const deliver = install((m) => { id = m.id as number; });
    const p = call("get_state", {});
    for (const junk of ["{not json", "null", "42", null, undefined, 7, [], { type: "res", id: 99999, ok: true }, { type: "other", id }, { type: "event" }]) deliver(junk);
    deliver(JSON.stringify({ type: "res", id, ok: true, data: { fine: 1 } }));
    await expect(p).resolves.toEqual({ fine: 1 });
  });

  test("a failed res without a code rejects as host_error; a duplicate res is dropped", async () => {
    let id = 0;
    const deliver = install((m) => { id = m.id as number; });
    const p = call("save_quotes", { quotes: [] });
    deliver({ type: "res", id, ok: false });
    deliver({ type: "res", id, ok: true, data: {} });
    await expect(p).rejects.toMatchObject({ name: "BridgeError", code: "host_error" });
  });

  test("timeout rejects with timeout and a late answer is ignored", async () => {
    vi.useFakeTimers();
    let id = 0;
    const deliver = install((m) => { id = m.id as number; });
    const p = call("get_state", {}, 50);
    const seen = p.catch((e: unknown) => errorCode(e));
    vi.advanceTimersByTime(51);
    expect(await seen).toBe("timeout");
    expect(() => deliver({ type: "res", id, ok: true, data: 1 })).not.toThrow();
  });

  test("timeout 0 means no timer", async () => {
    vi.useFakeTimers();
    let id = 0;
    const deliver = install((m) => { id = m.id as number; });
    const p = call("get_state", {}, 0);
    vi.advanceTimersByTime(10_000_000);
    deliver({ type: "res", id, ok: true, data: "late but fine" });
    await expect(p).resolves.toBe("late but fine");
  });

  test("postMessage throwing: an Error passes through, anything else becomes host_error", async () => {
    install(() => { throw new Error("boom"); });
    await expect(call("get_state", {})).rejects.toThrow("boom");
    install(() => { throw "string"; });
    await expect(call("get_state", {})).rejects.toMatchObject({ code: "host_error" });
  });

  test("errorCode of any value", () => {
    expect(errorCode(new BridgeError("x"))).toBe("x");
    expect(errorCode(new Error("m"))).toBe("m");
    expect(errorCode("s")).toBe("host_error");
    expect(errorCode(undefined)).toBe("host_error");
  });

  test("on() unsubscribe stops delivery; other listeners keep theirs", async () => {
    const deliver = install(() => {});
    await call("get_state", {}, 1).catch(() => {}); // registers the dispatcher
    const a: unknown[] = [], b: unknown[] = [];
    const offA = on("review-evt", (d) => a.push(d));
    on("review-evt", (d) => b.push(d));
    deliver({ type: "event", name: "review-evt", data: 1 });
    offA();
    deliver({ type: "event", name: "review-evt", data: 2 });
    deliver({ type: "event", name: "nobody-listens", data: 3 });
    expect(a).toEqual([1]);
    expect(b).toEqual([1, 2]);
  });
});
