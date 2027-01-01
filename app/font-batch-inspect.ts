import { withCause } from "./messages.ts";
import { esc } from "./esc.ts";
import {
  axisValuesText, createGlyphScreen, defaultsOf, glyphTitle, viewOnlyNote, withAxis,
  type AxisValues, type FaceName, type ReadGlyphs,
} from "./font-glyph-axes.ts";
import { axisLabel, formatAxisValue, type InspectAxis } from "./library-ktav-type-controls.ts";
import { latestOnly } from "./library-view-model.ts";
import {
  browserLayout, codepointsOf, codesOf, describeState, glyphMarks, glyphSegments, handlesOf, hitTarget,
  initialState, layerShown, menuDefinitions, pairsOf, shownGuides, switchedOn, toScreen, toolDefinitions, LINE, MARGIN, ROW,
  type BrowserAction, type BrowserLayout, type BrowserState, type FontBatchView, type GlyphDisplay, type Point, type Rect,
  type Segment,
} from "./font-glyph-model.ts";
import { marginLabels, type GuideGroup, type PlacedLabel } from "./font-glyph-guides.ts";
import {
  createFontBatchSession, formatTrialComposition, previewBatchView, trialComposition,
  type Batch, type BatchApplyResult,
} from "./font-batch-session.ts";
import { createWaitPlace, waitClock } from "./waiting.ts";

export type { AxisValues, FaceName, GlyphsAt } from "./font-glyph-axes.ts";
export { outlineCommands, type FontBatchView } from "./font-glyph-model.ts";

export type VariableFace = {
  /** The axes read in the detail pane, for a ktav that does not list them with the glyphs. */
  axes: InspectAxis[];
  /** The values chosen in the detail pane. */
  values: AxisValues;
  read: ReadGlyphs;
};

// Kept until the app quits, whichever font is open (ADR 0364): sessionStorage outlives a reload
// of the page and not the app. Reading or writing it may throw (a page of no origin).
const DISPLAY_KEY = "aleph-glyph-display";
function storedDisplay(): GlyphDisplay {
  try {
    const stored = JSON.parse(sessionStorage.getItem(DISPLAY_KEY) ?? "null") as Partial<GlyphDisplay> | null;
    return {layers: stored?.layers ?? {}, details: stored?.details === true};
  } catch {
    return {layers: {}, details: false};
  }
}
let display = storedDisplay();
export const glyphDisplay = (): GlyphDisplay => display;
export function setGlyphDisplay({layers, details}: GlyphDisplay): void {
  if (layers === display.layers && details === display.details) return;
  display = {layers, details};
  try {
    sessionStorage.setItem(DISPLAY_KEY, JSON.stringify(display));
  } catch { /* kept in memory until the page is reloaded */ }
}

const axesUnsupported = "この ktav は軸の値を受けないので、既定の軸の値で表示しています";

/** The axes above the canvas; a ktav that takes no axis values gets them disabled, with the reason. */
export function axesMarkup(axes: InspectAxis[], supported: boolean): string {
  const off = supported ? "" : " disabled";
  return `<div class="ktav-glyph-axes" role="group" aria-label="可変軸">${axes.map(axis => {
    const label = esc(axisLabel(axis.tag));
    const limits = `min="${axis.min}" max="${axis.max}" value="${formatAxisValue(axis.default)}"${off}`;
    return `<label class="ktav-glyph-axis"><span>${label}</span>
      <input type="range" step="1" ${limits} data-glyph-axis-range="${esc(axis.tag)}" aria-label="${label}">
      <input type="number" step="0.01" ${limits} data-glyph-axis-number="${esc(axis.tag)}" aria-label="${label} の値"></label>`;
  }).join("")}<button type="button" data-glyph-axes-reset${off}>既定に戻す</button>${
    supported ? "" : `<p class="ktav-glyph-axes-note">${axesUnsupported}</p>`}</div>`;
}

/** The sliders, the fields and the reset button; `show` writes the values that the screen holds. */
function bindAxes(content: HTMLElement, axes: InspectAxis[], wanted: () => AxisValues, choose: (values: AxisValues) => void) {
  const reset = content.querySelector<HTMLButtonElement>("[data-glyph-axes-reset]")!;
  const fields = [...content.querySelectorAll<HTMLInputElement>("[data-glyph-axis-range], [data-glyph-axis-number]")];
  const tagOf = (field: HTMLInputElement) => (field.dataset.glyphAxisRange ?? field.dataset.glyphAxisNumber)!;
  const show = (except?: HTMLInputElement) => {
    const values = wanted();
    for (const field of fields) if (field !== except) field.value = formatAxisValue(values[tagOf(field)]!);
    reset.disabled = axes.every(axis => values[axis.tag] === axis.default);
  };
  for (const field of fields) {
    const slider = field.type === "range";
    field.addEventListener(slider ? "input" : "change", () => {
      choose(withAxis(axes, wanted(), tagOf(field), field.value));
      // Writing to a slider under the pointer would move it.
      show(slider ? field : undefined);
    });
  }
  reset.addEventListener("click", () => { choose(defaultsOf(axes)); show(); });
  return show;
}

