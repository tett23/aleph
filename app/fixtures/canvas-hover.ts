// sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-hover.html
import engine from "../editor/canvas-trial/engine.wasm?url&inline";
import { attachDiagnosticHover } from "../editor/canvas-trial/diagnostic-hover.ts";
import type { LineDiagnostic } from "../editor/canvas-trial/check-diagnostics.ts";
import { createEditorHover } from "../editor/canvas-trial/hover.ts";
import { canvasEditorMarkup, loadCore, mountCanvasEditor } from "../editor/canvas-trial/view.ts";
import { fillHover, type DepsFound, type DepsNode } from "../panini-deps.ts";
import { returnTo } from "../ed/hover-focus.ts";
import "../editor/canvas-trial/trial.css";

const resumeProbe = window as typeof window & { resumeProbe?: () => void };
type Handler = { postMessage: (message: string) => void };
const bridge = (window as typeof window & { webkit?: { messageHandlers: {
  report: Handler; zoom: Handler; wheel: Handler;
} } }).webkit?.messageHandlers;
const result = document.querySelector("#result")!;
const cases: string[] = [];
const check = (name: string, passed: unknown) => {
  if (!passed) throw new Error(name);
  cases.push(name);
};
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const send = (handler: Handler | undefined, data: unknown) =>
  handler ? new Promise<void>(resolve => {
    resumeProbe.resumeProbe = resolve;
    handler.postMessage(JSON.stringify(data));
  }) : Promise.resolve();

const root = document.querySelector<HTMLElement>("#host")!;
root.className = "ed canvas-trial";
root.innerHTML = canvasEditorMarkup;
const scroller = root.querySelector<HTMLElement>(".scroller")!;
const lifetime = new AbortController();
const hover = createEditorHover(scroller, lifetime.signal, root);
const binary = Uint8Array.from(atob(engine.slice(engine.indexOf(",") + 1)), c => c.charCodeAt(0));
const core = await loadCore(binary);
const text = Array.from({ length: 120 }, (_, i) => `${i}: 私は長い文を読む。`).join("\n");
const view = mountCanvasEditor(root, core, text, { fontSize: 16, lineStep: 24, chars: 30, family: "serif" }, { vertical: false }, {
  hover, onChange: () => hover.close(), onHover: async () => null, onFocus: () => {}, onContextMenu: () => {},
  onCaret: () => {}, onSave: () => {}, onKey: () => false, paintDecorations: () => {}, glyphStyle: () => ({}),
});
const messages = [{
  severity: "warning", message: "係り受け", rule: "P02005", from: 3, to: 4,
}] as LineDiagnostic[];
const requests: ((found: DepsFound | null) => void)[] = [];
const node = (surface: string): DepsNode => ({ from: 3, to: 4, surface, pos: "名詞", relation: null, distance: 0, children: [] });
const found = { sentence: { from: 0, to: 12, text: text.slice(0, 12) },
  roots: [...Array.from({ length: 110 }, () => node("語")), node("木の末尾")], dependent: node("私"), head: null };
let anchor = new DOMRect(180, 100, 10, 14);
const diagnostics = attachDiagnosticHover(hover, () => messages, () => anchor, () => false,
  (el, list, place) => fillHover(el, list, () => new Promise(resolve => requests.push(resolve)), view.text, place));
const card = () => document.querySelector<HTMLElement>(".canvas-diagnostic-hover")!;
const pin = (el: HTMLElement) => el.querySelector<HTMLButtonElement>("[data-hover-pin]")!;
const header = (el: HTMLElement) => el.querySelector<HTMLElement>(".editor-hover-heading")!;
const body = (el: HTMLElement) => el.querySelector<HTMLElement>(".editor-hover-content")!;
const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

