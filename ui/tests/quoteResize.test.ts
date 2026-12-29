import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { clearToasts } from "@orca-plugins/ui-foundation/src/components/toast";
import * as bridge from "../src/bridge";
import QuoteActions from "../src/components/quotes/QuoteActions.vue";
import { t } from "../src/i18n";
import { closeQuote, saveQuote } from "../src/state/quotes";
import { load, mount, txt } from "./priceKit";

let page: ReturnType<typeof mount>, bar: HTMLElement;
const save = () => page.root.querySelector<HTMLButtonElement>("#qa-save")!;

function resize(height: number, width = window.innerWidth) {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("innerHeight", height);
  window.dispatchEvent(new Event("resize"));
}

// jsdom has no layout. At 600px the default button, its 4px focus ring and the 56px price bar just fit.
function focus(el: HTMLElement, bottom = 540) {
  el.style.outlineWidth = el.style.outlineOffset = "2px";
  el.getBoundingClientRect = () => new DOMRect(0, bottom - 32, 120, 32);
  el.scrollIntoView = vi.fn();
  el.focus();
  expect(document.activeElement).toBe(el);
  return el.scrollIntoView;
}

beforeEach(async () => {
  vi.stubGlobal("innerHeight", 600);
  load("savedQuote", { draft: (d) => ({ ...d, note: "Local edit" }) });
  page = mount(QuoteActions);
  page.root.classList.add("calc");
  bar = document.createElement("div");
  bar.dataset.priceBar = "";
  Object.defineProperty(bar, "offsetHeight", { value: 56 });
  page.root.append(bar);
  await nextTick();
  expect(txt(save())).toBe(t("quote.saveChanges"));
});

afterEach(() => {
  page.app.unmount();
  page.root.remove();
  clearToasts();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("shrinking does not pull Save changes back after the user scrolled away", () => {
  const scroll = focus(save(), 640);
  resize(560);
  expect(scroll).not.toHaveBeenCalled();
});

test("narrowing can wrap Save below even the previous viewport", () => {
  const scroll = focus(save());
  save().getBoundingClientRect = () => new DOMRect(0, 894, 120, 32);
  resize(225, 320);
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
});

test("a width breakpoint can cover Save without any change in height", () => {
  const scroll = focus(save());
  save().getBoundingClientRect = () => new DOMRect(0, 600, 120, 32);
  resize(600, 520);
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
});

test("following a gradual resize stops when the user scrolls away and resumes on return", () => {
  const scroll = focus(save());
  let top = 530;
  save().getBoundingClientRect = () => new DOMRect(0, top, 120, 32);
  resize(580, 568);
  expect(scroll).toHaveBeenCalledTimes(1);
  top = 850;
  window.dispatchEvent(new Event("scroll"));
  resize(540, 521);
  resize(320, 440);
  expect(scroll).toHaveBeenCalledTimes(1);
  top = 140;
  window.dispatchEvent(new Event("scroll"));
  top = 410;
  resize(225, 320);
  expect(scroll).toHaveBeenCalledTimes(2);
});

test("growing leaves Save changes alone until a subsequent shrink covers its focus ring", () => {
  const scroll = focus(save(), 640);
  resize(720);
  resize(700); // The ring still clears the bar exactly.
  expect(scroll).not.toHaveBeenCalled();
  resize(699);
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
});

test("shrinking with focus on Print moves neither action", () => {
  const saveScroll = focus(save());
  const print = page.root.querySelector<HTMLButtonElement>("[data-testid=print]")!;
  const printScroll = focus(print);
  resize(560);
  expect(document.activeElement).toBe(print);
  expect(saveScroll).not.toHaveBeenCalled();
  expect(printScroll).not.toHaveBeenCalled();
});

test("a hidden price bar does not obscure Save changes", () => {
  bar.hidden = true;
  const scroll = focus(save());
  resize(560);
  expect(scroll).not.toHaveBeenCalled();
});

test("shrinking past Save moves it back even before the price bar becomes visible", () => {
  bar.hidden = true;
  const scroll = focus(save());
  resize(225);
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
});

test("closing the edited quote stops following Save on the new draft", async () => {
  save().focus();
  closeQuote();
  await nextTick();
  expect(txt(save())).toBe(t("quote.save"));
  const scroll = focus(save());
  resize(560);
  expect(scroll).not.toHaveBeenCalled();
});

test("a conflict respects focus moved during the save, then follows a focused recovery action", async () => {
  vi.spyOn(bridge, "call").mockRejectedValueOnce(new bridge.BridgeError("conflict")).mockResolvedValueOnce({ quotes: [] });
  save().focus();
  const saving = saveQuote();
  await nextTick();
  expect(save().disabled).toBe(true);
  const field = document.createElement("input");
  page.root.append(field);
  const fieldScroll = focus(field);
  await saving;
  await nextTick();
  expect(txt(save())).toBe(t("quote.saveAsNew"));
  resize(560);
  expect(document.activeElement).toBe(field);
  expect(fieldScroll).not.toHaveBeenCalled();

  const open = [...page.root.querySelectorAll("button")].find((b) => txt(b) === t("quote.openList"))!;
  const scroll = focus(open);
  resize(620);
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
});