type ApplyForFont = (id: string, batch: Batch, to: string) => Promise<BatchApplyResult>;

/** Markup of the v3 advance/kerning editor controls shown below the canvas (ADR 0251, ADR 0269). */
export function editorMarkup(): string {
  return `<section class="ktav-glyph-editor" aria-label="送り幅とカーニングの編集">
    <div class="ktav-glyph-editor-row">
      <label>送り幅 <input type="number" step="1" data-glyph-advance-input aria-label="送り幅"></label>
      <button type="button" data-glyph-advance-apply>送り幅を変更</button>
    </div>
    <div class="ktav-glyph-editor-row">
      <span data-glyph-pair-left-label class="ktav-glyph-editor-meta">左グリフ</span>
      <label>右グリフ ID <input type="number" min="0" step="1" data-glyph-pair-right-input aria-label="右グリフ ID"></label>
      <label>調整値 <input type="number" step="1" data-glyph-pair-value-input aria-label="カーニング調整値"></label>
      <button type="button" data-glyph-pair-apply>ペア調整を追加</button>
    </div>
    <div class="ktav-glyph-editor-row">
      <button type="button" data-glyph-undo disabled>戻す</button>
      <button type="button" data-glyph-redo disabled>やり直す</button>
      <button type="button" data-glyph-trial>試し組み</button>
      <span data-glyph-edit-state class="ktav-glyph-editor-meta">変更 0 件</span>
    </div>
    <div class="ktav-glyph-editor-row">
      <label>試し組み文字列 <input type="text" autocomplete="off" spellcheck="false" data-glyph-trial-text aria-label="試し組み文字列"></label>
      <p role="status" aria-live="polite" data-glyph-trial-output></p>
    </div>
    <div class="ktav-glyph-editor-row">
      <label>保存先フォルダ <input type="text" autocomplete="off" spellcheck="false" data-glyph-save-to placeholder="/保存先/新しいフォルダ" aria-label="保存先フォルダの絶対パス"></label>
      <button type="button" data-glyph-save>別名で保存</button>
    </div>
    <p role="status" aria-live="polite" data-glyph-save-status></p>
  </section>`;
}

type Frame = {kind: "loading"} | {kind: "ready"; view: FontBatchView} | {kind: "failed"; message: string};

export function createFontBatchInspector(inspect: (id: string) => Promise<FontBatchView>, present: (frame: Frame) => void) {
  const requests = latestOnly();
  return {
    async open(id: string) {
      const request = requests.begin();
      present({kind: "loading"});
      try {
        const view = await inspect(id);
        if (requests.current(request)) present({kind: "ready", view});
      } catch (error) {
        if (requests.current(request)) present({kind: "failed", message: error instanceof Error ? error.message : String(error)});
      }
    },
    close() { requests.begin(); },
  };
}

type Theme = {text: string; faint: string; border: string; accent: string; selection: string; background: string; font: string; handle: string; guides: Record<GuideGroup, string>};

function themeOf(canvas: HTMLCanvasElement): Theme {
  const style = getComputedStyle(canvas);
  const value = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    text: value("--text", style.color || "#222"),
    faint: value("--faint", "#a8a8a8"),
    border: value("--border", "#e3e3e3"),
    accent: value("--accent", "#a8873f"),
    selection: value("--sel", "rgba(0, 0, 0, 0.09)"),
    background: value("--bg", "#fff"),
    font: `12px ${value("--ui", "sans-serif")}`,
    handle: value("--glyph-handle", "#1f6feb"),
    guides: {
      heights: value("--glyph-heights", "#8a5a00"), ascent: value("--text-2", "#5c5c5c"), body: value("--glyph-body", "#00756f"),
      face: value("--glyph-face", "#a8326e"), vertical: value("--glyph-vertical", "#6b4fc0"),
    },
  };
}

