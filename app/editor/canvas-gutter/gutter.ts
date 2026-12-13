// The gutter of a Canvas editor (docs/adr/0195): marks, line numbers and their
// hit regions, drawn into the same Canvas as the text. This module knows
// nothing of Git, Golem or LSP and imports nothing; the host turns its own
// data into gutter marks and listens for the notifications.

export type GutterColumn = "before" | "after";
export type GutterShape = "bar" | "triangle" | "dot";
/** A mark on a line. `column` is before or after the line number; `key` is the host's. */
export type GutterMark = { line: number; column: GutterColumn; shape: GutterShape; color: string; key: string };
/**
 * A visual line that carries the gutter. `x`, `y` are the start of the line in
 * canvas coordinates: in horizontal writing the left edge of the text and the
 * middle of the line box, in vertical writing the top edge and the middle of
 * the column. `step` is the line step.
 */
export type GutterRow = { line: number; x: number; y: number; step: number; label?: string };
export type Rect = { left: number; top: number; right: number; bottom: number };
export type PlacedMark = { mark: GutterMark; row: GutterRow; visual: Rect; hit: Rect };
export type GutterLayout = { vertical: boolean; rows: readonly GutterRow[]; marks: readonly PlacedMark[] };

/** Sizes in CSS px, the same as the DOM gutter of the ordinary editor. */
export const GUTTER = {
  size: 64,
  before: 9,
  after: 14,
  inset: 6,
  bar: 3,
  triangle: { inline: 5, block: 8 },
  dot: 9,
  reach: 6,
  number: { font: 11, end: 12, verticalFont: 10.5, verticalEnd: 4 },
} as const;

type Span = { from: number; to: number };
// Inline: from the start of the gutter toward the text. Block: from the start of the row.
type Box = { inline: Span; block: Span };

const slotOf = (column: GutterColumn): Span => column === "before"
  ? { from: 0, to: GUTTER.before }
  : { from: GUTTER.size - GUTTER.after, to: GUTTER.size };

const shapeBox = (mark: GutterMark, step: number): Box => {
  const slot = slotOf(mark.column);
  if (mark.shape === "bar") return { inline: { from: slot.from, to: slot.from + GUTTER.bar }, block: { from: GUTTER.inset, to: step - GUTTER.inset } };
  if (mark.shape === "triangle") {
    const half = GUTTER.triangle.block / 2;
    return { inline: { from: slot.from, to: slot.from + GUTTER.triangle.inline }, block: { from: GUTTER.inset - half, to: GUTTER.inset + half } };
  }
  const middle = (slot.from + slot.to) / 2;
  return {
    inline: { from: middle - GUTTER.dot / 2, to: middle + GUTTER.dot / 2 },
    block: { from: step / 2 - GUTTER.dot / 2, to: step / 2 + GUTTER.dot / 2 },
  };
};

// The hit region widens the mark along the line, stops at the edge on the text's
// side, and spans the whole step of the row across it.
const hitBox = (box: Box, step: number): Box => ({
  inline: { from: box.inline.from - GUTTER.reach, to: Math.min(GUTTER.size, box.inline.to + GUTTER.reach) },
  block: { from: 0, to: step },
});

const toRect = (row: GutterRow, box: Box, vertical: boolean): Rect => vertical
  // vertical-rl: the inline axis runs down, the block axis runs from the right.
  ? { left: row.x + row.step / 2 - box.block.to, right: row.x + row.step / 2 - box.block.from,
      top: row.y - GUTTER.size + box.inline.from, bottom: row.y - GUTTER.size + box.inline.to }
  : { left: row.x - GUTTER.size + box.inline.from, right: row.x - GUTTER.size + box.inline.to,
      top: row.y - row.step / 2 + box.block.from, bottom: row.y - row.step / 2 + box.block.to };

export const layoutGutter = (rows: readonly GutterRow[], marks: readonly GutterMark[], vertical: boolean): GutterLayout => {
  const byLine = new Map(rows.map(row => [row.line, row]));
  const placed = marks.flatMap(mark => {
    const row = byLine.get(mark.line);
    if (!row) return [];
    const box = shapeBox(mark, row.step);
    return [{ mark, row, visual: toRect(row, box, vertical), hit: toRect(row, hitBox(box, row.step), vertical) }];
  });
  return { vertical, rows, marks: placed };
};

