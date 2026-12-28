// Shared state shapes (docs/ux.md §5.1). Bridge payloads the UI assumes; see the T4.2 report for assumptions.
import type { ChannelDef } from "../engine/channels";
import type { Lang } from "../i18n";
import type { MatchSource, SlotOverride, SpoolmanFilament, SpoolmanSpool } from "../engine/match";
import type { ChannelQuote, DiscountTier, FailureMode, PrettyMode, QuoteExtra, QuoteInput, QuoteResult, QuoteSlot } from "../engine/quote";

export type { ChannelDef, DiscountTier, PrettyMode, QuoteExtra, QuoteInput, QuoteResult, QuoteSlot, SlotOverride };

export type View = "calc" | "quotes" | "stock" | "settings";
export type { Lang };
export type ShippingMode = "none" | "customer" | "absorbed"; // "none" maps to engine {mode:"customer", minor:0}

/** `printerPreset`: the selected printer preset's name (absent from an older host): spool picks are kept per printer preset and slot. */
export type HostInfo = { projectName: string | null; printerModel: string | null; printerVendor: string | null; printerPreset?: string | null; pluginVersion: string; appLanguage?: string | null };
export type HostSlot = {
  n: number; preset: string; grams: number | null; color: string | null; costPerKg: number | null; notes: string; material: string | null;
  /** Page-only choices for a row with no preset identity. Replacing the plates discards them. */
  manual?: { minor: number; currency: string }; pick?: SlotSpool & { server: string };
};
/** Filament use of a plate: `known` (a slot reported a weight), `zero` (the file states 0 g), `missing` (no usable data: never free). */
export type Consumption = "known" | "zero" | "missing";
export type HostPlate = {
  index: number; name: string | null; seconds: number | null; stale: boolean; thumb: string | null /* data: URI */;
  /** Absent only from an older host: read as `known` with slots, `missing` without. */
  consumption?: Consumption;
  slicedAt: string | null /* ISO time the host captured it */; source: "slice" | "file" | "manual"; fileName: string | null; slots: HostSlot[];
};
/** `presetToSpool`: Spooler's presets made for one spool (profiles.json `spools`); absent from an older host.
 * `readError`: Spooler runs but its files could not be read (`denied`); url and links are then empty. */
export type SpoolerInfo = { url: string | null; presetToFilament: Record<string, number>; presetToSpool?: Record<string, number>; readError?: string } | null;
export type SpoolmanSpoolRow = SpoolmanSpool & { remainingWeight?: number | null };
export type SpoolmanData = { currency: string | null; filaments: SpoolmanFilament[]; spools: SpoolmanSpoolRow[] };
/** `unreadable`: names of saved files ("settings", "quotes") that exist but could not be read; the host refuses to overwrite them. */
/** `unloaded`: of those, the ones not read only because the host had no storage folder yet (read again before a save). */
/** `spoolerLooked`: the folders the host searched for Spooler's files, shown when it isn't found; absent from an older host. */
export type HostState = { host: HostInfo; plates: HostPlate[]; settings: Settings | null; quotes: SavedQuote[] | null; spooler: SpoolerInfo; spoolerLooked?: string[]; /** Spooler on the plugin mesh: running, stale, other_process, newer, incompatible, update or absent. */ spoolerState?: string; unreadable?: string[]; unloaded?: string[]; /** Damaged files the host restored from their .bak, or had to start empty; told once. */ restored?: string[]; reset?: string[]; /** Held by another window at this read (also in unloaded); asked again. */ busy?: string[]; /** On a folder that cannot lock: never written. */ noLock?: string[]; /** Where exports are written; null before storage. */ exportsDir?: string | null };

export type PrinterProfile = { watts: number | null; acquisitionMinor: number | null; lifetimeHours: number | null };
export type CatalogExtra = { key: string; label: string; unitMinor: number; qtyE3: number; per: "piece" | "plate" | "order"; /** Units on hand at qty scale (E3); absent or null = stock not tracked. */ stockE3?: number | null };
/** Logo (PNG/JPEG data URI or "") and company details printed on the quote sheet. */
export type SheetBrand = { logo: string; taxId: string; phone: string; email: string; website: string; address: string; payment: string; accent: string };
export type Defaults = {
  energyPerKwh: string | null; // canonical "0.95" (dot decimal, major units); null = not set
  failureBp: number; failureMode: FailureMode; failureIncludesMachine: boolean;
  depreciationEnabled: boolean; maintenancePerHourMinor: number; fixedPerPrintHourMinor: number;
  laborPerHourMinor: number | null; laborMinutes: number; setupMinutes: number;
  targetMarginBp: number; targetMarkupBp?: number; pretty: PrettyMode; minOrderMinor: number;
  shipping: { mode: ShippingMode; minor: number }; discountTiers: DiscountTier[];
};
export type OverridableKey = keyof Defaults;
export type CsvSeparator = "auto" | "comma" | "semicolon";
export type Settings = {
  version: 1; onboarded: boolean; language: Lang; currency: string | null; defaultsCurrency: string | null;
  /** CSV exports: "auto" follows the page language (";" and decimal comma where Excel expects them). Absent in older files. */
  csvSeparator?: CsvSeparator;
  spoolman: { url: string; /** While url is empty: the server the slot picks were made on. */ picksUrl?: string; /** Seconds between Spoolman re-reads while the page shows; 0 = off. */ refreshS?: number }; defaults: Defaults;
  channels: ChannelDef[]; comparedChannelIds: string[]; defaultChannelId: string;
  printers: Record<string, PrinterProfile>; // key = printer_model
  slotOverrides: Record<string, SlotOverride>; // key = filament preset name (picks made before slotSpools; still honoured)
  /** The spool (or a filament with no spool) picked for a filament slot, key = slotSpoolKey(printer preset, slot number). Absent in older files. */
  slotSpools: Record<string, SlotSpool>;
  manualPrices: Record<string, number>; // key = preset; minor units per kg
  extrasCatalog: CatalogExtra[];
  sheet: { shopName: string; footer: string; validityDays: number; nextNo: number; /** The "Made with Orca Print Calculator" line; absent in older files (shown). */ showMade?: boolean } & SheetBrand;
  ui: { open: Record<string, boolean>; sheetMode: "itemized" | "summary" };
  /** Rows from an older or hand-edited file that this version could not read. Written back untouched, never deleted. */
  invalid?: Record<string, unknown>;
};
/** `preset`: the slot's filament preset when it was picked; a slot that now loads another preset ignores the pick. */
export type SlotSpool = { filamentId: number; spoolId?: number; preset?: string };
export type SlotSource = MatchSource | "manual";
/** `filamentId` is optional so quotes saved before it existed still load (they show a generic "filament match" badge). */
/**
 * `seconds`, `gramsMg` and `pricePerKgMinor` are the engine's numbers: an unknown value is stored as 0. The optional flags say
 * whether each was really known (absent on quotes saved before they existed: see state/completeness.ts).
 */