function strokeRect(context: CanvasRenderingContext2D, {x, y, w, h}: Rect) {
  context.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

function clipped(context: CanvasRenderingContext2D, rect: Rect, draw: () => void) {
  context.save();
  context.beginPath();
  context.rect(rect.x, rect.y, rect.w, rect.h);
  context.clip();
  draw();
  context.restore();
}

function traceSegments(context: CanvasRenderingContext2D, state: BrowserState, segments: Segment[]) {
  const at = (p: Point) => toScreen(state.matrix, p);
  let last: Point | null = null;
  for (const segment of segments) {
    const [start] = segment.points;
    if (!last || last[0] !== start[0] || last[1] !== start[1]) context.moveTo(...at(start));
    if (segment.kind === "line") context.lineTo(...at(segment.points[1]));
    else if (segment.kind === "quadratic") context.quadraticCurveTo(...at(segment.points[1]), ...at(segment.points[2]));
    else context.bezierCurveTo(...at(segment.points[1]), ...at(segment.points[2]), ...at(segment.points[3]));
    last = segment.points.at(-1)!;
  }
}

const DASHES: Record<GuideGroup, number[]> = {heights: [6, 3], ascent: [], body: [], face: [8, 3, 2, 3], vertical: [6, 3]};
const ESTIMATED = [2, 4];

/** ADR 0364: the baseline, the advance and the metrics of the font; estimates are dotted. */
function paintGuides(context: CanvasRenderingContext2D, state: BrowserState, {outline}: BrowserLayout, theme: Theme) {
  const glyph = state.view.glyphs[state.glyph]!;
  const at = (p: Point) => toScreen(state.matrix, p);
  const across = (y: number) => {
    context.moveTo(outline.x, at([0, y])[1]);
    context.lineTo(outline.x + outline.w, at([0, y])[1]);
  };
  const stroke = (color: string, dash: number[], trace: () => void) => {
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.setLineDash(dash);
    context.beginPath();
    trace();
    context.stroke();
  };
  stroke(theme.guides.ascent, [4, 4], () => {
    for (const x of [0, glyph.advance]) {
      context.moveTo(at([x, 0])[0], outline.y);
      context.lineTo(at([x, 0])[0], outline.y + outline.h);
    }
  });
  stroke(theme.text, [], () => across(0));
  for (const guide of shownGuides(state)) {
    stroke(theme.guides[guide.group], guide.estimated ? ESTIMATED : DASHES[guide.group], () => {
      if (guide.shape === "line") across(guide.y);
      else if (guide.shape === "box") {
        const [x, y] = at([guide.xMin, guide.yMax]);
        context.rect(x, y, (guide.xMax - guide.xMin) * state.matrix.scale, (guide.yMax - guide.yMin) * state.matrix.scale);
      } else {
        const [x, y] = at([guide.x, guide.yMax]);
        context.moveTo(x, y);
        context.lineTo(x, at([0, guide.yMin])[1]);
        for (const end of [guide.yMax, guide.yMin]) {
          context.moveTo(at([0, 0])[0], at([0, end])[1]);
          context.lineTo(at([glyph.advance, 0])[0], at([0, end])[1]);
        }
      }
    });
  }
  context.setLineDash([]);
}

/** The names of the guides in the margins: lines at the left, frames at the right, the advance below. */
function paintMargins(context: CanvasRenderingContext2D, state: BrowserState, {outline}: BrowserLayout, theme: Theme) {
  const glyph = state.view.glyphs[state.glyph];
  if (!glyph) return;
  const names = marginLabels(shownGuides(state), y => toScreen(state.matrix, [0, y])[1], outline.y, outline.y + outline.h);
  context.font = theme.font.replace("12px", "11px");
  context.lineWidth = 1;
  const draw = (labels: PlacedLabel[], edge: number, side: -1 | 1) => {
    context.textAlign = side < 0 ? "right" : "left";
    for (const {name, estimated, group, at, y, h} of labels) {
      context.fillStyle = context.strokeStyle = theme.guides[group === "baseline" ? "ascent" : group];
      context.beginPath();
      context.moveTo(edge, at);
      context.lineTo(edge + side * 6, y);
      context.stroke();
      const x = edge + side * 9;
      context.fillText(name, x, estimated ? y - h / 4 + 4 : y + 4);
      if (estimated) context.fillText("推定", x, y + h / 4 + 4);
    }
  };
  draw(names.left, outline.x, -1);
  draw(names.right, outline.x + outline.w, 1);
  const advance = toScreen(state.matrix, [glyph.advance, 0])[0];
  if (advance >= outline.x && advance <= outline.x + outline.w) {
    context.textAlign = "center";
    context.fillStyle = theme.guides.ascent;
    context.fillText("送り", advance, outline.y + outline.h + MARGIN.bottom - 5);
  }
  context.textAlign = "left";
}

function paintOutline(context: CanvasRenderingContext2D, state: BrowserState, layout: BrowserLayout, theme: Theme) {
  const glyph = state.view.glyphs[state.glyph];
  const {outline} = layout;
  clipped(context, outline, () => {
    if (!glyph) return;
    const view = state.view;
    const at = (p: Point) => toScreen(state.matrix, p);
    paintGuides(context, state, layout, theme);

    const {segments} = glyphSegments(view, glyph);
    if (segments.length) {
      context.beginPath();
      traceSegments(context, state, segments);
      context.fillStyle = theme.selection;
      context.fill("nonzero");
      context.strokeStyle = theme.text;
      context.stroke();
    }
    if (layerShown(state, "handles")) {
      context.strokeStyle = theme.handle;
      context.beginPath();
      for (const [from, to] of handlesOf(segments)) {
        context.moveTo(...at(from));
        context.lineTo(...at(to));
      }
      context.stroke();
    }
    glyphMarks(view, glyph).forEach((mark, index) => {
      if (!(layerShown(state, mark.kind === "off" ? "handles" : "points"))) return;
      const [x, y] = at(mark.at);
      const color = mark.kind === "off" ? theme.handle : theme.text;
      context.beginPath();
      if (mark.kind === "off") context.rect(x - 3, y - 3, 6, 6);
      else context.arc(x, y, 3.5, 0, Math.PI * 2);
      context.lineWidth = 1.5;
      context.strokeStyle = color;
      // Points on the curve are filled; control points and implied TrueType midpoints are hollow.
      context.fillStyle = mark.kind === "on" ? color : theme.background;
      context.fill();
      context.stroke();
      if (index === state.point) {
        context.strokeStyle = theme.accent;
        strokeRect(context, {x: x - 7, y: y - 7, w: 14, h: 14});
      }
    });
    context.lineWidth = 1;
  });
}

function paintList(context: CanvasRenderingContext2D, state: BrowserState, layout: BrowserLayout, theme: Theme) {
  clipped(context, layout.list, () => {
    context.font = theme.font;
    for (let row = 0; row <= layout.rows; row++) {
      const index = state.listTop + row;
      const glyph = state.view.glyphs[index];
      if (!glyph) break;
      const rect = {x: layout.list.x, y: layout.list.y + row * ROW, w: layout.list.w, h: ROW};
      if (index === state.glyph) {
        context.fillStyle = theme.selection;
        context.fillRect(rect.x, rect.y, rect.w, rect.h);
        context.strokeStyle = theme.accent;
        strokeRect(context, rect);
      }
      context.fillStyle = theme.text;
      context.fillText([String(glyph.id), glyph.name ?? "", codesOf(state.view, glyph.id)[0] ?? ""].filter(Boolean).join("  "),
        rect.x + 8, rect.y + 15);
    }
  });
}

function paintPanel(context: CanvasRenderingContext2D, state: BrowserState, layout: BrowserLayout, theme: Theme) {
  clipped(context, layout.panel, () => {
    layout.panelLines(state).slice(state.panelTop).forEach((line, index) => {
      const y = layout.panel.y + 8 + index * LINE;
      if (line.pair !== undefined && line.pair === state.pair) {
        const rect = {x: layout.panel.x + 4, y, w: layout.panel.w - 8, h: LINE};
        context.fillStyle = theme.selection;
        context.fillRect(rect.x, rect.y, rect.w, rect.h);
        context.strokeStyle = theme.accent;
        strokeRect(context, rect);
      }
      context.font = line.heading ? `bold ${theme.font}` : theme.font;
      context.fillStyle = line.heading ? theme.faint : theme.text;
      context.fillText(line.text, layout.panel.x + 10, y + 14);
    });
  });
}

function paintChrome(context: CanvasRenderingContext2D, state: BrowserState, layout: BrowserLayout, theme: Theme) {
  context.font = theme.font;
  context.strokeStyle = theme.border;
  context.beginPath();
  for (const y of [layout.menus[0]!.h, layout.list.y]) {
    context.moveTo(0, y + 0.5);
    context.lineTo(layout.width, y + 0.5);
  }
  for (const x of [layout.list.x + layout.list.w, layout.panel.x]) {
    context.moveTo(x + 0.5, layout.list.y);
    context.lineTo(x + 0.5, layout.height);
  }
  context.stroke();
  for (const tool of layout.tools) {
    const active = tool.action.type === "tool" && tool.action.tool === state.tool;
    if (active) {
      context.fillStyle = theme.selection;
      context.fillRect(tool.rect.x, tool.rect.y, tool.rect.w, tool.rect.h);
    }
    context.strokeStyle = active ? theme.accent : theme.border;
    strokeRect(context, tool.rect);
    context.fillStyle = theme.text;
    context.fillText(tool.label, tool.rect.x + 8, tool.rect.y + 16);
  }
  for (const menu of layout.menus) {
    if (menu.id === state.menu) {
      context.fillStyle = theme.selection;
      context.fillRect(menu.x, menu.y, menu.w, menu.h);
    }
    context.fillStyle = theme.text;
    context.fillText(menu.label, menu.x + 8, menu.y + 16);
  }
  context.fillStyle = theme.faint;
  const scale = `${Math.round(state.matrix.scale * state.view.units_per_em)} px/em`;
  context.fillText(scale, layout.width - context.measureText(scale).width - 8, 16);
  if (state.menu) {
    const items = layout.menuItems(state.menu);
    const frame = {...items[0]!.rect, h: items.length * items[0]!.rect.h};
    context.fillStyle = theme.background;
    context.fillRect(frame.x, frame.y, frame.w, frame.h);
    context.strokeStyle = theme.border;
    strokeRect(context, frame);
    context.fillStyle = theme.text;
    for (const item of items) {
      context.fillText(`${switchedOn(state, item.action) ? "✓" : "\u2003"} ${item.label}`, item.rect.x + 10, item.rect.y + 16);
    }
  }
}

export function paintBrowser(canvas: HTMLCanvasElement, state: BrowserState, ratio: number) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const theme = themeOf(canvas);
  const layout = browserLayout(state.width, state.height);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, state.width, state.height);
  paintOutline(context, state, layout, theme);
  paintMargins(context, state, layout, theme);
  paintList(context, state, layout, theme);
  paintPanel(context, state, layout, theme);
  paintChrome(context, state, layout, theme);
}

