// OrcaSlicer shows its network prompt only on its UI thread. The host fetches Spoolman on a worker, so the first request to an
// address it was never granted comes back "denied" without asking; the host then probes on the UI thread at the next request
// (host.py cmd_spoolman_fetch). That next request is made here at once, once per address per page, so the prompt appears
// without a second click (CALC-018). A "No" then stays denied until the user asks again.
import { call, errorCode } from "./bridge";
import type { SpoolmanData } from "./state/types";

const retried = new Set<string>();

export async function spoolmanFetch(url: string): Promise<SpoolmanData> {
  try {
    return await call("spoolman_fetch", { url });
  } catch (e) {
    if (errorCode(e) !== "denied" || retried.has(url)) throw e;
    retried.add(url);
    return call("spoolman_fetch", { url });
  }
}
