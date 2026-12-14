// Checks of docs/adr/0251 in WKWebView: run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/font-glyph-browser.html
// The probe types through the input method's own path (NSTextInputClient's setMarkedText and insertText).
import { mountFontBatchInspector } from "../font-batch-inspect.ts";
import { glyphMarks, initialState, step, toScreen, type FontBatchView, type Point } from "../font-glyph-model.ts";

type Probe = Record<"report" | "mark" | "commit", { postMessage: (message: string) => void }>;
const probe = (window as typeof window & { webkit?: { messageHandlers: Probe } }).webkit?.messageHandlers;
const result = document.querySelector("#result")!;
const cases: string[] = [];
const check = (name: string, pass: boolean, debug?: unknown) => {
  if (!pass) throw new Error(`${name} ${JSON.stringify(debug) ?? ""}`);
  cases.push(name);
};
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const frames = async (n = 3) => { for (let i = 0; i < n; i++) await frame(); };

const view: FontBatchView = {
  sha256: "a".repeat(64), face: 0, units_per_em: 1000, characters: {"65": 1, "23383": 2},
  glyphs: [
    {id: 0, name: ".notdef", advance: 500, left_side_bearing: 0, outline: {kind: "empty"}},
    {id: 1, name: "A", advance: 560, left_side_bearing: 0, outline: {kind: "quadratic", contours: [[
      {x: 0, y: 0, on_curve: true}, {x: 100, y: 700, on_curve: false},
      {x: 400, y: 700, on_curve: false}, {x: 500, y: 0, on_curve: true},
    ]]}},
    {id: 2, name: "uni5B57", advance: 1000, left_side_bearing: 100, outline: {kind: "cubic", contours: [[
      {op: "move", to: [100, 0]}, {op: "cubic", first: [100, 800], second: [900, 800], to: [900, 0]}, {op: "close"},
    ]]}},
  ],
  pairs: [], conditional_pairs: [], positioning_unavailable: null,
};

try {
  if (!probe) throw new Error("the checks of docs/adr/0251 need the WKWebView probe");
  const hold = window as typeof window & { resumeProbe?: (value?: unknown) => void };
  const send = (name: "mark" | "commit", message: string) =>
    new Promise<void>(resolve => { hold.resumeProbe = () => resolve(); probe[name].postMessage(message); });

  const host = document.querySelector<HTMLElement>("#host")!;
  const inspector = mountFontBatchInspector(host, async () => view);
  inspector.open("fixture", "字形");
  await frames(6);
  const canvas = host.querySelector<HTMLCanvasElement>("canvas")!;
  const input = host.querySelector<HTMLInputElement>("[data-glyph-input]")!;
  const status = host.querySelector<HTMLElement>("[data-glyph-status]")!;
  const context = canvas.getContext("2d")!;
  const ratio = canvas.width / canvas.clientWidth;
  const pixel = ([x, y]: Point) => [...context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data];
  const dark = (rgba: number[]) => rgba[3]! > 200 && rgba[0]! + rgba[1]! + rgba[2]! < 200;
  const accent = [0xa8, 0x87, 0x3f];
  const framed = ([x, y]: Point) => [-1, 0, 1].some(dx => [-1, 0, 1].some(dy => {
    const [r, g, b, a] = pixel([x - 7 + dx, y + dy]);
    return a! > 100 && Math.abs(r! - accent[0]!) + Math.abs(g! - accent[1]!) + Math.abs(b! - accent[2]!) < 90;
  }));
  // The model of the page, at the canvas's own size.
  let model = initialState(view, canvas.clientWidth, canvas.clientHeight);
  const marks = glyphMarks(view, view.glyphs[1]!);

  const implied = toScreen(model.matrix, marks.find(mark => mark.kind === "implied")!.at);
  const stored = toScreen(model.matrix, marks.find(mark => mark.kind === "on")!.at);
  check("ADR 0251 I1: the implied midpoint is drawn hollow and a stored point filled",
    !dark(pixel(implied)) && dark(pixel(stored)), {implied: pixel(implied), stored: pixel(stored)});

  input.focus();
  for (const key of ["ArrowRight", "ArrowRight", "ArrowRight"]) {
    input.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
    model = step(model, {type: "pointBy", delta: 1});
  }
  await frames();
  const selected = marks[model.point!]!.at;
  const before = toScreen(model.matrix, selected);
  check("the selection frame surrounds the selected point", framed(before), before);
  input.dispatchEvent(new KeyboardEvent("keydown", {key: "=", metaKey: true, bubbles: true}));
  model = step(model, {type: "zoom", factor: 2});
  await frames();
  const after = toScreen(model.matrix, selected);
  check("ADR 0251 I1: zooming keeps the selected point and its font coordinates in place",
    Math.hypot(after[0] - before[0], after[1] - before[1]) < 1e-6 && framed(after) &&
    status.textContent!.includes(`(${selected.join(", ")})`), {after, status: status.textContent});

  const box = canvas.getBoundingClientRect();
  const overlaps = [...host.querySelectorAll<HTMLElement>(".ktav-glyph-offscreen, .ktav-glyph-offscreen *")].filter(element => {
    const r = element.getBoundingClientRect();
    return r.width > 0 && r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
  });
  check("the off-screen input, live region and buttons do not lie over the canvas", overlaps.length === 0,
    overlaps.map(element => element.outerHTML.slice(0, 60)));

  input.focus();
  await send("mark", "じ");
  await frames();
  const composing = status.textContent;
  await send("commit", "字");
  await frames();
  check("text confirmed through the input method selects the glyph of its character",
    composing!.startsWith("グリフ 1 ") && status.textContent!.startsWith("グリフ 2 · uni5B57 · U+5B57") && input.value === "",
    {composing, status: status.textContent, value: input.value});

  inspector.close();
  result.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
probe?.report.postMessage(result.textContent ?? "");