function defaultTrialText(view: FontBatchView, glyphIndex: number, pairIndex: number | null): string {
  const glyph = view.glyphs[glyphIndex];
  if (!glyph) return "";
  const charOf = (id: number) => {
    const [code] = codepointsOf(view, id);
    return code === undefined ? "" : String.fromCodePoint(code);
  };
  const pair = pairIndex === null ? undefined : pairsOf(view, glyph.id)[pairIndex];
  if (pair) return charOf(pair.left) + charOf(pair.right);
  const first = charOf(glyph.id);
  const related = pairsOf(view, glyph.id)[0];
  if (related) return charOf(related.left) + charOf(related.right);
  return first;
}

/**
 * The glyph browser of ADR 0251: one canvas draws every part, and an off-screen input,
 * live region and buttons carry IME input and screen readers without covering it.
 * When `apply` is provided (v3 editor, ADR 0269), advance/kerning editing, trial
 * composition, and save-as controls are rendered below the canvas.
 * Returns a function that stops it.
 */
function showView(
  content: HTMLElement,
  view: FontBatchView,
  apply?: (batch: Batch, to: string) => Promise<BatchApplyResult>,
  variable?: {axes: InspectAxis[]; values: AxisValues; read: ReadGlyphs; supported: boolean},
  titled: (values: AxisValues) => void = () => {},
): () => void {
  if (!view.glyphs.length) { content.textContent = "このフェイスに字形がありません。"; return () => {}; }
  const document = content.ownerDocument;
  const window = document.defaultView!;
  content.innerHTML = `${variable ? axesMarkup(variable.axes, variable.supported) : ""}<canvas class="ktav-glyph-canvas" aria-hidden="true"></canvas>
    <div class="ktav-glyph-offscreen">
      <input type="text" autocomplete="off" spellcheck="false" aria-label="文字を入力して字形を選ぶ" data-glyph-input
        aria-describedby="ktav-glyph-keys">
      <p id="ktav-glyph-keys">上下の矢印で字形、左右の矢印で点、Alt と上下の矢印でペアを選ぶ。Command と + か - で拡大と縮小、Command と 0 で全体を表示する。</p>
      <p role="status" aria-live="polite" data-glyph-status></p>
      <div role="toolbar" aria-label="字形の操作" data-glyph-actions></div>
    </div>${variable ? '<p class="ktav-glyph-read" role="status" data-glyph-read></p>' : ""}${
    apply ? editorMarkup() : ""}${variable ? '<p class="ktav-glyph-view-only" role="status" data-glyph-view-only hidden></p>' : ""}`;
  const canvas = content.querySelector("canvas")!;
  const input = content.querySelector<HTMLInputElement>("[data-glyph-input]")!;
  const status = content.querySelector<HTMLElement>("[data-glyph-status]")!;
  const actions = content.querySelector<HTMLElement>("[data-glyph-actions]")!;
  const size = () => ({width: Math.max(320, canvas.clientWidth || 720), height: Math.max(240, canvas.clientHeight || 480)});
  const readStatus = content.querySelector<HTMLElement>("[data-glyph-read]");
  // The words of a long read, which leave the picture in place (ADR 0354, ADR 0364).
  const waits = createWaitPlace(waitClock, mark => { if (readStatus) readStatus.textContent = mark ? "字形を読み込んでいます…" : ""; });
  let wait: ReturnType<typeof waits.begin> | undefined;
  let frame = 0;
  let disposed = false;
  let failure = false;
  const clearFailure = () => {
    if (failure && readStatus) readStatus.textContent = "";
    failure = false;
  };
  let syncEditor = () => {};
  let edits = () => 0;
  let showAxes = () => {};
  let updateButtons = () => {};
  const screen = createGlyphScreen(
    initialState(view, size().width, size().height, glyphDisplay()),
    variable?.supported ? variable.axes : [],
    variable?.read ?? (async () => { throw new Error("no axis to read at"); }),
    {
      changed: update,
      reading(reading) {
        if (reading) wait = waits.begin("load", "older");
        else wait?.end();
      },
      failed(values, error) {
        wait?.end();
        if (readStatus) readStatus.textContent = withCause(`error[A09104]: ${axisValuesText(variable!.axes, values)} の字形を読み込めませんでした。軸の値を選びなおしてください`, error);
        failure = true;
        showAxes();
      },
    },
  );
  let state = screen.state();
  let described = describeState(state);
  function render() {
    frame = 0;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(state.width * ratio), height = Math.round(state.height * ratio);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    paintBrowser(canvas, state, ratio);
  }
  /** Everything that follows the state changes with it: the picture, the title, the texts and the editor. */
  function update() {
    if (disposed) return;
    clearFailure();
    const previous = state;
    state = screen.state();
    const text = describeState(state);
    if (text !== described) status.textContent = described = text;
    setGlyphDisplay(state);
    updateButtons();
    titled(screen.values());
    const atDefault = screen.atDefault();
    const editor = content.querySelector<HTMLElement>(".ktav-glyph-editor");
    const note = content.querySelector<HTMLElement>("[data-glyph-view-only]");
    if (editor) editor.hidden = !atDefault;
    if (note) {
      note.hidden = atDefault || !apply;
      note.textContent = atDefault ? "" : viewOnlyNote(edits());
    }
    if (atDefault && (state.view !== previous.view || state.glyph !== previous.glyph || state.pair !== previous.pair)) syncEditor();
    if (!frame) frame = window.requestAnimationFrame(render);
  }
  const dispatch = screen.dispatch;

  if (apply) {
    const advanceInput = content.querySelector<HTMLInputElement>("[data-glyph-advance-input]")!;
    const advanceApply = content.querySelector<HTMLButtonElement>("[data-glyph-advance-apply]")!;
    const pairLeftLabel = content.querySelector<HTMLElement>("[data-glyph-pair-left-label]")!;
    const pairRightInput = content.querySelector<HTMLInputElement>("[data-glyph-pair-right-input]")!;
    const pairValueInput = content.querySelector<HTMLInputElement>("[data-glyph-pair-value-input]")!;
    const pairApply = content.querySelector<HTMLButtonElement>("[data-glyph-pair-apply]")!;
    const undoButton = content.querySelector<HTMLButtonElement>("[data-glyph-undo]")!;
    const redoButton = content.querySelector<HTMLButtonElement>("[data-glyph-redo]")!;
    const trialButton = content.querySelector<HTMLButtonElement>("[data-glyph-trial]")!;
    const editState = content.querySelector<HTMLElement>("[data-glyph-edit-state]")!;
    const trialText = content.querySelector<HTMLInputElement>("[data-glyph-trial-text]")!;
    const trialOutput = content.querySelector<HTMLElement>("[data-glyph-trial-output]")!;
    const saveTo = content.querySelector<HTMLInputElement>("[data-glyph-save-to]")!;
    const saveButton = content.querySelector<HTMLButtonElement>("[data-glyph-save]")!;
    const saveStatus = content.querySelector<HTMLElement>("[data-glyph-save-status]")!;
    let pairLeftId = state.view.glyphs[state.glyph]?.id ?? 0;
    let saving = false;

    const glyphLabel = (id: number) => {
      const glyph = state.view.glyphs.find(candidate => candidate.id === id);
      return glyph?.name ? `${glyph.name} (${id})` : `グリフ ${id}`;
    };
    const updateSessionControls = () => {
      const count = session.editCount();
      const statusText = count === 0
        ? "変更 0 件"
        : session.tried()
          ? `変更 ${count} 件 · 試し組み済み`
          : `変更 ${count} 件 · 未試し組み`;
      editState.textContent = statusText;
      undoButton.disabled = saving || !session.canUndo();
      redoButton.disabled = saving || !session.canRedo();
      saveButton.disabled = saving;
    };
    const renderTrialText = () => {
      trialOutput.textContent = formatTrialComposition(trialComposition(state.view, trialText.value));
    };
    const syncEditorFields = () => {
      const glyph = state.view.glyphs[state.glyph];
      if (!glyph) return;
      advanceInput.value = String(glyph.advance);
      const pairs = pairsOf(state.view, glyph.id);
      const selectedPair = state.pair === null ? undefined : pairs[state.pair];
      if (selectedPair) {
        pairLeftId = selectedPair.left;
        pairRightInput.value = String(selectedPair.right);
        pairValueInput.value = String(selectedPair.x_advance);
      } else {
        pairLeftId = glyph.id;
        const fallbackRight = pairs[0]?.left === glyph.id ? pairs[0]?.right
          : state.view.glyphs[state.glyph + 1]?.id ?? glyph.id;
        pairRightInput.value = String(fallbackRight);
        const existing = state.view.pairs.find(pair => pair.left === pairLeftId && pair.right === fallbackRight);
        pairValueInput.value = String(existing?.x_advance ?? 0);
      }
      pairLeftLabel.textContent = `左 ${glyphLabel(pairLeftId)}`;
      if (!trialText.value) trialText.value = defaultTrialText(state.view, state.glyph, state.pair);
      renderTrialText();
    };
    const applyPreview = (batch: Batch) => {
      screen.edit(previewBatchView(view, batch));
      updateSessionControls();
    };
    const session = createFontBatchSession(
      {sha256: view.sha256, face: view.face},
      apply,
      saveFrame => {
        if (disposed) return;
        saving = saveFrame.kind === "saving";
        if (saveFrame.kind === "saving") saveStatus.textContent = "別名で保存しています…";
        else if (saveFrame.kind === "saved") {
          saveStatus.textContent = `別名で保存しました。フォント: ${saveFrame.font} / 記録: ${saveFrame.record}`;
        } else saveStatus.textContent = saveFrame.message;
        updateSessionControls();
      },
    );
    edits = () => session.editCount();
    const parseInteger = (raw: string): number | null => {
      const value = Number(raw.trim());
      return raw.trim() !== "" && Number.isInteger(value) ? value : null;
    };

    syncEditor = syncEditorFields;
    advanceApply.addEventListener("click", () => {
      const glyph = state.view.glyphs[state.glyph];
      const value = parseInteger(advanceInput.value);
      if (!glyph || value === null || value < 0) {
        saveStatus.textContent = "送り幅は 0 以上の整数で入力してください。";
        return;
      }
      saveStatus.textContent = "";
      session.append([{op: "setAdvance", glyph: {existing: glyph.id}, value}]);
      applyPreview(session.pending());
    });
    pairApply.addEventListener("click", () => {
      const rightId = parseInteger(pairRightInput.value);
      const value = parseInteger(pairValueInput.value);
      if (rightId === null || !view.glyphs.some(glyph => glyph.id === rightId)) {
        saveStatus.textContent = "右グリフ ID には、このフェイスに存在するグリフの ID を入力してください。";
        return;
      }
      if (value === null) {
        saveStatus.textContent = "カーニング調整値は整数で入力してください。";
        return;
      }
      saveStatus.textContent = "";
      session.append([{op: "setPair", left: {existing: pairLeftId}, right: {existing: rightId}, value}]);
      applyPreview(session.pending());
    });
    undoButton.addEventListener("click", () => {
      session.undo();
      saveStatus.textContent = "";
      applyPreview(session.pending());
    });
    redoButton.addEventListener("click", () => {
      session.redo();
      saveStatus.textContent = "";
      applyPreview(session.pending());
    });
    trialButton.addEventListener("click", () => {
      const batch = session.trial();
      saveStatus.textContent = "";
      applyPreview(batch);
    });
    trialText.addEventListener("input", renderTrialText);
    saveButton.addEventListener("click", () => {
      void session.save(saveTo.value);
    });
    syncEditorFields();
    updateSessionControls();
  }
  const seen = new Set<string>();
  const commands = [...toolDefinitions, ...menuDefinitions.flatMap(menu => menu.items)].filter(({action}) => {
    const key = JSON.stringify(action);
    return !seen.has(key) && Boolean(seen.add(key));
  });
  const buttons = commands.map(({label, action}) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => dispatch(action));
    return {button, action};
  });
  updateButtons = () => {
    for (const {button, action} of buttons) {
      const on = switchedOn(state, action);
      if (on !== null) button.setAttribute("aria-pressed", String(on));
    }
  };
  updateButtons();
  actions.replaceChildren(...buttons.map(({button}) => button));

  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    const command = event.metaKey || event.ctrlKey;
    const rows = browserLayout(state.width, state.height).rows;
    const action: BrowserAction | null =
      event.key === "Escape" && state.menu ? {type: "menu", menu: null}
      : event.altKey && event.key === "ArrowDown" ? {type: "pairBy", delta: 1}
      : event.altKey && event.key === "ArrowUp" ? {type: "pairBy", delta: -1}
      : event.key === "ArrowDown" ? {type: "glyphBy", delta: 1}
      : event.key === "ArrowUp" ? {type: "glyphBy", delta: -1}
      : event.key === "PageDown" ? {type: "glyphBy", delta: rows}
      : event.key === "PageUp" ? {type: "glyphBy", delta: -rows}
      : event.key === "ArrowRight" ? {type: "pointBy", delta: 1}
      : event.key === "ArrowLeft" ? {type: "pointBy", delta: -1}
      : command && (event.key === "=" || event.key === "+") ? {type: "zoom", factor: 2}
      : command && event.key === "-" ? {type: "zoom", factor: 0.5}
      : command && event.key === "0" ? {type: "fit"}
      : null;
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    dispatch(action);
  });
  // Characters typed or confirmed through IME select their glyph; the field stays empty.
  input.addEventListener("input", event => {
    if ((event as InputEvent).isComposing) return;
    dispatch({type: "character", text: input.value});
    input.value = "";
  });
  input.addEventListener("compositionend", event => {
    dispatch({type: "character", text: event.data || input.value});
    input.value = "";
  });

  const local = (event: MouseEvent): Point => {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  let drag: Point | null = null;
  canvas.addEventListener("pointerdown", event => {
    event.preventDefault();
    input.focus({preventScroll: true});
    const at = local(event);
    const hit = hitTarget(state, browserLayout(state.width, state.height), at);
    if (hit?.kind === "outline" && (state.tool === "pan" || event.button === 1)) {
      drag = at;
      canvas.setPointerCapture(event.pointerId);
    } else if (hit?.kind === "outline") dispatch({type: "pointAt", at});
    else if (hit?.kind === "menu") dispatch({type: "menu", menu: hit.menu});
    else if (hit?.kind === "action") dispatch(hit.action);
  });
  canvas.addEventListener("pointermove", event => {
    if (!drag) return;
    const at = local(event);
    dispatch({type: "pan", dx: at[0] - drag[0], dy: at[1] - drag[1]});
    drag = at;
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    const at = local(event);
    const layout = browserLayout(state.width, state.height);
    const hit = hitTarget(state, layout, at);
    if (hit?.kind === "outline") dispatch({type: "zoom", factor: Math.exp(-event.deltaY / 300), at});
    else if (at[0] >= layout.panel.x && at[1] >= layout.panel.y) dispatch({type: "panelScroll", lines: Math.sign(event.deltaY) * 3});
    else if (at[0] < layout.list.x + layout.list.w) dispatch({type: "scroll", rows: Math.sign(event.deltaY) * 3});
  }, {passive: false});
  const observer = new ResizeObserver(() => {
    const {width, height} = size();
    if (width !== state.width || height !== state.height) dispatch({type: "resize", width, height});
  });
  observer.observe(canvas);
  status.textContent = described;
  titled(screen.values());
  render();
  if (variable?.supported) {
    const {axes, values} = variable;
    showAxes = bindAxes(content, axes, screen.wanted, next => {
      clearFailure();
      screen.choose(next);
    });
    screen.choose(Object.entries(values).reduce((chosen, [tag, value]) => withAxis(axes, chosen, tag, String(value)), defaultsOf(axes)));
    showAxes();
  }
  input.focus({preventScroll: true});
  return () => {
    disposed = true;
    observer.disconnect();
    waits.close();
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    screen.close();
  };
}

