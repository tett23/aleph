// The wrapper of the prototype engine (docs/adr/0194-evaluate-a-rust-wasm-editor-engine.md):
// it draws the frames of engine-prototype.wasm on a canvas and feeds it the
// input of the writer. It uses the standard browser APIs only and reads no
// module of Aleph (ADR 0194 I5); what is Aleph's (LSP, Git, settings, keys,
// menus) comes in through the ports below. The names of the parts are in
// README.md.
import type { Caret, Direction, EngineClient, EngineState, Frame, FrameLine, Language } from "./engine.ts";

export type Font = { family: string; size: number; lineHeight: number };

/** A diagnostic of the LSP, by character offsets. */
export type Diagnostic = { from: number; to: number; severity: "error" | "warning" | "information" | "hint"; message: string };

/** A semantic token of the LSP, by character offsets; `class` is a highlight class. */
export type SemanticToken = { from: number; to: number; class: string };

export type Completion = { label: string; detail?: string; insert?: string };

/** A gutter mark in the shape of the gutter part of ADR 0195. */
export type GutterMark = {
  line: number;
  column: "before" | "after";
  shape: "bar" | "triangle" | "circle";
  color: string;
  key: string;
};

export type GutterEvent = { kind: "enter" | "leave" | "press" | "context"; key: string; line: number; rect: DOMRect };

export type Edit = { from: number; to: number; text: string };

export type EditorOptions = {
  parent: HTMLElement;
  engine: EngineClient;
  text: string;
  language: Language;
  vertical: boolean;
  font: Font;
  /** Colors by highlight class (the captures of highlights.scm). */
  theme: Record<string, string>;
  onEdit?: (edit: Edit) => void;
  /** Asked for completions at an offset (Ctrl+Space). */
  onCompletionRequest?: (offset: number) => void;
  onGutterEvent?: (event: GutterEvent) => void;
};

export type PrototypeEditor = {
  setDiagnostics(diagnostics: Diagnostic[]): void;
  setSemanticTokens(tokens: SemanticToken[]): void;
  showCompletions(items: Completion[]): void;
  hideCompletions(): void;
  showHover(offset: number, text: string): void;
  hideHover(): void;
  setGutterMarks(marks: GutterMark[]): void;
  text(): string;
  focus(): void;
  destroy(): void;
};

const GUTTER = 48;
const PADDING = 12;
const MARK = 8;

const style = (element: HTMLElement, values: Partial<CSSStyleDeclaration>) => Object.assign(element.style, values);

/** The advances of the characters of a text, measured with the font. */
const measureAdvances = (context: CanvasRenderingContext2D, text: string, font: Font, vertical: boolean) => {
  const advances: Record<string, number> = {};
  if (vertical) return advances;
  context.font = `${font.size}px ${font.family}`;
  for (const c of new Set(text)) {
    if (c !== "\n") advances[c] = context.measureText(c).width;
  }
  for (let code = 0x20; code < 0x7f; code += 1) {
    const c = String.fromCharCode(code);
    advances[c] ??= context.measureText(c).width;
  }
  return advances;
};

