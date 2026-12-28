// The optional photo of the part a quote prices: a small thumbnail that helps find the quote again in Quotes.
// Pure rules here; the canvas work is in logoFile.ts. The host checks the same rules (core.valid_quote_image).

/** Longest side of the stored thumbnail, in pixels. */
export const PIECE_IMAGE_PX = 160;
/** About 29 KB of image as a data URI. Every saved quote rides in quotes.json (16 MiB cap), so it stays small. */
export const MAX_PIECE_IMAGE_CHARS = 40_000;

/** Only a PNG or JPEG data URI whose bytes start like one: no SVG, no remote URL, no file path, nothing that can carry markup. */
export const validPieceImage = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_PIECE_IMAGE_CHARS
  && /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)[A-Za-z0-9+/]*={0,2}$/.test(v) && (v.length - v.indexOf(",") - 1) % 4 === 0;
