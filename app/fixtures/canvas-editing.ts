// Checks of docs/adr/0236 in WKWebView: run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-editing.html
// (build the engine first with sh scripts/build-canvas.sh).
import engine from "../editor/canvas-trial/engine.wasm?url&inline";
import { canvasEditorMarkup, loadCore, mountCanvasEditor } from "../editor/canvas-trial/view.ts";
import { applyOnce } from "../editor/canvas-trial/apply-changes.ts";
import { createCompletion } from "../editor/canvas-trial/completion.ts";
import { glyphFont } from "../editor/canvas-trial/glyph-font.ts";
import { createHighlighter, languageOf } from "../ed/lang.ts";
import { textOf } from "../ed/text.ts";
import { createCompletionList } from "../ed/panels.ts";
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

try {
  const root = document.querySelector<HTMLElement>("#host")!;
  root.className = "ed canvas-trial";
  root.innerHTML = canvasEditorMarkup;
  const binary = Uint8Array.from(atob(engine.slice(engine.indexOf(",") + 1)), c => c.charCodeAt(0));
  const core = await loadCore(binary);
  const family = getComputedStyle(root).getPropertyValue("--body").trim() || "serif";
  let changed: string | null = null;
  // the completion wired as the Canvas editor's host wires it, with a plugin that offers two words
  const completion = createCompletion({
    text: () => view.text(), selection: () => view.selection(), revision: () => view.revision(), composing: () => view.composing(),
    complete: async (pos) => ({ from: Math.max(0, view.text().lastIndexOf(" ", pos - 1) + 1), items: [{ label: "apple", apply: "apple" }, { label: "apricot", apply: "apricot" }] }),
    wait: (ms, run) => { const id = setTimeout(run, ms); return () => clearTimeout(id); },
    show: (_at, items, pick) => createCompletionList(view.caretRect()!, false, items, pick),
    replace: (from, to, insert) => view.applyEdit({ from, to, insert }, view.revision(), true),
    visibilityChanged: () => {},
  });
  const url = "https://example.com/" + "i".repeat(120);
  const source = "参照 " + url + "。";
  const sourceDoc = textOf(source);
  const highlighter = createHighlighter(languageOf("txt"));
  let checkUrl = false;
  const view = mountCanvasEditor(root, core, "", { fontSize: 16, lineStep: 28, chars: 40, family }, { vertical: false }, {
    onChange: (text) => { changed = text; },
    onContextMenu: () => {},
    onHover: () => Promise.resolve(null),
    onFocus: () => {},
    onSave: () => {},
    onKey: (event) => completion.key(event),
    onEdit: (kind) => completion.afterEdit(kind),
    onCaret: () => completion.afterSelection(),
    paintDecorations: () => {},
    glyphStyle(offset, theme) {
      if (!checkUrl) return {};
      const url = highlighter.urls(sourceDoc, 1).some(range => range.from <= offset && offset < range.to);
      return { font: glyphFont({ url, className: "", code: false, fontSize: 16, codeFontSize: 13, codeBlockReady: false },
        key => theme.getPropertyValue(key).trim()) };
    },
  });
  const input = root.querySelector("textarea")!;
  await frames();

  // I2: an empty text, one character by apply, one undo
  applyOnce(view, [{ from: 0, insert: "a" }]);
  check("ADR 0236 I2: apply adds a character to an empty text", view.text() === "a", view.text());
  view.command("editor.undo");
  check("ADR 0236 I2: one undo takes an apply on an empty text back to empty", view.text() === "" && view.selection().head === 0, { text: view.text(), selection: view.selection() });

  // I2: typing just before an apply; one undo takes back the apply only
  view.focus();
  document.execCommand("insertText", false, "書");
  await frames();
  const typed = view.text();
  const selection = view.selection();
  applyOnce(view, [{ from: 0, insert: "前" }, { from: typed.length, insert: "後" }]);
  check("ADR 0236 I2: apply puts in every change", view.text() === "前" + typed + "後", view.text());
  view.command("editor.undo");
  check("ADR 0236 I2: one undo right after typing and apply takes back the apply only",
    view.text() === typed && typed === "書" && view.selection().anchor === selection.anchor && view.selection().head === selection.head,
    { text: view.text(), typed, selection: view.selection(), before: selection });
  view.command("editor.redo");
  check("ADR 0236 I2: editor.redo puts the apply back", view.text() === "前書後", view.text());

  // I3: the text equals the last text given to onChange, and leaves out what is being composed
  check("ADR 0236 I3: text() is the last text given to onChange", view.text() === changed, { text: view.text(), changed });
  const before = view.text();
  input.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
  input.value += "かな";
  input.dispatchEvent(new CompositionEvent("compositionupdate", { data: "かな" }));
  input.dispatchEvent(new InputEvent("input", { data: "かな", inputType: "insertCompositionText", isComposing: true }));
  await frames();
  check("ADR 0236 I3: while composing, text() is the text before the composition", view.composing() && view.text() === before && changed === before,
    { composing: view.composing(), text: view.text(), before, changed });
  input.dispatchEvent(new CompositionEvent("compositionend", { data: "仮名" }));
  await frames();
  check("ADR 0236 I3: after the composition, text() has the composed text and is the last text given to onChange",
    !view.composing() && view.text().includes("仮名") && view.text() === changed, { text: view.text(), changed });

  // I4, I5: the list at the caret, the keys to the list first, the pick put in
  view.setText("");
  await frames();
  view.focus();
  document.execCommand("insertText", false, "a");
  await new Promise(resolve => setTimeout(resolve, 200));
  const list = document.querySelector<HTMLElement>(".ed-complete");
  const caret = view.caretRect()!;
  const box = list?.getBoundingClientRect();
  check("ADR 0236 I5: typing shows the list after the delay, below the caret", completion.visible() && !!box && Math.abs(box.left - caret.left) < 40 && box.top >= caret.top,
    { visible: completion.visible(), box: box?.toJSON(), caret: caret.toJSON() });
  const press = (key: string, init: KeyboardEventInit = {}) => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  press("ArrowDown");
  const marked = [...list!.querySelectorAll("li")].findIndex(li => li.hasAttribute("aria-selected"));
  check("ADR 0236 I5: ↓ moves the list's choice and not the caret", marked === 1 && view.selection().head === 1, { marked, selection: view.selection() });
  press("Enter");
  await frames();
  check("ADR 0236 I4: Enter puts in the chosen candidate from `from` and the caret after it",
    view.text() === "apricot" && view.selection().head === 7 && !completion.visible() && !document.querySelector(".ed-complete"),
    { text: view.text(), selection: view.selection() });
  view.command("editor.undo");
  check("ADR 0236 I4: one undo takes the pick back", view.text() === "a", view.text());

  // I8: the marks of the invisible characters, drawn without laying the text out again
  view.setText("a b\u3000c\td\n");
  await frames();
  view.setInvisibles(true);
  await frames();
  const drawn = () => Number(root.dataset.invisibles ?? "-1");
  check("ADR 0236 I8: with the setting on, a mark is drawn for each space, full-width space, tab and newline", drawn() === 4, drawn());
  const [, left, right] = view.ready().lines[0].stops;
  const space = { x: (left.x + right.x) / 2, y: left.y };
  const ink = root.querySelector("canvas")!.getContext("2d")!;
  const scale = devicePixelRatio;
  const pixel = ink.getImageData(Math.round(space.x * scale), Math.round(space.y * scale), 1, 1).data;
  const bg = ink.getImageData(1, 1, 1, 1).data;
  check("ADR 0236 I8: the space's dot is drawn on the canvas", pixel.some((v, i) => i < 3 && Math.abs(v - bg[i]) > 20), { pixel: [...pixel], bg: [...bg] });
  view.setInvisibles(false);
  await frames();
  check("ADR 0236 I8: with the setting off, no mark is drawn", drawn() === 0, drawn());
  view.setText("");
  view.setInvisibles(true);
  await frames();
  check("ADR 0236 I8: an empty text gets no mark", drawn() === 0, drawn());

  checkUrl = true;
  view.setText(source);
  const mono = getComputedStyle(root).getPropertyValue("--mono").trim();
  const measuring = document.createElement("canvas").getContext("2d")!;
  measuring.font = `16px ${mono}`;
  const expected = measuring.measureText("i").width;
  for (const vertical of [false, true]) {
    view.setVertical(vertical);
    await frames();
    const wrap = view.ready().lines.filter(line => line.glyphs.some(glyph => glyph.text === "i"));
    const points = wrap.slice(0, 2).map(line => {
      const hit = line.glyphs.findIndex((glyph, i) => glyph.text === "i" && line.glyphs[i + 1]?.text === "i");
      return [line.glyphs[hit], line.glyphs[hit + 1]];
    });
    const axis = vertical ? "y" : "x";
    const name = vertical ? "vertical" : "horizontal";
    check(`ADR 0241 I2: ${name} URLs wrap into multiple display lines with measured monospace advances`,
      points.length === 2 && points.every(([a, b]) => a && b && Math.abs(b[axis] - a[axis] - expected) < .25),
      { expected, points });
    for (const [, glyph] of points) {
      view.goTo(glyph.offset);
      const rect = view.caretRect()!;
      root.querySelector("canvas")!.dispatchEvent(new PointerEvent("pointerdown", {
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true,
      }));
      check(`ADR 0241 I2: a ${name} click at the measured position selects the original boundary`,
        view.selection().head === glyph.offset, { offset: glyph.offset, selection: view.selection() });
      window.dispatchEvent(new PointerEvent("pointerup"));
    }
    view.select(source.indexOf(url), source.indexOf(url) + url.length);
    const clipboard = new DataTransfer();
    input.dispatchEvent(new ClipboardEvent("copy", { clipboardData: clipboard, bubbles: true, cancelable: true }));
    check(`ADR 0241 I3: copying the wrapped ${name} URL preserves its characters`, clipboard.getData("text/plain") === url);
  }
  view.destroy();
  result.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
bridge?.report.postMessage(result.textContent ?? "");
