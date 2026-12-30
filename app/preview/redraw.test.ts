// When the pages are drawn again, and at what dpi (docs/adr/0349): the preview tab, the pages window and
// the PDF tab are mounted with stand-ins for the elements and for shem.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { clickOn, fakeNode, settled, startViews, wait, type Drawn, type Views } from "./view-fixture.ts";

const A4: [number, number] = [210 / 25.4, 297 / 25.4];
const A5: [number, number] = [148 / 25.4, 210 / 25.4];
const BLEED: [number, number] = [154 / 25.4, 216 / 25.4];

let views: Views;
before(async () => { views = await startViews(); });
after(() => views.close());
const shape = ({ dpi, box }: Drawn) => `${dpi} ${box}`;
const drawings = () => views.drawn.filter(({ firstPages }) => firstPages === undefined).map(shape);
const forget = () => { views.drawn.length = 0; };

test("ADR 0349 I1, I4: the tab draws at the dpi that fits, once, and refreshing draws nothing", async () => {
  const book = await views.openBook(960);
  assert.deepEqual(drawings(), ["158 media"]);
  assert.ok(book.pages()!.classList.contains("pages-exact"));
  for (let i = 0; i < 3; i++) book.ctx.refresh();
  await settled();
  assert.deepEqual(drawings(), ["158 media"]);
});

test("ADR 0349 I1, I4: narrowing the tab draws once, 300 ms after the last change, and scales until then", async () => {
  const book = await views.openBook(960);
  forget();
  for (const width of [900, 800, 700]) { views.resize(book.body, width); await wait(100); }
  assert.deepEqual(drawings(), []);
  assert.ok(!book.pages()!.classList.contains("pages-exact"), "an image of another dpi is scaled");
  await settled();
  assert.deepEqual(drawings(), ["113 media"]);
  assert.ok(book.pages()!.classList.contains("pages-exact"));
  await settled();
  assert.deepEqual(drawings(), ["113 media"]);
});

test("ADR 0349 I1, I4: a width changed while shem draws is drawn once more, at the last width", async () => {
  const book = await views.openBook(960);
  forget();
  let end = () => {};
  views.state.held = new Promise((done) => { end = done; });
  views.resize(book.body, 700);
  await settled();
  views.resize(book.body, 800);
  await settled();
  views.resize(book.body, 860);
  await settled();
  assert.deepEqual(drawings(), ["113 media"]);
  views.state.held = null;
  end();
  await settled();
  assert.deepEqual(drawings(), ["113 media", "141 media"]);
  await settled();
  assert.equal(views.drawn.length, 2);
});

test("ADR 0349 I4: steps of the zoom are drawn once, below 100 % too", async () => {
  const book = await views.openBook(960);
  forget();
  for (let i = 0; i < 3; i++) { book.click("zoom", "out"); await wait(50); }
  assert.deepEqual(drawings(), []);
  await settled();
  assert.deepEqual(drawings(), ["80 media"]);
  book.click("zoom", "fit");
  await settled();
  assert.deepEqual(drawings(), ["80 media", "158 media"]);
});

test("ADR 0349 I1, I4: moving to a screen of twice the pixels draws once", async () => {
  const book = await views.openBook(960);
  forget();
  views.screen(2);
  await settled();
  views.screen(2);
  await settled();
  assert.deepEqual(drawings(), ["317 media"]);
  assert.ok(book.pages()!.classList.contains("pages-exact"));
  views.screen(1);
  await settled();
});

test("ADR 0349 I4: a hidden tab is not compared, and the change is drawn when it is shown", async () => {
  const book = await views.openBook(960);
  forget();
  views.resize(book.body, 0);
  await settled();
  assert.deepEqual(drawings(), []);
  views.resize(book.body, 700);
  await settled();
  assert.deepEqual(drawings(), ["113 media"]);
});

test("ADR 0349 I3: a dpi fixed in the settings is not drawn again, and its images are scaled", async () => {
  const book = await views.openBook(960, { dpi: 600 });
  assert.deepEqual(drawings(), ["600 media"]);
  views.resize(book.body, 700);
  book.click("zoom", "out");
  await settled();
  assert.deepEqual(drawings(), ["600 media"]);
  assert.ok(!book.pages()!.classList.contains("pages-exact") && !book.pages()!.classList.contains("pages-auto"));
  book.click("zoom", "fit");
});

test("ADR 0349 I6: side by side, both boxes are drawn at the dpi of half the room, once", async () => {
  const book = await views.openBook(960, { style: '[page]\nsize = "A5"\nbleed = "3mm"\n', paper: [{ media: BLEED, trim: A5 }] });
  assert.deepEqual(drawings(), ["152 media"]);
  forget();
  book.click("book-mode", "facing");
  await settled();
  assert.deepEqual(drawings(), ["78 media", "78 trim"]);
  forget();
  book.click("book-mode", "single");
  await settled();
  assert.deepEqual(drawings(), ["152 media", "152 trim"]);
});

