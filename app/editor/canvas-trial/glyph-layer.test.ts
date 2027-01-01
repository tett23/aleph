import assert from "node:assert/strict";
import { test } from "node:test";
import { layerHeight, layerKept, markLayer } from "./glyph-layer.ts";

/** A context that keeps only the alpha of each pixel. */
const contextOf = (width: number, height: number) => {
  const alpha = new Uint8Array(width * height);
  const context = {
    canvas: { width, height } as HTMLCanvasElement,
    fillStyle: "" as string,
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    fillRect: (x: number, y: number, w: number, h: number) => {
      for (let j = y; j < y + h; j++) alpha.fill(255, j * width + x, j * width + x + w);
    },
    getImageData: (x: number, y: number) => ({ data: [0, 0, 0, alpha[y * width + x]] }) as unknown as ImageData,
  };
  return { alpha, context: context as unknown as CanvasRenderingContext2D };
};

test("a marked layer is kept until its pixels are lost", () => {
  const { alpha, context } = contextOf(4, layerHeight(3));
  assert.equal(layerKept(context), false);
  markLayer(context);
  assert.equal(layerKept(context), true);
  alpha.fill(0);
  assert.equal(layerKept(context), false);
});

test("the mark is outside the rows of the glyphs", () => {
  const { alpha, context } = contextOf(4, layerHeight(3));
  markLayer(context);
  assert.ok(alpha.slice(0, 4 * 3).every(value => value === 0));
});
