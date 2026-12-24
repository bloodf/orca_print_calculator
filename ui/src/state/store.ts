// The one reactive store (docs/ux.md §5.1, §7). Plain Vue reactive + computed; every update replaces, never mutates.
// Quote actions live in state/quotes.ts.
import { computed, reactive, shallowReactive, watch } from "vue";
import { autoRefresh, cleanEvery, userBusy } from "../autorefresh";
import { call, errorCode, on, ready, type HostEvent, type PlatesEvent, type ReadError } from "../bridge";
import { filesText } from "../files";
import { failText } from "../hostError";
import { currentLocale, intlLocale, setLocale, t, type Lang, type Locale } from "../i18n";
import { defaultSettings, keepPlateControls, mergeSettings, newDraft, resetNames, shiftPlateControls } from "./defaults";
import { deriveQuote, failedDerive, pruneSlotSpools, safeDigits } from "./derive";
import { changeDraft } from "./draftUndo";
import { keepManual } from "./manual";
import { revisionOf, settleReadReceipt, stable } from "./dirty";
import { showToast } from "@orca-plugins/ui-foundation/src/components";
import { parseQuotes } from "./validate";
import { spoolmanFetch } from "../spoolmanFetch";
import type { Draft, HostInfo, HostPlate, HostState, OverridableKey, Defaults, SavedQuote, Settings, SpoolerInfo, SpoolmanData, SpoolmanState, View } from "./types";

export type Status = "loading" | "ready" | "error";
const EMPTY_HOST: HostInfo = { projectName: null, printerModel: null, printerVendor: null, pluginVersion: "" };
/** First-run currency from the resolved language (OrcaSlicer's, else the browser's); a saved currency always wins. Spanish spans many currencies: USD. */
const FIRST_CURRENCY: Partial<Record<Locale, string>> = { "pt-BR": "BRL", de: "EUR", "zh-CN": "CNY", pl: "PLN", ru: "RUB", it: "EUR" };
export const guessCurrency = (): string => FIRST_CURRENCY[currentLocale()] ?? "USD";

const initialQuotes: SavedQuote[] = [];
export const store = reactive({
  status: "loading" as Status,
  error: null as string | null,
  view: "calc" as View,
  preview: false,
  previewQuote: null as SavedQuote | null,
  host: EMPTY_HOST,
  plates: [] as HostPlate[],
  /** A live slice that arrived while imported or saved plates are on screen (shown as "New slice" with "Use it"). */
  pendingPlates: null as HostPlate[] | null,
  /** The last slice whose G-code the host couldn't read: a banner until a later plates event comes without one. */
  readError: null as ReadError | null,
  settings: defaultSettings(null, "Direct"),
  /** The write queue retains unacknowledged edits for a safe retry. Show only the last confirmed list. */
  quotes: initialQuotes,
  confirmedQuotes: initialQuotes,
  quotesNeedReload: false,
  /** Rows of quotes.json that could not be read: counted for a notice, and written back untouched on every save. */
  skippedQuotes: 0,
  /** Settings from the file that were invalid and reset to built-ins: shown once, then dismissed. */
  settingsReset: [] as string[],
  /** Saved files the host could not read ("settings", "quotes"): a persistent banner, no first run, nothing is written. */
  unreadable: [] as string[],
  /** Of those, the ones not read only because the host had no storage folder yet: read again before any save. */
  unloaded: [] as string[],
  /** Of `unloaded`: files another OrcaSlicer window held when the host read them; asked again by itself. */
  busy: [] as string[],
  /** Files on a folder that cannot lock: never written, so other windows' work is safe. */
  noLock: [] as string[],
  /** Where export_file writes (null until the host has a storage folder), and the path of this page's last export. CALC-014 */
  exportsDir: null as string | null,
  lastExport: null as string | null,
  quarantined: [] as unknown[],
  spooler: null as SpoolerInfo,
  spoolerLooked: [] as string[],
  /** Spooler on the plugin mesh: running, stale, other_process, newer, incompatible, update or absent ("" from an older host). */
  spoolerState: "" as string,
  spoolman: { state: "unset" as SpoolmanState, data: { currency: null, filaments: [], spools: [] } as SpoolmanData, error: null as string | null },
  draft: newDraft(defaultSettings(null, "Direct")),
  saveStatus: "idle" as "idle" | "saved" | "error",
});