test("ADR 0349 I6: a trim of the same dpi is drawn next to the media images, which stay", async () => {
  const book = await views.openBook(960);
  forget();
  book.click("book-gutter", "");
  (book.head.onchange as (e: unknown) => void)({ target: { hasAttribute: (name: string) => name === "data-book-width", value: "10", dataset: {} } });
  await settled();
  assert.deepEqual(drawings(), ["158 trim"]);
});

test("ADR 0349 I4: a page wider than style.toml says is measured from the images and drawn once more", async () => {
  const book = await views.openBook(960, { paper: [{ media: A5, trim: A5 }, { media: A4, trim: A4 }] });
  await settled();
  assert.deepEqual(drawings(), ["158 media", "111 media"]);
  assert.ok(book.pages()!.classList.contains("pages-exact"));
});

test("ADR 0349 I5: without the size of one image, the pages are scaled as before", async () => {
  views.state.sizes = false;
  const book = await views.openBook(960);
  views.state.sizes = true;
  assert.deepEqual(drawings(), ["158 media"]);
  assert.ok(!book.pages()!.classList.contains("pages-exact"));
});

test("ADR 0349 I1, I4, I7: the tab and the window have images of their own and leave the other's alone", async () => {
  const book = await views.openBook(960);
  forget();
  const own = await views.openWindow(book.project, 620);
  assert.deepEqual(drawings(), ["100 media"]);
  assert.ok(own.pages()!.classList.contains("pages-exact") && book.pages()!.classList.contains("pages-exact"));
  const ofWindow = views.drawn[0].dir;

  const [shownInWindow, shownInTab] = [own.pages(), book.pages()];
  views.resize(own.body, 700);
  await settled();
  assert.deepEqual(drawings(), ["100 media", "113 media"]);
  assert.equal(book.pages(), shownInTab, "the window's width does not replace the tab's images");
  assert.notEqual(own.pages(), shownInWindow);

  const kept = own.pages();
  forget();
  views.resize(book.body, 800);
  await settled();
  assert.deepEqual(drawings(), ["131 media"]);
  assert.equal(own.pages(), kept, "the tab's width does not replace the window's images");
  assert.notEqual(views.drawn[0].dir, ofWindow);
  await settled();
  assert.equal(views.drawn.length, 1);
});

test("ADR 0349 I4, I7: a window as wide as the tab uses its images until they are replaced", async () => {
  const book = await views.openBook(960);
  forget();
  const own = await views.openWindow(book.project, 960);
  assert.deepEqual(drawings(), []);
  const kept = own.pages();
  views.resize(book.body, 800);
  await settled();
  await settled();
  assert.deepEqual(drawings(), ["131 media", "158 media"]);
  assert.ok(own.pages()!.classList.contains("pages-exact"));
  assert.notEqual(own.pages(), kept);
});

test("ADR 0349 I3, I4: a window that does not know the settings' fixed dpi asks once and keeps what it gets", async () => {
  const book = await views.openBook(960, { dpi: 600 });
  forget();
  await views.openWindow(book.project, 620);
  await settled();
  await settled();
  assert.deepEqual(drawings(), ["600 media"]);
});

test("ADR 0349 I4: the 3D book is not drawn again for its width, and the pages are when it is left", async () => {
  const book = await views.openBook(960);
  forget();
  book.click("book-mode", "book3d");
  views.resize(book.body, 700);
  await settled();
  assert.deepEqual(drawings(), []);
  book.click("book-mode", "single");
  await wait(100);
  assert.deepEqual(drawings(), ["113 media"], "a change of the view does not wait");
});

const openPdf = async (paper: [number, number][], width: number, dpi = 0) => {
  const path = `/files/${Math.random()}.pdf`;
  views.papers.set(path, paper.map((size) => ({ media: size, trim: size })));
  forget();
  const { drawPdf, closePdf } = await views.load("/app/preview/pdf.ts");
  const pane = Object.assign(fakeNode(), { clientWidth: width });
  drawPdf(pane, path, "/files", dpi, (error: unknown) => assert.fail(String(error)));
  await settled();
  return { pane, close: () => closePdf(pane), pages: () => pane.querySelector(":scope > .pages") };
};

test("ADR 0349 I1, I4: a PDF tab draws an A4 PDF once and an A5 one twice, and follows its width", async () => {
  const a4 = await openPdf([A4], 960);
  assert.deepEqual(drawings(), ["111 media"]);
  a4.close();
  const a5 = await openPdf([A5], 960);
  assert.deepEqual(drawings(), ["111 media", "158 media"]);
  assert.ok(a5.pages()!.classList.contains("pages-exact"));
  views.resize(a5.pane, 700);
  await settled();
  await settled();
  assert.deepEqual(drawings(), ["111 media", "158 media", "113 media"]);
  assert.equal(new Set(views.drawn.map(({ dir }) => dir)).size, 2, "the previous stable folder remains during a redraw");
  a5.close();
  views.resize(a5.pane, 960);
  await settled();
  assert.equal(drawings().length, 3, "a closed tab draws nothing");
});

