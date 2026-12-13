import { describe, expect, test } from "vitest";
import { PRINTER_MANUFACTURERS, PRINTER_PRESETS, printerPresetById } from "../src/engine/printers";

describe("printer presets", () => {
  test("IDs are unique, values are usable, and every manufacturer has profiles", () => {
    expect(new Set(PRINTER_PRESETS.map((p) => p.id)).size).toBe(PRINTER_PRESETS.length);
    for (const manufacturer of PRINTER_MANUFACTURERS) expect(PRINTER_PRESETS.some((p) => p.manufacturer === manufacturer)).toBe(true);
    for (const preset of PRINTER_PRESETS) {
      expect(preset.watts).toBeGreaterThan(0);
      expect(Number.isFinite(preset.watts)).toBe(true);
    }
  });

  test("Sovol coverage stops at SV06 and the major requested families exist", () => {
    expect(PRINTER_PRESETS.some((p) => p.id === "sovol-sv01")).toBe(true);
    expect(PRINTER_PRESETS.some((p) => p.id === "sovol-sv06-plus-ace")).toBe(true);
    expect(PRINTER_PRESETS.some((p) => /sovol-sv0[78]/.test(p.id))).toBe(false);
    for (const id of ["bambu-h2c", "bambu-p2s", "creality-k2-plus", "snapmaker-artisan", "prusa-core-one", "prusa-mk4s"]) {
      expect(printerPresetById(id)).toBeDefined();
    }
  });

});
