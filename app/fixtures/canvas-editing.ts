// Checks of docs/adr/0236 in WKWebView: run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-editing.html
// (build the engine first with sh scripts/build-canvas.sh).
import engine from "../editor/canvas-trial/engine.wasm?url&inline";
import { canvasEditorMarkup, loadCore, mountCanvasEditor } from "../editor/canvas-trial/view.ts";
import { applyOnce } from "../editor/canvas-trial/apply-changes.ts";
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
  const view = mountCanvasEditor(root, core, "", { fontSize: 16, lineStep: 28, chars: 40, family }, { vertical: false }, {
    onChange: (text) => { changed = text; },
    onContextMenu: () => {},
    onHover: () => Promise.resolve(null),
    onFocus: () => {},
    onCaret: () => {},
    onSave: () => {},
    onKey: () => false,
    paintDecorations: () => {},
    glyphStyle: () => ({}),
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

  view.destroy();
  result.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
bridge?.report.postMessage(result.textContent ?? "");
