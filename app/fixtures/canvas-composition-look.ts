// Checks of docs/adr/0218 in WKWebView: run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-composition-look.html
// (build the engine first with sh scripts/build-canvas.sh).
// The probe types through the input method's own path (NSTextInputClient's setMarkedText and insertText).
// glyphStyle stands in for the host's: the command is drawn in Menlo and in blue, the rest in the body's look.
import engine from "../editor/canvas-trial/engine.wasm?url&inline";
import { canvasEditorMarkup, loadCore, mountCanvasEditor } from "../editor/canvas-trial/view.ts";
import "../editor/canvas-trial/trial.css";

type Probe = Record<"report" | "mark" | "commit" | "ink", { postMessage: (message: string) => void }>;
const probe = (window as typeof window & { webkit?: { messageHandlers: Probe } }).webkit?.messageHandlers;
const result = document.querySelector("#result")!;
const cases: string[] = [];
const check = (name: string, pass: boolean, debug?: unknown) => {
  if (!pass) throw new Error(`${name} ${JSON.stringify(debug) ?? ""}`);
  cases.push(name);
};
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const frames = async (n = 3) => { for (let i = 0; i < n; i++) await frame(); };

const text = "本文[ruby あめ: 雨]の段落。";
const commandEnd = text.indexOf("]") + 1;
const commandFont = "16px Menlo";
const commandColor = "rgb(0, 0, 200)";