export type PlateSnapshot = {
  index: number; name: string | null; seconds: number; secondsKnown?: boolean; consumption?: Consumption;
  /** A manual entry (typed weight and time, no sliced file): it can be edited or removed on the open quote. */
  manual?: boolean;
  /** Normalized local inventory identity. Kept out of the engine input and customer documents. */
  server?: string;
  slots: (QuoteSlot & {
    color: string | null; material?: string | null; source: SlotSource; priceSource?: SlotMatchView["priceSource"];
    filamentId?: number | null; spoolId?: number | null; spoolPinned?: boolean; gramsKnown?: boolean; priceKnown?: boolean;
  })[];
};
/** Frozen with a saved quote. The logo is not: it is large and belongs to the shop, so it always comes from settings. */
export type SheetDetails = { shopName: string; footer: string; validityDays: number } & Partial<Omit<SheetBrand, "logo">>;
export type SavedQuote = {
  /** Saved while a field was invalid. Only its last valid value was persisted. */
  needsReview?: boolean;
  id: string; no: number; createdAt: string; updatedAt: string;
  title: string; customer: string; note: string;
  currency: string; channelId: string; plates: PlateSnapshot[];
  input: QuoteInput; // frozen; reopening recomputes from this exactly
  summary: { channelName: string; price: number; grandTotal: number; marginBp: number; quantity: number };
  /** Shop name, footer and validity as they were at save time. Absent on quotes saved before this field existed (the sheet then uses today's settings). */
  sheet?: SheetDetails;
  /** Optional photo of the part (state/pieceImage.ts): only to find the quote again. Never priced, never on customer documents. */
  image?: string;
};
export type Draft = {
  needsReview?: boolean;
  /** Which working quote this is: a new one (blank, opened, closed) gets the next number; edits keep it. Never saved. */
  gen: number;
  initialTitle?: string;
  quoteId: string | null; title: string; customer: string; note: string;
  /** The part photo saved with the quote; absent = none. */
  image?: string;
  /** Exact row opened or saved by this draft. Follows draft Undo, never sent to the host. */
  quoteRevision?: string;
  channelId: string; quantity: number; unitsPerSet: number;
  plates: Record<number, { include: boolean; copies: number }>;
  overrides: Partial<{ [K in OverridableKey]: Defaults[K] }>; // keys of Defaults the user changed for this quote
  extras: QuoteExtra[]; discountTiers: DiscountTier[];
  frozenPlates: PlateSnapshot[] | null; // set when a saved quote is open
  /** Currency of the open saved quote: it renders and computes in its own currency, not today's. */
  currency?: string | null;
  /** The saved quote's whole engine input and the defaults read back from it: while set, they replace today's settings. */
  frozenInput?: QuoteInput | null;
  frozenDefaults?: Defaults | null;
  /** Calculation retained after releasing frozenInput. An empty stamp preserves a pre-versioned quote. */
  calculation?: Pick<QuoteInput, "calc">;
  /** Current settings explicitly applied to this saved quote. Calculator edits can still change this copy. */
  applied?: {
    currency: string;
    printer: Pick<HostInfo, "printerModel" | "printerVendor">;
    settings: Pick<Settings, "printers" | "channels" | "defaultChannelId" | "comparedChannelIds">;
  };
  /** Currency of the cost overrides retained by Use current slice. */
  sliceCurrency?: string;
};

export type SpoolmanState = "unset" | "connecting" | "ok" | "offline";

/** One filament slot after matching, ready to render (chips, material rows). */
export type SlotMatchView = {
  plateIndex: number; slot: HostSlot; key: string; source: SlotSource;
  filamentId: number | null; spoolId: number | null;
  pricePerKg: number | null; // major units, null = no price
  rate?: QuoteSlot["rate"];
  priceSource: "spool" | "filament" | "preset" | "manual" | null;
  /** `spoolId` is a choice (picked or linked), so its remaining weight is the stock that counts. */
  spoolPinned?: boolean;
  /** The saved price stands, but today's inventory cannot verify this slot. */
  stockUnverified?: boolean;
  /** The spool (or filament) picked for this slot is archived or deleted in Spoolman: Auto prices it meanwhile. */
  pickGone?: { kind: "spool" | "filament"; id: number };
};

export type NotCounted =
  | { kind: "energy" | "labor" | "wear" }
  | { kind: "time" | "consumption"; plate: number }
  | { kind: "grams"; plate: number; slot: number };

export type SelectedChannel = ChannelQuote | null;