// ---- derived (docs/ux.md §5.1 derive.ts computeds) ----
// A saved quote that is open keeps its own currency; otherwise Spoolman, the saved setting, then the host locale.
export const currency = computed(() => store.draft.currency ?? store.spoolman.data.currency ?? store.settings.currency ?? guessCurrency());
export const liveCurrency = computed(() => store.spoolman.data.currency ?? store.settings.currency ?? guessCurrency());
export const canApplySettings = computed(() => currency.value === liveCurrency.value
  && (!store.settings.defaultsCurrency || store.settings.defaultsCurrency === liveCurrency.value));
export const pricingSettings = computed(() => store.draft.applied ? { ...store.settings, ...store.draft.applied.settings } : store.settings);
export const pricingHost = computed(() => store.draft.applied ? { ...store.host, ...store.draft.applied.printer } : store.host);
/** A coherent saved snapshot stays usable across currency switches. Live values require matching units. */
export const currencyConflict = computed(() => {
  const d = store.draft;
  if (d.applied) return d.applied.currency !== currency.value;
  if (d.frozenInput) return false;
  return !canApplySettings.value || (!!d.sliceCurrency && d.sliceCurrency !== currency.value);
});
export const currencySource = computed<"spoolman" | "settings">(() => (store.spoolman.data.currency ? "spoolman" : "settings"));
export const digits = computed(() => safeDigits(currency.value));
/** Settings and the catalog edit the shop's own amounts: always in today's currency, never an open saved quote's. */
export const liveDigits = computed(() => safeDigits(liveCurrency.value));
export const locale = computed(() => intlLocale()); // intlLocale() reads the reactive i18n state, so this follows language changes
export const derived = computed(() => {
  try {
    return deriveQuote({ settings: pricingSettings.value, draft: store.draft, plates: store.plates, host: pricingHost.value, spoolman: store.spoolman.data, inventoryReady: store.spoolman.state === "ok", spooler: store.spooler, currency: currency.value });
  } catch (e) {
    console.error("derive", e);
    return failedDerive(currency.value, store.draft, defaultSettings(null, "Direct").defaults);
  }
});
export const quoteInput = computed(() => derived.value.quoteInput);
export const result = computed(() => derived.value.result);
export const selected = computed(() => derived.value.selected);
export const slotMatches = computed(() => derived.value.slotMatches);
export const notCounted = computed(() => derived.value.notCounted);
export const fieldErrors = computed(() => derived.value.fieldErrors);
// A configured Spoolman that does not answer; a retry of it ("connecting" with the error kept) is still down, so the notice
// and its close hold until it answers again.
export const spoolmanDown = computed(() => !!store.settings.spoolman.url && (store.spoolman.state === "offline" || (store.spoolman.state === "connecting" && store.spoolman.error !== null)));
export const plateOrigin = computed<"live" | "import" | "saved">(() => (store.draft.frozenPlates ? "saved" : store.plates.some((p) => p.source === "file") ? "import" : "live"));

// ---- settings: auto-save, debounced 600 ms trailing; flushed on hidden and before view switch ----
const SAVE_DELAY = 600;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let savedTimer: ReturnType<typeof setTimeout> | undefined;