try {
  if (!probe) throw new Error("the checks of docs/adr/0218 need the WKWebView probe");
  const hold = window as typeof window & { resumeProbe?: (value?: unknown) => void };
  const send = <T>(name: "mark" | "commit" | "ink", message: string) =>
    new Promise<T>(resolve => { hold.resumeProbe = value => resolve(value as T); probe[name].postMessage(message); });
  const settle = () => frames(2);

  const root = document.querySelector<HTMLElement>("#host")!;
  root.className = "ed canvas-trial";
  root.innerHTML = canvasEditorMarkup;
  const binary = Uint8Array.from(atob(engine.slice(engine.indexOf(",") + 1)), c => c.charCodeAt(0));
  const core = await loadCore(binary);
  const family = getComputedStyle(root).getPropertyValue("--body").trim() || "serif";
  const editor = mountCanvasEditor(root, core, text, { fontSize: 16, lineStep: 28, chars: 40, family }, { vertical: false }, {
    onChange: () => {}, onContextMenu: () => {}, onHover: () => Promise.resolve(null), onFocus: () => {}, onCaret: () => {},
    onSave: () => {}, onKey: () => false, paintDecorations: () => {},
    glyphStyle: offset => offset >= 2 && offset < commandEnd ? { font: commandFont, color: commandColor } : {},
  });
  await frames(10);
  const input = root.querySelector("textarea")!;
  const spacer = root.querySelector<HTMLElement>(".spacer")!;
  const scroller = root.querySelector<HTMLElement>(".scroller")!;
  const measure = document.createElement("canvas").getContext("2d")!;
  const width = (value: string, font: string) => { measure.font = font; return measure.measureText(value).width; };
  const row = () => editor.ready().lines[0];
  const xOf = (offset: number) => row().stops.find(stop => stop.offset === offset)!.x;
  /** For each content column of [from, to) on the row, the first and last dark rows, or [] for none. */
  const ink = async (from: number, to: number) => {
    const box = spacer.getBoundingClientRect();
    return send<number[][]>("ink", JSON.stringify({
      x: Math.round(box.left + from), y: Math.round(box.top + row().y - 14), width: Math.round(to - from), height: 28 }));
  };
  const firstDark = (columns: number[][]) => columns.findIndex(column => column.length === 2);
  /** The clip of the textarea as [left, right] from its left edge. */
  const clip = () => {
    const numbers = [...input.style.clipPath.matchAll(/(-?[\d.]+)px/g)].map(match => Number(match[1]));
    // inset(top calc(100% - right) calc(100% - bottom) left)
    return numbers.length === 4 ? [numbers[3], numbers[1]] : null;
  };
  const look = () => {
    const style = getComputedStyle(input);
    return { family: style.fontFamily, color: style.color };
  };
  const place = async (at: number) => {
    editor.select(at, at);
    editor.focus();
    await settle();
  };

  // inside the command's name: the command's look
  const caret = text.indexOf("め") + 1;
  await place(caret);
  const caretX = xOf(caret);
  const valueBefore = input.value;
  const startBefore = input.selectionStart;
  const beforeColumns = await ink(row().x + 2, caretX - 2);
  const afterColumns = await ink(Math.round(caretX) + 2, Math.round(caretX) + 62);
  await send("mark", "k");
  await settle();
  const marked = width("k", commandFont);
  check("ADR 0218 I2: the editor leaves the textarea's value and selection to the input method",
    input.value === valueBefore.slice(0, startBefore) + "k" + valueBefore.slice(startBefore)
      && input.selectionStart === startBefore + 1 && input.selectionEnd === startBefore + 1,
    { value: input.value, start: input.selectionStart, end: input.selectionEnd, startBefore });
  check("ADR 0218 I1, I2: inside a command's name the textarea takes the command's font and color",
    look().family.includes("Menlo") && look().color === commandColor, look());
  check("ADR 0218 I3: the characters before the caret keep their pixels",
    JSON.stringify(await ink(row().x + 2, caretX - 2)) === JSON.stringify(beforeColumns), { caretX });
  const shiftedFrom = Math.ceil(caretX + marked) + 3;
  const shifted = await ink(shiftedFrom, shiftedFrom + 60);
  const expected = Math.round(caretX) + 2 + firstDark(afterColumns) + marked;
  const actual = shiftedFrom + firstDark(shifted);
  check("ADR 0218 I4: the characters after the caret move along the row by the unconfirmed text's width",
    firstDark(afterColumns) >= 0 && firstDark(shifted) >= 0 && Math.abs(actual - expected) <= 1, { expected, actual, marked });
  const shown = clip();
  const prefix = width(valueBefore.slice(0, startBefore), commandFont);
  check("ADR 0218 I4: the textarea shows the unconfirmed text and two pixels for the caret",
    !!shown && Math.abs(shown[0] - prefix) < 0.01 && Math.abs(shown[1] - shown[0] - (marked + 2)) < 0.01, { shown, prefix, marked });
  check("ADR 0218 I4: the textarea's unconfirmed text starts at the Canvas caret",
    Math.abs(input.getBoundingClientRect().left - spacer.getBoundingClientRect().left + prefix - caretX) < 0.5,
    { left: input.style.left, caretX, prefix });

  // WebKit ends the composition when the marked text becomes empty, so the empty case is left to mirror.test.ts.
  await send("mark", "kkk");
  await settle();
  await send("mark", "kk");
  await settle();
  const shrunk = clip();
  check("ADR 0218 I4: the visible part follows the unconfirmed text as it gets shorter",
    !!shrunk && Math.abs(shrunk[1] - shrunk[0] - (width("kk", commandFont) + 2)) < 0.01, shrunk);

  const long = "k".repeat(80);
  await send("mark", long);
  await settle();
  const edge = scroller.scrollLeft + scroller.clientWidth;
  const past = clip();
  check("ADR 0218 I4: unconfirmed text past the edge of the editing area is cut at the edge",
    !!past && Math.abs(past[1] - past[0] - (edge - caretX)) < 0.01, { past, edge, caretX });
  await send("commit", "");
  await settle();
  check("cancelling the composition leaves the text as it was", editor.text() === text, editor.text());

  // right after the command, and in the body: the editor's default and the body's look
  const bodyColor = getComputedStyle(root).color;
  for (const { at, label } of [
    { at: commandEnd, label: "right after a command" },
    { at: 2, label: "right before a command" },
    { at: 1, label: "in the middle of the body" },
  ]) {
    await place(at);
    await send("mark", "k");
    await settle();
    check(`ADR 0218 I1, I2: ${label} the textarea takes the body's font and color`,
      !look().family.includes("Menlo") && look().color === bodyColor, { look: look(), bodyColor });
    await send("commit", "");
    await settle();
  }

  editor.destroy();
  result.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
probe?.report.postMessage(result.textContent ?? "");
