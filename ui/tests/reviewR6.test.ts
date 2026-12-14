// Review loop round 6 (2026-12): one test per confirmed finding in the page.
import { afterEach, describe, expect, test } from "vitest";
import { nextTick } from "vue";
import ExtrasSection from "../src/components/costs/ExtrasSection.vue";
import FrozenNote from "../src/components/costs/FrozenNote.vue";
import { saveSectionDefaults } from "../src/components/costs/shared";
import { newDraft } from "../src/state/defaults";
import { t } from "../src/i18n";
import { derived, patchDefaults, setOverride, store } from "../src/state/store";
import { toastList as toasts } from "@orca-plugins/ui-foundation/src/components/toast";
import { click, mount, openAll, seed, unmount } from "./costsHarness";

afterEach(() => unmount());
const lastToast = () => toasts.list[toasts.list.length - 1]!;

describe("older-calculation note on a saved quote", () => {
  const note = async (calc: number): Promise<string> => {
    seed();
    store.draft = { ...store.draft, frozenInput: { ...derived.value.quoteInput, calc }, frozenDefaults: store.settings.defaults };
    const r = mount(FrozenNote);
    await nextTick();
    return r.textContent ?? "";
  };
  test("a saved calculation 7 explains fee rounding and a current quote needs no migration", async () => {
    const text = await note(7);
    expect(text).toContain(t("quote.olderCalcFees"));
    expect(text).not.toContain(t("quote.olderCalcPiece"));
    expect(await note(8)).not.toContain(t("quote.olderCalcFees"));
  });
  test("calc 3-5 explain the piece and failure pricing, not the old markup", async () => {
    for (const calc of [3, 4, 5]) {
      const text = await note(calc);
      expect(text).toContain(t("quote.olderCalcPiece"));
      expect(text).not.toContain(t("quote.olderCalcMarkup"));
    }
    expect(await note(2)).toContain(t("quote.olderCalcMarkup"));
    expect(await note(1)).toContain(t("quote.olderCalc"));
  });
});

describe("Undo of Save as defaults", () => {
  test("keeps later edits to other values", () => {
    seed();
    const d0 = store.settings.defaults;
    setOverride("laborMinutes", d0.laborMinutes + 7);
    saveSectionDefaults(["laborMinutes"]);
    const undo = lastToast().action!.run;
    setOverride("targetMarginBp", d0.targetMarginBp + 100); // later override
    patchDefaults({ setupMinutes: d0.setupMinutes + 5 }); // later default
    undo();
    expect(store.settings.defaults.laborMinutes).toBe(d0.laborMinutes);
    expect(store.settings.defaults.setupMinutes).toBe(d0.setupMinutes + 5);
    expect(store.draft.overrides).toEqual({ laborMinutes: d0.laborMinutes + 7, targetMarginBp: d0.targetMarginBp + 100 });
  });
  test("leaves a default changed again since, and does not touch another quote's overrides", () => {
    seed();
    const d0 = store.settings.defaults;
    setOverride("laborMinutes", d0.laborMinutes + 7);
    saveSectionDefaults(["laborMinutes"]);
    const undo = lastToast().action!.run;
    patchDefaults({ laborMinutes: d0.laborMinutes + 9 });
    store.draft = newDraft(store.settings);
    undo();
    expect(store.settings.defaults.laborMinutes).toBe(d0.laborMinutes + 9);
    expect(store.draft.overrides).toEqual({});
    expect(lastToast().title).toBe(t("draft.undoStale"));
  });
});

test("Undo of a tier removal in the batch table cannot reach a quote opened since", async () => {
  // The editor is keyed by the open quote: after a switch it is a new instance, and Vue drops emits from the unmounted one.
  const { default: BatchTable } = await import("../src/components/price/BatchTable.vue");
  seed({ settings: openAll() });
  const tiers = [{ minQty: 10, discountBp: 500 }, { minQty: 50, discountBp: 1000 }];
  store.draft = { ...store.draft, discountTiers: tiers };
  const r = mount(BatchTable);
  await nextTick();
  const del = r.querySelector<HTMLElement>(".editor .rm");
  expect(del).not.toBeNull();
  await click(del);
  expect(store.draft.discountTiers).toHaveLength(1);
  const undo = lastToast().action!.run;
  const other = [{ minQty: 20, discountBp: 300 }];
  store.draft = { ...newDraft(store.settings), discountTiers: other };
  await nextTick();
  undo();
  expect(store.draft.discountTiers).toEqual(other);
});

describe("Undo of an extra removal", () => {
  const row = { key: "a", label: "A", unitMinor: 100, qtyE3: 1000, per: "piece" as const };
  test("does not change a quote opened since", async () => {
    seed({ settings: openAll() });
    store.draft = { ...store.draft, extras: [row] };
    const r = mount(ExtrasSection);
    await click(r.querySelector(".xrow .xdel"));
    const undo = lastToast().action!.run;
    store.draft = newDraft(store.settings);
    undo();
    expect(store.draft.extras).toEqual([]);
    expect(lastToast().title).toBe(t("draft.undoStale"));
  });
  test("does not add the row twice", async () => {
    seed({ settings: openAll() });
    store.draft = { ...store.draft, extras: [row] };
    const r = mount(ExtrasSection);
    await click(r.querySelector(".xrow .xdel"));
    const undo = lastToast().action!.run;
    undo();
    undo();
    expect(store.draft.extras.map((x) => x.key)).toEqual(["a"]);
  });
});