// Saves are serialized (like save_quotes): each reads the settings and the base when its turn comes, so an overlapping
// save never sends a base older than what the previous one already merged on disk.
let settingsChain: Promise<void> = Promise.resolve();
/** Never write before the host's state was read: until then `store.settings` holds built-in defaults, not the user's file. */
export function flushSettings(quiet = false): Promise<void> {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const next = settingsChain.then(() => saveSettingsNow(quiet));
  settingsChain = next.catch(() => undefined); // a step that threw never stops later saves
  return next;
}
async function saveSettingsNow(quiet: boolean, retried = false): Promise<void> {
  if (store.status !== "ready") return;
  // an unreadable file is never written over; one the host could not read yet (no storage folder) is read first
  if (store.unloaded.includes("settings")) await recoverState();
  if (store.unreadable.includes("settings")) return;
  try {
    const sent = JSON.parse(JSON.stringify(store.settings)) as Settings;
    const url = store.settings.spoolman.url;
    const saved = await call("save_settings", { settings: sent, base: seen.settings });
    // The host merged in what other windows changed meanwhile: show it, unless this page changed something since sending.
    const merged = saved?.settings ? settingsFrom({ settings: saved.settings } as HostState).settings : null;
    if (merged && JSON.stringify(store.settings) === JSON.stringify(sent)) {
      store.settings = merged;
      setLocale(store.settings.language, store.host.appLanguage);
      seen.settings = JSON.parse(JSON.stringify(merged));
      spoolmanMoved(url);
    } else seen.settings = sent; // edited meanwhile: the merge was not shown, so the base stays what this page sent
    if (!quiet) {
      store.saveStatus = "saved";
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => { if (store.saveStatus === "saved") store.saveStatus = "idle"; }, 1500);
    }
  } catch (e) {
    if (!retried && RECOVER_CODES.includes(errorCode(e))) { await recoverState(true); return saveSettingsNow(quiet, true); }
    store.saveStatus = "error";
    showToast({ title: failText(t("host.cmdFailed", { action: t("settings.title") }), errorCode(e)), tone: "error", action: { label: t("host.tryAgain"), run: () => void flushSettings() } });
    console.error("save_settings", errorCode(e));
  }
}

export function patchSettings(patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)): void {
  store.settings = { ...store.settings, ...(typeof patch === "function" ? patch(store.settings) : patch) };
  // A picked spool that Spoolman deleted is dropped with the next save (only judged on loaded data, never on an empty answer).
  if (store.spoolman.state === "ok") store.settings = { ...store.settings, slotSpools: pruneSlotSpools(store.settings.slotSpools, store.spoolman.data) };
  pinCurrency();
  setLocale(store.settings.language, store.host.appLanguage);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSettings(), SAVE_DELAY);
}
/** The first time any money value exists, remember which currency it was typed in (the effective one can change between sessions). */
function pinCurrency(): void {
  const s = store.settings;
  if (s.currency !== null) return;
  const d = s.defaults;
  const hasMoney = d.energyPerKwh !== null || d.laborPerHourMinor !== null || d.maintenancePerHourMinor > 0 || d.fixedPerPrintHourMinor > 0 || d.minOrderMinor > 0 || d.shipping.minor > 0
    || Object.keys(s.manualPrices).length > 0 || s.extrasCatalog.length > 0;
  if (hasMoney) store.settings = { ...s, currency: liveCurrency.value, defaultsCurrency: s.defaultsCurrency ?? liveCurrency.value };
}
export const patchDefaults = (patch: Partial<Defaults>): void => patchSettings((s) => ({ defaults: { ...s.defaults, ...patch } }));
export const setLanguage = (language: Lang): void => patchSettings({ language });
export const setSectionOpen = (id: string, open: boolean): void => patchSettings((s) => ({ ui: { ...s.ui, open: { ...s.ui.open, [id]: open } } }));
export const finishOnboarding = (): void => patchSettings({ onboarded: true, ...(store.settings.currency === null ? { currency: liveCurrency.value, defaultsCurrency: store.settings.defaultsCurrency ?? liveCurrency.value } : {}) });

