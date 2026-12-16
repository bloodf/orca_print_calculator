// Sliced-file import (docs/ux.md §5.3 ImportButton): check, read with progress, send, map errors. Failure leaves plates untouched.
import { reactive } from "vue";
import { call, errorCode } from "../../bridge";
import { bytes } from "../../format";
import { t } from "../../i18n";
import { applyImported, locale } from "../../state/store";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import { base64, slimZip } from "./slimZip";

export const MAX_BYTES = 100 * 1024 * 1024;
export const importState = reactive({ phase: "idle" as "idle" | "reading" | "parsing", name: "", size: 0, loaded: 0, total: 0 });
let active: AbortController | null = null;

/** Error text for a file that must not be read at all, else null. */
export function checkFile(f: { name: string; size: number }): string | null {
  if (!/\.3mf$/i.test(f.name)) return t("import.error.notThreeMf");
  if (f.size > MAX_BYTES) return t("import.error.tooBig", { size: bytes(f.size, locale.value) });
  return null;
}

export function errorText(code: string, size: number): string {
  if (code === "not_zip") return t("import.error.notThreeMf");
  if (code === "no_slice_info") return t("import.error.notSliced");
  if (code === "too_big") return t("import.error.tooBig", { size: bytes(size, locale.value) });
  if (code === "too_large") return t("import.error.sliceTooBig");
  if (code === "timeout") return t("import.error.timeout");
  return t("import.error.unreadable");
}

const fail = (text: string): void => { showToast({ title: text, tone: "error" }); };

export function cancelImport(): void {
  const job = active;
  if (!job) return;
  active = null;
  importState.phase = "idle";
  job.abort();
}

/** Whole-file fallback for an unreadable directory. Cancellation settles even before FileReader starts. */
function readFile(file: File, signal: AbortSignal): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    signal.onabort = () => { resolve(null); reader.abort(); };
    reader.onprogress = (e) => {
      if (!signal.aborted && e.lengthComputable) Object.assign(importState, { loaded: e.loaded, total: e.total });
    };
    reader.onabort = () => resolve(null);
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const url = String(reader.result ?? "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export async function importFile(file: File): Promise<void> {
  if (importState.phase !== "idle") return;
  const bad = checkFile(file);
  if (bad) { fail(bad); return; }
  const job = new AbortController();
  active = job;
  const { signal } = job;
  Object.assign(importState, { phase: "reading", name: file.name, size: file.size, loaded: 0, total: file.size });
  try {
    // Only metadata crosses the bridge when the ZIP can be read here (CALC-006).
    const slim = await slimZip(file, signal);
    if (signal.aborted) return;
    const b64 = slim ? base64(slim) : await readFile(file, signal);
    signal.onabort = null;
    if (signal.aborted || b64 === null) return;
    importState.phase = "parsing";
    const d = await call("import_sliced", { name: file.name, b64 });
    if (signal.aborted) return; // parsing already sent to the host cannot be interrupted
    if (Array.isArray(d?.plates) && d.plates.length > 0) applyImported(d.plates);
    else fail(t("import.error.notSliced"));
  } catch (e) {
    if (!signal.aborted) fail(errorText(errorCode(e), file.size));
  } finally {
    if (active === job) { active = null; importState.phase = "idle"; }
  }
}
