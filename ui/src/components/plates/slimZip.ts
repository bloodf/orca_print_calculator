// A sliced .gcode.3mf holds the G-code (often tens of MB) next to the few kB the host reads. The page copies only those
// members, still compressed, into a new small zip, so the host gets kilobytes over the bridge instead of the whole file
// (CALC-006). The host opens and guards it exactly as before. Only the end of the file and those members are read.

/** What the host reads (core.read_sliced_3mf): plates from slice_info, slot fields from project_settings. */
export const KEEP = ["Metadata/slice_info.config", "Metadata/project_settings.config"];
const MEMBER_CAP = 32 * 1024 * 1024; // bigger than the host's own caps: past them it answers too_large itself
const EOCD = 0x06054b50, CEN = 0x02014b50, LOC = 0x04034b50;
const EOCD_MIN = 22, CEN_MIN = 46, LOC_MIN = 30;

const bytesOf = async (file: Blob, start: number, end: number): Promise<DataView> =>
  new DataView(await file.slice(start, end).arrayBuffer());

type Member = { name: Uint8Array; head: DataView; data: Uint8Array };

/** Members in KEEP, read from `file`'s central directory; null when it isn't a zip the page can read (zip64, damaged). */
async function members(file: Blob, signal?: AbortSignal): Promise<Member[] | null> {
  if (signal?.aborted) return null;
  const tailStart = Math.max(0, file.size - (EOCD_MIN + 0xffff));
  const tail = await bytesOf(file, tailStart, file.size);
  if (signal?.aborted) return null;
  let at = tail.byteLength - EOCD_MIN;
  while (at >= 0 && tail.getUint32(at, true) !== EOCD) at--;
  if (at < 0) return null;
  const count = tail.getUint16(at + 10, true), size = tail.getUint32(at + 12, true), offset = tail.getUint32(at + 16, true);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff || offset + size > file.size) return null; // zip64: the host refuses it too
  const dir = await bytesOf(file, offset, offset + size);
  if (signal?.aborted) return null;
  const out: Member[] = [];
  for (let p = 0, i = 0; i < count; i++) {
    if (p + CEN_MIN > dir.byteLength || dir.getUint32(p, true) !== CEN) return null;
    const nameLen = dir.getUint16(p + 28, true), extraLen = dir.getUint16(p + 30, true), commentLen = dir.getUint16(p + 32, true);
    const name = new Uint8Array(dir.buffer, dir.byteOffset + p + CEN_MIN, nameLen);
    if (KEEP.includes(new TextDecoder().decode(name))) {
      const csize = dir.getUint32(p + 20, true), local = dir.getUint32(p + 42, true);
      if (csize > MEMBER_CAP || local === 0xffffffff) return null;
      const lh = await bytesOf(file, local, local + LOC_MIN);
      if (signal?.aborted || lh.byteLength < LOC_MIN || lh.getUint32(0, true) !== LOC) return null;
      const start = local + LOC_MIN + lh.getUint16(26, true) + lh.getUint16(28, true);
      const data = new Uint8Array(await file.slice(start, start + csize).arrayBuffer());
      if (signal?.aborted || data.byteLength !== csize) return null;
      out.push({ name: name.slice(), head: new DataView(dir.buffer.slice(dir.byteOffset + p, dir.byteOffset + p + CEN_MIN)), data });
    }
    p += CEN_MIN + nameLen + extraLen + commentLen;
  }
  return out;
}

/** A zip of `file`'s KEEP members (compressed bytes copied as they are), or null: then the caller sends the file itself. */
export async function slimZip(file: Blob, signal?: AbortSignal): Promise<Uint8Array | null> {
  const found = await members(file, signal).catch(() => null);
  if (signal?.aborted || !found) return null;
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const { name, head, data } of found) {
    const flags = head.getUint16(8, true) & ~0x0008; // sizes are in the local header now: no data descriptor
    const local = new DataView(new ArrayBuffer(LOC_MIN));
    local.setUint32(0, LOC, true);
    local.setUint16(4, head.getUint16(6, true), true); // version needed
    local.setUint16(6, flags, true);
    for (const [to, from] of [[8, 10], [10, 12], [12, 14]]) local.setUint16(to, head.getUint16(from, true), true); // method, time, date
    for (const [to, from] of [[14, 16], [18, 20], [22, 24]]) local.setUint32(to, head.getUint32(from, true), true); // crc, sizes
    local.setUint16(26, name.byteLength, true);
    const cen = new DataView(head.buffer.slice(0));
    cen.setUint16(8, flags, true);
    cen.setUint16(30, 0, true); // no extra field, no comment
    cen.setUint16(32, 0, true);
    cen.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    central.push(new Uint8Array(cen.buffer), name);
    offset += LOC_MIN + name.byteLength + data.byteLength;
  }
  const dirSize = central.reduce((n, c) => n + c.byteLength, 0);
  const end = new DataView(new ArrayBuffer(EOCD_MIN));
  end.setUint32(0, EOCD, true);
  end.setUint16(8, found.length, true);
  end.setUint16(10, found.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const zip = new Uint8Array(all.reduce((n, c) => n + c.byteLength, 0));
  all.reduce((at, c) => { zip.set(c, at); return at + c.byteLength; }, 0);
  return zip;
}

/** Base64 of `data`, in chunks (String.fromCharCode on a whole buffer overflows the call stack). */
export function base64(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}