test("ADR 0349 I3: a PDF tab keeps a fixed dpi, and counts an unknown width as 500 px", async () => {
  const fixed = await openPdf([A5], 960, 72);
  views.resize(fixed.pane, 700);
  await settled();
  assert.deepEqual(drawings(), ["72 media"]);
  fixed.close();
  const hidden = await openPdf([A4], 0);
  assert.deepEqual(drawings(), ["56 media"]);
  hidden.close();
});

test("ADR 0349 I1, I4: the cover check measures the cover once, and follows the width", async () => {
  const path = "/covers/cover.pdf";
  const paper = { name: "p", weight: { grammageGsm: 100 } };
  views.state.finishing = {
    path: "/covers/finishing.json",
    text: JSON.stringify({ version: 1, kind: "cover", paper: { body: paper, output: paper }, spine: { widthMm: 10, mode: "explicit" }, finish: "none", template: false }),
  };
  const cover = [320 / 25.4, 210 / 25.4] as [number, number];
  views.papers.set(path, [{ media: cover, trim: cover }]);
  forget();
  const { drawPdf, closePdf } = await views.load("/app/preview/pdf.ts");
  const pane = Object.assign(fakeNode(), { clientWidth: 960 });
  drawPdf(pane, path, "/covers", 0, (error: unknown) => assert.fail(String(error)));
  await settled();
  assert.deepEqual(views.drawn.map(({ dpi }) => dpi), [111, 73]);
  assert.ok(pane.querySelector(":scope > .pages")!.classList.contains("pages-exact"));
  views.resize(pane, 700);
  await settled();
  await settled();
  assert.deepEqual(views.drawn.map(({ dpi }) => dpi), [111, 73, 52]);
  assert.equal(new Set(views.drawn.map(({ dir }) => dir)).size, 1);
  closePdf(pane);
  views.state.finishing = null;
});

/** Opens a PDF next to a version 2 finishing.json with a die (docs/adr/0367). */
const openFinished = async (path: string) => {
  const paper = { name: "p", weight: { grammageGsm: 100 } };
  views.state.finishing = {
    path: "/dies/finishing.json",
    text: JSON.stringify({
      version: 2, kind: "cover", binding: "left", paper: { body: paper, output: paper }, finish: "none", template: false,
      spine: { widthMm: 5.2, mode: "production", productionPdfSha256: "b".repeat(64), blockThicknessMm: 4.9, adjustmentMm: 0.3 },
      die: { outline: null, corners: { radiusMm: 5, at: ["topRight", "bottomRight"] }, windows: [[]], plate: null, pdf: "die.pdf", pdfSha256: "c".repeat(64) },
    }),
  };
  views.papers.set(path, [{ media: A5, trim: A5 }]);
  forget();
  const { drawPdf, closePdf } = await views.load("/app/preview/pdf.ts");
  const pane = Object.assign(fakeNode(), { clientWidth: 960 });
  drawPdf(pane, path, "/dies", 72, (error: unknown) => assert.fail(String(error)));
  await settled();
  const head = pane.children.find((one) => one.className === "book-file-head")!;
  return { pane, head, close: () => { closePdf(pane); views.state.finishing = null; views.state.cover = null; } };
};

test("ADR 0367 A3: an old shem's cover tab tells which shem it needs and turns to the usual view", async () => {
  views.state.cover = { code: 1, stdout: "", stderr: "shem: finishing.json: version: expected integer 1" };
  const { pane, head, close } = await openFinished("/dies/cover.pdf");
  assert.match(head.innerHTML, /version 2 に対応していません。shem ADR 0146 に対応した shem が必要です。/);
  assert.match(head.innerHTML, /data-cover-fallback/);
  assert.equal(pane.querySelector(":scope > .pages"), null);
  forget();
  head.onclick!(clickOn("cover-fallback", ""));
  await settled();
  assert.deepEqual(drawings(), ["72 media"]);
  assert.doesNotMatch(head.innerHTML, /data-cover-box/);
  assert.ok(pane.querySelector(":scope > .pages"));
  close();
});

test("ADR 0367 A4: the die.pdf next to a cover opens in the usual view", async () => {
  const die = await openFinished("/dies/die.pdf");
  assert.deepEqual(drawings(), ["72 media"], "shem render draws it, not cover-preview");
  assert.doesNotMatch(die.head.innerHTML, /data-cover-box/);
  assert.ok(die.pane.querySelector(":scope > .pages"));
  die.close();
  const cover = await openFinished("/dies/cover.pdf");
  assert.match(cover.head.innerHTML, /data-cover-box/);
  assert.match(cover.head.innerHTML, /型：角丸 5 mm（2 か所）、窓 1/);
  cover.close();
});
