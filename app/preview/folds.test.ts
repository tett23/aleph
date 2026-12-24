// The folds and the trim over the page preview (docs/adr/0356): their places by themselves, and the preview
// mounted with stand-ins for the elements and for shem.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { foldGuides, foldsHtml, hasFolds, millimetres, type FoldGuides } from "./folds.ts";
import { buildMap, indexOf, type LayoutMap } from "./layout-map-fixture.ts";
import type { Folds, Rect } from "./layout-map.ts";
import { settled, startViews, type FakeNode, type Views } from "./view-fixture.ts";

const MM = 65536 * 72 / 25.4;
const mm = (n: number) => Math.round(n * MM);
/** A page of the trim size and the bleed in mm; the folds in mm from the left and the top of the trim. */
const pageOf = (width: number, height: number, bleed: number, x: number[], y: number[] = []) => {
  const trimBox: Rect = [mm(bleed), mm(bleed), mm(bleed + width), mm(bleed + height)];
  const mediaBox: Rect = [0, 0, mm(2 * bleed + width), mm(2 * bleed + height)];
  return { mediaBox, trimBox, folds: { x: x.map((at) => mm(bleed + at)), y: y.map((at) => mm(bleed + height - at)) } };
};
type Page = ReturnType<typeof pageOf>;
/** The guides over an image that shem draws at `dpi`, shown pixel for pixel. */
const guidesAt = (page: Page, dpi: number, trimmed = false): { guides: FoldGuides; width: number; height: number } => {
  const [l, b, r, t] = trimmed ? page.trimBox : page.mediaBox;
  const width = Math.ceil((r - l) / 65536 / 72 * dpi);
  const height = Math.ceil((t - b) / 65536 / 72 * dpi);
  return { guides: foldGuides(page, { dpi, trimmed, frame: { width, height } })!, width, height };
};
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} ≈ ${b}`);
const texts = (labels: { text: string }[]) => labels.map(({ text }) => text);
const JACKET = [80, 207, 226, 353];

test("ADR 0356 I1, I2: every fold inside the image has one line, at the same place of the page at every zoom", () => {
  const across = [30, 60, 75.5, 120];
  const down = [10, 50, 100, 150.25];
  for (const bleed of [0, 3]) for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
    const x = across.slice(0, i);
    const y = down.slice(0, j);
    const page = pageOf(148, 210, bleed, x, y);
    assert.equal(hasFolds(page), i + j > 0);
    if (!hasFolds(page)) {
      assert.equal(foldGuides(page, { dpi: 72, trimmed: false, frame: { width: 1, height: 1 } }), null);
      continue;
    }
    for (const dpi of [72, 158, 317]) for (const trimmed of [false, true]) {
      const { guides, width, height } = guidesAt(page, dpi, trimmed);
      assert.equal(guides.x.length, i);
      assert.equal(guides.y.length, j);
      const edge = trimmed ? 0 : bleed;
      // back from the share of the image to the millimetres of the paper
      guides.x.forEach((at, n) => near(at / 100 * width / dpi * 25.4, edge + x[n], 1e-4));
      guides.y.forEach((at, n) => near(at / 100 * height / dpi * 25.4, edge + y[n], 1e-4));
    }
  }
});

test("ADR 0356 I1: a fold off the trim but on the paper has a line and no face, and one off the paper has neither", () => {
  const page = pageOf(148, 210, 3, [-1, 60, 155]);
  const { guides } = guidesAt(page, 158);
  assert.equal(guides.x.length, 2);
  assert.deepEqual(texts(guides.widths), ["60", "88"]);
  // an image cut to the trim does not have it
  assert.equal(guidesAt(page, 158, true).guides.x.length, 1);
  assert.deepEqual(texts(guidesAt(pageOf(148, 210, 3, [-1]), 158).guides.widths), ["148"]);
});

test("ADR 0356 I2: the first fold after a bleed of 3 mm and a flap of 80 mm is 83 mm from the image's left", () => {
  for (const dpi of [36, 72, 144]) {
    const { guides, width } = guidesAt(pageOf(433, 188, 3, JACKET), dpi);
    near(guides.x[0] / 100 * width / dpi * 25.4, 83, 1e-4);
    near(guides.trim.left / 100 * width / dpi * 25.4, 3, 1e-4);
    near(guides.trim.width / 100 * width / dpi * 25.4, 433, 1e-4);
  }
});

test("ADR 0356 I5: the widths of one to six panels add up to the trim's", () => {
  const panels = [80, 127, 13.5, 127, 80.25, 33.333];
  for (let count = 1; count <= 6; count++) {
    const own = panels.slice(0, count);
    const total = own.reduce((a, b) => a + b, 0);
    const folds = own.slice(0, -1).map((_, i) => own.slice(0, i + 1).reduce((a, b) => a + b, 0));
    const page = pageOf(total, 188, 3, folds, count === 1 ? [90] : []);
    // the order of the folds does not matter
    page.folds.x.reverse();
    const { guides } = guidesAt(page, 144);
    assert.equal(guides.faces.x.length, count === 1 ? 0 : count);
    if (count > 1) assert.equal(guides.faces.x.reduce((a, b) => a + b, 0), page.trimBox[2] - page.trimBox[0]);
    if (count > 1) assert.deepEqual(texts(guides.widths), own.map((n) => String(Math.round(n * 100) / 100)));
  }
});

test("ADR 0356 I1, I5: the widths need a fold down the page and the heights one across it", () => {
  const down = guidesAt(pageOf(433, 188, 3, [200]), 72).guides;
  assert.deepEqual([down.x.length, down.y.length, texts(down.widths), texts(down.heights)], [1, 0, ["200", "233"], []]);
  const across = guidesAt(pageOf(210, 188, 3, [], [30]), 72).guides;
  assert.deepEqual([across.x.length, across.y.length, texts(across.widths), texts(across.heights)], [0, 1, [], ["30", "158"]]);
  assert.ok(across.heights[0].at < across.y[0] && across.y[0] < across.heights[1].at);
});

test("ADR 0356 I5: a number is in millimetres to two places without a last 0", () => {
  for (const [length, text] of [[13.5, "13.5"], [19, "19"], [100, "100"], [0.1, "0.1"], [33.333, "33.33"], [12.345678, "12.35"], [20.001, "20"]] as const)
    assert.equal(millimetres(mm(length)), text);
});

test("ADR 0356 I1: two folds 0.1 mm apart have two lines and no number between them", () => {
  const { guides } = guidesAt(pageOf(433, 188, 3, [80, 80.1]), 72);
  assert.equal(guides.x.length, 2);
  assert.deepEqual(texts(guides.widths), ["80", "352.9"]);
});

test("ADR 0356 I1: a number that meets the last one kept is left out, from the left and from the top", () => {
  // about 2.8 px for a millimetre: a number is wider than a face of 4 mm
  const narrow = guidesAt(pageOf(100, 100, 0, [50, 54, 58, 62], [50, 53, 56]), 72).guides;
  assert.equal(narrow.x.length, 4);
  assert.deepEqual(texts(narrow.widths), ["50", "4", "4", "38"]);
  assert.deepEqual(texts(narrow.heights), ["50", "3", "44"]);
  // closer up, all have room
  assert.deepEqual(texts(guidesAt(pageOf(100, 100, 0, [50, 54, 58, 62], [50, 53, 56]), 216).guides.widths), ["50", "4", "4", "4", "38"]);
  // a spine narrower than its number keeps it
  assert.deepEqual(texts(guidesAt(pageOf(433, 188, 3, [80, 207, 212, 339]), 36).guides.widths), ["80", "127", "5", "127", "94"]);
});

test("ADR 0356 I1, I5: the jacket's lines and widths are drawn as shares of the image, and nothing is written for a page without folds", () => {
  const { guides } = guidesAt(pageOf(433, 188, 3, JACKET), 72);
  assert.deepEqual(texts(guides.widths), ["80", "127", "19", "127", "80"]);
  const html = foldsHtml(guides);
  assert.equal(html.match(/class="fold-line"/g)?.length, 4);
  assert.equal(html.match(/class="fold-trim"/g)?.length, 1);
  assert.deepEqual([...html.matchAll(/>([\d.]+)</g)].map(([, text]) => text), ["80", "127", "19", "127", "80"]);
  assert.equal(foldsHtml(null), "");
});

let views: Views;
before(async () => { views = await startViews(); });
after(() => views.close());

/** The preview of a book of the pages, drawn with the table that `folds` go in. */
const openFolds = async (folds: (Folds | undefined)[]) => {
  const map: LayoutMap = buildMap({}, folds.map((one) => ({ runs: [], folds: one })));
  Object.assign(views.commands, {
    layout_map_open: async () => indexOf(map, 1), layout_map_page: async () => [], layout_map_touching: async () => [],
    layout_map_columns: async () => [], layout_map_close: async () => {},
  });
  const paper = map.pages.map(({ mediaBox: [, , w, h] }) => [w / 65536 / 72, h / 65536 / 72] as [number, number]);
  const book = await views.openBook(500, { paper: paper.map((size) => ({ media: size, trim: size })) });
  const figures = () => (book.pages()?.children ?? []).filter((one) => one.dataset.page !== undefined);
  return {
    ...book,
    toggle: () => /<button[^>]*data-act="folds"[^>]*>/.exec(book.head.innerHTML)?.[0] ?? null,
    /** The lines over each page with a frame. */
    lines: () => figures().map((figure: FakeNode) => figure.querySelector(".fold-guides")!.innerHTML.match(/class="fold-line"/g)?.length ?? 0),
    first: () => figures()[0].querySelector(".fold-guides")!.innerHTML,
  };
};
const X = 65536 * 100;

test("ADR 0356 I3: the switch is on at first, and takes the lines, the trim and the numbers off without another drawing or question", async () => {
  const b = await openFolds([{ x: [X], y: [] }]);
  assert.match(b.toggle()!, /aria-pressed="true"/);
  assert.deepEqual(b.lines(), [1]);
  const drawn = views.drawn.length;
  const calls: string[] = [];
  const kept = { ...views.commands };
  for (const name of Object.keys(kept)) views.commands[name] = (a) => { calls.push(name); return kept[name](a); };
  const root = b.pages();
  b.click("act", "folds");
  await settled();
  assert.match(b.toggle()!, /aria-pressed="false"/);
  assert.equal(b.first(), "");
  b.click("act", "folds");
  await settled();
  assert.match(b.toggle()!, /aria-pressed="true"/);
  assert.deepEqual(b.lines(), [1]);
  Object.assign(views.commands, kept);
  assert.equal(b.pages(), root);
  assert.equal(views.drawn.length, drawn);
  assert.deepEqual(calls, []);
});

test("ADR 0356 I3: the readout of the inks asks for the same plates with the lines and without them", async () => {
  const posted: unknown[] = [];
  const Image = function () {} as unknown as { new (): object };
  const Worker = function () { return { postMessage: (m: { type: string; pdfSha256?: string; key?: object }) => { posted.push([m.type, m.pdfSha256, m.key]); }, terminate() {} }; };
  Object.assign(globalThis, { Worker, HTMLImageElement: Image });
  views.commands.proof_wasm = () => new ArrayBuffer(8);
  const b = await openFolds([{ x: [X], y: [] }]);
  const moves = new Set<(e: object) => void>();
  Object.assign(b.body, {
    contains: () => true,
    addEventListener: (type: string, f: (e: object) => void) => { if (type === "pointermove") moves.add(f); },
    removeEventListener: (type: string, f: (e: object) => void) => { if (type === "pointermove") moves.delete(f); },
  });
  const img = Object.assign(new Image(), { closest: () => ({ dataset: { page: "0" }, querySelector: () => null }) });
  Object.assign(document, { elementFromPoint: () => img });
  const asked = async () => {
    posted.length = 0;
    b.click("act", "ink");
    await settled();
    moves.forEach((f) => f({ clientX: 10, clientY: 10 }));
    const messages = structuredClone(posted);
    b.click("act", "ink");
    return messages;
  };
  const shown = await asked();
  assert.deepEqual(shown.map((one) => (one as string[])[0]), ["open", "separate"]);
  b.click("act", "folds");
  assert.deepEqual(b.lines(), [0]);
  assert.deepEqual(await asked(), shown);
});

test("ADR 0356 I4: without folds there is neither a switch nor a line", async () => {
  for (const folds of [undefined, { x: [], y: [] }]) {
    const b = await openFolds([folds]);
    assert.equal(b.toggle(), null);
    assert.equal(b.first(), "");
  }
});

test("ADR 0356 I1: the lines are only on the pages that have folds, and follow a zoom", async () => {
  const b = await openFolds([{ x: [X], y: [X, 2 * X] }, { x: [], y: [] }, { x: [X], y: [] }]);
  assert.deepEqual(b.lines(), [3, 0, 1]);
  const line = () => /class="fold-line"[^>]*>/.exec(b.first())![0];
  const share = Number(/left: ([\d.]+)%/.exec(line())![1]);
  b.click("zoom", "in");
  await settled();
  await settled();
  assert.deepEqual(b.lines(), [3, 0, 1]);
  // the image is a whole number of pixels, so the shares differ by less than a pixel
  near(Number(/left: ([\d.]+)%/.exec(line())![1]), share, 0.3);
  assert.ok(b.toggle());
});

test("ADR 0356 I4: the 3D book and the galley have neither the switch nor the lines, and the choice stays", async () => {
  const b = await openFolds([{ x: [X], y: [] }]);
  b.click("act", "folds");
  await settled();
  b.click("book-mode", "book3d");
  assert.equal(b.toggle(), null);
  b.click("book-mode", "single");
  await settled();
  assert.match(b.toggle()!, /aria-pressed="false"/);
  b.click("act", "folds");
  b.click("compose-mode", "galley");
  await settled();
  assert.equal(b.toggle(), null);
  assert.deepEqual(b.lines(), [0]);
});