// ---- draft ----
export const patchDraft = (patch: Partial<Draft>): void => { store.draft = { ...store.draft, ...patch }; };
/** Explicit changes in the calculator update both the applied copy and the shop profile. Settings edits stay local to the shop. */
export function patchPricing(patch: (s: Settings) => Partial<Pick<Settings, "printers" | "channels">>): void {
  const { applied } = store.draft;
  if (applied) {
    if (!canApplySettings.value || currencyConflict.value) return;
    patchDraft({ applied: { ...applied, settings: { ...applied.settings, ...patch(pricingSettings.value) } } });
  }
  patchSettings(patch);
}
export const setPlateControl = (index: number, patch: Partial<{ include: boolean; copies: number }>): void => {
  const cur = store.draft.plates[index] ?? { include: true, copies: 1 };
  patchDraft({ plates: { ...store.draft.plates, [index]: { ...cur, ...patch } } });
};
/** An edit in the calculator is a per-quote override; editing back to the default removes the key (§7.2). */
export function setOverride<K extends OverridableKey>(key: K, value: Defaults[K]): void {
  const rest = { ...store.draft.overrides };
  if (JSON.stringify(value) === JSON.stringify((store.draft.frozenDefaults ?? store.settings.defaults)[key])) delete rest[key]; // back to the quote's own value when one is open
  else rest[key] = value;
  patchDraft({ overrides: rest });
}
export function clearOverride(key: OverridableKey): void {
  const rest = { ...store.draft.overrides };
  delete rest[key];
  patchDraft({ overrides: rest });
}
export const dismissSettingsReset = (): void => { store.settingsReset = []; };
export function setView(view: View): void {
  if (saveTimer) void flushSettings(true); // quiet: leaving a view is not a user-visible save; nothing pending means nothing to save, and no "Saved" flash on entry
  store.view = view;
}
export function closePreview(): void {
  store.preview = false;
  store.previewQuote = null;
}
export const resetDraft = (): void => { closePreview(); store.draft = newDraft(store.settings, store.host.projectName); store.pendingPlates = null; };

// ---- plates ----
export function setPlates(plates: HostPlate[], deleted?: number): void {
  if (store.preview && store.previewQuote && plates.length) { store.pendingPlates = plates; return; }
  // manual entries are not the slice's: they stay, numbered after the new plates
  const kept = keepManual(plates, store.plates, deleted === undefined ? store.draft.plates : shiftPlateControls(store.draft.plates, deleted), deleted);
  store.plates = kept.plates;
  store.pendingPlates = null;
  store.draft = { ...store.draft, plates: keepPlateControls({ ...store.draft, plates: kept.controls }, kept.plates) };
}
/** Plates read on request (import, Refresh): an open saved quote keeps its own; they wait behind "Use it" like a live slice. */
export function offerPlates(plates: HostPlate[]): void {
  if (store.draft.frozenPlates) store.pendingPlates = plates.length ? plates : null;
  else setPlates(plates);
}
/** Plates from an imported file replace the list. */
export const applyImported = (plates: HostPlate[]): void => offerPlates(plates);
export function useNewSlice(): void {
  if (store.pendingPlates) setPlates(store.pendingPlates);
}
function onPlates(data: unknown): void {
  const d = data as PlatesEvent;
  const plates = Array.isArray(d) ? d : d?.plates;
  if (!Array.isArray(plates)) return;
  store.readError = Array.isArray(d) ? null : d.readError ?? null;
  // imported or saved plates stay until the user opts in; an empty list (project closed) is nothing to offer, and neither is
  // a slice that couldn't be read (the list is the one already offered or shown)
  if (plateOrigin.value !== "live" || store.pendingPlates) { if (!store.readError) store.pendingPlates = plates.length ? plates : null; }
  else setPlates(plates, Array.isArray(d) ? undefined : d.deleted);
}
function onHost(data: unknown): void {
  const d = (data ?? {}) as HostEvent;
  if (d.host) {
    store.host = d.host;
    setLocale(store.settings.language, store.host.appLanguage);
  }
  // a project switch replaces the working quote: unsaved fields are kept for Undo (the old project's plates are gone for good)
  if (d.kind === "ProjectOpened" || d.kind === "NewProject" || d.kind === "ProjectClosed") {
    store.readError = null; // the failed read was the old project's; the host sends no plates event when it had none
    changeDraft(() => { store.plates = keepManual([], store.plates, {}).plates; resetDraft(); }, "draft.undoProject", { withPlates: false });
  }
}

