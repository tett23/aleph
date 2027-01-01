// The offscreen canvas that keeps the glyphs of the text between paints.
// WebKit keeps its pixels in the GPU process. When that process ends, the canvas
// becomes transparent and no event says so, so one opaque pixel under the last
// row tells whether the pixels are still there.

/** The layer's height for `height` rows of glyphs: one more row, for the mark. */
export const layerHeight = (height: number) => height + 1;

type Marked = Pick<CanvasRenderingContext2D, "save" | "restore" | "setTransform" | "fillRect" | "getImageData" | "canvas" | "fillStyle">;

/** Marks a layer whose glyphs were just drawn. */
export const markLayer = (context: Marked) => {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#000";
  context.fillRect(0, context.canvas.height - 1, 1, 1);
  context.restore();
};

/** Whether the layer still has what was drawn on it. */
export const layerKept = (context: Marked) => context.getImageData(0, context.canvas.height - 1, 1, 1).data[3] > 0;
