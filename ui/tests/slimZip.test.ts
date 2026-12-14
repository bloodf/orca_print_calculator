// CALC-006: an import sends the few kB the host reads, not the whole .gcode.3mf.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { call } from "../src/bridge";
import ImportButton from "../src/components/plates/ImportButton.vue";
import { cancelImport, importFile, importState } from "../src/components/plates/importFlow";
import { store } from "../src/state/store";
import { mount, txt } from "./priceKit";
import { plate, sale } from "./saleKit";
import { KEEP, base64, slimZip } from "../src/components/plates/slimZip";

type Entry = { name: string; text: string; deflate?: boolean; descriptor?: boolean };
const enc = new TextEncoder();
vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), call: vi.fn() }));

/** A zip as OrcaSlicer's writer makes one: deflated members, optional data descriptors, an archive comment. */
function zipOf(entries: Entry[]): Uint8Array {
  const parts: Uint8Array[] = [], cen: Uint8Array[] = [];
  let at = 0;
  for (const e of entries) {
    const raw = enc.encode(e.text), name = enc.encode(e.name);
    const data = e.deflate === false ? raw : deflateRawSync(raw);
    const flags = e.descriptor ? 0x0808 : 0x0800;
    const extra = new Uint8Array([0xfe, 0xca, 0, 0]); // a local extra field the copy must skip
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, flags, true); lh.setUint16(8, e.deflate === false ? 0 : 8, true);
    if (!e.descriptor) { lh.setUint32(14, crc32(raw), true); lh.setUint32(18, data.byteLength, true); lh.setUint32(22, raw.byteLength, true); }
    lh.setUint16(26, name.byteLength, true); lh.setUint16(28, extra.byteLength, true);
    const desc = new DataView(new ArrayBuffer(e.descriptor ? 16 : 0));
    if (e.descriptor) { desc.setUint32(0, 0x08074b50, true); desc.setUint32(4, crc32(raw), true); desc.setUint32(8, data.byteLength, true); desc.setUint32(12, raw.byteLength, true); }
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, flags, true); ch.setUint16(10, e.deflate === false ? 0 : 8, true);
    ch.setUint32(16, crc32(raw), true); ch.setUint32(20, data.byteLength, true); ch.setUint32(24, raw.byteLength, true); ch.setUint16(28, name.byteLength, true); ch.setUint32(42, at, true);
    parts.push(new Uint8Array(lh.buffer), name, extra, data, new Uint8Array(desc.buffer));
    cen.push(new Uint8Array(ch.buffer), name);
    at += 30 + name.byteLength + extra.byteLength + data.byteLength + desc.byteLength;
  }
  const size = cen.reduce((n, c) => n + c.byteLength, 0), comment = enc.encode("written by a slicer");
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, size, true); end.setUint32(16, at, true); end.setUint16(20, comment.byteLength, true);
  const all = [...parts, ...cen, new Uint8Array(end.buffer), comment];
  const out = new Uint8Array(all.reduce((n, c) => n + c.byteLength, 0));
  all.reduce((p, c) => { out.set(c, p); return p + c.byteLength; }, 0);
  return out;
}

/** name -> text, read back through the central directory the way Python's zipfile does, checking each CRC. */
function unzip(zip: Uint8Array): Record<string, string> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const e = zip.byteLength - 22;
  expect(v.getUint32(e, true)).toBe(0x06054b50);
  const out: Record<string, string> = {};
  for (let p = v.getUint32(e + 16, true), i = 0; i < v.getUint16(e + 10, true); i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const nameLen = v.getUint16(p + 28, true), csize = v.getUint32(p + 20, true), local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    expect(v.getUint16(local + 6, true) & 8).toBe(0);
    expect(v.getUint32(local + 18, true)).toBe(csize);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = zip.subarray(start, start + csize);
    const raw = v.getUint16(p + 10, true) === 8 ? inflateRawSync(data) : data;
    expect(crc32(raw)).toBe(v.getUint32(p + 16, true));
    out[name] = new TextDecoder().decode(raw);
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}

const gcode = "G1 X1 Y1\n".repeat(400_000); // ~3.6 MB of G-code the host never reads
const sliced = (): Entry[] => [
  { name: "Metadata/plate_1.gcode", text: gcode, deflate: false },
  { name: KEEP[0]!, text: "<config><plate><metadata key=\"index\" value=\"1\"/></plate></config>", descriptor: true },
  { name: "Metadata/plate_1.png", text: "PNG", deflate: false },
  { name: KEEP[1]!, text: JSON.stringify({ filament_type: ["PLA"] }) },
];

