// Picked image file -> small PNG/JPEG data URI (the quote sheet's logo, a quote's part photo). Re-encoding through a canvas
// drops metadata and anything that is not pixels; the original file and its path are never kept. Data URIs only: the page's
// CSP allows no blob: or remote images.
import { MAX_PIECE_IMAGE_CHARS, PIECE_IMAGE_PX, validPieceImage } from "./state/pieceImage";
import { MAX_LOGO_CHARS, validLogo } from "./state/sheet";

const MAX_FILE = 5 * 1024 * 1024;
const MAX_W = 480;
const MAX_H = 240;
export type LogoError = "type" | "size" | "read";
type Picked = { ok: true; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | { ok: false; error: LogoError };

const readAsDataUrl = (f: File): Promise<string> => new Promise((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => bad(new Error("read"));
  r.readAsDataURL(f);
});
const loadImage = (src: string): Promise<HTMLImageElement> => new Promise((ok, bad) => {
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = () => bad(new Error("read"));
  img.src = src;
});

/** The file drawn on a canvas no larger than maxW × maxH (never enlarged). */
async function drawn(f: File, maxW: number, maxH: number): Promise<Picked> {
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return { ok: false, error: "type" };
  if (f.size > MAX_FILE) return { ok: false, error: "size" };
  const img = await loadImage(await readAsDataUrl(f));
  const k = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) return { ok: false, error: "read" };
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { ok: true, canvas, ctx };
}
const onWhite = (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): void => {
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
};

export async function logoFromFile(f: File): Promise<{ ok: true; logo: string } | { ok: false; error: LogoError }> {
  try {
    const p = await drawn(f, MAX_W, MAX_H);
    if (!p.ok) return p;
    let logo = p.canvas.toDataURL("image/png"); // keeps transparency
    if (logo.length > MAX_LOGO_CHARS) { // a photo: flatten on white and compress
      onWhite(p.canvas, p.ctx);
      logo = p.canvas.toDataURL("image/jpeg", 0.85);
    }
    if (validLogo(logo) && logo !== "") return { ok: true, logo };
    return { ok: false, error: /^data:image\/(png|jpeg);base64,./.test(logo) ? "size" : "read" }; // empty canvas: "data:,"
  } catch {
    return { ok: false, error: "read" };
  }
}

/** A quote's part photo: a JPEG thumbnail of at most PIECE_IMAGE_PX on its longest side, on white. */
export async function pieceImageFromFile(f: File): Promise<{ ok: true; image: string } | { ok: false; error: LogoError }> {
  try {
    const p = await drawn(f, PIECE_IMAGE_PX, PIECE_IMAGE_PX);
    if (!p.ok) return p;
    onWhite(p.canvas, p.ctx);
    let image = p.canvas.toDataURL("image/jpeg", 0.82);
    if (image.length > MAX_PIECE_IMAGE_CHARS) image = p.canvas.toDataURL("image/jpeg", 0.6); // a very busy photo
    if (validPieceImage(image)) return { ok: true, image };
    return { ok: false, error: /^data:image\/jpeg;base64,./.test(image) ? "size" : "read" }; // empty canvas: "data:,"
  } catch {
    return { ok: false, error: "read" };
  }
}