// ---- spoolman ----
let failedUrl = "";
let fetchSeq = 0; // a reply counts only if no newer fetch started meanwhile (the user may have changed the address)
let dataUrl: string | null = null; // the address the filaments, spools and currency in the store came from
const NO_SPOOLMAN_DATA: SpoolmanData = { currency: null, filaments: [], spools: [] };
/** Read Spoolman again; false when it couldn't be reached. Also run on a timer (startAutoRefresh). */
export async function fetchSpoolman(silent = false): Promise<boolean> {
  const url = store.settings.spoolman.url.trim();
  const mine = ++fetchSeq;
  // Prices and currency belong to the connection they came from: no address, or another one, means they are gone.
  // (A temporary failure of the same address keeps them as last known; that is the offline branch below.)
  if (dataUrl !== null && dataUrl !== url) { store.spoolman = { ...store.spoolman, data: NO_SPOOLMAN_DATA }; dataUrl = null; }
  if (!url) { store.spoolman = { state: "unset", data: NO_SPOOLMAN_DATA, error: null }; return true; }
  // A retry of the address that failed keeps its error (it is still down until it answers); another address starts clean.
  // A quiet re-read of the address already shown keeps showing its data until the answer (no "connecting" flash).
  if (!(silent && store.spoolman.state === "ok" && dataUrl === url)) store.spoolman = { ...store.spoolman, state: "connecting", error: url === failedUrl ? store.spoolman.error : null };
  try {
    const data = await spoolmanFetch(url);
    if (mine !== fetchSeq) return true;
    store.spoolman = { state: "ok", data, error: null };
    dataUrl = url;
    if (!silent) showToast({ title: t("spoolman.refreshed") });
    return true;
  } catch (e) {
    if (mine !== fetchSeq) return true;
    // Offline: chips fall back to Orca presets; saved overrides stay in settings (docs/ux.md §6.7); currency stays as last known.
    store.spoolman = { state: "offline", data: { currency: store.spoolman.data.currency, filaments: [], spools: [] }, error: errorCode(e) };
    failedUrl = url;
    return false;
  }
}

/** Settings replaced from the file (another window's save merged in) with another Spoolman address: the shown prices and
 *  currency are the old server's, so read the new one now, whatever the auto-refresh setting. */
function spoolmanMoved(before: string): void {
  if (store.settings.spoolman.url !== before) void fetchSpoolman(true);
}

/** Re-read Spoolman every settings.spoolman.refreshS seconds (30 by default, 0 = off) while the page shows; after
 *  failures it waits longer (up to 5 min), and never while a dialog, picker or form field is in use. */
function startAutoRefresh(): () => void {
  let every = cleanEvery(store.settings.spoolman.refreshS);
  const a = autoRefresh({ load: () => (store.status === "ready" ? fetchSpoolman(true) : Promise.resolve(true)), every: () => every, held: userBusy });
  const off = watch(() => store.settings.spoolman.refreshS, (v) => { every = cleanEvery(v); a.restart(); });
  return () => { off(); a.stop(); };
}

/** Settings › Requirements › Check again: the host re-reads Spooler's files; a set Spoolman address is probed again. */
export async function checkRequirements(): Promise<void> {
  try {
    const res = await call("check_requirements", {});
    store.spooler = res.spooler ?? null;
    store.spoolerLooked = res.spoolerLooked ?? [];
    store.spoolerState = res.spoolerState ?? "";
  } catch (e) {
    console.error("check_requirements", e);
  }
  await fetchSpoolman(true);
}

// ---- boot ----
/** A save refused with this code is retried once after the files are read again (get_state): the host refuses to
 * write over a file it has not read, e.g. one it could not read before its storage folder was available. */
export const RECOVER_CODES = ["unreadable"];
const BUSY_RETRY = 3000;
let busyTimer: ReturnType<typeof setTimeout> | undefined;
/** Busy files are read again by themselves until they load; meanwhile the page keeps what it shows and saves nothing. */
function takeBusy(s: HostState): void {
  store.busy = namesOf(s.busy);
  store.noLock = namesOf(s.noLock);
  store.exportsDir = typeof s.exportsDir === "string" ? s.exportsDir : null;
  armBusy();
}
/** One timer while anything is busy. A read that failed (or threw) leaves store.busy as it was: ask again. */
function armBusy(): void {
  clearTimeout(busyTimer);
  busyTimer = store.busy.length ? setTimeout(() => { busyTimer = undefined; void recoverState().catch(() => false).finally(() => { if (busyTimer === undefined) armBusy(); }); }, BUSY_RETRY) : undefined;
}
/** Each file as this page last took it from the host (a get_state it applied, or its own save): sent with every save
 * as the merge base, so the host keeps what other windows saved meanwhile and only this page's own changes win. */
