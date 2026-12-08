// Checks of docs/adr/0195 in WKWebView: run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-gutter.html
// (build the engine first with sh scripts/build-canvas.sh).
import engine from "../editor/canvas-trial/engine.wasm?url&inline";
import type { Diagnostic } from "../diag/parse.ts";
import type { LineMark } from "../diff.ts";
import { textOf } from "../ed/text.ts";
import { attachGutter } from "../editor/canvas-gutter/gutter.ts";
import { drawDecorations } from "../editor/canvas-trial/decorations.ts";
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
const frames = async (n = 3) => { for (let i = 0; i < n; i++) await frame(); };

const text = "一行目の本文\n二行目の本文\n三行目の本文\n四行目の本文";
const marks = new Map<number, LineMark>([[0, "add"], [1, "mod"], [2, "del"]]);
const lint = new Map<number, Diagnostic[]>([[3, [{ severity: "error", code: "E1", message: "誤り" } as Diagnostic]]]);

try {
  const root = document.querySelector<HTMLElement>("#host")!;
  root.className = "ed canvas-trial";
  root.innerHTML = canvasEditorMarkup;
  const canvas = root.querySelector("canvas")!;
  const layer = root.querySelector<HTMLElement>(".canvas-decorations")!;
  const binary = Uint8Array.from(atob(engine.slice(engine.indexOf(",") + 1)), c => c.charCodeAt(0));
  const core = await loadCore(binary);
  const family = getComputedStyle(root).getPropertyValue("--body").trim() || "serif";
  const typography = { fontSize: 16, lineStep: 28, chars: 40, family };
  const notices: string[] = [];
  const gutter = attachGutter(root, canvas, {
    enter: ({ key }) => notices.push("enter " + key),
    leave: ({ key }) => notices.push("leave " + key),
    press: ({ key }) => notices.push("press " + key),
    menu: ({ key }) => notices.push("menu " + key),
  });
  const doc = textOf(text);
  const view = mountCanvasEditor(root, core, text, typography, { vertical: false }, {
    onChange: () => {}, onContextMenu: () => {}, onHover: () => Promise.resolve(null), onFocus: () => {},
    onCaret: () => {}, onSave: () => {}, onKey: () => false, glyphStyle: () => ({}),
    paintDecorations: (drawn, port) => drawDecorations(layer, canvas, drawn, port, doc, typography, marks, lint, gutter),
  });
  await frames(10);

  for (const vertical of [false, true]) {
    const name = vertical ? "vertical" : "horizontal";
    view.setVertical(vertical);
    await frames(6);
    view.repaint();
    const layout = gutter.layout();
    check(`ADR 0195 I1: (${name}) no DOM gutter rows`, !root.querySelector(".canvas-gutter-row") && layer.childElementCount === 0);
    // ADR 0195
    check(`(${name}) every line has a number and the marks are laid out`,
      layout.rows.length === 4 && layout.marks.length === 4, { rows: layout.rows.length, marks: layout.marks.map(p => p.mark.key) });

    const added = gutter.find("change:1")!.visual;
    const modified = gutter.find("change:2")!.visual;
    check(`ADR 0195 A1, I2: (${name}) added and modified marks share their position along the line`,
      vertical ? added.top === modified.top && added.bottom === modified.bottom : added.left === modified.left && added.right === modified.right,
      { added, modified });

    // The mark is ink in the canvas: its middle differs from an empty slot of the same column.
    const ctx = canvas.getContext("2d")!;
    const origin = canvas.getBoundingClientRect();
    const scale = canvas.width / origin.width;
    const pixel = (x: number, y: number) => [...ctx.getImageData(Math.floor((x - origin.left) * scale), Math.floor((y - origin.top) * scale), 1, 1).data].join();
    const middle = (rect: DOMRect) => [rect.left + rect.width / 2, rect.top + rect.height / 2] as const;
    const empty = vertical ? [modified.left + modified.width / 2 - 2 * typography.lineStep, modified.top + 1]
      : [modified.left + 1, modified.top + modified.height / 2 + 2 * typography.lineStep];
    // ADR 0195
    check(`(${name}) the change mark is drawn in the canvas`,
      pixel(...middle(modified)) !== pixel(empty[0], empty[1]), { mark: pixel(...middle(modified)), empty: pixel(empty[0], empty[1]) });

    // A2: a point off the drawn mark but inside the hit region reaches the mark, not the text.
    const hit = gutter.find("change:2")!.hit;
    const [x, y] = vertical ? [hit.left + hit.width / 2, modified.bottom + 4] : [modified.right + 4, hit.top + hit.height / 2];
    check(`ADR 0195 A2: (${name}) the point off the mark lies on the canvas`, document.elementFromPoint(x, y) === canvas);
    const selection = view.selection();
    notices.length = 0;
    const at = { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 };
    canvas.dispatchEvent(new PointerEvent("pointermove", at));
    canvas.dispatchEvent(new PointerEvent("pointerdown", at));
    canvas.dispatchEvent(new MouseEvent("click", at));
    const after = view.selection();
    check(`ADR 0195 A2: (${name}) hovering and pressing next to the mark reach it and keep the selection`,
      notices.join() === "enter change:2,press change:2" && after.anchor === selection.anchor && after.head === selection.head,
      { notices, selection, after });

    // A2: the first character of a line with a diagnostic mark is still the text's.
    const row = gutter.layout().rows.find(candidate => candidate.line === 4)!;
    const first = { clientX: origin.left + row.x + (vertical ? 0 : 2), clientY: origin.top + row.y + (vertical ? 2 : 0),
      bubbles: true, cancelable: true, button: 0 };
    check(`ADR 0195 I3: (${name}) the text side of the gutter edge is not a mark`, gutter.keyAt(first.clientX, first.clientY) === null);
    notices.length = 0;
    canvas.dispatchEvent(new PointerEvent("pointermove", first));
    canvas.dispatchEvent(new PointerEvent("pointerdown", first));
    window.dispatchEvent(new PointerEvent("pointerup", first));
    const line = doc.line(4);
    const head = view.selection().head;
    check(`ADR 0195 A2: (${name}) pressing the first character of a line still moves the caret`,
      head >= line.from && head <= line.from + 1 && !notices.some(notice => notice.startsWith("press")), { head, from: line.from, notices });
  }
  result.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
bridge?.report.postMessage(result.textContent ?? "");