/** Mounts the viewer once per library pane so a specimen redraw does not close it. */
export function mountFontBatchInspector(
  root: HTMLElement,
  inspect: (id: string) => Promise<FontBatchView>,
  options?: {apply?: ApplyForFont},
) {
  const dialog = root.ownerDocument.createElement("dialog");
  dialog.className = "resource-library-dialog ktav-glyph-dialog";
  dialog.setAttribute("aria-label", "字形");
  dialog.innerHTML = `<h3>字形</h3><div data-font-batch-content></div>
    <form method="dialog"><button type="submit">閉じる</button></form>`;
  root.append(dialog);
  const heading = dialog.querySelector("h3")!;
  const content = dialog.querySelector<HTMLElement>("[data-font-batch-content]")!;
  let currentId = "";
  let current: {face?: VariableFace; type?: FaceName} = {};
  let stop = () => {};
  const halt = () => { stop(); stop = () => {}; };
  const inspector = createFontBatchInspector(inspect, frame => {
    halt();
    if (frame.kind === "ready") {
      const id = currentId;
      const apply = options?.apply ? (batch: Batch, to: string) => options.apply!(id, batch, to) : undefined;
      const {face, type} = current;
      const axes = frame.view.axes ?? face?.axes ?? [];
      // A ktav that takes axis values answers with those it read at (ktav ADR 0091).
      const variable = face && axes.length ? {...face, axes, supported: frame.view.axis_values !== undefined} : undefined;
      stop = showView(content, {...frame.view, axes}, apply, variable,
        values => { if (type) heading.textContent = glyphTitle(type, axes, values); });
    } else {
      const message = root.ownerDocument.createElement("p");
      message.setAttribute("role", "status");
      message.textContent = frame.kind === "loading" ? "字形を読み込んでいます…" : frame.message;
      content.replaceChildren(message);
    }
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    inspector.close();
    halt();
  });
  return {
    open(id: string, title: string | FaceName, face?: VariableFace) {
      currentId = id;
      current = {face, type: typeof title === "string" ? undefined : title};
      heading.textContent = typeof title === "string" ? title : glyphTitle(title, face?.axes ?? [], {});
      if (!dialog.open) dialog.showModal();
      void inspector.open(id);
    },
    close() {
      inspector.close();
      halt();
      if (dialog.open) dialog.close();
    },
  };
}