export const seen = shallowReactive<{ settings: unknown; quotes: unknown }>({ settings: null, quotes: null });
const namesOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const unreadableOf = (s: HostState): string[] => namesOf(s.unreadable);
/** A damaged store file the host set aside: restored from its last good copy, or started from defaults. Never silent. */
export function noteDamaged(s: HostState): void {
  const restored = namesOf(s.restored), reset = namesOf(s.reset);
  if (restored.length) showToast({ title: t("host.restored", { files: filesText(restored) }), tone: "warn" });
  if (reset.length) showToast({ title: t("host.reset", { files: filesText(reset) }), tone: "warn" });
}

/** Keep the parsed list, held rows and exact host base together. Never leave a superseded numbered sheet open. */
export function acceptQuotes(raw: unknown[] | null, parsed = parseQuotes(raw)): void {
  seen.quotes = JSON.parse(JSON.stringify(raw));
  store.quotes = store.confirmedQuotes = parsed.quotes;
  store.quarantined = parsed.bad;
  store.skippedQuotes = parsed.bad.length;
  store.quotesNeedReload = false;
  settleReadReceipt();
  const sheet = store.previewQuote;
  if (sheet && stable(sheet) !== revisionOf(parsed.quotes, sheet.id)) closePreview();
}

let quoteRead = 0;
/** Read unloaded files, all files after a refused settings save, or just quotes. Only an exact receipt can bind the active draft. Keep live plates.
 * A quote conflict must not also reset the user's settings, language or connection. */
export async function recoverState(scope: boolean | "quotes" = false): Promise<boolean> {
  if (store.status !== "ready") return false;
  const wanted = scope === "quotes" ? ["quotes"] : scope ? ["settings", "quotes"] : store.unloaded;
  if (!wanted.length) return true;
  const before = store.quotes;
  const read = wanted.includes("quotes") ? ++quoteRead : 0;
  let s: HostState;
  try {
    s = await call("get_state", {});
  } catch (e) {
    console.error("get_state", errorCode(e));
    return false;
  }
  if (!s) return false;
  noteDamaged(s);
  const still = unreadableOf(s);
  // An earlier read can still be in flight when a conflict rolls the list back and requests a fresh one.
  const superseded = read !== 0 && (read !== quoteRead || before !== store.quotes);
  if (superseded && !wanted.includes("settings")) return false;
  if (wanted.includes("settings") && !still.includes("settings")) {
    const { settings, reset } = settingsFrom(s);
    if (settings) {
      const url = store.settings.spoolman.url;
      // the file wins over what the page showed meanwhile (built-ins, maybe edited): say so when that changes anything
      if (JSON.stringify(settings) !== JSON.stringify(store.settings)) showToast({ title: t("host.settingsLoaded") });
      store.settings = settings;
      seen.settings = JSON.parse(JSON.stringify(settings)); // as shown (normalized), so only real edits count as changed
      store.settingsReset = reset;
      setLocale(store.settings.language, store.host.appLanguage);
      spoolmanMoved(url);
    } else still.push("settings");
  }
  if (read && !superseded && !still.includes("quotes")) {
    const parsed = s.quotes === null || Array.isArray(s.quotes) ? quotesFrom(s) : null;
    if (parsed) acceptQuotes(s.quotes, parsed);
    else still.push("quotes");
  }
  if (scope === "quotes" || superseded) {
    const file = superseded ? "settings" : "quotes";
    const replace = (was: string[], now: string[]) => [...was.filter((n) => n !== file), ...now.filter((n) => n === file)];
    store.unreadable = replace(store.unreadable, still);
    store.unloaded = replace(store.unloaded, namesOf(s.unloaded));
    store.busy = replace(store.busy, namesOf(s.busy));
    store.noLock = replace(store.noLock, namesOf(s.noLock));
    armBusy();
  } else {
    store.unreadable = still;
    store.unloaded = namesOf(s.unloaded);
    takeBusy(s);
  }
  // As at boot: a number is never reused, whichever of the two files arrived now.
  store.settings = { ...store.settings, sheet: { ...store.settings.sheet, nextNo: freshNextNo(store.settings.sheet.nextNo, store.quotes) } };
  return !superseded && !wanted.some((n) => still.includes(n));
}