/**
 * Whether a point lies in a hit region. Along the line the region is closed
 * except at the gutter's edge on the text's side; across it the region holds
 * the start of the row and not the start of the next row.
 */
export const inHit = (placed: PlacedMark, x: number, y: number, vertical: boolean) => {
  const { hit } = placed;
  const end = placed.row[vertical ? "y" : "x"];
  return vertical
    ? y >= hit.top && (hit.bottom >= end ? y < hit.bottom : y <= hit.bottom) && x > hit.left && x <= hit.right
    : x >= hit.left && (hit.right >= end ? x < hit.right : x <= hit.right) && y >= hit.top && y < hit.bottom;
};

export const hitTest = (layout: GutterLayout, x: number, y: number) =>
  layout.marks.find(placed => inHit(placed, x, y, layout.vertical)) ?? null;

const numberRect = (row: GutterRow, vertical: boolean) => toRect(row, {
  inline: { from: GUTTER.before, to: GUTTER.size - GUTTER.after },
  block: { from: 0, to: row.step },
}, vertical);

/** A line number accepts hits only where no mark already owns the point. */
export const lineNumberAt = (layout: GutterLayout, x: number, y: number) => {
  if (hitTest(layout, x, y)) return null;
  return layout.rows.find(row => {
    const { left, top, right, bottom } = numberRect(row, layout.vertical);
    return layout.vertical
      ? x > left && x <= right && y >= top && y < bottom
      : x >= left && x < right && y >= top && y < bottom;
  }) ?? null;
};

type Context = Pick<CanvasRenderingContext2D, "save" | "restore" | "beginPath" | "closePath" | "moveTo" | "lineTo" | "arc" | "fill" | "fillRect" | "fillText"> & {
  fillStyle: unknown; font: string; textAlign: CanvasTextAlign; textBaseline: CanvasTextBaseline;
};

