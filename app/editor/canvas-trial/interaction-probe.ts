import type { Ctx } from "../../ctx.ts";
import { arrowMove } from "./navigation.ts";
import type { mountCanvasEditor } from "./view.ts";

type EditorView = ReturnType<typeof mountCanvasEditor>;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const render = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };

export function checkArrowKeys(root: HTMLElement, view: EditorView) {
  const input = root.querySelector("textarea")!;
  const source = view.selection();
  const orientation = view.ready().vertical;
  const oldFocus = document.activeElement;
  try {
    for (const vertical of [false, true]) {
      view.setVertical(vertical);
      view.focus();
      const first = view.ready().lines.find(line => line.stops.length > 5);
      if (!first) throw new Error("Arrow probe could not find its first row");
      const [start, next, second] = first.stops;
      const along = vertical ? "ArrowDown" : "ArrowRight";
      const back = vertical ? "ArrowUp" : "ArrowLeft";
      const across = vertical ? "ArrowLeft" : "ArrowDown";
      const acrossBack = vertical ? "ArrowRight" : "ArrowUp";
      const press = (key: string, shiftKey = false) => input.dispatchEvent(new KeyboardEvent("keydown", {
        key, shiftKey, bubbles: true, cancelable: true,
      }));
      view.select(start.offset, start.offset, start);
      press(along);
      assert(view.selection().head === next.offset, "Along-line arrow");
      press(along, true);
      assert(view.selection().anchor === next.offset && view.selection().head === second.offset, "Shift + along-line arrow");
      press(back, true);
      assert(view.selection().anchor === next.offset && view.selection().head === next.offset, "Reverse shrinks selection");
      press(back);
      assert(view.selection().head === start.offset, "Backwards arrow");
      view.select(second.offset, second.offset, second);
      const frame = view.ready();
      const block = vertical ? "x" : "y";
      const axis = vertical ? "y" : "x";
      const line = frame.lines.findIndex(candidate => candidate[block] === second[block]);
      const adjacent = frame.lines[line + 1];
      assert(adjacent, "Next visual line");
      const nearest = adjacent.stops.reduce((best, candidate) =>
        Math.abs(candidate[axis] - second[axis]) < Math.abs(best[axis] - second[axis]) ? candidate : best);
      press(across, true);
      assert(view.selection().anchor === second.offset && view.selection().head === nearest.offset, "Shift + across-line arrow");
      press(acrossBack);
      assert(view.selection().head === start.offset && view.selection().anchor === start.offset, "Range top edge collapses to document start");
      view.select(second.offset, second.offset, second);
      press(across);
      press(acrossBack);
      assert(view.selection().head === second.offset && view.selection().anchor === second.offset, "Remembered column");
      for (const shiftKey of [false, true]) {
        const mapped = arrowMove({ key: along, shiftKey, altKey: false, metaKey: false, ctrlKey: false }, vertical);
        assert(mapped && "granularity" in mapped && mapped.granularity === "character", "Legacy key direction");
      }
    }
  } finally {
    view.setVertical(orientation);
    view.select(source.anchor, source.head);
    if (oldFocus instanceof HTMLElement) oldFocus.focus({ preventScroll: true });
  }
}

export async function checkGutter(ctx: Ctx, root: HTMLElement, view: EditorView, path: string) {
  await render();
  await render();
  const selection = view.selection();
  let diagnostics = "";
  let hoverText = "";
  const diffWasOpen = ctx.store.get().panes.some(pane => pane.tabs.some(tab => tab.diff));
  const priorPane = ctx.store.get().pane;
  const priorTab = ctx.store.get().panes[priorPane].active;
  const escape = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  let diagnosticHover = false;
  let diagnosticClick = false;
  let gitHover = false;
  let gitClick = false;
  const point = (target: Element) => {
    const at = target.getBoundingClientRect();
    return { clientX: (at.left + at.right) / 2, clientY: (at.top + at.bottom) / 2, bubbles: true, cancelable: true, button: 0 };
  };
  try {
    const red = root.querySelector(".dg-error");
    if (!red) throw new Error("Fixture has no red lint marker");
    assert(document.elementFromPoint(point(red).clientX, point(red).clientY) === red, "Lint marker hit target");
    red.dispatchEvent(new MouseEvent("mouseover", point(red)));
    await wait(850);
    diagnostics = document.querySelector(".canvas-diagnostic-hover .hover-diag.sev-error")?.textContent?.trim() ?? "";
    diagnosticHover = diagnostics.length > 0;
    escape();
    const liveRed = root.querySelector(".dg-error")!;
    liveRed.dispatchEvent(new MouseEvent("mousedown", point(liveRed)));
    liveRed.dispatchEvent(new MouseEvent("click", point(liveRed)));
    const clickedDetails = document.querySelector(".canvas-diagnostic-hover .hover-diag.sev-error")?.textContent?.trim() ?? "";
    diagnosticClick = diagnosticHover && clickedDetails === diagnostics;
    diagnostics += "/" + clickedDetails;
    escape();
    const band = root.querySelector(".chg-mod");
    if (!band) throw new Error("Fixture has no Git change band");
    assert(document.elementFromPoint(point(band).clientX, point(band).clientY) === band, "Git band hit target");
    band.dispatchEvent(new MouseEvent("mousemove", point(band)));
    await wait(850);
    const popover = document.querySelector<HTMLElement>(".ed-diff-hover");
    hoverText = (popover?.style.visibility ?? "") + ":" + (popover?.textContent ?? "");
    gitHover = popover?.style.visibility === "visible" && !!popover.textContent?.includes("変更前")
      && !!popover.textContent?.includes("変更後");
    escape();
    if (!diffWasOpen) {
      band.dispatchEvent(new MouseEvent("mousedown", point(band)));
      band.dispatchEvent(new MouseEvent("click", point(band)));
      const opened = ctx.store.get().panes.flatMap((pane, p) => pane.tabs
        .flatMap((tab, i) => tab.diff && tab.snapshot?.path === path ? [{ p, i, tab }] : []))[0];
      gitClick = !!opened?.tab.snapshot?.selected.length;
      if (opened) {
        await render();
        ctx.store.dispatch({ type: "closeTab", pane: opened.p, index: opened.i });
        ctx.store.dispatch({ type: "selectTab", pane: priorPane, index: priorTab });
      }
    }
    const current = view.selection();
    assert(current.anchor === selection.anchor && current.head === selection.head, "Gutter preserves selection");
    if (![diagnosticHover, diagnosticClick, gitHover, gitClick || diffWasOpen].every(Boolean)) {
      throw new Error(JSON.stringify({ diagnosticHover, diagnosticClick, gitHover, gitClick, diagnostics, hoverText }));
    }
    return { diagnosticHover, diagnosticClick, gitHover, gitClick };
  } finally { escape(); }
}
