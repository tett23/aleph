import type { LineMark } from "../../diff.ts";
import type { Text } from "../../ed/text.ts";
import type { GutterMark, GutterRow } from "../canvas-gutter/gutter.ts";
import type { LineDiagnostic } from "./check-diagnostics.ts";
import { gutterOf, type VisualStart } from "./gutter-marks.ts";
import type { Frame, Typography, View } from "./view.ts";
import { layerSegments } from "./plugins.ts";
import { breakLabel, breakPlaces, type BreakMark } from "./break-marks.ts";

type Marks = ReadonlyMap<number, LineMark>;
type Lint = ReadonlyMap<number, readonly LineDiagnostic[]>;
type Gutter = {
  draw(ctx: CanvasRenderingContext2D, rows: readonly GutterRow[], marks: readonly GutterMark[], vertical: boolean,
    style: { numberColor: string; numberFamily: string }): void;
};

// Golem reports Unicode character columns and Canvas uses UTF-16 offsets.
function utf16Column(line: string, column: number) {
  let offset = 0;
  for (const character of line) {
    if (column-- <= 0) break;
    offset += character.length;
  }
  return offset;
}

// The gutter is drawn into the canvas (docs/adr/0195); `layer` only lends its theme.
export function drawDecorations(
  layer: HTMLElement,
  canvas: HTMLCanvasElement,
  frame: Frame,
  port: View,
  doc: Text,
  typography: Typography,
  marks: Marks,
  lint: Lint,
  gutter: Gutter,
  links: readonly { from: number; to: number }[] = [],
  breaks: readonly BreakMark[] = [],
  regexStyles: readonly { from: number; to: number; cls?: string }[] = [],
) {
  const ctx = canvas.getContext("2d")!;
  const theme = getComputedStyle(layer);
  const cssVar = (name: string) => theme.getPropertyValue(name).trim();
  const starts: VisualStart[] = [];
  const isVisible = (line: Frame["lines"][number]) => frame.vertical
    ? line.x >= port.x && line.x <= port.x + port.width
    : line.y >= port.y && line.y <= port.y + port.height;

  for (const visual of frame.lines) {
    const offset = visual.stops[0]?.offset;
    if (offset === undefined || !isVisible(visual)) continue;
    const logical = doc.lineAt(offset);
    const x = visual.x - port.x;
    const y = visual.y - port.y;
    const diags = lint.get(logical.number) ?? [];
    if (diags.length) {
      for (const diag of diags) {
        const col = Math.max(0, (diag.span?.column ?? 1) - 1);
        const from = logical.from + utf16Column(logical.text, col);
        const start = visual.stops.findIndex(stop => stop.offset >= from);
        if (start < 0 || from < offset || start === visual.stops.length - 1) continue;
        const a = visual.stops[start];
        const b = visual.stops[start + 1];
        const axis = frame.vertical ? "y" : "x";
        const color = theme.getPropertyValue(diag.severity === "error" ? "--del" : diag.severity === "warning" ? "--mod" : "--faint");
        const band = typography.fontSize / 2 + 2;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let d = 0; d <= b[axis] - a[axis]; d++) {
          const wave = Math.sin(d * 1.2) * 1.3;
          ctx.lineTo(frame.vertical ? x - band + wave : a.x - port.x + d,
            frame.vertical ? a.y - port.y + d : y + band + wave);
        }
        ctx.stroke();
      }
    }
    starts.push({ offset, x, y });
    // the layer "link": a dotted line under the characters, right of them in vertical writing (docs/adr/0236)
    for (const link of links) {
      const segment = layerSegments(visual.stops, link.from, link.to);
      if (!segment) continue;
      const band = typography.fontSize / 2 + 1;
      ctx.save();
      ctx.strokeStyle = cssVar("--accent") || cssVar("--text");
      ctx.lineWidth = 1;
      ctx.setLineDash([1, 2]);
      ctx.beginPath();
      if (frame.vertical) {
        ctx.moveTo(x + band + .5, segment.from.y - port.y);
        ctx.lineTo(x + band + .5, segment.to.y - port.y);
      } else {
        ctx.moveTo(segment.from.x - port.x, y + band + .5);
        ctx.lineTo(segment.to.x - port.x, y + band + .5);
      }
      ctx.stroke();
      ctx.restore();
    }
    // the layer "regex-style" (docs/adr/0244): solid for boxed, dashed for excluded, muted for styled-only
    for (const rs of regexStyles) {
      const segment = layerSegments(visual.stops, rs.from, rs.to);
      if (!segment) continue;
      const band = typography.fontSize / 2 + 2;
      ctx.save();
      ctx.strokeStyle = rs.cls === "boxed"
        ? (cssVar("--accent") || cssVar("--text"))
        : rs.cls === "excluded"
          ? (cssVar("--mod") || cssVar("--faint"))
          : (cssVar("--faint") || cssVar("--text"));
      ctx.lineWidth = rs.cls === "boxed" ? 1.5 : 1;
      ctx.setLineDash(rs.cls === "excluded" ? [3, 2] : []);
      ctx.beginPath();
      if (frame.vertical) {
        ctx.moveTo(x + band + .5, segment.from.y - port.y);
        ctx.lineTo(x + band + .5, segment.to.y - port.y);
      } else {
        ctx.moveTo(segment.from.x - port.x, y + band + .5);
        ctx.lineTo(segment.to.x - port.x, y + band + .5);
      }
      ctx.stroke();
      ctx.restore();
    }
  }
  // the page and column breaks (docs/adr/0242): a bar before the character across the line, and its label
  // outside the line's band; drawn over the text, so the text and its wrapping stay as they are (I4)
  const visible = frame.lines.filter(isVisible);
  for (const place of breakPlaces(breaks, visible)) {
    const half = typography.fontSize / 2 + 1;
    const x = place.x - port.x;
    const y = place.y - port.y;
    const lineX = place.line.x - port.x;
    const lineY = place.line.y - port.y;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = cssVar(place.mark.kind === "page" ? "--accent" : "--mod") || cssVar("--text");
    ctx.lineWidth = place.mark.kind === "page" ? 2 : 1;
    ctx.beginPath();
    if (frame.vertical) {
      ctx.moveTo(lineX - half, y);
      ctx.lineTo(lineX + half, y);
    } else {
      ctx.moveTo(x, lineY - half);
      ctx.lineTo(x, lineY + half);
    }
    ctx.stroke();
    ctx.font = `${Math.max(8, Math.round(typography.fontSize * 0.45))}px ${cssVar("--ui") || "sans-serif"}`;
    ctx.textBaseline = "bottom";
    if (frame.vertical) ctx.fillText(breakLabel(place.mark), lineX + half + 1, y);
    else ctx.fillText(breakLabel(place.mark), x + 1, lineY - half);
    ctx.restore();
  }
  // Wrapped lines carry the gutter on their first visual line only.
  const { rows, marks: placed } = gutterOf(starts, offset => doc.lineAt(offset), typography.lineStep, marks, lint, cssVar);
  gutter.draw(ctx, rows, placed, frame.vertical, { numberColor: cssVar("--faint"), numberFamily: cssVar("--ui") });
}
