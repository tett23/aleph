// Checks of docs/adr/0236 I9 in WKWebView: two chapters of one tab, each in a Canvas editor that
// does not scroll itself, in the tab's frame that scrolls them; run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-chapters.html
// (build the engine first with sh scripts/build-canvas.sh).
import engine from "../editor/canvas-trial/engine.wasm?url&inline";
import { canvasEditorMarkup, loadCore, mountCanvasEditor } from "../editor/canvas-trial/view.ts";
import "../editor/canvas-trial/trial.css";

type Bridge = { report: { postMessage: (message: string) => void } };
const bridge = (window as typeof window & { webkit?: { messageHandlers: Bridge } }).webkit?.messageHandlers;
const result = document.querySelector("#result")!;
const cases: string[] = [];
const check = (name: string, pass: boolean, debug?: unknown) => {
  if (!pass) throw new Error(`${name} ${JSON.stringify(debug) ?? ""}`);
  cases.push(name);
};
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const frames = async (n = 4) => { for (let i = 0; i < n; i++) await frame(); };

const callbacks = {
  onChange: () => {}, onContextMenu: () => {}, onHover: () => Promise.resolve(null), onFocus: () => {}, onSave: () => {},
  onKey: () => false, onCaret: () => {}, paintDecorations: () => {}, glyphStyle: () => ({}),
};

try {
  const binary = Uint8Array.from(atob(engine.slice(engine.indexOf(",") + 1)), c => c.charCodeAt(0));
  const outerHost = document.querySelector<HTMLElement>("#frame")!;
  const chapterText = (n: number) => Array.from({ length: 300 }, (_, i) => `第${n}章の${i + 1}行目。`).join("\n");

  for (const vertical of [false, true]) {
    const mode = vertical ? "vertical" : "horizontal";
    outerHost.innerHTML = `<div class="multi${vertical ? " vertical" : ""}"></div>`;
    const outer = outerHost.firstElementChild as HTMLElement;
    const views = [];
    for (const n of [1, 2]) {
      const section = document.createElement("section");
      section.className = "msec";
      section.innerHTML = `<div class="mhead">第${n}章</div><div class="mhost"><div class="ed canvas-trial"></div></div>`;
      outer.append(section);
      const root = section.querySelector<HTMLElement>(".canvas-trial")!;
      root.innerHTML = canvasEditorMarkup;
      const core = await loadCore(binary);
      const family = getComputedStyle(root).getPropertyValue("--body").trim() || "serif";
      views.push({ root, section, view: mountCanvasEditor(root, core, chapterText(n), { fontSize: 16, lineStep: 28, chars: 20, family }, { vertical, outer }, callbacks) });
    }
    await frames();

    const block = (el: Element) => vertical ? el.getBoundingClientRect().width : el.getBoundingClientRect().height;
    const style = getComputedStyle(outer);
    const pad = vertical
      ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
      : parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const second = getComputedStyle(views[1].section);
    const separator = vertical
      ? parseFloat(second.marginRight) + parseFloat(second.borderRightWidth)
      : parseFloat(second.marginTop) + parseFloat(second.borderTopWidth);
    // a head with its margins (the head's own style gives it one below)
    const head = (el: Element) => {
      const box = getComputedStyle(el);
      return block(el) + (vertical ? parseFloat(box.marginLeft) + parseFloat(box.marginRight) : parseFloat(box.marginTop) + parseFloat(box.marginBottom));
    };
    const parts = views.map(({ section, root }) => head(section.querySelector(".mhead")!) + block(root));
    const expected = parts[0] + parts[1] + separator + pad;
    const length = vertical ? outer.scrollWidth : outer.scrollHeight;
    check(`ADR 0236 I9: the frame scrolls the chapters' heads, bodies and separator (${mode})`, Math.abs(length - expected) <= 1, { length, expected, parts, separator, pad, sections: views.map(({ section, root }) => [block(section), block(root), block(root.querySelector('.scroller')!), block(root.querySelector('.spacer')!), [...root.children].map((c) => c.className + ':' + block(c))]) });
    for (const { root, view } of views) {
      const scroller = root.querySelector<HTMLElement>(".scroller")!;
      const own = vertical ? scroller.scrollWidth - scroller.clientWidth : scroller.scrollHeight - scroller.clientHeight;
      check(`ADR 0236 I9: a chapter's own scroller does not scroll (${mode})`, own <= 1 && scroller.scrollTop === 0 && scroller.scrollLeft === 0, { own });
      const body = vertical ? view.ready().width : view.ready().height;
      check(`ADR 0236 I9: a chapter is as long as its text (${mode})`, Math.abs(block(root) - body) <= 1, { box: block(root), body });
    }
    // the second chapter, partly in the frame: only the lines in and around the frame are laid out
    const last = views[1].view;
    check(`ADR 0236 I9: only the part in and around the frame is laid out (${mode})`, last.ready().lines.length < last.ready().totalLines, { lines: last.ready().lines.length, total: last.ready().totalLines });
    // the end of the second chapter, brought into the frame by scrolling the frame
    const end = last.text().length;
    const before = vertical ? outer.scrollLeft : outer.scrollTop;
    last.reveal(end, end);
    await frames();
    const caret = last.pointAt(end)!;
    const rect = views[1].root.getBoundingClientRect();
    const frameRect = outer.getBoundingClientRect();
    const at = vertical ? rect.left + caret.x : rect.top + caret.y;
    const inFrame = vertical ? at >= frameRect.left && at <= frameRect.right : at >= frameRect.top && at <= frameRect.bottom;
    check(`ADR 0236 I9: revealing a place scrolls the frame, not the chapter (${mode})`, inFrame && (vertical ? outer.scrollLeft : outer.scrollTop) !== before, { at, frameRect: [frameRect.left, frameRect.top, frameRect.right, frameRect.bottom], scroll: [outer.scrollLeft, outer.scrollTop] });
    const drawn = last.ready().lines.some(line => line.stops.some(stop => stop.offset === end));
    check(`ADR 0236 I9: the part scrolled into the frame is drawn (${mode})`, drawn, { lines: last.ready().lines.length });
    const canvas = views[1].root.querySelector("canvas")!.getBoundingClientRect();
    const covers = Math.abs(Math.max(canvas.top, frameRect.top) - frameRect.top) <= 1 && Math.abs(Math.min(canvas.bottom, frameRect.bottom) - Math.min(rect.bottom, frameRect.bottom)) <= 1
      && Math.abs(Math.max(canvas.left, frameRect.left) - Math.max(rect.left, frameRect.left)) <= 1;
    check(`ADR 0236 I9: the canvas covers the chapter's part in the frame (${mode})`, covers && canvas.width > 0 && canvas.height > 0, { canvas: [canvas.left, canvas.top, canvas.right, canvas.bottom], rect: [rect.left, rect.top, rect.right, rect.bottom] });
    views.forEach(({ view }) => view.destroy());
  }
  result.textContent = JSON.stringify({ ok: true, cases });
  bridge?.report.postMessage(result.textContent);
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
  bridge?.report.postMessage(result.textContent);
}
