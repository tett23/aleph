// Checks of docs/adr/0183 in WKWebView: run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-steady.html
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
const frames = async (n = 3) => { for (let i = 0; i < n; i++) await frame(); };

const paragraph = "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所で泣いていた事だけは記憶している。";
const shortText = Array.from({ length: 2 }, (_, i) => `${i + 1} 行目`).join("\n");

try {
  const root = document.querySelector<HTMLElement>("#host")!;
  root.className = "ed canvas-trial";
  root.innerHTML = canvasEditorMarkup;
  const binary = Uint8Array.from(atob(engine.slice(engine.indexOf(",") + 1)), c => c.charCodeAt(0));
  const core = await loadCore(binary);
  const family = getComputedStyle(root).getPropertyValue("--body").trim() || "serif";
  const typography = { fontSize: 16, lineStep: 28, chars: 40, family };
  let changes = 0;
  const view = mountCanvasEditor(root, core, paragraph + "\n" + shortText, typography, { vertical: false }, {
    onChange: () => { changes++; },
    onContextMenu: () => {},
    onHover: () => Promise.resolve(null),
    onFocus: () => {},
    onCaret: () => {},
    onSave: () => {},
    onKey: () => false,
    paintDecorations: () => {},
    glyphStyle: () => ({}),
  });
  const scroller = root.querySelector<HTMLElement>(".scroller")!;
  const input = root.querySelector("textarea")!;
  await frames(10);

  // I4: the width of a row does not change when the text grows past the visible height.
  // Measured widths replace estimates over the first paints, so read the row once it settles.
  const firstRow = () => { view.repaint(); view.repaint(); return view.ready().lines[0].stops.length; };
  const rowBefore = firstRow();
  const clientBefore = scroller.clientWidth;
  const fitting = scroller.scrollHeight <= scroller.clientHeight;
  view.applyEdit({ from: view.text().length, to: view.text().length, insert: "\n" + Array.from({ length: 30 }, (_, i) => `追加 ${i}`).join("\n") }, view.revision());
  await frames();
  // With overlay scrollbars the width never changes; the gutter keeps it so with classic ones too.
  check("ADR 0183 I4: a row keeps its width when the text passes the visible height",
    fitting && scroller.scrollHeight > scroller.clientHeight && firstRow() === rowBefore && scroller.clientWidth === clientBefore
      && getComputedStyle(scroller).getPropertyValue("scrollbar-gutter") === "stable",
    { fitting, rowBefore, rowAfter: firstRow(), clientBefore, client: scroller.clientWidth });

  // I3: the external edit above did not scroll; typing a newline on the last visible row shows the caret.
  check("ADR 0183 I3: an edit from outside keeps the scroll position", scroller.scrollTop === 0, scroller.scrollTop);
  const caretVisible = () => {
    const caret = view.ready().caret;
    return !!caret && caret.y >= scroller.scrollTop && caret.y <= scroller.scrollTop + scroller.clientHeight;
  };
  const lastVisible = view.ready().lines.filter(line => line.y + 14 <= scroller.clientHeight).at(-1)!;
  const end = lastVisible.stops.at(-1)!.offset;
  view.select(end, end);
  view.focus();
  await frames();
  for (let i = 0; i < 4; i++) {
    document.execCommand("insertText", false, "\n");
    await frames(2);
  }
  check("ADR 0183 I3: a newline at the end of the last visible row keeps the caret in view",
    caretVisible() && scroller.scrollTop > 0, { top: scroller.scrollTop, caret: view.ready().caret });

  // I3: undo of a change out of view brings the caret back.
  view.select(0, 0);
  document.execCommand("insertText", false, "冒頭");
  await frames();
  scroller.scrollTop = scroller.scrollHeight;
  await frames();
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true }));
  await frames();
  check("ADR 0183 I3: undoing a change out of view shows the caret", view.text().startsWith(paragraph) && caretVisible(),
    { top: scroller.scrollTop, caret: view.ready().caret });

  // I3: a whole-text replacement from outside does not move the scroll position.
  scroller.scrollTop = 200;
  await frames();
  view.applyEdit({ from: 0, to: view.text().length, insert: view.text() + "\n外" }, view.revision());
  await frames();
  check("ADR 0183 I3: reading the file again keeps the scroll position", Math.abs(scroller.scrollTop - 200) < 1, scroller.scrollTop);

  // I1, I2: the composing row stays put whatever the length of the unconfirmed text.
  scroller.scrollTop = 0;
  await frames();
  const row = view.ready().lines[1];
  const at = row.stops.at(-1)!.offset;
  view.select(at, at);
  view.focus();
  await frames();
  const baseline = () => input.getBoundingClientRect().top - input.scrollTop;
  const before = baseline();
  const prefix = input.value.slice(0, input.selectionStart);
  const suffix = input.value.slice(input.selectionEnd);
  input.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
  await frames();
  for (const unconfirmed of ["か", "変換中の長い未確定の文字列が編集の領域の幅をちょうど超えるまで伸びていく様子を確かめる"]) {
    input.value = prefix + unconfirmed + suffix;
    const caret = prefix.length + unconfirmed.length;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new CompositionEvent("compositionupdate", { data: unconfirmed }));
    input.dispatchEvent(new InputEvent("input", { data: unconfirmed, inputType: "insertCompositionText", isComposing: true }));
    await frames();
    check(`ADR 0183 I1: the textarea does not scroll (${unconfirmed.length} characters)`, input.scrollTop === 0,
      { scrollTop: input.scrollTop });
    check(`ADR 0183 I2: the composing baseline stays (${unconfirmed.length} characters)`, Math.abs(baseline() - before) < 0.5,
      { before, after: baseline() });
  }
  input.dispatchEvent(new CompositionEvent("compositionend", { data: "か" }));
  await frames();
  result.textContent = JSON.stringify({ ok: true, cases, changes });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
bridge?.report.postMessage(result.textContent ?? "");