export const createPrototypeEditor = (options: EditorOptions): PrototypeEditor => {
  const { engine, font, vertical, theme } = options;
  const pitch = font.size * font.lineHeight;

  // the editor: the text area (a canvas over a scroller), the composition
  // field, the completion list and the hover window
  const root = document.createElement("div");
  root.className = "pe-editor";
  style(root, { position: "relative", width: "100%", height: "100%", overflow: "hidden" });
  const scroller = document.createElement("div");
  scroller.className = "pe-scroller";
  style(scroller, { position: "absolute", inset: "0", overflow: "auto", writingMode: vertical ? "vertical-rl" : "horizontal-tb" });
  const spacer = document.createElement("div");
  style(spacer, { inlineSize: "1px", blockSize: "0px" });
  scroller.append(spacer);
  const canvas = document.createElement("canvas");
  canvas.className = "pe-text-area";
  style(canvas, { position: "absolute", left: "0", top: "0", pointerEvents: "none" });
  const field = document.createElement("textarea");
  field.className = "pe-composition-field";
  field.setAttribute("autocapitalize", "off");
  field.setAttribute("autocomplete", "off");
  field.spellcheck = false;
  style(field, {
    position: "absolute", padding: "0", margin: "0", border: "0", outline: "none", resize: "none", overflow: "hidden",
    background: "transparent", color: "transparent", font: `${font.size}px ${font.family}`, lineHeight: `${pitch}px`,
    writingMode: vertical ? "vertical-rl" : "horizontal-tb", width: "1em", height: "1em", whiteSpace: "pre", zIndex: "2",
  });
  const list = document.createElement("ul");
  list.className = "pe-completion-list";
  style(list, { position: "absolute", display: "none", margin: "0", padding: "2px 0", listStyle: "none", zIndex: "3", background: "Canvas", border: "1px solid GrayText", maxHeight: "12em", overflowY: "auto", font: "13px sans-serif" });
  const hover = document.createElement("div");
  hover.className = "pe-hover-window";
  style(hover, { position: "absolute", display: "none", zIndex: "3", background: "Canvas", border: "1px solid GrayText", padding: "4px 8px", maxWidth: "24em", font: "13px sans-serif", whiteSpace: "pre-wrap" });
  root.append(scroller, canvas, field, list, hover);
  options.parent.append(root);
  const context = canvas.getContext("2d")!;

  let frame: Frame = { total: 0, scroll: 0, first: 0, last: 0, lines: [] };
  let caret: Caret = { line: 0, row: 0, block: 0, inline: 0 };
  let selection: [number, number] = [0, 0];
  let diagnostics: Diagnostic[] = [];
  let tokens: SemanticToken[] = [];
  let marks: GutterMark[] = [];
  let completions: Completion[] = [];
  let chosen = 0;
  let composing = false;
  let settingScroll = false;
  const advances = measureAdvances(context, options.text, font, vertical);
  const advance = (c: string) => advances[c] ?? font.size;

  const size = () => ({ width: scroller.clientWidth, height: scroller.clientHeight });
  const viewport = () => {
    const { width, height } = size();
    return vertical
      ? { block: width, inline: Math.max(font.size, height - GUTTER - 2 * PADDING) }
      : { block: height, inline: Math.max(font.size, width - GUTTER - 2 * PADDING) };
  };
  const scrollPosition = () => (vertical ? Math.abs(scroller.scrollLeft) : scroller.scrollTop);

  // screen coordinates of a block position (from the start of the text) and
  // an inline position (from the start of a row)
  const point = (block: number, inline: number) => {
    const local = block - frame.scroll;
    const { width } = size();
    return vertical
      ? { x: width - local - pitch, y: GUTTER + PADDING + inline }
      : { x: GUTTER + PADDING + inline, y: local };
  };

  const apply = (state: EngineState) => {
    if (state.caret) caret = state.caret;
    if (state.selection) selection = state.selection;
    if (state.frame) {
      frame = state.frame;
      spacer.style.blockSize = `${frame.total}px`;
      if (Math.abs(scrollPosition() - frame.scroll) > 0.5) {
        settingScroll = true;
        if (vertical) scroller.scrollLeft = -frame.scroll;
        else scroller.scrollTop = frame.scroll;
      }
    }
    draw();
  };
  const request = (body: Parameters<EngineClient["request"]>[0]) => apply(engine.request(body));

  const classAt = (line: FrameLine, column: number) => {
    const offset = line.offset + column;
    const token = tokens.find((t) => t.from <= offset && offset < t.to);
    if (token) return token.class;
    let found: string | undefined;
    for (const span of line.spans) if (span.start <= column && column < span.end) found = span.class;
    return found;
  };

  const rowRect = (line: FrameLine, rowIndex: number, from: number, to: number) => {
    const row = line.rows[rowIndex];
    const chars = [...line.text];
    let start = 0;
    for (let i = row.start; i < from; i += 1) start += advance(chars[i]);
    let length = 0;
    for (let i = from; i < to; i += 1) length += advance(chars[i]);
    const at = point(line.start + rowIndex * pitch, start);
    return vertical ? { x: at.x, y: at.y, w: pitch, h: length } : { x: at.x, y: at.y, w: length, h: pitch };
  };

  const ranges = (from: number, to: number, paint: (x: number, y: number, w: number, h: number) => void) => {
    for (const line of frame.lines) {
      line.rows.forEach((row, index) => {
        const start = Math.max(from - line.offset, row.start);
        const end = Math.min(to - line.offset, row.end);
        if (start < end || (from === to && start === end && from - line.offset === row.start && from === to)) {
          const rect = rowRect(line, index, start, Math.max(start, end));
          paint(rect.x, rect.y, rect.w, rect.h);
        }
      });
    }
  };

  const draw = () => {
    const { width, height } = size();
    const ratio = globalThis.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      style(canvas, { width: `${width}px`, height: `${height}px` });
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = theme.background ?? "Canvas";
    context.fillRect(0, 0, width, height);
    // the selection
    const [from, to] = selection[0] <= selection[1] ? selection : [selection[1], selection[0]];
    if (from < to) {
      context.fillStyle = theme.selection ?? "rgba(80, 140, 255, 0.3)";
      ranges(from, to, (x, y, w, h) => context.fillRect(x, y, w, h));
    }
    // the text
    context.font = `${font.size}px ${font.family}`;
    context.textBaseline = "middle";
    context.textAlign = vertical ? "center" : "left";
    for (const line of frame.lines) {
      const chars = [...line.text];
      line.rows.forEach((row, index) => {
        let inline = 0;
        for (let i = row.start; i < row.end; i += 1) {
          const at = point(line.start + index * pitch, inline);
          context.fillStyle = theme[classAt(line, i) ?? "text"] ?? theme.text ?? "CanvasText";
          if (vertical) context.fillText(chars[i], at.x + pitch / 2, at.y + font.size / 2);
          else context.fillText(chars[i], at.x, at.y + pitch / 2);
          inline += advance(chars[i]);
        }
      });
    }
    // the diagnostic marks: a wavy line under the range, a circle in the gutter
    for (const diagnostic of diagnostics) {
      context.strokeStyle = theme[`diagnostic.${diagnostic.severity}`] ?? "red";
      ranges(diagnostic.from, Math.max(diagnostic.to, diagnostic.from + 1), (x, y, w, h) => {
        context.beginPath();
        if (vertical) {
          context.moveTo(x, y);
          context.lineTo(x, y + h);
        } else {
          context.moveTo(x, y + h - 1);
          context.lineTo(x + w, y + h - 1);
        }
        context.stroke();
      });
    }
    drawGutter();
    // the caret
    if (!composing) {
      const at = point(caret.block, caret.inline);
      context.fillStyle = theme.caret ?? "CanvasText";
      if (vertical) context.fillRect(at.x, at.y, pitch, 2);
      else context.fillRect(at.x, at.y, 2, pitch);
    }
    placeField();
  };

  const markRect = (mark: GutterMark, line: FrameLine) => {
    const at = point(line.start, 0);
    const offset = mark.column === "before" ? 2 : GUTTER - MARK - 2;
    return vertical ? { x: at.x + (pitch - MARK) / 2, y: offset, w: MARK, h: MARK } : { x: offset, y: at.y + (pitch - MARK) / 2, w: MARK, h: MARK };
  };

  // the line-number gutter, with the gutter marks and the diagnostic marks
  const drawGutter = () => {
    const { width } = size();
    context.fillStyle = theme.gutter ?? "Canvas";
    if (vertical) context.fillRect(0, 0, width, GUTTER);
    else context.fillRect(0, 0, GUTTER, size().height);
    context.fillStyle = theme.lineNumber ?? "GrayText";
    context.font = `${Math.round(font.size * 0.7)}px sans-serif`;
    context.textAlign = "center";
    for (const line of frame.lines) {
      const at = point(line.start, 0);
      if (vertical) context.fillText(String(line.index + 1), at.x + pitch / 2, GUTTER / 2);
      else context.fillText(String(line.index + 1), GUTTER / 2, at.y + pitch / 2);
      for (const mark of marks.filter((m) => m.line === line.index)) {
        const r = markRect(mark, line);
        context.fillStyle = mark.color;
        context.beginPath();
        if (mark.shape === "bar") context.rect(r.x + (vertical ? 0 : MARK / 3), r.y + (vertical ? MARK / 3 : 0), vertical ? r.w : MARK / 3, vertical ? MARK / 3 : r.h);
        else if (mark.shape === "circle") context.arc(r.x + MARK / 2, r.y + MARK / 2, MARK / 2, 0, Math.PI * 2);
        else {
          context.moveTo(r.x, r.y);
          context.lineTo(r.x + r.w, r.y + r.h / 2);
          context.lineTo(r.x, r.y + r.h);
        }
        context.fill();
        context.fillStyle = theme.lineNumber ?? "GrayText";
      }
      const lineEnd = line.offset + [...line.text].length;
      if (diagnostics.some((d) => d.from <= lineEnd && d.to >= line.offset)) {
        const r = markRect({ line: line.index, column: "after", shape: "circle", color: "", key: "" }, line);
        context.fillStyle = theme["diagnostic.error"] ?? "red";
        context.beginPath();
        context.arc(r.x + MARK / 2, r.y + MARK / 2, MARK / 3, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = theme.lineNumber ?? "GrayText";
      }
    }
  };

  const caretPoint = () => point(caret.block, caret.inline);

  const placeField = () => {
    const at = caretPoint();
    style(field, { left: `${at.x}px`, top: `${at.y}px`, color: composing ? (theme.text ?? "CanvasText") : "transparent", background: composing ? (theme.background ?? "Canvas") : "transparent", width: composing ? "auto" : "1em", height: composing ? "auto" : "1em" });
  };

  const placeBeside = (element: HTMLElement, block: number, inline: number) => {
    const at = point(block, inline);
    style(element, vertical ? { left: `${Math.max(0, at.x - 200)}px`, top: `${at.y}px` } : { left: `${at.x}px`, top: `${at.y + pitch}px` });
  };

  const edit = (from: number, to: number, text: string) => {
    request({ op: "replace", from, to, text });
    options.onEdit?.({ from, to, text });
  };

  const insert = (text: string) => {
    const [anchor, head] = selection;
    edit(Math.min(anchor, head), Math.max(anchor, head), text);
  };

  const remove = (forward: boolean) => {
    const [anchor, head] = selection;
    if (anchor !== head) edit(Math.min(anchor, head), Math.max(anchor, head), "");
    else if (forward) edit(head, head + 1, "");
    else if (head > 0) edit(head - 1, head, "");
  };

  const keys: Record<string, Direction> = vertical
    ? { ArrowUp: "backward", ArrowDown: "forward", ArrowLeft: "next", ArrowRight: "previous" }
    : { ArrowLeft: "backward", ArrowRight: "forward", ArrowUp: "previous", ArrowDown: "next" };

  const renderCompletions = () => {
    list.replaceChildren(...completions.map((item, index) => {
      const entry = document.createElement("li");
      entry.textContent = item.detail ? `${item.label}  ${item.detail}` : item.label;
      style(entry, { padding: "1px 8px", background: index === chosen ? "Highlight" : "transparent", color: index === chosen ? "HighlightText" : "CanvasText" });
      entry.addEventListener("mousedown", (event) => {
        event.preventDefault();
        pick(index);
      });
      return entry;
    }));
  };

  const pick = (index: number) => {
    const item = completions[index];
    hideCompletions();
    if (item) insert(item.insert ?? item.label);
  };

  const hideCompletions = () => {
    completions = [];
    list.style.display = "none";
  };

  field.addEventListener("keydown", (event) => {
    if (event.isComposing || composing) return;
    if (completions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        chosen = (chosen + (event.key === "ArrowDown" ? 1 : completions.length - 1)) % completions.length;
        renderCompletions();
        event.preventDefault();
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        pick(chosen);
        event.preventDefault();
        return;
      }
      if (event.key === "Escape") {
        hideCompletions();
        event.preventDefault();
        return;
      }
    }
    if (event.key === " " && event.ctrlKey) {
      options.onCompletionRequest?.(selection[1]);
      event.preventDefault();
    } else if (event.key === "Backspace" || event.key === "Delete") {
      remove(event.key === "Delete");
      event.preventDefault();
    } else if (keys[event.key]) {
      request({ op: "move", direction: keys[event.key], extend: event.shiftKey });
      event.preventDefault();
    } else if (event.key === "PageDown" || event.key === "PageUp") {
      request({ op: "page", forward: event.key === "PageDown" });
      event.preventDefault();
    }
  });
  field.addEventListener("compositionstart", () => {
    composing = true;
    draw();
  });
  field.addEventListener("compositionend", (event) => {
    composing = false;
    field.value = "";
    if (event.data) insert(event.data);
    else draw();
  });
  field.addEventListener("input", () => {
    if (composing) return;
    const text = field.value;
    field.value = "";
    if (text) insert(text);
  });

  scroller.addEventListener("scroll", () => {
    if (settingScroll) {
      settingScroll = false;
      return;
    }
    request({ op: "scroll", to: scrollPosition() });
  });

  const positionAt = (event: MouseEvent) => {
    const bounds = scroller.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    return vertical
      ? { block: frame.scroll + (size().width - x), inline: y - GUTTER - PADDING, x, y }
      : { block: frame.scroll + y, inline: x - GUTTER - PADDING, x, y };
  };

  scroller.addEventListener("mousedown", (event) => {
    const at = positionAt(event);
    const inGutter = vertical ? at.y < GUTTER : at.x < GUTTER;
    if (inGutter) {
      const mark = gutterMarkAt(at.x, at.y);
      if (mark) options.onGutterEvent?.({ kind: event.button === 2 ? "context" : "press", ...mark });
      return;
    }
    const offset = engine.request({ op: "hit", block: at.block, inline: at.inline }).offset ?? 0;
    request({ op: "select", anchor: event.shiftKey ? selection[0] : offset, head: offset });
    event.preventDefault();
    field.focus();
  });

  let hovered: string | undefined;
  const gutterMarkAt = (x: number, y: number) => {
    for (const line of frame.lines) {
      for (const mark of marks.filter((m) => m.line === line.index)) {
        const r = markRect(mark, line);
        if (x >= r.x - 2 && x <= r.x + r.w + 2 && y >= r.y - 2 && y <= r.y + r.h + 2) {
          const bounds = scroller.getBoundingClientRect();
          return { key: mark.key, line: line.index, rect: new DOMRect(bounds.left + r.x, bounds.top + r.y, r.w, r.h) };
        }
      }
    }
    return undefined;
  };
  scroller.addEventListener("mousemove", (event) => {
    const at = positionAt(event);
    const mark = gutterMarkAt(at.x, at.y);
    if (mark?.key !== hovered) {
      if (hovered !== undefined) options.onGutterEvent?.({ kind: "leave", key: hovered, line: -1, rect: new DOMRect() });
      if (mark) options.onGutterEvent?.({ kind: "enter", ...mark });
      hovered = mark?.key;
    }
    const offset = engine.request({ op: "hit", block: at.block, inline: at.inline }).offset ?? 0;
    const diagnostic = diagnostics.find((d) => d.from <= offset && offset < Math.max(d.to, d.from + 1));
    if (diagnostic) api.showHover(diagnostic.from, diagnostic.message);
    else if (hover.dataset.diagnostic) api.hideHover();
  });

  const resize = new ResizeObserver(() => request({ op: "viewport", viewport: viewport() }));

  const metrics = { advances, default_advance: font.size, line_pitch: pitch };
  apply(engine.request({ op: "open", text: options.text, language: options.language, metrics, viewport: viewport() }));
  resize.observe(scroller);

  const offsetPoint = (offset: number) => {
    const line = frame.lines.find((l) => l.offset <= offset && offset <= l.offset + [...l.text].length);
    if (!line) return undefined;
    const column = offset - line.offset;
    const index = line.rows.reduce((found, row, i) => (row.start <= column ? i : found), 0);
    const chars = [...line.text];
    let inline = 0;
    for (let i = line.rows[index].start; i < column; i += 1) inline += advance(chars[i]);
    return { block: line.start + index * pitch, inline };
  };

  const api: PrototypeEditor = {
    setDiagnostics(next) {
      diagnostics = next;
      draw();
    },
    setSemanticTokens(next) {
      tokens = next;
      draw();
    },
    showCompletions(items) {
      completions = items;
      chosen = 0;
      if (items.length === 0) return hideCompletions();
      renderCompletions();
      list.style.display = "block";
      placeBeside(list, caret.block, caret.inline);
    },
    hideCompletions,
    showHover(offset, text) {
      const at = offsetPoint(offset);
      if (!at) return;
      hover.textContent = text;
      hover.dataset.diagnostic = "1";
      hover.style.display = "block";
      placeBeside(hover, at.block, at.inline);
    },
    hideHover() {
      hover.style.display = "none";
      delete hover.dataset.diagnostic;
    },
    setGutterMarks(next) {
      marks = next;
      draw();
    },
    text: () => engine.request({ op: "text" }).text ?? "",
    focus: () => field.focus(),
    destroy() {
      resize.disconnect();
      root.remove();
    },
  };
  return api;
};