try {
  diagnostics.press(1);
  const el = card();
  pin(el).click();
  check("ADR 0237 I1: ピン止めを操作できる", el.classList.contains("pinned"));
  scroller.dispatchEvent(new MouseEvent("mousemove", { clientX: 2, clientY: 2, bubbles: true }));
  scroller.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  scroller.scrollTop = 200;
  diagnostics.enter(2, 0);
  await frame();
  check("ADR 0237 I1: 外での移動・クリック・スクロールで閉じない", card() === el && scroller.scrollTop > 0);
  const drag = (target: EventTarget, name: string, x: number, y: number) =>
    target.dispatchEvent(new PointerEvent(name, { clientX: x, clientY: y, pointerId: 1, bubbles: true, cancelable: true }));
  const before = el.getBoundingClientRect();
  drag(header(el), "pointerdown", before.x + 8, before.y + 8);
  drag(window, "pointermove", innerWidth - 4, innerHeight - 4);
  drag(window, "pointerup", innerWidth - 4, innerHeight - 4);
  check("ADR 0237 I2: 見出しをドラッグして移動できる", el.getBoundingClientRect().x > before.x);
  await send(bridge?.zoom, { zoom: 1, width: 360, height: 220 });
  requests.shift()!(found);
  await frame();
  const close = el.querySelector<HTMLButtonElement>("[data-hover-close]")!.getBoundingClientRect();
  check("ADR 0237 I2: 縮小し木が遅れて届いても閉じるボタンが画面内", close.left >= 0 && close.top >= 0 &&
    close.right <= innerWidth && close.bottom <= innerHeight);
  const content = body(el);
  const editorTop = scroller.scrollTop;
  content.scrollTop = content.scrollHeight;
  const end = content.querySelector<HTMLElement>(".deps-tree > li:last-child")?.getBoundingClientRect();
  const port = content.getBoundingClientRect();
  check("ADR 0237 I3: 欄で木の末尾まで読める", content.textContent?.includes("木の末尾") && content.scrollTop > 0 &&
    end && end.bottom <= port.bottom + 1);
  const wheel = new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true });
  content.dispatchEvent(wheel);
  check("ADR 0237 I3: 欄の端ではホイールの既定動作も止める", wheel.defaultPrevented);
  await send(bridge?.wheel, { x: port.left + 10, y: port.top + 10, delta: -300 });
  check("ADR 0237 I3: 欄の端で実際にホイールを回しても背後が動かない", scroller.scrollTop === editorTop);
  anchor = new DOMRect(180, -100, 10, 14);
  pin(el).click();
  check("ADR 0237 I1: 元の印が画面外ならピン止め解除で閉じる", !el.isConnected);
  anchor = new DOMRect(100, 100, 10, 14);
  diagnostics.press(1);
  const obsolete = card();
  view.applyEdit({ from: 0, to: 1, insert: "書" }, view.revision(), true);
  requests.shift()!(found);
  await frame();
  check("ADR 0237 I4: 編集後に応答が届いても開き直さない", !card() && !obsolete.isConnected &&
    !obsolete.textContent?.includes("木の末尾"));

  view.select(3, 4);
  const keyboard = hover.open({
    owner: Symbol(), label: "説明", anchor: () => anchor, content: "説明", explicit: true,
    restore: returnTo({ focus: view.focus, selection: view.selection, select: ({ anchor, head }) => view.select(anchor, head) }),
  })!.el;
  check("ADR 0197 I12: キーから開いたホバーに焦点が移る", document.activeElement === keyboard);
  pin(keyboard).click();
  const left = keyboard.getBoundingClientRect().left;
  header(keyboard).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  check("ADR 0237 I2: 矢印で移動でき、見出しに焦点がある", keyboard.getBoundingClientRect().left > left &&
    document.activeElement === header(keyboard));
  body(keyboard).focus();
  body(keyboard).dispatchEvent(escape);
  check("ADR 0197 I12: Esc で選択を保ちエディタに戻る", !keyboard.isConnected && document.activeElement === root.querySelector("textarea") &&
    view.selection().anchor === 3 && view.selection().head === 4);
  result.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
bridge?.report.postMessage(result.textContent ?? "");
