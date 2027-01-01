// Checks of docs/adr/0251 and docs/adr/0364 in WKWebView: run with
// sh scripts/check-diff-hover-webkit.sh app/fixtures/font-glyph-browser.html
// The probe types through the input method's own path (NSTextInputClient's setMarkedText and insertText).
import { mountFontBatchInspector } from "../font-batch-inspect.ts";
import type { FontMetrics } from "../font-glyph-guides.ts";
import { browserLayout, glyphMarks, initialState, MARGIN, step, toScreen, type BrowserAction, type FontBatchView, type Point } from "../font-glyph-model.ts";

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

  // ADR 0364: a variable font whose metrics leave the x-height out, read again by a stub of ktav.
  const metrics: FontMetrics = {
    x_height: null, cap_height: 700, typo: [900, -250, 0], hhea: [900, -250, 0], win: null, vhea: null, baselines: [], cjk: false,
  };
  const variable: FontBatchView = {
    ...view, characters: {...view.characters, "120": 1}, metrics, axes: [{tag: "wght", min: 100, default: 400, max: 900}], axis_values: {wght: 400},
  };
  const reads: {values: Record<string, number>; resolve: (at: Pick<FontBatchView, "glyphs" | "metrics">) => void; reject: (error: Error) => void}[] = [];
  const read = (values: Record<string, number>) => new Promise<Pick<FontBatchView, "glyphs" | "metrics">>((resolve, reject) => reads.push({values, resolve, reject}));
  const dialogs = document.createElement("div");
  host.replaceChildren(dialogs);
  let answer = variable;
  const glyphView = mountFontBatchInspector(dialogs, async () => answer, {apply: async () => ({font: "", record: ""})});
  const name = {family: "Fixture", style: "Regular"}, detail = {axes: [], values: {}, read: (values: Record<string, number>) => read(values)};
  const part = <T extends HTMLElement>(selector: string) => dialogs.querySelector<T>(selector)!;
  const title = () => part("h3").textContent;

  // What the canvas writes, with the box of each text, and with the writing itself left out on demand.
  type Written = {text: string; x: number; y: number; w: number};
  let written: Written[] = [], mute = false;
  const fillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number) {
    const w = this.measureText(text).width;
    written.push({text, x: this.textAlign === "right" ? x - w : this.textAlign === "center" ? x - w / 2 : x, y, w});
    if (!mute) fillText.call(this, text, x, y);
  };
  const near = ([r, g, b, a]: number[], color: string, slack = 60, alpha = 150) => {
    const want = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16));
    return a! > alpha && Math.abs(r! - want[0]!) + Math.abs(g! - want[1]!) + Math.abs(b! - want[2]!) < slack;
  };

  for (const theme of ["", "theme-dark"]) {
    document.body.className = theme;
    glyphView.open("variable", name, detail);
    await frames(6);
    const shown = part<HTMLCanvasElement>("canvas"), ink = shown.getContext("2d")!, scale = shown.width / shown.clientWidth;
    // The build shortens colours; a canvas gives them back with six digits.
    const swatch = document.createElement("canvas").getContext("2d")!;
    const color = (name: string) => { swatch.fillStyle = getComputedStyle(shown).getPropertyValue(name).trim(); return swatch.fillStyle; };
    const area = ([x, y]: Point, reach = 1) => {
      const {data} = ink.getImageData(Math.round((x - reach) * scale), Math.round((y - reach) * scale), Math.round(2 * reach * scale), Math.round(2 * reach * scale));
      return Array.from({length: data.length / 4}, (_, index) => [...data.slice(index * 4, index * 4 + 4)]);
    };
    let drawn = initialState(variable, shown.clientWidth, shown.clientHeight);
    const {outline} = browserLayout(shown.clientWidth, shown.clientHeight);
    const place = (point: Point) => toScreen(drawn.matrix, point);
    const label = theme || "light";
    const off = place([100, 700]), on = place([0, 0]);
    // ADR 0364: what the maintainer tells apart by eye in A4.
    check(`a handle and the hollow control point have the handle colour and a point does not (${label})`,
      area(place([50, 350])).some(pixel => near(pixel, color("--glyph-handle"), 120)) &&
      area([off[0] - 3, off[1]]).some(pixel => near(pixel, color("--glyph-handle"), 120)) &&
      area(off, 1).every(pixel => near(pixel, color("--bg"))) &&
      area(on, 1).every(pixel => near(pixel, color("--text"))),
      {handle: area(place([50, 350])), off: area(off, 1), edge: area([off[0] - 3, off[1]]), on: area(on, 1)});

    // The frame is Golem's estimate; the ascender comes from the font.
    const row = (y: number, name: string) => {
      const height = toScreen(drawn.matrix, [0, y])[1];
      const from = toScreen(drawn.matrix, [0, 0])[0] + 4, to = toScreen(drawn.matrix, [560, 0])[0] - 4;
      const steps = Array.from({length: Math.floor(to - from)}, (_, index) => area([from + index, height], 1).some(pixel => near(pixel, color(name), 140, 50)));
      return steps.filter(Boolean).length / steps.length;
    };
    const dotted = row(880, "--glyph-body"), solid = row(900, "--text-2");
    check(`ADR 0364 I1: the estimated frame is dotted and a line of the font is not (${label})`, dotted > 0.2 && dotted < 0.85 && solid > 0.95, {dotted, solid});

    const push = (action: BrowserAction, label: string) => {
      [...dialogs.querySelectorAll<HTMLButtonElement>("[data-glyph-actions] button")].find(button => button.textContent === label)!.click();
      drawn = step(drawn, action);
    };
    const separate = async (when: string, names: string[] = []) => {
      written = [];
      mute = true;
      shown.dispatchEvent(new WheelEvent("wheel", {deltaY: 0, clientX: shown.getBoundingClientRect().left + outline.x + 5, clientY: shown.getBoundingClientRect().top + outline.y + 5, bubbles: true, cancelable: true}));
      await frames();
      mute = false;
      const inside = written.filter(({x, y, w}) => x < outline.x + outline.w && x + w > outline.x && y > outline.y && y - 11 < outline.y + outline.h);
      // Seven pixels beside the drawing hold the short lines from the names to the guides.
      const strips = [[outline.x - MARGIN.left + 1, outline.y + 1, MARGIN.left - 8, outline.h - 1], [outline.x + outline.w + 7, outline.y + 1, MARGIN.right - 8, outline.h - 1],
        [outline.x, outline.y + outline.h + 1, outline.w, MARGIN.bottom - 1]] as const;
      const marked = strips.map(([x, y, w, h]) => {
        const {data} = ink.getImageData(Math.ceil(x * scale), Math.ceil(y * scale), Math.floor(w * scale), Math.floor(h * scale));
        return data.filter((value, index) => index % 4 === 3 && value > 0).length;
      });
      check(`ADR 0364 I9: no text lies in the drawing and no line of it in the margins ${when} (${label})`,
        written.length > 0 && names.every(name => written.some(({text}) => text === name)) && !inside.length && marked.every(count => count === 0), {inside, marked});
    };
    await separate("at first", ["基線", "送り", "仮想ボディ", "推定"]);
    for (let times = 0; times < 3; times++) push({type: "zoom", factor: 2}, "拡大");
    await separate("after zooming in");
    push({type: "tool", tool: "pan"}, "移動");
    const box = shown.getBoundingClientRect(), middle = [box.left + outline.x + outline.w / 2, box.top + outline.y + outline.h / 2] as const;
    shown.setPointerCapture = () => {};
    shown.dispatchEvent(new PointerEvent("pointerdown", {clientX: middle[0], clientY: middle[1], bubbles: true}));
    shown.dispatchEvent(new PointerEvent("pointermove", {clientX: middle[0] + 90, clientY: middle[1] - 70, bubbles: true}));
    shown.dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
    await separate("after moving");
  }
  document.body.className = "";

  const range = () => part<HTMLInputElement>("[data-glyph-axis-range]"), number = () => part<HTMLInputElement>("[data-glyph-axis-number]");
  const slide = (value: string) => { range().value = value; range().dispatchEvent(new Event("input", {bubbles: true})); };
  const bold = () => ({glyphs: [{...variable.glyphs[1]!, advance: 640}], metrics});
  const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  const button = (label: string) => [...dialogs.querySelectorAll<HTMLButtonElement>("[data-glyph-actions] button")].find(item => item.textContent === label)!;
  check("ADR 0364 I10: the title has the style and the weight at the default values", title() === "Fixture Regular（太さ 400）の字形", title());
  slide("700");
  await wait(620);
  check("ADR 0364 I8: a read of more than 500 ms keeps the title and tells that it reads",
    title() === "Fixture Regular（太さ 400）の字形" && part("[data-glyph-read]").textContent === "字形を読み込んでいます…" && number().value === "700",
    {title: title(), read: part("[data-glyph-read]").textContent});
  reads.at(-1)!.resolve(bold());
  await frames(6);
  check("ADR 0364 I8: the title, the properties and the editor change with the glyph that arrived",
    title() === "Fixture（太さ 700）の字形" && part("[data-glyph-status]").textContent!.includes("送り幅 640") && part("[data-glyph-read]").textContent === "" &&
    part(".ktav-glyph-editor").offsetHeight === 0 && part("[data-glyph-view-only]").textContent!.startsWith("既定以外の軸の値では、閲覧だけできます。"),
    {title: title(), status: part("[data-glyph-status]").textContent});
  slide("900");
  reads.at(-1)!.reject(new Error("ktav: broken"));
  await frames(6);
  check("ADR 0364 I8: a failed read is told and the slider goes back to the drawn value",
    range().value === "700" && number().value === "700" && title() === "Fixture（太さ 700）の字形" &&
    part("[data-glyph-read]").textContent === "error[A09104]: 太さ 900 の字形を読み込めませんでした。軸の値を選びなおしてください（ktav: broken）", {value: range().value, read: part("[data-glyph-read]").textContent});
  part<HTMLButtonElement>("[data-glyph-axes-reset]").click();
  await frames(6);
  check("ADR 0364 I12: 既定に戻す brings the editor and the default glyph back",
    title() === "Fixture Regular（太さ 400）の字形" && part(".ktav-glyph-editor").offsetHeight > 0 && part<HTMLButtonElement>("[data-glyph-axes-reset]").disabled &&
    part("[data-glyph-read]").textContent === "", title());

  const pressed = button("平均字面").getAttribute("aria-pressed");
  button("平均字面").click();
  button("基準の値の出どころ").click();
  answer = {...variable, axis_values: undefined};
  glyphView.open("old", name, {...detail, values: {wght: 700}});
  await frames(6);
  check("ADR 0364 I5: a switch tells its state and stays for the next font",
    pressed === "false" && button("平均字面").getAttribute("aria-pressed") === "true" && button("基準の値の出どころ").getAttribute("aria-pressed") === "true" &&
    button("全体").getAttribute("aria-pressed") === null, pressed);
  check("ADR 0364 I8: the sliders of a ktav without axis values are disabled at the default",
    range().disabled && number().disabled && range().value === "400" && title() === "Fixture Regular（太さ 400）の字形", title());
  glyphView.close();
  result.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
probe?.report.postMessage(result.textContent ?? "");
