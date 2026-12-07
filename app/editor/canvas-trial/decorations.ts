import type { Diagnostic } from "../../diag/parse.ts";
import type { LineMark } from "../../diff.ts";
import type { Text } from "../../ed/text.ts";
import type { GutterMark, GutterRow } from "../canvas-gutter/gutter.ts";
import { gutterMarks } from "./gutter-marks.ts";
import type { Frame, Typography, View } from "./view.ts";

type Marks = ReadonlyMap<number, LineMark>;
type Lint = ReadonlyMap<number, readonly Diagnostic[]>;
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
) {
  const ctx = canvas.getContext("2d")!;
  const theme = getComputedStyle(layer);
  const cssVar = (name: string) => theme.getPropertyValue(name).trim();
  const rows: GutterRow[] = [];
  const placed: GutterMark[] = [];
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
    // Wrapped lines carry the gutter on their first visual line only.
    if (offset !== logical.from) continue;
    rows.push({ line: logical.number, x, y, step: typography.lineStep });
    placed.push(...gutterMarks(logical.number, marks.get(logical.number - 1), diags, cssVar));
  }
  gutter.draw(ctx, rows, placed, frame.vertical, { numberColor: cssVar("--faint"), numberFamily: cssVar("--ui") });
}
