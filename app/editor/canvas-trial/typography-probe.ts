import { createTextRuns, type GlyphStyle } from "./text-runs.ts";
import { type mountCanvasEditor } from "./view.ts";

export function checkTypography(
  root: HTMLElement,
  view: ReturnType<typeof mountCanvasEditor>,
  glyphStyle: (offset: number, theme: CSSStyleDeclaration) => GlyphStyle,
  word: string,
) {
  const canvas = root.querySelector("canvas")!;
  const scroller = root.querySelector<HTMLElement>(".scroller")!;
  const context = document.createElement("canvas").getContext("2d")!;
  const measureRuns = createTextRuns(context);
  const font = '32px "Times New Roman", serif';
  const mockGlyphs = ["A", "V"].map((text, offset) => ({ offset, text, x: offset * 25, y: 30, sideways: false }));
  const runs = measureRuns([{ glyphs: mockGlyphs }], false,
    offset => ({ font, color: offset ? "#123456" : "#654321" }), font, "#000");
  const unkerned = context.measureText("A").width + context.measureText("V").width;
  const kerned = runs[0].advances[2];
  if (runs.length !== 1 || !(kerned < unkerned - .05)) throw new Error("AV kerning was lost at a color boundary");

  const frame = view.ready();
  const theme = getComputedStyle(root);
  const layoutRuns = measureRuns(frame.lines, frame.vertical, offset => glyphStyle(offset, theme),
    theme.font, theme.color);
  let maxDelta = 0;
  let checked = 0;
  for (const run of layoutRuns) {
    if (run.upright || run.glyphs.length < 2) continue;
    const axis = run.glyphs[0].sideways ? "y" : "x";
    for (let i = 1; i < run.glyphs.length; i++) {
      maxDelta = Math.max(maxDelta, Math.abs(run.glyphs[i][axis] - run.glyphs[0][axis] - run.advances[i]));
      checked++;
    }
  }
  if (!checked || maxDelta > .15) throw new Error("Text advance disagrees with Canvas positions: " + maxDelta);

  const text = view.text();
  const from = text.indexOf(word);
  const offset = from + 1;
  const row = frame.lines.find(line => line.stops.some(stop => stop.offset === offset));
  const point = row?.stops.find(stop => stop.offset === offset);
  if (!point) throw new Error("Clickable word was outside the viewport");
  const bounds = canvas.getBoundingClientRect();
  const original = view.selection();
  const prior = document.activeElement;
  const click = (detail: number) => canvas.dispatchEvent(new MouseEvent("click", {
    detail, bubbles: true, cancelable: true, button: 0,
    clientX: bounds.left + point.x - scroller.scrollLeft + (frame.vertical ? 0 : 1),
    clientY: bounds.top + point.y - scroller.scrollTop + (frame.vertical ? 1 : 0),
  }));
  const selected = () => {
    const { anchor, head } = view.selection();
    return view.text().slice(Math.min(anchor, head), Math.max(anchor, head));
  };
  try {
    click(2);
    if (selected() !== word) throw new Error("Double click selected " + JSON.stringify(selected()));
    click(3);
    const line = text.slice(text.lastIndexOf("\n", from) + 1, text.indexOf("\n", from));
    if (selected() !== line) throw new Error("Triple click selected " + JSON.stringify(selected()));
  } finally {
    view.select(original.anchor, original.head);
    if (prior instanceof HTMLElement) prior.focus({ preventScroll: true });
  }
  return { kerning: (unkerned - kerned).toFixed(2), checked: String(checked), maxDelta: maxDelta.toFixed(3), word };
}
