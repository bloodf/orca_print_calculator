// CALC-018: OrcaSlicer can only show its network prompt on its UI thread. The first fetch of a new address runs on a worker
// and comes back "denied" before the user was asked; the host then probes on the UI thread at the next request. The page
// makes that next request itself, once per address, so the prompt appears without a second click.
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn() }));
import { BridgeError, call } from "../src/bridge";
import { spoolmanFetch } from "../src/spoolmanFetch";
import { spoolmanErrorMessage } from "../src/components/settings/spoolmanError";
import { spoolman } from "../src/mock/fixtures";

const A = "http://10.0.0.1:7912";
const B = "http://10.0.0.2:7912";
const fetches = () => vi.mocked(call).mock.calls.filter(([cmd]) => cmd === "spoolman_fetch").map(([, args]) => (args as { url: string }).url);

beforeEach(() => { vi.mocked(call).mockReset(); });

describe("first Spoolman request to a new address", () => {
  test("denied, then asked again at once: the host's UI-thread probe shows OrcaSlicer's prompt and a Yes connects", async () => {
    vi.mocked(call).mockRejectedValueOnce(new BridgeError("denied")).mockResolvedValueOnce(spoolman() as never);
    await expect(spoolmanFetch(A)).resolves.toEqual(spoolman());
    expect(fetches()).toEqual([A, A]);
  });
  test("a No to the prompt is reported, and that address is not asked again on its own in this page", async () => {
    vi.mocked(call).mockRejectedValue(new BridgeError("denied"));
    await expect(spoolmanFetch(B)).rejects.toMatchObject({ code: "denied" });
    expect(fetches()).toEqual([B, B]);
    await expect(spoolmanFetch(B)).rejects.toMatchObject({ code: "denied" });
    expect(fetches()).toEqual([B, B, B]);
  });
  test("two requests denied together share the one retry, so both get the prompt's answer", async () => {
    const C = "http://10.0.0.4:7912";
    let n = 0;
    vi.mocked(call).mockImplementation((async () => { n += 1; if (n <= 2) throw new BridgeError("denied"); return spoolman(); }) as never);
    const [a, b] = await Promise.all([spoolmanFetch(C), spoolmanFetch(C)]);
    expect(a).toEqual(spoolman());
    expect(b).toEqual(spoolman());
    expect(fetches()).toEqual([C, C, C]);
  });
  test("other errors are not retried", async () => {
    vi.mocked(call).mockRejectedValue(new BridgeError("timeout"));
    await expect(spoolmanFetch("http://10.0.0.3:7912")).rejects.toMatchObject({ code: "timeout" });
    expect(fetches()).toHaveLength(1);
  });
  test("the denied message is for a user who said no, not a request to save the address again", () => {
    expect(spoolmanErrorMessage("denied")).not.toMatch(/save the address/i);
    expect(spoolmanErrorMessage("denied")).toMatch(/Yes/);
  });
});
