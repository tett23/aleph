import { loadCore } from "./core.ts";
export { loadCore } from "./core.ts";
import { createEditorHover, type EditorHover } from "./hover.ts";
import { isContextMenuKey } from "../../ui/context-menu-model.ts";
import { isPostCompositionInput, nativeLineEdit } from "./composition-context.ts";
import {
  baselineShift, clipPathOf, compositionBox, compositionLook, inlineComposition, markedText, mirrorFor, rowPlacement, selectionFromMirror,
  type GlyphLook, type Mirror, type MirrorState,
} from "./mirror.ts";
import { HOVER_LABEL } from "../../ed/hover-focus.ts";
import { descriptionChanged } from "../../ed/a11y.ts";
import { arrowMove, wordMove } from "./navigation.ts";
import { createMetaPointer } from "./meta-pointer.ts";
import { editingAction, writeSelection } from "./editing-keys.ts";
import type { SearchMarks } from "./search.ts";
import type { DocMove, Modify } from "../../ed/vmove.ts";
import { createSelectionMatchCache, visibleMatchRects } from "./selection-matches.ts";
import { layerHeight, layerKept, markLayer } from "./glyph-layer.ts";
import { createTextRuns, drawTextRun, type Glyph, type GlyphRun } from "./text-runs.ts";
import { wrapWidth } from "../sizing.ts";
import { DEFAULT_COMPOSITION, type Composition } from "../../composition.ts";
import { compositionOptions, createCompositionSetting } from "./composition-setting.ts";
import type { EditKind } from "./completion.ts";
import { indent } from "../../ed/commands.ts";
import { textOf } from "../../ed/text.ts";
import { mapThrough, oneEdit } from "./apply-changes.ts";
import { invisibleMarks, type InvisibleMark } from "./invisibles.ts";
import { embeddedScrollPort, ownScrollPort, type ScrollPort } from "./scroll-port.ts";
import { hoverHtml, pressedDefinition } from "./hover-content.ts";
import { editBetween, shiftHints, type InlayHint } from "../../lsp/inlay-hints.ts";
import { hintGaps, hintPlaces } from "./inlay-draw.ts";
import type { HoverDefinition, SymbolHover } from "../types.ts";

type SelectionRange = { anchor: number; head: number };
type Position = { x: number; y: number; offset: number };
type Rectangle = { x: number; y: number; width: number; height: number };
type DrawLine = { x: number; y: number; stops: Position[]; glyphs: Glyph[] };
export type Frame = {
  vertical: boolean;
  width: number;
  height: number;
  totalLines: number;
  scrollX: number | null;
  scrollY: number | null;
  measuredSegments: number | null;
  lines: DrawLine[];
  selectionRects: Rectangle[];
  caret: Position | null;
};
type State = { text: string; selection: SelectionRange; revision: number; vertical: boolean; composing: boolean };
type StateReply = Omit<State, "text"> & { text?: string };
export type View = Rectangle & { affinity: number | null; from_right?: number };
type EditorOptions = { vertical: boolean; inline_limit: number; horizontal_reference_width: number | null; strict: boolean; hanging: boolean; font_size: number; line_step: number; block_tail: number };
export type Typography = { fontSize: number; lineStep: number; chars: number; family: string; halfwidth?: boolean };
export type ContextSelection = State & { at: number; x: number; y: number };
export type HostEdit = { from: number; to: number; insert: string };

/** The editor's elements. The textarea lives in the scrolled content so WebKit never scrolls the editor's ancestors for it (docs/adr/0183). */
export const canvasEditorMarkup = '<div class="scroller"><div class="spacer"><textarea aria-label="本文" autocomplete="off" spellcheck="false"></textarea></div>'
  + '<canvas aria-hidden="true"></canvas></div><div class="canvas-decorations"></div>';

/** Numbers the editors' line mark descriptions so that each has its own id (docs/adr/0197). */
let descriptions = 0;