export const drawGutter = (ctx: Context, layout: GutterLayout, style: { numberColor: string; numberFamily: string }) => {
  const { vertical } = layout;
  ctx.save();
  ctx.fillStyle = style.numberColor;
  ctx.textBaseline = "middle";
  for (const row of layout.rows) {
    const label = row.label ?? String(row.line);
    if (vertical) {
      // text-combine-upright: the number stands in one em across the column.
      const size = GUTTER.number.verticalFont;
      ctx.font = `${size}px ${style.numberFamily}`;
      ctx.textAlign = "center";
      ctx.fillText(label, row.x, row.y - GUTTER.after - GUTTER.number.verticalEnd - size / 2, size);
    } else {
      ctx.font = `${GUTTER.number.font}px ${style.numberFamily}`;
      ctx.textAlign = "right";
      ctx.fillText(label, row.x - GUTTER.after - GUTTER.number.end, row.y);
    }
  }
  for (const { mark, visual } of layout.marks) {
    ctx.fillStyle = mark.color;
    const { left, top, right, bottom } = visual;
    if (mark.shape === "bar") ctx.fillRect(left, top, right - left, bottom - top);
    else {
      ctx.beginPath();
      if (mark.shape === "dot") ctx.arc((left + right) / 2, (top + bottom) / 2, GUTTER.dot / 2, 0, Math.PI * 2);
      else if (vertical) {
        ctx.moveTo(left, top);
        ctx.lineTo(right, top);
        ctx.lineTo((left + right) / 2, bottom);
      } else {
        ctx.moveTo(left, top);
        ctx.lineTo(left, bottom);
        ctx.lineTo(right, (top + bottom) / 2);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
};

export type GutterNotice = { key: string; line: number; rect: DOMRect; event: MouseEvent };
export type GutterHandlers = {
  enter?(notice: GutterNotice): void;
  leave?(notice: GutterNotice): void;
  press?(notice: GutterNotice): void;
  menu?(notice: GutterNotice): void;
  numbers?(): boolean;
  pressNumber?(line: number): void;
};

/**
 * Listens on `target` (an ancestor of the canvas) before the canvas does.
 * Events on a hit region go to the handlers and stop there, so the text keeps
 * its selection.
 */
export const attachGutter = (target: HTMLElement, canvas: HTMLElement, handlers: GutterHandlers) => {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let layout: GutterLayout = { vertical: false, rows: [], marks: [] };
  let hovered: PlacedMark | null = null;
  let pressed: string | null = null;
  let pressedNumber: number | null = null;

  const screen = (rect: Rect) => {
    const origin = canvas.getBoundingClientRect();
    return new DOMRect(origin.left + rect.left, origin.top + rect.top, rect.right - rect.left, rect.bottom - rect.top);
  };
  const notice = (placed: PlacedMark, event: MouseEvent): GutterNotice =>
    ({ key: placed.mark.key, line: placed.mark.line, rect: screen(placed.visual), event });
  const point = (event: MouseEvent) => {
    if (!(event.target instanceof Node) || !canvas.contains(event.target)) return null;
    const origin = canvas.getBoundingClientRect();
    return [event.clientX - origin.left, event.clientY - origin.top] as const;
  };
  const at = (event: MouseEvent) => {
    const xy = point(event);
    return xy ? hitTest(layout, ...xy) : null;
  };
  const numberAt = (event: MouseEvent) => {
    const xy = event.button === 0 && handlers.numbers?.() ? point(event) : null;
    return xy ? lineNumberAt(layout, ...xy)?.line ?? null : null;
  };
  const leave = (event: MouseEvent) => {
    const last = hovered;
    hovered = null;
    if (last) handlers.leave?.(notice(last, event));
  };
  const track = (event: MouseEvent) => {
    const next = event.buttons ? null : at(event);
    if (next?.mark.key !== hovered?.mark.key) {
      leave(event);
      hovered = next;
      if (next) handlers.enter?.(notice(next, event));
    }
    return next;
  };

  target.addEventListener("pointermove", event => {
    if (track(event)) event.stopPropagation();
  }, { signal, capture: true });
  target.addEventListener("pointerleave", leave, { signal });
  target.addEventListener("pointerdown", event => {
    const placed = at(event);
    pressed = placed && event.button === 0 ? placed.mark.key : null;
    pressedNumber = placed ? null : numberAt(event);
    if (!placed && pressedNumber === null) return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal, capture: true });
  for (const type of ["mousedown", "mouseup", "dblclick"]) {
    target.addEventListener(type, event => {
      if (at(event as MouseEvent) || numberAt(event as MouseEvent) !== null) {
        event.preventDefault(); event.stopPropagation();
      }
    }, { signal, capture: true });
  }
  target.addEventListener("click", event => {
    const placed = at(event);
    const number = placed ? null : numberAt(event);
    if (placed || number !== null) {
      event.preventDefault();
      event.stopPropagation();
      if (placed && event.button === 0 && pressed === placed.mark.key) handlers.press?.(notice(placed, event));
      if (number !== null && pressedNumber === number) handlers.pressNumber?.(number);
    }
    pressed = null;
    pressedNumber = null;
  }, { signal, capture: true });
  target.addEventListener("contextmenu", event => {
    const placed = at(event);
    if (!placed) return;
    event.preventDefault();
    event.stopPropagation();
    handlers.menu?.(notice(placed, event));
  }, { signal, capture: true });

  return {
    /** Lays out and draws the gutter for this frame. */
    draw(ctx: Context, rows: readonly GutterRow[], marks: readonly GutterMark[], vertical: boolean, style: { numberColor: string; numberFamily: string }) {
      layout = layoutGutter(rows, marks, vertical);
      drawGutter(ctx, layout, style);
    },
    layout: () => layout,
    /** The visual and hit rectangles of a drawn mark, in screen coordinates. */
    find(key: string) {
      const placed = layout.marks.find(candidate => candidate.mark.key === key);
      return placed ? { line: placed.mark.line, visual: screen(placed.visual), hit: screen(placed.hit) } : null;
    },
    numberRect(line: number) {
      const row = layout.rows.find(candidate => candidate.line === line);
      return row ? screen(numberRect(row, layout.vertical)) : null;
    },
    /** The key of the mark whose hit region holds a point in screen coordinates. */
    keyAt(clientX: number, clientY: number) {
      const origin = canvas.getBoundingClientRect();
      return hitTest(layout, clientX - origin.left, clientY - origin.top)?.mark.key ?? null;
    },
    destroy() { lifecycle.abort(); },
  };
};