describe("slimZip", () => {
  test("keeps only the members the host reads, compressed bytes intact, and is a fraction of the file", async () => {
    const file = zipOf(sliced());
    const slim = (await slimZip(new Blob([file as BlobPart])))!;
    expect(unzip(slim)).toEqual({ [KEEP[0]!]: sliced()[1]!.text, [KEEP[1]!]: sliced()[3]!.text });
    expect(slim.byteLength).toBeLessThan(1024);
    expect(file.byteLength).toBeGreaterThan(3_000_000);
  });
  test("a zip with neither member gives an empty zip (the host answers no_slice_info)", async () => {
    expect(unzip((await slimZip(new Blob([zipOf([{ name: "3D/3dmodel.model", text: "<model/>" }]) as BlobPart])))!)).toEqual({});
  });
  test("not a zip, or a damaged directory: null, so the file itself goes and the host names the problem", async () => {
    expect(await slimZip(new Blob(["PK"]))).toBeNull();
    const file = zipOf(sliced());
    file.fill(0, file.byteLength - 60, file.byteLength - 40); // inside the central directory
    expect(await slimZip(new Blob([file as BlobPart]))).toBeNull();
  });
  test("base64 matches btoa and survives buffers past the argument limit", () => {
    const data = new Uint8Array(200_000).map((_, i) => i % 251);
    expect(base64(data.subarray(0, 5))).toBe(btoa(String.fromCharCode(0, 1, 2, 3, 4)));
    expect(atob(base64(data)).length).toBe(200_000);
  });
});

describe("cancelled imports", () => {
  const valid = (name: string) => new File([zipOf([{ name: KEEP[0]!, text: "<config/>" }]) as BlobPart], name);
  const sends = () => vi.mocked(call).mock.calls.filter(([cmd]) => cmd === "import_sliced");
  function heldRead(file: File, at: number) {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const slice = file.slice.bind(file);
    let reads = 0;
    vi.spyOn(file, "slice").mockImplementation((...args) => {
      const blob = slice(...args);
      const read = blob.arrayBuffer.bind(blob);
      if (++reads === at) vi.spyOn(blob, "arrayBuffer").mockImplementation(async () => { await wait; return read(); });
      return blob;
    });
    return { release, count: () => reads };
  }
  beforeEach(() => {
    sale();
    vi.mocked(call).mockReset().mockResolvedValue({ plates: [plate(10)] } as never);
  });
  afterEach(() => { cancelImport(); vi.restoreAllMocks(); });

  test.each([1, 2, 3, 4])("Cancel or Escape during metadata read %i stops further reads, fallback and sends", async (at) => {
    const m = mount(ImportButton);
    const file = valid("first.3mf");
    const held = heldRead(file, at);
    const work = importFile(file);
    try {
      await vi.waitFor(() => expect(held.count()).toBe(at));
      await nextTick();
      if (at % 2) [...m.root.querySelectorAll("button")].find((b) => txt(b) === "Cancel")!.click();
      else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(importState.phase).toBe("idle");
    } finally { held.release(); await work; m.app.unmount(); m.root.remove(); }
    expect(held.count()).toBe(at);
    expect(sends()).toHaveLength(0);
    expect(store.plates[0]!.slots[0]!.grams).toBe(100);
  });

  test("a cancelled malformed read cannot start the fallback or finish a later import", async () => {
    const read = vi.spyOn(FileReader.prototype, "readAsDataURL");
    const old = new File(["PK"], "bad.3mf");
    const first = heldRead(old, 1);
    const a = importFile(old);
    cancelImport();
    const file = valid("second.3mf");
    const second = heldRead(file, 1);
    const b = importFile(file);
    first.release();
    await a;
    try {
      expect(read).not.toHaveBeenCalled();
      expect(importState).toMatchObject({ phase: "reading", name: "second.3mf" });
    } finally { second.release(); await b; }
    expect(sends()).toHaveLength(1);
    expect(sends()[0]![1]).toMatchObject({ name: "second.3mf" });
    expect(store.plates[0]!.slots[0]!.grams).toBe(10);
  });

  test("a late parser reply cannot replace a newer plate", async () => {
    let finish!: (reply: unknown) => void;
    vi.mocked(call).mockImplementationOnce((() => new Promise((resolve) => { finish = resolve; })) as never);
    const old = importFile(valid("old.3mf"));
    await vi.waitFor(() => expect(importState.phase).toBe("parsing"));
    cancelImport();
    await importFile(valid("new.3mf"));
    finish({ plates: [plate(999)] });
    await old;
    expect(sends()).toHaveLength(2);
    expect(store.plates[0]!.slots[0]!.grams).toBe(10);
    expect(importState.phase).toBe("idle");
  });

  test("cancelling an active fallback aborts FileReader and sends nothing", async () => {
    const abort = vi.spyOn(FileReader.prototype, "abort");
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(() => undefined);
    const work = importFile(new File(["PK"], "fallback.3mf"));
    await vi.waitFor(() => expect(FileReader.prototype.readAsDataURL).toHaveBeenCalledOnce());
    cancelImport();
    expect(abort).toHaveBeenCalledOnce();
    expect(importState.phase).toBe("idle");
    await work;
    expect(sends()).toHaveLength(0);
  });
});
