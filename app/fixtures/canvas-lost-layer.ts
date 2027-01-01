// The Canvas editor keeps the glyphs of the text in an offscreen canvas and draws
// them again from it at each paint. When WebKit's GPU process ends, that canvas
// becomes transparent and no event says so, while the invisible characters, drawn
// at every paint, stay. A page cannot end the process, so the checks clear the
// canvas, which leaves it the same. canvas-steady.ts runs them.
import { canvasEditorMarkup, mountCanvasEditor, type loadCore } from "../editor/canvas-trial/view.ts";

type Check = (name: string, pass: boolean, debug?: unknown) => void;
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const frames = async (n = 3) => { for (let i = 0; i < n; i++) await frame(); };

export const checkLostLayer = async (core: Awaited<ReturnType<typeof loadCore>>, family: string, check: Check) => {
  // every canvas the editor makes outside the page: the kept layer is the largest
  const made: HTMLCanvasElement[] = [];
  const create = document.createElement.bind(document);
  document.createElement = ((tag: string, options?: ElementCreationOptions) => {
    const element = create(tag, options);
    if (element instanceof HTMLCanvasElement) made.push(element);
    return element;
  }) as typeof document.createElement;
  try {
    const root = document.createElement("div");
    root.style.cssText = "position:absolute;left:0;top:0;width:520px;height:300px";
    document.body.append(root);
    root.className = "ed canvas-trial";
    root.innerHTML = canvasEditorMarkup;
    const view = mountCanvasEditor(root, core, "吾輩は猫である。\n名前はまだ無い。\n", { fontSize: 16, lineStep: 28, chars: 20, family },
      { vertical: false, invisibles: true }, {
        onChange: () => {}, onContextMenu: () => {}, onHover: () => Promise.resolve(null), onFocus: () => {}, onCaret: () => {},
        onSave: () => {}, onKey: () => false, paintDecorations: () => {}, glyphStyle: () => ({}),
      });
    await frames(10);

    const shown = root.querySelector("canvas")!;
    const pixels = () => {
      const copy = create("canvas") as HTMLCanvasElement;
      copy.width = shown.width;
      copy.height = shown.height;
      const context = copy.getContext("2d", { willReadFrequently: true })!;
      context.drawImage(shown, 0, 0);
      return context.getImageData(0, 0, copy.width, copy.height).data;
    };
    const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((n, value, i) => n + (Math.abs(value - b[i]) > 8 ? 1 : 0), 0);
    const layer = made.filter(canvas => !canvas.isConnected).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    check("the editor keeps a layer as large as the shown canvas", !!layer && layer.width >= shown.width && layer.height >= shown.height,
      { made: made.map(c => [c.width, c.height]), shown: [shown.width, shown.height] });

    view.repaint();
    const before = pixels();

    // An intact layer is drawn from, not drawn again: a repaint without an edit adds no glyphs to it.
    const context = layer.getContext("2d")!;
    let drawn = 0;
    const fillText = context.fillText.bind(context);
    context.fillText = (...args: Parameters<typeof fillText>) => { drawn++; fillText(...args); };
    view.repaint();
    check("an intact layer is not drawn again", drawn === 0 && differing(before, pixels()) === 0, { drawn });

    const lose = () => {
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, layer.width, layer.height);
      context.restore();
    };
    lose();
    view.repaint();
    check("the text is drawn again with the invisible characters after the layer was lost",
      drawn > 0 && differing(before, pixels()) === 0, { drawn, differing: differing(before, pixels()) });

    // Lost a second time, and a selection alone repaints.
    drawn = 0;
    lose();
    view.select(0, 2);
    await frames();
    view.select(0, 0);
    await frames();
    check("the text comes back at the next paint each time the layer is lost", drawn > 0 && differing(before, pixels()) === 0,
      { drawn, differing: differing(before, pixels()) });
    view.destroy();
    root.remove();
  } finally {
    document.createElement = create;
  }
};
