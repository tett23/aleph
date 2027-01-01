// Checks of docs/adr/0183 and docs/adr/0216 in WKWebView: run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-steady.html
// (build the engine first with sh scripts/build-canvas.sh).
import engine from "../editor/canvas-trial/engine.wasm?url&inline";
import { canvasEditorMarkup, loadCore, mountCanvasEditor } from "../editor/canvas-trial/view.ts";
import "../editor/canvas-trial/trial.css";
import { checkLostLayer } from "./canvas-lost-layer.ts";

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
    // ⌘Z reaches the engine's undo through the key bindings, as the host routes it (docs/adr/0236)
    onKey: (event) => {
      if (event.key !== "z" || !event.metaKey) return false;
      view.command(event.shiftKey ? "editor.redo" : "editor.undo");
      return true;
    },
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
  view.destroy();
  root.remove();

  // docs/adr/0216: the rows of the row's pixels stay put when composition starts and ends.
  await checkCompositionRow(core, family);
  await checkLostLayer(core, family, check);
  result.textContent = JSON.stringify({ ok: true, cases, changes });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
bridge?.report.postMessage(result.textContent ?? "");

/**
 * Checks of docs/adr/0216. The probe types through the input method's own path (NSTextInputClient's
 * setMarkedText and insertText) and returns, for each column of a rectangle, the first and last rows of
 * dark pixels; each case compares the rows of the columns that hold no unconfirmed text.
 * Menlo stands for a font whose vertical metrics differ from --body's first font: its ascent to descent ratio
 * is far from Hiragino Mincho ProN's, and every macOS has it. Its row is Latin text, because Menlo has no kana
 * and ADR 0216 leaves the fallback font's kana unconfirmed.
 */
async function checkCompositionRow(core: Awaited<ReturnType<typeof loadCore>>, body: string) {
  type Probe = Record<"mark" | "commit" | "ink", { postMessage: (message: string) => void }>;
  const probe = (window as typeof window & { webkit?: { messageHandlers: Probe } }).webkit?.messageHandlers;
  if (!probe) throw new Error("the checks of docs/adr/0216 need the WKWebView probe");
  const hold = window as typeof window & { resumeProbe?: (value?: unknown) => void };
  const send = <T>(name: keyof Probe, message: string) =>
    new Promise<T>(resolve => { hold.resumeProbe = value => resolve(value as T); probe[name].postMessage(message); });
  const settle = () => frames(2);
  const ratio = (family: string) => {
    const metrics = document.createElement("canvas").getContext("2d")!;
    metrics.font = `16px ${family}`;
    const m = metrics.measureText("あ");
    return m.fontBoundingBoxAscent / m.fontBoundingBoxDescent;
  };
  const other = "Menlo";
  const first = body.split(",")[0].trim();
  check("ADR 0216 I1: Menlo's ascent to descent ratio differs from --body's first font's by 0.05 or more",
    Math.abs(ratio(other) - ratio(first)) >= 0.05, { other: ratio(other), body: ratio(first) });

  const text = "あいうえおかきくけこ\n二行目の文";
  for (const { family, screenReader, label } of [
    { family: body, screenReader: false, label: "" },
    { family: body, screenReader: true, label: " with the screen reader setting" },
    { family: other, screenReader: false, label: " in Menlo" },
  ]) {
    const host = document.createElement("div");
    host.style.cssText = "position: absolute; left: 0; top: 0; width: 520px; height: 200px;";
    host.className = "ed canvas-trial";
    host.innerHTML = canvasEditorMarkup;
    document.body.append(host);
    const editor = mountCanvasEditor(host, core, family === other ? "Hamburgefonstiv\nline two" : text, { fontSize: 16, lineStep: 28, chars: 40, family }, { vertical: false }, {
      onChange: () => {}, onContextMenu: () => {}, onHover: () => Promise.resolve(null), onFocus: () => {}, onCaret: () => {},
      onSave: () => {}, onKey: () => false, paintDecorations: () => {}, glyphStyle: () => ({}), screenReader: () => screenReader,
    });
    await frames(10);
    const spacer = host.querySelector<HTMLElement>(".spacer")!;
    const measure = document.createElement("canvas").getContext("2d")!;
    measure.font = `16px ${family}`;
    const row = editor.ready().lines[0];
    const start = row.x;
    const end = row.stops.at(-1)!.x;
    /** The first and last dark rows over the content columns [from, to), the row's top being row 0. */
    const ink = async (from: number, to: number) => {
      const box = spacer.getBoundingClientRect();
      const columns = await send<number[][]>("ink", JSON.stringify({
        x: Math.round(box.left + from), y: Math.round(box.top + row.y - 14), width: Math.round(to - from), height: 28 }));
      const dark = columns.filter(column => column.length === 2);
      return dark.length ? [Math.min(...dark.map(c => c[0])), Math.max(...dark.map(c => c[1]))] : null;
    };
    const same = (a: number[] | null, b: number[] | null) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
    // Two pixels on each side keep out the caret and the glyphs' antialiased edges.
    const stable = (shift = 0) => ink(start + shift + 2, end + shift - 2);

    // the end of the row: before, while and after composing, and composing again right after a confirmation
    const last = row.stops.at(-1)!.offset;
    editor.select(last, last);
    editor.focus();
    await settle();
    const idle = await stable();
    await send("mark", "k");
    await settle();
    const composing = await stable();
    check(`ADR 0216 I1: composing at the end of the row keeps the row's pixels${label}`, same(idle, composing), { idle, composing });
    if (!screenReader && family === body) {
      await send("commit", "か");
      await settle();
      const confirmed = await stable();
      check("ADR 0216 I2: confirming the unconfirmed text keeps the row's pixels", same(confirmed, composing), { confirmed, composing });
      await send("mark", "s");
      await settle();
      const next = await stable();
      check("ADR 0216 I1, I2: composing right after a confirmation keeps the row's pixels",
        same(next, confirmed) && same(next, idle), { idle, confirmed, next });
      await send("commit", "さ");
      await settle();

      // the head of the row: the text after the unconfirmed text moves right, its rows stay
      editor.select(0, 0);
      await settle();
      const head = await stable();
      await send("mark", "k");
      await settle();
      const after = await stable(Math.ceil(measure.measureText("k").width));
      check("ADR 0216 I1: composing at the head of the row keeps the rows of the text after it", same(head, after), { head, after });
    }
    await send("commit", "");
    await settle();
    editor.destroy();
    host.remove();
  }
}
