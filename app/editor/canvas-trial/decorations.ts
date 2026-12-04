import type { Diagnostic } from "../../diag/parse.ts";
import type { LineMark } from "../../diff.ts";
import type { Text } from "../../ed/text.ts";
import type { Frame, Typography, View } from "./view.ts";

type Marks = ReadonlyMap<number, LineMark>;
type Lint = ReadonlyMap<number, readonly Diagnostic[]>;
const cached = new WeakMap<HTMLElement, string>();
const changeLabel: Record<LineMark, string> = { add: "追加", mod: "変更", del: "削除" };

// Golem reports Unicode character columns and Canvas uses UTF-16 offsets.
function utf16Column(line: string, column: number) {
  let offset = 0;
  for (const character of line) {
    if (column-- <= 0) break;
    offset += character.length;
  }
  return offset;
}

export function drawDecorations(
  layer: HTMLElement,
  canvas: HTMLCanvasElement,
  frame: Frame,
  port: View,
  doc: Text,
  typography: Typography,
  marks: Marks,
  lint: Lint,
  pages: ReadonlyMap<number, number>,
) {
  layer.classList.toggle("vertical", frame.vertical);
  const out = document.createDocumentFragment();
  const signature: unknown[] = [frame.vertical, port.width, port.height, typography.lineStep, typography.chars, typography.fontSize];
  const ctx = canvas.getContext("2d")!;
  const theme = getComputedStyle(layer);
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
    if (offset !== logical.from) continue;
    const page = pages.get(logical.number - 1);
    signature.push(logical.number, x, y, marks.get(logical.number - 1), visual.page ? page : null,
      diags.map(({ code, severity, message }) => [code, severity, message]));

    const row = document.createElement("div");
    row.className = "ed-gut canvas-gutter-row";
    row.dataset.line = String(logical.number);
    row.style.left = (frame.vertical ? x - typography.lineStep / 2 : x - 64) + "px";
    row.style.top = (frame.vertical ? y - 64 : y - typography.lineStep / 2) + "px";
    row.style.width = (frame.vertical ? typography.lineStep : 64) + "px";
    row.style.height = (frame.vertical ? 64 : typography.lineStep) + "px";
    const change = document.createElement("span");
    change.className = "chg-slot";
    const mark = marks.get(logical.number - 1);
    if (mark) {
      const button = document.createElement("button");
      button.className = "chg chg-" + mark;
      button.type = "button";
      button.title = "Git 差分 · " + changeLabel[mark];
      change.append(button);
    }
    const number = document.createElement("span");
    number.className = "ln";
    number.textContent = String(logical.number);
    const diagnostic = document.createElement("span");
    diagnostic.className = "dg-slot";
    if (diags.length) {
      const button = document.createElement("button");
      button.type = "button";
      const severity = diags.some(diag => diag.severity === "error") ? "error" :
        diags.some(diag => diag.severity === "warning") ? "warning" : "info";
      button.className = "dg dg-" + severity;
      button.setAttribute("aria-label", "診断の詳細");
      diagnostic.append(button);
    }
    row.append(change, number, diagnostic);
    out.append(row);

    if (page && visual.page) {
      const label = document.createElement("div");
      label.className = "page-break canvas-page-break";
      label.textContent = `改ページ（見積もり）　${page - 1} → ${page}`;
      label.style.left = (frame.vertical ? x + typography.lineStep / 2 : x) + "px";
      label.style.top = (frame.vertical ? y : y - typography.lineStep / 2 - 24) + "px";
      const available = frame.vertical ? port.height - y : port.width - x;
      label.style.inlineSize = Math.max(0, Math.min(available, typography.chars * typography.fontSize)) + "px";
      out.append(label);
    }
  }
  const key = JSON.stringify(signature);
  if (cached.get(layer) !== key) {
    cached.set(layer, key);
    layer.replaceChildren(out);
  }
}
