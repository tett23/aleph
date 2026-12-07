export type Glyph = { offset: number; text: string; x: number; y: number; sideways: boolean };
export type GlyphStyle = { font?: string; color?: string };
export type GlyphRun = {
  glyphs: Glyph[];
  text: string;
  font: string;
  colors: string[];
  advances: readonly number[];
  upright: boolean;
};

const MAX_RUN = 128;
const MAX_CACHE = 512;

export function createTextRuns(measurer: CanvasRenderingContext2D) {
  const cache = new Map<string, readonly number[]>();
  function measure(glyphs: Glyph[], text: string, font: string) {
    const key = font + "\0" + text;
    const old = cache.get(key);
    if (old && old.length === glyphs.length + 1) return old;
    measurer.font = font;
    measurer.fontKerning = "normal";
    const next = [0];
    let end = 0;
    for (const glyph of glyphs) {
      end += glyph.text.length;
      const extent = measurer.measureText(text.slice(0, end)).width;
      next.push(Math.max(next[next.length - 1], extent));
    }
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
    cache.set(key, next);
    return next;
  }

  const render = (
    lines: readonly { glyphs: Glyph[] }[],
    vertical: boolean,
    styleAt: (offset: number) => GlyphStyle,
    defaultFont: string,
    defaultColor: string,
  ) => {
    const output: GlyphRun[] = [];
    for (const line of lines) {
      let glyphs: Glyph[] = [];
      let colors: string[] = [];
      let font = "";
      let upright = false;
      function finish() {
        if (!glyphs.length) return;
        const text = glyphs.map(glyph => glyph.text).join("");
        output.push({ glyphs, colors, text, font, advances: upright ? [] : measure(glyphs, text, font), upright });
        glyphs = [];
        colors = [];
      }
      for (const glyph of line.glyphs) {
        const style = styleAt(glyph.offset);
        const nextFont = style.font || defaultFont;
        const last = glyphs.at(-1);
        if (last && (font !== nextFont || last.sideways !== glyph.sideways || upright
            || last.offset + last.text.length !== glyph.offset || glyphs.length >= MAX_RUN)) finish();
        font = nextFont;
        upright = vertical && !glyph.sideways;
        glyphs.push(glyph);
        colors.push(style.color || defaultColor);
      }
      finish();
    }
    return output;
  };
  return Object.assign(render, { clear: () => cache.clear() });
}

export function drawTextRun(target: CanvasRenderingContext2D, run: GlyphRun) {
  const start = run.glyphs[0];
  target.font = run.font;
  target.fontKerning = "normal";
  if (run.upright) {
    target.textAlign = "center";
    target.fillStyle = run.colors[0];
    target.fillText(run.text, start.x, start.y);
    return;
  }

  target.save();
  target.translate(start.x, start.y);
  if (start.sideways) target.rotate(Math.PI / 2);
  target.textAlign = "left";
  const end = run.colors.length;
  if (run.colors.every(color => color === run.colors[0])) {
    target.fillStyle = run.colors[0];
    target.fillText(run.text, 0, 0);
  } else {
    // Use one shape for the text even where highlighting changes color.
    for (let from = 0; from < end;) {
      let to = from + 1;
      while (to < end && run.colors[to] === run.colors[from]) to++;
      const left = from === 0 ? -64 : run.advances[from];
      const right = to === end ? run.advances[to] + 64 : run.advances[to];
      target.save();
      target.beginPath();
      target.rect(left, -64, right - left, 128);
      target.clip();
      target.fillStyle = run.colors[from];
      target.fillText(run.text, 0, 0);
      target.restore();
      from = to;
    }
  }
  target.restore();
}