export function mountCanvasEditor(container: HTMLElement, core: Awaited<ReturnType<typeof loadCore>>, initial: string, typography: Typography,
  initialView: { vertical: boolean; composition?: Composition; invisibles?: boolean; outer?: HTMLElement },
  callbacks: {
    onChange(text: string): void;
    onContextMenu(snapshot: ContextSelection): void;
    hover?: EditorHover;
    onHover(text: string, at: number): Promise<string | SymbolHover | null>;
    /** A press on a definition's row of a hover asked at the text's `revision` (docs/adr/0277). */
    onDefinition?(definition: HoverDefinition, revision: number): void;
    onFocus(): void;
    onCaret(offset: number): void;
    onSave(): void;
    onKey(event: KeyboardEvent): boolean;
    paintDecorations(frame: Frame, port: View): void;
    glyphStyle(offset: number, theme: CSSStyleDeclaration): { font?: string; color?: string };
    /** ⌘F (docs/adr/0182). */
    onFind?(): void;
    /** A ⌘-press of the left button at a position, before the selection; true when it was handled (docs/adr/0231). */
    onMetaPointerDown?(pos: number): boolean;
    /** The search panel's matches to mark, or null when it is closed (docs/adr/0182). */
    searchMarks?(): SearchMarks | null;
    /** Whether the screen reader setting is on (docs/adr/0197). */
    screenReader?(): boolean;
    /** The description of the marks of the caret's logical line, for a screen reader (docs/adr/0197). */
    describeLine?(offset: number): { line: number; text: string };
    /** After a composition ended and its text went in (docs/adr/0232 I3). */
    onCompositionEnd?(): void;
    /** After the text changed, with how: typed, deleted, or another change (the completion, docs/adr/0236). */
    onEdit?(kind: EditKind): void;
    /** After the textarea lost the focus. */
    onBlur?(): void;
  }) {
  const canvas = container.querySelector("canvas")!;
  const input = container.querySelector("textarea")!;
  const scroller = container.querySelector<HTMLElement>(".scroller")!;
  const spacer = container.querySelector<HTMLElement>(".spacer")!;
  // in a tab of many chapters, the tab's frame scrolls the editor (docs/adr/0236 8)
  const scrolled: ScrollPort = initialView.outer ? embeddedScrollPort(spacer, initialView.outer) : ownScrollPort(scroller);
  container.classList.toggle("embedded", scrolled.embedded);
  const blockTail = (vertical: boolean) => scrolled.embedded ? 0 : vertical ? innerWidth * .3 : innerHeight * .4;
  const ctx = canvas.getContext("2d")!;
  const makeRuns = createTextRuns(ctx);
  const findSelectionMatches = createSelectionMatchCache();
  const referenceWidth = Number.parseFloat(getComputedStyle(container).getPropertyValue("--ed-horizontal-reference-width"));
  const horizontalReferenceWidth = Number.isFinite(referenceWidth) && referenceWidth > 0 ? referenceWidth : null;
  function inlineLimit(vertical: boolean): number {
    const size = vertical ? scroller.clientHeight : scroller.clientWidth;
    const previous = ctx.font;
    if (typography.halfwidth) ctx.font = `${typography.fontSize}px ${typography.family}`;
    const cell = typography.halfwidth ? ctx.measureText("0").width : typography.fontSize;
    if (typography.halfwidth) ctx.font = previous;
    return wrapWidth(typography.chars, cell, size, horizontalReferenceWidth, vertical);
  }

  const options: EditorOptions = {
    vertical: initialView.vertical,
    inline_limit: inlineLimit(initialView.vertical),
    horizontal_reference_width: horizontalReferenceWidth,
    ...compositionOptions(initialView.composition ?? DEFAULT_COMPOSITION),
    font_size: typography.fontSize, line_step: typography.lineStep,
    block_tail: blockTail(initialView.vertical),
  };
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let font = typography.fontSize + "px " + typography.family;

  let queuedText: string | null = null;
  let state: State = { text: initial, ...core.request<StateReply>("open", { text: initial }) };
  let frame: Frame;
  let affinity: number | null = null;
  let preferredInline: number | null = null;
  let dragAnchor: number | null = null;
  let pendingPaint = false;
  const measuredGlyphs = new Set<string>();
  let styledAdvances: Record<string, number> = {};
  let pendingFontRefresh = false;
  let glyphLayer: { canvas: HTMLCanvasElement; key: string } | null = null;
  let mirrored: Mirror<DrawLine> | null = null;
  let composingRow: Mirror<DrawLine> | null = null;
  // a horizontal composition from a caret, drawn in place with the look of the text around it (docs/adr/0218)
  let inline: { caretX: number; start: number; length: number; look: GlyphLook; before: number; marked: number } | null = null;
  // the screen reader's range last written, kept while the caret moves inside it (docs/adr/0197)
  let mirrorState: MirrorState | null = null;
  let description: { element: HTMLElement; shown: { line: number; text: string } | null } | null = null;
  const screenReader = () => !!callbacks.screenReader?.();
  let committedText: string | null = null;
  // the marks of the invisible characters, drawn over the text without laying it out again (docs/adr/0236 I8)
  let invisibles = initialView.invisibles ?? false;
  // Emet's inlay hints (docs/adr/0277): drawn in gaps the engine lays out, moved along with the edits
  let hints: InlayHint[] = [];
  let hintKey = "";

  function hintFont() {
    return `${Math.round(options.font_size * .85)}px ${typography.family}`;
  }

  /** Sends the gaps of the hints drawn now: the engine drops them at each edit and undo (docs/adr/0277 I6). */
  function sendGaps() {
    const gaps = state.vertical ? [] : hintGaps(hints, (text) => widthIn(hintFont(), text));
    const key = JSON.stringify(gaps);
    if (!gaps.length && !hintKey) return;
    core.request<StateReply>("gaps", { widths: gaps });
    hintKey = gaps.length ? key : "";
    glyphLayer = null;
  }

  /** The hints after the text changed from `before`: those the edit covers go until the next reply (docs/adr/0277 I8). */
  function moveHints(before: string) {
    if (!hints.length) return;
    hints = shiftHints(hints, editBetween(before, state.text));
    hintKey = "";
    sendGaps();
  }

  function drawHints(port: View, style: CSSStyleDeclaration) {
    if (!hints.length || frame.vertical) return;
    ctx.save();
    ctx.font = hintFont();
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = style.getPropertyValue("--faint").trim() || "#a1a1aa";
    const measure = (text: string) => widthIn(hintFont(), text);
    const space = measure(" ");
    for (const place of hintPlaces(hints, frame.lines, measure)) {
      ctx.fillText(place.hint.label, place.x - port.x + (place.hint.paddingLeft ? space : 0), place.y - port.y);
    }
    ctx.restore();
  }

  function drawInvisibles(port: View, style: CSSStyleDeclaration) {
    const marks = invisibles ? invisibleMarks(state.text, frame.lines) : [];
    container.dataset.invisibles = String(marks.length);
    if (!marks.length) return;
    ctx.save();
    const faint = style.getPropertyValue("--faint").trim() || "#a1a1aa";
    ctx.fillStyle = faint;
    ctx.strokeStyle = faint;
    ctx.lineWidth = 1;
    ctx.textBaseline = "middle";
    ctx.font = `${Math.round(options.font_size * .8)}px ${style.getPropertyValue("--ui").trim() || "sans-serif"}`;
    const along = (mark: InvisibleMark, by: number) => frame.vertical
      ? { x: mark.x - port.x, y: mark.y - port.y + by } : { x: mark.x - port.x + by, y: mark.y - port.y };
    for (const mark of marks) {
      const middle = along(mark, mark.width / 2);
      if (mark.kind === "space") {
        ctx.beginPath();
        ctx.arc(middle.x, middle.y, 1.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (mark.kind === "wide") {
        const side = Math.max(2, mark.width - 6);
        ctx.strokeRect(middle.x - side / 2 + .5, middle.y - side / 2 + .5, side - 1, side - 1);
      } else {
        const at = along(mark, mark.kind === "newline" ? 2 : 0);
        ctx.textAlign = frame.vertical ? "center" : "left";
        ctx.fillText(mark.kind === "tab" ? "→" : "↵", at.x, at.y + (frame.vertical ? options.font_size / 2 : 0));
      }
    }
    ctx.restore();
  }

  function view(): View {
    return { x: scrolled.left(), y: scrolled.top(), width: scrolled.width(), height: scrolled.height(), affinity };
  }

  function readFrame(port: View, overlayOnly: boolean): Frame {
    return core.request<Frame>("view", { ...port, overlay_only: overlayOnly });
  }

  function updateMetrics(choices = core.request<string[]>("missing_metrics")) {
    const missing = new Set(choices.filter(text => !measuredGlyphs.has(text)));
    if (missing.size === 0) return false;
    ctx.font = font;
    const widths = Object.fromEntries([...missing].map(text => [text, ctx.measureText(text).width]));
    core.request<StateReply>("metrics", { widths });
    missing.forEach(text => measuredGlyphs.add(text));
    return true;
  }

  function applyRunAdvances(runs: GlyphRun[]) {
    const widths: Record<string, number> = {};
    for (const run of runs) {
      if (run.upright) continue;
      run.glyphs.forEach((glyph, i) => { widths[glyph.offset] = run.advances[i + 1] - run.advances[i]; });
    }
    const offsets = Object.keys(widths);
    if (offsets.length === Object.keys(styledAdvances).length
        && offsets.every(offset => Math.abs(widths[offset] - styledAdvances[offset]) < 0.01)) return false;
    styledAdvances = widths;
    core.request<StateReply>("advances", { widths: offsets.map(offset => [Number(offset), widths[offset]]) });
    return true;
  }

  function drawGlyphs(target: CanvasRenderingContext2D, runs: GlyphRun[], port: View, scale: number) {
    target.setTransform(scale, 0, 0, scale, -port.x * scale, -port.y * scale);
    target.textBaseline = "middle";
    runs.forEach(run => drawTextRun(target, run));
  }

  function paint(atStart = false) {
    let port = view();
    if (state.vertical) port.from_right = atStart ? 0 : Math.max(0, scrolled.scrollWidth() - port.width - port.x);
    const scale = devicePixelRatio;
    const w = Math.round(port.width * scale);
    const h = Math.round(port.height * scale);
    const theme = getComputedStyle(container);
    const glyphKey = (p: View) => JSON.stringify([state.revision, state.vertical, p.x, p.y, w, h, scale, theme.getPropertyValue("--text"), hintKey]);
    // a layer that lost its pixels with WebKit's GPU process is drawn again
    const overlayOnly = glyphLayer?.key === glyphKey(port) && layerKept(glyphLayer.canvas.getContext("2d")!);
    let nextFrame = readFrame(port, overlayOnly);
    let runs: GlyphRun[] = [];
    if (!overlayOnly) {
      const compile = () => makeRuns(nextFrame.lines, nextFrame.vertical,
        offset => callbacks.glyphStyle(offset, theme), font, theme.getPropertyValue("--text").trim() || "#27272a");
      // Wrapped lines can change when measured widths replace estimates.
      runs = compile();
      for (let attempt = 0; attempt < 3 && applyRunAdvances(runs); attempt++) {
        if (nextFrame.scrollX !== null) {
          port.x = nextFrame.scrollX;
          if (state.vertical) port.from_right = Math.max(0, nextFrame.width - port.width - port.x);
        }
        if (nextFrame.scrollY !== null) port.y = nextFrame.scrollY;
        nextFrame = readFrame(port, false);
        runs = compile();
      }
    }
    frame = overlayOnly ? { ...nextFrame, lines: frame.lines } : nextFrame;
    const next = mirrorFor({ screenReader: screenReader(), composing: state.composing, text: state.text, selection: state.selection,
      lines: frame.lines, caret: frame.caret, vertical: frame.vertical, previous: mirrorState });
    if (next !== undefined) {
      mirrored = next;
      mirrorState = next?.screen ? { text: state.text, from: next.from, to: next.to } : null;
      if (mirrored) {
        if (input.value !== mirrored.value) input.value = mirrored.value;
        if (input.selectionStart !== mirrored.start || input.selectionEnd !== mirrored.end) {
          input.setSelectionRange(mirrored.start, mirrored.end, mirrored.direction);
        }
      } else if (input.value) input.value = "";
      describe();
    }
    spacer.style.width = frame.width + "px";
    spacer.style.height = frame.height + "px";
    if (frame.scrollX !== null || frame.scrollY !== null) {
      scrolled.scrollTo(frame.scrollX, frame.scrollY);
      port = view();
    }
    const key = glyphKey(port);
    if (!overlayOnly) {
      container.dataset.visibleRows = String(frame.lines.length);
      const visible = frame.lines.find(line => frame.vertical
        ? line.x >= port.x && line.x <= port.x + port.width
        : line.y >= port.y && line.y <= port.y + port.height);
      container.dataset.firstOffset = String(visible?.stops[0]?.offset ?? 0);
    }
    container.dataset.measuredSegments = String(frame.measuredSegments ?? 0);
    if (w <= 0 || h <= 0) return frame;
    if (scrolled.embedded) {
      // the canvas covers the part in the frame; the editor itself does not scroll
      canvas.style.left = port.x + "px";
      canvas.style.top = port.y + "px";
      canvas.style.width = port.width + "px";
      canvas.style.height = port.height + "px";
    }
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (!overlayOnly || !glyphLayer) {
      const layer = glyphLayer?.canvas ?? document.createElement("canvas");
      layer.width = w;
      layer.height = layerHeight(h);
      const glyphs = layer.getContext("2d")!;
      drawGlyphs(glyphs, runs, port, scale);
      markLayer(glyphs);
      glyphLayer = { canvas: layer, key };
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const style = getComputedStyle(container);
    ctx.fillStyle = style.getPropertyValue("--bg").trim() || "#faf9f5";
    ctx.fillRect(0, 0, port.width, port.height);
    ctx.fillStyle = style.getPropertyValue("--sel").trim() || "#dbdbe5";
    for (const rect of frame.selectionRects) {
      ctx.fillRect(rect.x - port.x, rect.y - port.y, rect.width, rect.height);
    }
    const found = callbacks.searchMarks?.();
    if (found?.matches.length) {
      const band = options.font_size + 2;
      const mod = style.getPropertyValue("--mod").trim() || "#d97706";
      const marks = (matches: SearchMarks["matches"], alpha: number) => {
        ctx.save();
        ctx.fillStyle = mod;
        ctx.globalAlpha = alpha;
        for (const rect of visibleMatchRects(matches, frame.lines, port, frame.vertical, band)) {
          ctx.fillRect(rect.x - port.x, rect.y - port.y, rect.width, rect.height);
        }
        ctx.restore();
      };
      // the current match darker than the others, as .ed-match-cur in the regular editor
      marks(found.matches, .28);
      if (found.current >= 0) marks([found.matches[found.current]], .55);
    }
    ctx.drawImage(glyphLayer.canvas, 0, 0, w, h, 0, 0, port.width, port.height);
    drawHints(port, style);
    drawInvisibles(port, style);
    const matches = findSelectionMatches(state.text, state.selection.anchor, state.selection.head);
    const outlines = visibleMatchRects(matches, frame.lines, port, frame.vertical, options.font_size + 2);
    if (outlines.length) {
      ctx.save();
      ctx.strokeStyle = style.getPropertyValue("--text").trim() || "#27272a";
      ctx.globalAlpha = .42;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const rect of outlines) {
        ctx.roundRect(rect.x - port.x + .5, rect.y - port.y + .5, Math.max(0, rect.width - 1), Math.max(0, rect.height - 1), 2);
      }
      ctx.stroke();
      ctx.restore();
    }
    const inputRow = state.composing ? composingRow : mirrored;
    if (inputRow?.line) {
      const { line } = inputRow;
      const placed = state.composing ? inline : null;
      // The textarea sits in the scrolled content (docs/adr/0183), so it takes content coordinates.
      input.style.font = placed ? placed.look.font : font;
      const color = placed ? placed.look.color : "";
      if (input.style.color !== color) input.style.color = color;
      input.style.lineHeight = typography.lineStep + "px";
      input.style.writingMode = frame.vertical ? "vertical-rl" : "horizontal-tb";
      input.classList.toggle("reader", inputRow.screen);
      if (inputRow.screen) placeScreenMirror(inputRow, line, port);
      else if (placed) placeInline(placed, line, port, scale);
      else {
        if (input.style.clipPath) input.style.clipPath = "";
        input.style.left = (line.x - (frame.vertical ? typography.lineStep / 2 : 0)) + "px";
        input.style.top = (line.y - (frame.vertical ? 0 : typography.lineStep / 2 - rowShift())) + "px";
        inputWidth = frame.vertical ? typography.lineStep : Math.max(typography.fontSize, Math.min(options.inline_limit, port.width - line.x + port.x));
        input.style.width = inputWidth + "px";
        input.style.height = (frame.vertical ? Math.max(typography.fontSize, Math.min(options.inline_limit, port.height - line.y + port.y)) : typography.lineStep) + "px";
      }
      holdComposition();
      if (state.composing && !placed) {
        ctx.fillStyle = style.getPropertyValue("--bg").trim() || "#faf9f5";
        if (frame.vertical) ctx.fillRect(line.x - port.x - typography.lineStep / 2, line.y - port.y, typography.lineStep, options.inline_limit);
        else ctx.fillRect(line.x - port.x, line.y - port.y - typography.lineStep / 2, options.inline_limit, typography.lineStep);
      }
    }
    if (frame.caret) {
      const x = frame.caret.x - port.x;
      const y = frame.caret.y - port.y;
      if (document.activeElement === input && state.selection.anchor === state.selection.head && !state.composing) {
        const size = options.font_size + 2;
        ctx.fillStyle = "#49456f";
        if (frame.vertical) ctx.fillRect(x - size / 2, y, size, 1);
        else ctx.fillRect(x, y - size / 2, 1, size);
      }
    }
    // The marks after the caret on the composing row are not drawn while it is moved along (docs/adr/0218).
    const composed = state.composing && inline ? composingRow?.line : null;
    const caretOffset = state.selection.head;
    callbacks.paintDecorations(composed ? {
      ...frame, lines: frame.lines.map(line => line.y === composed.y
        ? { ...line, stops: line.stops.filter(stop => stop.offset <= caretOffset) } : line),
    } : frame, port);
    return frame;
  }

  // Horizontal composition neither wraps nor scrolls inside the textarea: the textarea grows along the line
  // and the editor clips what passes its edge, so the row keeps its place (docs/adr/0183).
  let inputWidth = 0;
  // the screen reader's textarea (docs/adr/0197): its box, and the width of the caret's line before the caret's row
  let screenBox: { width: number; height: number } | null = null;
  let measuredShift: { text: string; font: string; width: number } | null = null;
  let measuredBaseline: { font: string; lineStep: number; shift: number } | null = null;

  /** How far down the horizontal textarea goes to put its text on the row's Canvas baseline (docs/adr/0216). */
  function rowShift(of = font) {
    if (measuredBaseline?.font === of && measuredBaseline.lineStep === typography.lineStep) return measuredBaseline.shift;
    const previous = { font: ctx.font, baseline: ctx.textBaseline };
    ctx.font = of;
    // The font's box is measured from the alphabetic baseline, the baseline from the middle line the row is drawn on.
    ctx.textBaseline = "alphabetic";
    const box = ctx.measureText("あ");
    ctx.textBaseline = "middle";
    const middle = ctx.measureText("あ");
    ctx.font = previous.font;
    ctx.textBaseline = previous.baseline;
    const shift = baselineShift({ lineStep: typography.lineStep, ascent: box.fontBoundingBoxAscent,
      descent: box.fontBoundingBoxDescent, alphabeticBaseline: middle.alphabeticBaseline });
    measuredBaseline = { font: of, lineStep: typography.lineStep, shift };
    return shift;
  }

  function widthIn(of: string, text: string) {
    if (!text) return 0;
    const previous = ctx.font;
    ctx.font = of;
    const width = ctx.measureText(text).width;
    ctx.font = previous;
    return width;
  }

  /**
   * Shows only the unconfirmed text of the textarea, at the Canvas caret, and draws the rest of the row
   * on the Canvas, the part after the caret moved along by the unconfirmed text's width (docs/adr/0218 I3, I4).
   */
  function placeInline(placed: NonNullable<typeof inline>, line: DrawLine, port: View, scale: number) {
    const edge = port.x + port.width;
    const layout = inlineComposition({ caretX: placed.caretX, before: placed.before, marked: placed.marked, edge, lineStep: typography.lineStep });
    const top = line.y - typography.lineStep / 2;
    input.style.left = layout.left + "px";
    input.style.top = (top + rowShift(placed.look.font)) + "px";
    inputWidth = Math.max(typography.fontSize, placed.before + edge - placed.caretX);
    input.style.width = inputWidth + "px";
    input.style.height = typography.lineStep + "px";
    input.style.clipPath = clipPathOf(layout.visible);
    if (!glyphLayer) return;
    const { from, to, by } = layout.shift;
    const y = Math.max(0, top - port.y);
    const height = Math.min(port.height, top - port.y + typography.lineStep) - y;
    if (height <= 0) return;
    ctx.fillStyle = getComputedStyle(container).getPropertyValue("--bg").trim() || "#faf9f5";
    ctx.fillRect(from - port.x, y, edge - from, height);
    if (to - from >= 1 / scale) {
      ctx.drawImage(glyphLayer.canvas, (from - port.x) * scale, y * scale, (to - from) * scale, height * scale,
        from - port.x + by, y, to - from, height);
    }
  }

  /** Puts the caret's logical line of the screen reader's textarea on the caret's row, showing that row alone (docs/adr/0197 I7). */
  function placeScreenMirror(mirror: Mirror<DrawLine>, line: DrawLine, port: View) {
    const placement = rowPlacement(mirror.value, (line.stops[0]?.offset ?? mirror.from) - mirror.from);
    if (measuredShift?.text !== placement.before || measuredShift.font !== font) {
      const previous = ctx.font;
      ctx.font = font;
      measuredShift = { text: placement.before, font, width: placement.before ? ctx.measureText(placement.before).width : 0 };
      ctx.font = previous;
    }
    const extent = Math.max(typography.fontSize, frame.vertical
      ? Math.min(options.inline_limit, port.height - line.y + port.y)
      : Math.min(options.inline_limit, port.width - line.x + port.x));
    const box = compositionBox({ vertical: frame.vertical, row: line, lineStep: typography.lineStep,
      linesBefore: placement.linesBefore, lineCount: placement.lineCount, shift: measuredShift.width, extent });
    input.style.left = box.left + "px";
    input.style.top = (box.top + (frame.vertical ? 0 : rowShift())) + "px";
    input.style.width = box.width + "px";
    input.style.height = box.height + "px";
    input.style.clipPath = clipPathOf(box.visible);
    screenBox = { width: box.width, height: box.height };
  }

  function holdComposition() {
    if (screenBox && input.classList.contains("reader")) {
      // It never wraps nor scrolls: it grows along the line, and the clip keeps only the caret's row (docs/adr/0197 I7).
      input.classList.remove("steady");
      if (state.vertical) {
        input.style.height = screenBox.height + "px";
        if (input.scrollHeight > input.clientHeight) input.style.height = (input.scrollHeight + typography.fontSize) + "px";
      } else {
        input.style.width = screenBox.width + "px";
        if (input.scrollWidth > input.clientWidth) input.style.width = (input.scrollWidth + typography.fontSize) + "px";
      }
      if (input.scrollTop !== 0) input.scrollTop = 0;
      if (input.scrollLeft !== 0) input.scrollLeft = 0;
      return;
    }
    const steady = state.composing && !state.vertical;
    input.classList.toggle("steady", steady);
    if (steady) {
      input.style.width = inputWidth + "px";
      if (input.scrollWidth > input.clientWidth) input.style.width = (input.scrollWidth + typography.fontSize) + "px";
    }
    if (input.scrollTop !== 0 && !state.vertical) input.scrollTop = 0;
    if (steady && input.scrollLeft !== 0) input.scrollLeft = 0;
  }

  function schedulePaint() {
    if (pendingPaint) return;
    pendingPaint = true;
    requestAnimationFrame(() => {
      pendingPaint = false;
      if (!signal.aborted) paint();
    });
  }

  function refreshStyledFont() {
    if (state.composing) { pendingFontRefresh = true; return; }
    pendingFontRefresh = false;
    makeRuns.clear();
    styledAdvances = {};
    core.request<StateReply>("advances", { widths: [] });
    glyphLayer = null;
    paint();
  }

  /** Runs an operation of the core; `reveal` brings the caret into view when the writer changed the text (docs/adr/0183). */
  function apply(op: string, fields: Record<string, unknown> = {}, reveal = false, kind: EditKind = "other") {
    const oldRevision = state.revision;
    const before = state.text;
    state = { ...state, ...core.request<StateReply>(op, fields) };
    if (state.revision !== oldRevision) {
      moveHints(before);
      styledAdvances = {};
      affinity = null;
      preferredInline = null;
      updateMetrics();
      callbacks.onChange(state.text);
      callbacks.onEdit?.(kind);
    }
    const drawn = paint();
    if (!reveal || state.revision === oldRevision) return drawn;
    const caret = pointAt(state.selection.head);
    if (caret) revealPoint(caret);
    return frame;
  }

  function hitTest(x: number, y: number): Position {
    return { x, y, offset: core.hitTest(x, y, scroller.clientWidth) };
  }

  function screenPosition(event: MouseEvent) {
    const bounds = canvas.getBoundingClientRect();
    const port = view();
    return hitTest(event.clientX - bounds.left + port.x, event.clientY - bounds.top + port.y);
  }

  function select(anchor: number, head: number, at?: Position, retainInline = false) {
    if (!retainInline) preferredInline = null;
    affinity = at ? (state.vertical ? at.x : at.y) : null;
    state.selection = core.request<SelectionRange>("select", { selection: { anchor, head } });
    paint();
    callbacks.onCaret(state.selection.head);
  }

  function revealPoint(point: Position, center = false) {
    const port = scrolled.box();
    const block = state.vertical ? "x" : "y";
    const size = state.vertical ? port.width : port.height;
    const start = port[block];
    const pad = 24;
    const p = point[block];
    const next = center ? p - size / 2 : p < start + pad ? p - pad : p > start + size - pad ? p - size + pad : start;
    if (Math.abs(next - start) <= .5) return;
    if (state.vertical) scrolled.scrollTo(next, null);
    else scrolled.scrollTo(null, next);
    paint();
  }

  function pointAt(offset: number): Position | null {
    if (frame.caret?.offset === offset) return frame.caret;
    return frame.lines.flatMap(line => line.stops).find(stop => stop.offset === offset)
      ?? core.request<Position | null>("point_at", { at: offset, viewport: view() });
  }

  function navigate(event: KeyboardEvent) {
    const move = arrowMove(event, state.vertical);
    if (!move) return false;
    return moveCaret(move);
  }

  /** The row of frame.lines that holds an offset, drawn if it was not; -1 when there is none. */
  function rowOf(offset: number, point: Position): number {
    const block = state.vertical ? "x" : "y";
    let row = frame.lines.findIndex(line => line[block] === point[block]);
    if (row < 0) {
      revealPoint(point, true);
      row = frame.lines.findIndex(line => line.stops.some(stop => stop.offset === offset));
    }
    return row;
  }

  function moveCaret(move: Modify | DocMove) {
    const current = state.selection;
    const forward = "doc" in move ? move.doc === "end" : move.direction === "forward";
    const extend = "doc" in move ? move.extend : move.alter === "extend";
    let head = current.head;
    let position: Position | undefined;
    let across = false;

    if ("doc" in move) {
      head = forward ? state.text.length : 0;
    } else if (move.granularity === "character") {
      if (!extend && current.anchor !== current.head) {
        head = forward ? Math.max(current.anchor, current.head) : Math.min(current.anchor, current.head);
      } else {
        head = core.request<number>("step_character", { at: head, forward });
      }
    } else if (move.granularity === "word") {
      head = wordMove(state.text, head, forward, words);
    } else if (move.granularity === "paragraphboundary") {
      const line = core.request<SelectionRange>("line_selection", { at: head });
      head = forward ? line.head : line.anchor;
    } else {
      const axis = state.vertical ? "y" : "x";
      const caret = pointAt(head);
      if (!caret) return true;
      let row = rowOf(head, caret);
      if (row < 0) return true;
      if (move.granularity === "lineboundary") {
        const stops = frame.lines[row].stops;
        position = forward ? stops.at(-1) : stops[0];
      } else {
        across = true;
        preferredInline ??= caret[axis];
        const goal = preferredInline;
        if (!extend && current.anchor !== current.head) {
          const edge = forward ? Math.max(current.anchor, current.head) : Math.min(current.anchor, current.head);
          const edgePoint = pointAt(edge);
          if (edgePoint) {
            const edgeRow = rowOf(edge, edgePoint);
            if (edgeRow >= 0) row = edgeRow;
          }
        }
        const next = frame.lines[row + (forward ? 1 : -1)];
        if (!next) {
          const stops = frame.lines[row].stops;
          position = forward ? stops.at(-1) : stops[0];
        } else {
          position = next.stops.reduce<Position | undefined>((best, candidate) =>
            !best || Math.abs(candidate[axis] - goal) < Math.abs(best[axis] - goal) ? candidate : best, undefined);
        }
      }
      if (position) head = position.offset;
    }

    select(extend ? current.anchor : head, head, position, across);
    const next = frame.caret ?? pointAt(head);
    if (next) revealPoint(next);
    return true;
  }

  /** The start of the display line the caret is on (⌘⌫, docs/adr/0182). */
  function displayLineStart(head: number): number {
    const caret = pointAt(head);
    const row = caret ? rowOf(head, caret) : -1;
    return row < 0 ? head : frame.lines[row].stops[0]?.offset ?? head;
  }

  /** The macOS editing keys the Canvas editor takes (docs/adr/0182); false for a command it does not have. */
  function command(id: string, extend = false): boolean {
    const action = editingAction(id, { extend, composing: state.composing });
    if (!action) return false;
    if (action.kind === "find") {
      callbacks.onFind?.();
      return true;
    }
    if (action.kind === "move") return moveCaret(action.move);
    if (action.kind === "indent") {
      // one undoable edit; the selection keeps covering the same lines (docs/adr/0236 I7)
      const { anchor, head: moving } = state.selection;
      const changes = indent(textOf(state.text), { from: Math.min(anchor, moving), to: Math.max(anchor, moving) }, action.dir);
      const edit = oneEdit(state.text, changes);
      if (!edit) return true;
      apply("external_edit", { from: edit.from, to: edit.to, text: edit.insert, revision: state.revision });
      select(mapThrough(changes, anchor), mapThrough(changes, moving));
      return true;
    }
    const head = state.selection.head;
    const deleting = ["backspace", "delete_forward", "delete_to_line_end"].includes(action.kind === "engine" ? action.op : "");
    if (action.kind === "engine") apply(action.op, action.fields, action.op === "undo" || action.op === "redo", deleting ? "delete" : "other");
    else {
      const at = action.to === "word" ? wordMove(state.text, head, false, words) : displayLineStart(head);
      apply("delete_back_to", { at }, false, "delete");
    }
    affinity = null;
    preferredInline = null;
    const caret = frame.caret ?? pointAt(state.selection.head);
    if (caret) revealPoint(caret);
    callbacks.onCaret(state.selection.head);
    return true;
  }

  function focus() { input.focus({ preventScroll: true }); }

  /** The hidden description of the caret's line marks, tied to the textarea with the setting on (docs/adr/0197 I8). */
  function describe() {
    if (!screenReader() || !callbacks.describeLine) {
      if (description) {
        input.removeAttribute("aria-describedby");
        description.element.remove();
        description = null;
      }
      return;
    }
    if (!description) {
      const element = document.createElement("div");
      element.id = `canvas-line-marks-${++descriptions}`;
      element.className = "sr-only";
      container.append(element);
      input.setAttribute("aria-describedby", element.id);
      description = { element, shown: null };
    }
    const next = callbacks.describeLine(state.selection.head);
    if (descriptionChanged(description.shown, next.line, next.text)) {
      description.element.textContent = next.text;
      description.shown = next;
    }
  }

  /** The textarea's selection, moved by the screen reader rather than by the editor, in the editor's offsets (docs/adr/0197 I6). */
  function mirrorSelection() {
    if (!mirrored?.screen || state.composing || input.value !== mirrored.value) return null;
    const { selectionStart: start, selectionEnd: end } = input;
    if (start === mirrored.start && end === mirrored.end) return null;
    return { start, end, ...selectionFromMirror(mirrored, start, end, input.selectionDirection) };
  }

  function adoptMirrorSelection() {
    const moved = mirrorSelection();
    if (moved) select(moved.anchor, moved.head);
  }

  function setVertical(on: boolean) {
    if (!state.composing) {
      options.vertical = on;
      options.block_tail = blockTail(on);
      options.inline_limit = inlineLimit(on);
      affinity = null;
      preferredInline = null;
      styledAdvances = {};
      state = { ...state, ...core.request<StateReply>("options", { options }) };
      glyphLayer = null;
      if (!scrolled.embedded) {
        scroller.scrollTop = 0;
        scroller.scrollLeft = 0;
      }
      const first = paint(true);
      if (on && first.scrollX === null && !scrolled.embedded) scroller.scrollLeft = first.width;
    }
    return paint();
  }

  input.addEventListener("focus", () => {
    callbacks.onFocus();
    schedulePaint();
  }, { signal });
  input.addEventListener("blur", () => { callbacks.onBlur?.(); schedulePaint(); }, { signal });

  const hover = callbacks.hover ?? createEditorHover(scrolled.target, signal, container);
  const hoverOwner = Symbol();
  let hoverTimer = 0;
  let hoverRequest = 0;
  const cancelHover = () => {
    hoverRequest++;
    clearTimeout(hoverTimer);
  };
  const hideHover = () => {
    cancelHover();
    hover.dismiss(hoverOwner);
  };
  canvas.addEventListener("pointermove", event => {
    cancelHover();
    if (event.buttons || state.composing || hover.pinned() || hover.active(hoverOwner)) return;
    const request = hoverRequest;
    const generation = hover.generation();
    hoverTimer = window.setTimeout(async () => {
      const { x, y, offset } = screenPosition(event);
      const point = pointAt(offset);
      if (!point || Math.hypot(x - point.x, y - point.y) > 32 || state.composing) return;
      const revision = state.revision;
      const description = await callbacks.onHover(state.text, offset).catch(() => null);
      if (!description || request !== hoverRequest || generation !== hover.generation() ||
          state.revision !== revision || state.composing) return;
      const shown = hover.open({
        owner: hoverOwner, label: HOVER_LABEL.lsp, anchor: () => rectAt(offset),
        vertical: frame.vertical, content: hoverHtml(description),
      });
      // a definition's row opens it (docs/adr/0277)
      shown?.el.addEventListener("click", (event) => {
        const definition = pressedDefinition(description, event.target);
        if (definition) callbacks.onDefinition?.(definition, revision);
      });
    }, 350);
  }, { signal });
  canvas.addEventListener("pointerleave", cancelHover, { signal });
  signal.addEventListener("abort", hideHover, { once: true });
  // a ⌘-press taken by the hook starts no selection, nor does the click after it (docs/adr/0231 I3)
  const metaPointer = createMetaPointer(() => callbacks.onMetaPointerDown ?? null);
  canvas.addEventListener("pointerdown", event => {
    hideHover();
    if (state.composing || event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    if (metaPointer.down(event, () => screenPosition(event).offset)) return;
    const at = screenPosition(event);
    dragAnchor = event.shiftKey ? state.selection.anchor : at.offset;
    select(dragAnchor, at.offset, at);
    focus();
  }, { signal });
  window.addEventListener("pointermove", event => {
    if (dragAnchor !== null && event.buttons & 1) {
      const at = screenPosition(event);
      select(dragAnchor, at.offset, at);
    }
  }, { signal });
  const stopDrag = () => { dragAnchor = null; };
  window.addEventListener("pointerup", stopDrag, { signal });
  window.addEventListener("pointercancel", stopDrag, { signal });
  const words = new Intl.Segmenter(document.documentElement.lang || "ja", { granularity: "word" });
  canvas.addEventListener("click", event => {
    if (metaPointer.click()) return;
    if (state.composing || event.button !== 0 || event.ctrlKey || (event.detail !== 2 && event.detail !== 3)) return;
    const point = screenPosition(event);
    const axis = frame.vertical ? "y" : "x";
    const block = frame.vertical ? "x" : "y";
    const row = frame.lines.reduce<DrawLine | undefined>((best, line) =>
      !best || Math.abs(line[block] - point[block]) < Math.abs(best[block] - point[block]) ? line : best, undefined);
    const stops = row?.stops ?? [];
    const after = stops.findIndex(stop => stop[axis] > point[axis]);
    const lastGlyph = Math.max(0, stops.length - 2);
    const at = stops[Math.min(lastGlyph, after < 0 ? lastGlyph : Math.max(0, after - 1))]?.offset ?? point.offset;
    const line = core.request<SelectionRange>("line_selection", { at });
    const word = event.detail === 2 && words.segment(state.text.slice(line.anchor, line.head)).containing(at - line.anchor);
    if (word) select(line.anchor + word.index, line.anchor + word.index + word.segment.length, point);
    else select(line.anchor, line.head, point);
    focus();
  }, { signal });
  canvas.addEventListener("contextmenu", event => {
    if (state.composing) return;
    event.preventDefault();
    event.stopPropagation();
    const point = screenPosition(event);
    state.selection = core.request<SelectionRange>("context_selection", { at: point.offset });
    paint();
    hideHover();
    callbacks.onContextMenu({ ...state, at: point.offset, x: event.clientX, y: event.clientY });
  }, { signal });
  canvas.addEventListener("wheel", event => {
    if (state.vertical && event.deltaX === 0 && !event.ctrlKey) {
      event.preventDefault();
      scrolled.target.scrollLeft -= event.deltaY;
    }
  }, { passive: false, signal });
  scrolled.target.addEventListener("scroll", () => { hideHover(); schedulePaint(); }, { signal });

  /** The composition drawn in place (docs/adr/0218): horizontal, without the screen reader setting, from a caret. */
  function inlineStart(row: Mirror<DrawLine> | null): typeof inline {
    if (!row?.line || row.screen || state.vertical || row.start !== row.end) return null;
    const caret = state.selection.head;
    const caretX = row.line.stops.find(stop => stop.offset === caret)?.x ?? (frame.caret?.offset === caret ? frame.caret.x : null);
    if (caretX === null) return null;
    const theme = getComputedStyle(container);
    const color = theme.getPropertyValue("--text").trim() || "#27272a";
    const look = compositionLook(row.line.glyphs, caret, offset => {
      const style = callbacks.glyphStyle(offset, theme);
      return { font: style.font || font, color: style.color || color };
    }, { font, color });
    return { caretX, start: row.start, length: input.value.length, look, before: widthIn(look.font, input.value.slice(0, row.start)), marked: 0 };
  }

  input.addEventListener("compositionstart", () => {
    committedText = null;
    composingRow = mirrored;
    inline = inlineStart(mirrored);
    apply("start_composition");
    input.classList.add("composing");
  }, { signal });
  input.addEventListener("compositionend", event => {
    input.classList.remove("composing");
    composingRow = null;
    inline = null;
    committedText = event.data;
    apply("end_composition", { text: event.data }, true, "type");
    if (queuedText !== null) setText(queuedText);
    compositionSetting.flush();
    if (pendingFontRefresh) refreshStyledFont();
    callbacks.onCompositionEnd?.();
  }, { signal });
  // The screen reader moves the textarea's caret itself; the editor follows (docs/adr/0197 I6).
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === input) adoptMirrorSelection();
  }, { signal });
  // Before an edit, take the textarea's selection without writing the textarea, which the edit is about to change.
  input.addEventListener("beforeinput", () => {
    const moved = mirrorSelection();
    if (!moved || !mirrored) return;
    state.selection = core.request<SelectionRange>("select", { selection: { anchor: moved.anchor, head: moved.head } });
    mirrored = { ...mirrored, start: moved.start, end: moved.end };
  }, { signal });
  input.addEventListener("input", event => {
    if (state.composing && inline) {
      inline.marked = widthIn(inline.look.font, markedText(input.value, inline.start, inline.length));
      paint();
      return;
    }
    if (state.composing) { holdComposition(); return; }
    const native = event as InputEvent;
    if (isPostCompositionInput(native, committedText)) {
      committedText = null;
      paint();
      return;
    }
    committedText = null;
    if (native.isComposing) return;
    // typing and deleting ask the completion again; a paste or a drop does not (docs/adr/0236)
    const kind: EditKind = native.inputType.startsWith("delete") ? "delete"
      : native.inputType === "insertText" || native.inputType === "insertCompositionText" ? "type" : "other";
    if (!mirrored) {
      const text = native.data ?? input.value;
      if (text) apply("insert", { text }, true, kind);
      else if (native.inputType === "deleteContentBackward") apply("backspace", {}, true, "delete");
      else if (native.inputType === "deleteContentForward") {
        const { anchor, head } = state.selection;
        const from = Math.min(anchor, head);
        const to = anchor === head ? core.request<number>("step_character", { at: head, forward: true }) : Math.max(anchor, head);
        apply("external_edit", { from, to, text: "", revision: state.revision }, true, "delete");
      } else paint();
      return;
    }
    const edit = nativeLineEdit(mirrored, input.value, input.selectionStart, input.selectionEnd);
    if (!edit) return;
    const selected = state.selection;
    if (Math.min(selected.anchor, selected.head) < mirrored.from || Math.max(selected.anchor, selected.head) > mirrored.to) {
      apply("insert", { text: edit.insert }, true, kind);
    } else if (state.text.slice(edit.from, edit.to) === edit.insert) {
      const offset = edit.from + edit.insert.length;
      select(offset, offset);
    } else {
      apply("external_edit", { from: edit.from, to: edit.to, text: edit.insert, revision: state.revision }, true, kind);
    }
  }, { signal });
  // ⌘C and ⌘X: the whole selection, not the one line the textarea holds (docs/adr/0182)
  input.addEventListener("copy", event => {
    if (!state.composing) writeSelection(event, state.text, state.selection);
  }, { signal });
  input.addEventListener("cut", event => {
    if (state.composing) return;
    if (!writeSelection(event, state.text, state.selection)) return;
    const { anchor, head } = state.selection;
    apply("external_edit", { from: Math.min(anchor, head), to: Math.max(anchor, head), text: "", revision: state.revision });
  }, { signal });
  input.addEventListener("compositionupdate", () => queueMicrotask(holdComposition), { signal });
  input.addEventListener("scroll", holdComposition, { signal });
  input.addEventListener("keydown", event => {
    hideHover();
    if (event.keyCode !== 229) committedText = null;
    if (state.composing || event.isComposing || event.keyCode === 229) return;
    adoptMirrorSelection();
    if (callbacks.onKey(event)) {
      event.preventDefault();
      event.stopPropagation();
    } else if (isContextMenuKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      const caret = pointAt(state.selection.head);
      if (caret) revealPoint(caret);
      const bounds = canvas.getBoundingClientRect();
      const port = view();
      callbacks.onContextMenu({
        ...state,
        at: state.selection.head,
        x: bounds.left + (caret ? caret.x - port.x : 0),
        y: bounds.top + (caret ? caret.y - port.y : 0),
      });
    } else if (navigate(event)) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.metaKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      event.stopPropagation();
      callbacks.onSave();
    } else if (event.key === "Backspace") {
      event.preventDefault();
      apply("backspace", {}, true, "delete");
    }
  }, { signal });

  function setText(text: string) {
    if (state.composing) {
      queuedText = text;
      return;
    }
    queuedText = null;
    if (text === state.text) return;
    const before = state.text;
    state = { text, ...core.request<StateReply>("open", { text }) };
    // the engine opened anew without gaps
    hintKey = "";
    hints = shiftHints(hints, editBetween(before, text));
    sendGaps();
    glyphLayer = null;
    measuredGlyphs.clear();
    updateMetrics();
    styledAdvances = {};
    state = { ...state, ...core.request<StateReply>("options", { options }) };
    paint();
  }

  const resize = new ResizeObserver(() => {
    const next = inlineLimit(state.vertical);
    const tail = blockTail(state.vertical);
    if ((options.inline_limit !== next || options.block_tail !== tail) && !state.composing) {
      options.inline_limit = next;
      options.block_tail = tail;
      styledAdvances = {};
      state = { ...state, ...core.request<StateReply>("options", { options }) };
      glyphLayer = null;
    }
    schedulePaint();
  });
  resize.observe(scroller);
  if (scrolled.embedded) resize.observe(scrolled.target);
  if (typeof document.fonts?.addEventListener === "function") {
    document.fonts.addEventListener("loadingdone", () => {
      if (!signal.aborted) refreshStyledFont();
    }, { signal });
  }
  const appearance = new MutationObserver(schedulePaint);
  appearance.observe(document.documentElement, { attributes: true });
  appearance.observe(document.body, { attributes: true });
  // the sheet's kinsoku and hanging (docs/adr/0229): sent again in place, held during a composition
  const compositionSetting = createCompositionSetting(options, {
    composing: () => state.composing,
    resend() {
      styledAdvances = {};
      state = { ...state, ...core.request<StateReply>("options", { options }) };
      glyphLayer = null;
      paint();
    },
    scroll: () => ({ top: scrolled.target.scrollTop, left: scrolled.target.scrollLeft }),
    scrollTo({ top, left }) {
      if (scrolled.target.scrollTop === top && scrolled.target.scrollLeft === left) return;
      scrolled.target.scrollTop = top;
      scrolled.target.scrollLeft = left;
      paint();
    },
  });
  updateMetrics();
  state = { ...state, ...core.request<StateReply>("options", { options }) };
  const first = paint(true);
  if (state.vertical && !scrolled.embedded && first.scrollX === null && scroller.scrollWidth > scroller.clientWidth) {
    scroller.scrollLeft = first.width;
    paint();
  }
  function rectAt(offset: number): DOMRect | null {
    const point = pointAt(offset);
    if (!point) return null;
    const bounds = canvas.getBoundingClientRect();
    const port = view();
    const step = typography.lineStep;
    const x = bounds.left + point.x - port.x;
    const y = bounds.top + point.y - port.y;
    return state.vertical ? new DOMRect(x - step / 2, y, step, 1) : new DOMRect(x, y - step / 2, 1, step);
  }

  return {
    ready: () => frame, text: () => state.text, revision: () => state.revision,
    selection: () => ({ ...state.selection }), composing: () => state.composing, select, focus, hitTest, pointAt, setVertical, command,
    /** Selects a range and scrolls it into view (a match of the search panel). */
    reveal(anchor: number, head: number) {
      select(anchor, head);
      const point = pointAt(Math.min(anchor, head));
      if (point) revealPoint(point, true);
    },
    goTo(offset: number) {
      select(offset, offset);
      const point = pointAt(offset);
      if (point) revealPoint(point, true);
    },
    rectAt,
    /** The caret's place on the screen, one line high, for a popup opened from the keyboard (docs/adr/0197). */
    caretRect(): DOMRect | null {
      const point = pointAt(state.selection.head);
      if (!point) return null;
      revealPoint(point);
      return rectAt(state.selection.head);
    },
    /** Writes the textarea again after the screen reader setting changed (docs/adr/0197). */
    refreshScreenReader() {
      mirrorState = null;
      return paint();
    },
    /** Applies an edit from the host; `reveal` when the writer made it (a paste from the menu), not when the file changed outside. */
    applyEdit: (edit: HostEdit, revision: number, reveal = false) => apply("external_edit", { ...edit, revision, text: edit.insert }, reveal),
    undo: () => apply("undo"),
    setText,
    repaint: paint,
    repaintText() { glyphLayer = null; return paint(); },
    refreshStyledFont,
    /** Shows or hides the marks of the invisible characters (docs/adr/0236 I8). */
    setInvisibles(on: boolean) {
      invisibles = on;
      return paint();
    },
    /** Takes the sheet's kinsoku and hanging (docs/adr/0229). */
    setComposition: compositionSetting.set,
    /** Replaces the inlay hints drawn, for the text shown now (docs/adr/0277). */
    setInlayHints(next: readonly InlayHint[]) {
      if (!hints.length && !next.length) return;
      hints = [...next];
      sendGaps();
      paint();
    },
    setTypography(next: Typography) {
      if (state.composing) return;
      const nextFont = next.fontSize + "px " + next.family;
      typography = next;
      options.font_size = next.fontSize;
      options.line_step = next.lineStep;
      options.inline_limit = inlineLimit(state.vertical);
      if (font !== nextFont) {
        font = nextFont;
        measuredGlyphs.clear();
        core.request<State>("clear_metrics");
        updateMetrics();
      }
      styledAdvances = {};
      state = { ...state, ...core.request<StateReply>("options", { options }) };
      // the hints' widths follow the font
      hintKey = "";
      sendGaps();
      glyphLayer = null;
      paint();
    },
    destroy() {
      lifetime.abort();
      resize.disconnect();
      appearance.disconnect();
    },
  };
}