const freshNextNo = (nextNo: number, quotes: readonly SavedQuote[]): number => Math.max(nextNo, ...quotes.map((q) => q.no + 1));

/** Settings from the host's state merged over built-ins, or settings null when they make no sense (unreadable). */
function settingsFrom(s: HostState): { settings: Settings | null; reset: string[] } {
  const savedCurrency = s.settings && typeof s.settings.currency === "string" ? s.settings.currency : null;
  const fresh = defaultSettings(null, t("channel.directName"), savedCurrency ?? guessCurrency());
  try {
    return { settings: mergeSettings(s.settings, fresh), reset: resetNames(s.settings) };
  } catch (e) {
    console.error("settings", e);
    return { settings: null, reset: [] };
  }
}
function quotesFrom(s: HostState): { quotes: SavedQuote[]; bad: unknown[] } | null {
  try {
    return parseQuotes(s.quotes);
  } catch (e) {
    console.error("quotes", e);
    return null;
  }
}

function applyState(s: HostState): void {
  store.host = s.host ?? EMPTY_HOST;
  setLocale(s.settings?.language, store.host.appLanguage);
  noteDamaged(s);
  store.unreadable = unreadableOf(s);
  store.unloaded = namesOf(s.unloaded);
  takeBusy(s);
  // Anything we cannot make sense of is treated as an unreadable file for this session: built-ins on screen, nothing written.
  const fromFile = settingsFrom(s);
  const savedCurrency = s.settings && typeof s.settings.currency === "string" ? s.settings.currency : null;
  const merged = fromFile.settings ?? defaultSettings(null, t("channel.directName"), savedCurrency ?? guessCurrency());
  if (!fromFile.settings && !store.unreadable.includes("settings")) store.unreadable = [...store.unreadable, "settings"];
  store.settingsReset = fromFile.reset;
  const parsed = quotesFrom(s);
  if (!parsed && !store.unreadable.includes("quotes")) store.unreadable = [...store.unreadable, "quotes"];
  const { quotes, bad } = parsed ?? { quotes: [], bad: [] };
  // A number is never reused: nextNo is at least one above every saved quote, even if the settings save was lost.
  const nextNo = freshNextNo(merged.sheet.nextNo, quotes);
  store.settings = { ...merged, sheet: { ...merged.sheet, nextNo } };
  setLocale(store.settings.language, store.host.appLanguage);
  acceptQuotes(s.quotes ?? null, { quotes, bad });
  seen.settings = fromFile.settings ? JSON.parse(JSON.stringify(store.settings)) : null; // as shown (normalized)
  store.spooler = s.spooler ?? null;
  store.spoolerLooked = s.spoolerLooked ?? [];
  store.spoolerState = s.spoolerState ?? "";
  store.plates = s.plates ?? [];
  store.draft = newDraft(store.settings, store.host.projectName);
  store.pendingPlates = null;
  store.spoolman = { state: "unset", data: NO_SPOOLMAN_DATA, error: null };
  dataUrl = null;
}

export async function loadState(): Promise<void> {
  store.status = "loading";
  store.error = null;
  try {
    applyState(await call("get_state", {}));
    store.status = "ready";
    void fetchSpoolman(true);
  } catch (e) {
    store.status = "error";
    store.error = errorCode(e);
  }
}

let booted: (() => void) | null = null;
export function init(): () => void {
  booted?.();
  const offs = [on("plates", onPlates), on("host", onHost)];
  const onHide = () => {
    if (document.visibilityState === "hidden" && saveTimer && store.status === "ready") void flushSettings(true);
    if (document.visibilityState === "visible" && store.unloaded.length) void recoverState(); // re-opened: storage may be ready now
  };
  document.addEventListener("visibilitychange", onHide);
  setLocale(store.settings.language, store.host.appLanguage);
  ready();
  void loadState();
  const stopAuto = startAutoRefresh();
  booted = () => { offs.forEach((o) => o()); document.removeEventListener("visibilitychange", onHide); stopAuto(); clearTimeout(busyTimer); };
  return booted;
}
