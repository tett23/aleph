// The marks of the previews' waits (docs/adr/0354), on the real clock: the preview tab, the windows and the PDF tab
// are mounted with stand-ins for the elements, and golem, shem and the images are held where a test wants.
import assert from "node:assert/strict";
import test, { after, afterEach, before } from "node:test";
import { fakeNode, markOf, settled, startViews, wait, type FakeNode, type Views } from "./view-fixture.ts";

const A4: [number, number] = [210 / 25.4, 297 / 25.4];
const A5: [number, number] = [148 / 25.4, 210 / 25.4];
/** Longer than the 500 ms before a mark, and shorter than the first second. */
const MARKED = 650;

let views: Views;
before(async () => { views = await startViews(); });
after(() => views.close());
afterEach(() => { Object.assign(views.state, { golem: null, held: null, images: null }); });

type Out = { code: number; stdout: string; stderr: string } | null;
const OK: Out = { code: 0, stdout: "", stderr: "[]" };
const hold = () => {
  let end = () => {};
  const until = new Promise<void>((done) => { end = done; });
  return { until, end };
};
/** Golem's runs, each waiting for its answer; a stopped one ends as in Rust. */
const holdGolem = () => {
  const runs: ((out: Out) => void)[] = [];
  views.state.golem = () => new Promise<Out>((done) => { runs.push(done); });
  views.commands.stop_tool = () => runs.at(-1)?.(null);
  return { runs, end: (out: Out = OK) => runs.at(-1)!(out) };
};
const says = (body: FakeNode) => markOf(body)?.text ?? null;
type Book = Awaited<ReturnType<Views["openBook"]>>;
const status = (book: Book) => (book.head.querySelector("[data-preview-status]") as unknown as { textContent: string }).textContent;

test("ADR 0354 I1, I5: a book opened with nothing in the pane has the words alone in the middle, and none once shown", async () => {
  const golem = holdGolem();
  const book = await views.openBook(960);
  assert.equal(says(book.body), null, "not yet 500 ms");
  await wait(300);
  assert.deepEqual([markOf(book.body)?.text, markOf(book.body)?.at], ["組んでいます…", "middle"]);
  await wait(500);
  assert.equal(says(book.body), "組んでいます…　1 秒");
  golem.end();
  await settled();
  assert.ok(book.pages());
  assert.equal(says(book.body), null);
});

test("ADR 0354 I1, I3, I5, I6: composing again says the pages are old at every stage, and leaves them as they are", async () => {
  const book = await views.openBook(960);
  const old = book.pages();
  Object.assign(book.body, { scrollTop: 40 });
  const before = JSON.stringify([book.body.style, book.body.className]);
  const [golem, shem, images] = [holdGolem(), hold(), hold()];
  views.state.held = shem.until;
  views.state.images = images.until;
  book.click("act", "build");
  await wait(MARKED);
  assert.deepEqual([markOf(book.body)?.text, markOf(book.body)?.at], ["前の版です。組んでいます…", "top"]);
  golem.end();
  await wait(50);
  assert.equal(says(book.body), "前の版です。ページを描いています…");
  shem.end();
  await wait(400);
  assert.equal(says(book.body), "前の版です。読み込んでいます…　1 秒", "the seconds go on from the request");
  assert.equal(book.pages(), old);
  assert.equal((book.body as unknown as { scrollTop: number }).scrollTop, 40);
  assert.equal(JSON.stringify([book.body.style, book.body.className]), before);
  images.end();
  await settled();
  assert.notEqual(book.pages(), old);
  assert.equal(says(book.body), null);
});

test("ADR 0354 I7: in the tab, only the seconds are written while they go on", async () => {
  const book = await views.openBook(960);
  const golem = holdGolem();
  book.click("act", "build");
  await wait(MARKED);
  const { writes } = markOf(book.body)!;
  await wait(600);
  assert.equal(says(book.body), "前の版です。組んでいます…　1 秒");
  assert.equal(markOf(book.body)!.writes, writes);
  golem.end();
  await settled();
});

for (const [name, fail] of [["fails", (golem: ReturnType<typeof holdGolem>) => golem.end({ code: 1, stdout: "", stderr: "組めません" })], ["cannot start", null]] as const) {
  test(`ADR 0354 I3: the mark goes when golem ${name}, and the error is told`, async () => {
    const book = await views.openBook(960);
    const golem = holdGolem();
    const late = hold();
    if (!fail) views.state.golem = async () => { await late.until; throw new Error("golem を起動できません"); };
    book.click("act", "build");
    await wait(MARKED);
    assert.equal(says(book.body), "前の版です。組んでいます…");
    if (fail) fail(golem);
    else late.end();
    await wait(100);
    assert.equal(says(book.body), null);
    assert.equal(status(book), "更新できませんでした");
    await wait(MARKED);
    assert.equal(says(book.body), null);
  });
}

test("ADR 0354 I1, I3: a golem that fails at 300 ms shows the error and never a mark", async () => {
  const book = await views.openBook(960);
  const golem = holdGolem();
  const { writes } = markOf(book.body) ?? { writes: 0 };
  book.click("act", "build");
  await wait(300);
  golem.end({ code: 1, stdout: "", stderr: "組めません" });
  await wait(MARKED);
  assert.equal(status(book), "更新できませんでした");
  assert.equal(says(book.body), null);
  assert.equal(writes, 0);
});

test("ADR 0354 I4: a build asked for during another keeps the mark and counts from the new request", async () => {
  const book = await views.openBook(960);
  const golem = holdGolem();
  book.click("act", "build");
  await wait(1100);
  assert.equal(says(book.body), "前の版です。組んでいます…　1 秒");
  book.click("act", "build");
  assert.equal(says(book.body), "前の版です。ほかの組版が終わるのを待っています…", "the mark stays, without the old seconds");
  await wait(50);
  assert.equal(golem.runs.length, 2);
  assert.equal(says(book.body), "前の版です。組んでいます…");
  await wait(1000);
  assert.equal(says(book.body), "前の版です。組んでいます…　1 秒");
  golem.end();
  await settled();
  assert.equal(says(book.body), null);
});

test("ADR 0354 I2, I5: a build behind another use of build/ waits for it, then composes, and its seconds go on", async () => {
  const book = await views.openBook(960);
  const { withBuildDir } = await views.load("/app/buildlock.ts");
  const other = hold();
  void withBuildDir(book.project, () => other.until);
  const golem = holdGolem();
  book.click("act", "build");
  await wait(1100);
  assert.equal(says(book.body), "前の版です。ほかの組版が終わるのを待っています…　1 秒");
  other.end();
  await wait(50);
  assert.equal(says(book.body), "前の版です。組んでいます…　1 秒");
  golem.end();
  await settled();
});

test("ADR 0354 I5: pages drawn again for a zoom are not called old", async () => {
  const book = await views.openBook(960);
  const shem = hold();
  views.state.held = shem.until;
  book.click("zoom", "out");
  await wait(300 + MARKED);
  assert.deepEqual([markOf(book.body)?.text, markOf(book.body)?.at], ["ページを描いています…", "top"]);
  shem.end();
  await settled();
  assert.equal(says(book.body), null);
  book.click("zoom", "fit");
  await settled();
});

test("ADR 0354 I3, I5, I8: a switch to a kind without pages says so, and only the shown kind's wait has a mark", async () => {
  const book = await views.openBook(960);
  const { store } = book.ctx as unknown as { store: { dispatch: (action: { type: string; mode: string }) => void } };
  const golem = holdGolem();
  store.dispatch({ type: "composeMode", mode: "galley" });
  await wait(MARKED);
  assert.deepEqual([markOf(book.body)?.text, markOf(book.body)?.at], ["切り替える前の表示です。組んでいます…", "top"]);
  store.dispatch({ type: "composeMode", mode: "final" });
  assert.equal(says(book.body), null);
  await wait(MARKED);
  assert.equal(says(book.body), null, "the pages of this kind are there already");
  store.dispatch({ type: "composeMode", mode: "galley" });
  assert.equal(says(book.body), "切り替える前の表示です。組んでいます…　1 秒", "counted from the build's own start");
  golem.end();
  await settled();
  assert.equal(says(book.body), null);
  store.dispatch({ type: "composeMode", mode: "final" });
  await settled();
});

test("ADR 0354 I5, I8: once the pages are shown, the drawing that still runs has the mark, from its own start", async () => {
  const golem = holdGolem();
  const book = await views.openBook(960, { paper: [{ media: A5, trim: A5 }, { media: A4, trim: A4 }] });
  await wait(700);
  assert.equal(says(book.body), "組んでいます…　1 秒");
  const [images, shem] = [hold(), hold()];
  views.state.images = images.until;
  // the first images show a wider page, and the pages are drawn again before they are in place
  Object.defineProperty(views.state, "held", { configurable: true, get: () => (views.drawn.length > 1 ? shem.until : null) });
  golem.end();
  await wait(150);
  assert.equal(views.drawn.length, 2);
  assert.equal(says(book.body), "読み込んでいます…　1 秒", "the build is waited for until its pages show");
  images.end();
  await wait(50);
  assert.ok(book.pages());
  assert.equal(says(book.body), "ページを描いています…");
  await wait(900);
  assert.equal(says(book.body), "ページを描いています…　1 秒");
  shem.end();
  await settled();
  Object.defineProperty(views.state, "held", { configurable: true, writable: true, value: null });
  assert.equal(says(book.body), null);
});

test("ADR 0354 I3: a tab closed during a build shows no mark, nor when the build ends", async () => {
  const book = await views.openBook(960);
  const golem = holdGolem();
  book.click("act", "build");
  await wait(MARKED);
  assert.notEqual(says(book.body), null);
  (book.ctx.view as { closePreviewTab: (body: FakeNode) => void }).closePreviewTab(book.body);
  (globalThis as unknown as { document: { querySelector: () => null } }).document.querySelector = () => null;
  book.ctx.refresh = () => {};
  assert.equal(says(book.body), null);
  golem.end();
  await wait(MARKED);
  assert.equal(says(book.body), null);
});

test("ADR 0354 I3, I5: the text says it composes, over the pages shown before", async () => {
  const book = await views.openBook(960);
  const golem = holdGolem();
  (book.ctx as unknown as { store: { get: () => { previewMode: string } } }).store.get().previewMode = "plain";
  book.ctx.refresh();
  await wait(MARKED);
  assert.equal(says(book.body), "切り替える前の表示です。組んでいます…");
  assert.equal(status(book), "");
  golem.end({ code: 1, stdout: "", stderr: "組めません" });
  await wait(100);
  assert.equal(says(book.body), null);
  assert.equal(status(book), "更新できませんでした");
});

test("ADR 0354 I3, I5: preparing the 3D book is a wait of the same pages", async () => {
  const book = await views.openBook(960);
  const wasm = hold();
  views.commands.proof_wasm = async () => { await wasm.until; throw new Error("読めません"); };
  book.click("book-mode", "book3d");
  await wait(MARKED);
  assert.equal(says(book.body), "読み込んでいます…");
  wasm.end();
  await wait(100);
  assert.equal(says(book.body), null);
  book.click("book-mode", "single");
  await settled();
});

const send = (payload: object) => views.commands["plugin:event|emit"]({ event: "aleph:wait", payload } as never);

test("ADR 0354 I1, I2, I3: a window opened during a build goes on counting, and has no mark once the pages show", async () => {
  const golem = holdGolem();
  const book = await views.openBook(960);
  await wait(700);
  const own = await views.openWindow(book.project, 960);
  assert.deepEqual([markOf(own.body)?.text, markOf(own.body)?.at], ["組んでいます…　1 秒", "middle"]);
  golem.end();
  await settled();
  assert.ok(own.pages());
  assert.equal(says(own.body), null);

  book.click("act", "build");
  await wait(MARKED);
  assert.deepEqual([markOf(own.body)?.text, markOf(own.body)?.at], ["前の版です。組んでいます…", "top"]);
  // the main window loaded again: its waits are over, and those it tells next begin from low numbers
  send({ workspace: "", project: "", mode: "pages", generation: 0, stage: null, elapsed: 0 });
  await wait(20);
  assert.equal(says(own.body), null);
  send({ workspace: "/", project: book.project, mode: "pages", generation: 1, stage: "compose", elapsed: 3200 });
  await wait(20);
  assert.equal(says(own.body), "前の版です。組んでいます…　3 秒");
  send({ workspace: "/", project: "/another", mode: "pages", generation: 9, stage: null, elapsed: 0 });
  await wait(20);
  assert.equal(says(own.body), "前の版です。組んでいます…　3 秒");
  send({ workspace: "/", project: book.project, mode: "pages", generation: 1, stage: null, elapsed: 3300 });
  await wait(20);
  assert.equal(says(own.body), null);
  golem.end();
  await settled();
});

test("ADR 0354 I2, I3, I5: the text window is told of the text's build", async () => {
  const book = await views.openBook(960);
  const golem = holdGolem();
  (book.ctx as unknown as { store: { get: () => { previewMode: string } } }).store.get().previewMode = "plain";
  book.ctx.refresh();
  await wait(700);
  const own = await views.openWindow(book.project, 620, "plain");
  assert.deepEqual([markOf(own.body)?.text, markOf(own.body)?.at], ["組んでいます…　1 秒", "middle"]);
  golem.end({ code: 1, stdout: "", stderr: "組めません" });
  await wait(100);
  assert.equal(says(own.body), null);
  await wait(MARKED);
  assert.equal(says(own.body), null);
});

test("ADR 0354 I3: the page ends the waits it told when it is loaded, for the text and for the pages", async () => {
  views.state.sent.length = 0;
  await views.openBook(960);
  const ends = views.state.sent.filter(({ event, payload }) => event === "aleph:wait" && (payload as { project: string }).project === "");
  assert.deepEqual(ends.map(({ payload }) => [(payload as { mode: string }).mode, (payload as { stage: null }).stage]), [["plain", null], ["pages", null]]);
});

test("ADR 0354 I3, I5, I8: a window's own drawing has a mark there alone, and it goes when nothing is drawn", async () => {
  const book = await views.openBook(960);
  const own = await views.openWindow(book.project, 960);
  const other = { label: own.label };
  const shem = hold();
  views.state.held = shem.until;
  views.resize(own.body, 700);
  await wait(300 + MARKED);
  assert.deepEqual([markOf(own.body)?.text, markOf(own.body)?.at], ["ページを描いています…", "top"]);
  assert.equal(says(book.body), null);
  // the next wish waits behind a build that fails, and finds no pages to draw
  const golem = holdGolem();
  views.state.sent.length = 0;
  book.click("act", "build");
  views.commands["plugin:event|emit"]({ event: "aleph:pages-want", payload: { project: book.project, workspace: "/", viewport: { width: 500, ratio: 1, zoom: 1 }, viewer: other.label } } as never);
  await wait(20);
  shem.end();
  await wait(100);
  const drawn = views.drawn.length;
  golem.end({ code: 1, stdout: "", stderr: "組めません" });
  await wait(200);
  assert.equal(views.drawn.length, drawn);
  const told = views.state.sent.filter(({ event, payload }) => event === "aleph:wait" && (payload as { viewer?: string }).viewer === own.label);
  assert.equal((told.at(-1)!.payload as { stage: string | null }).stage, null);
  assert.equal(says(own.body), null);
  await wait(MARKED);
  assert.equal(says(own.body), null);
});

test("ADR 0354 I4, I8: the images of a wish that another took over leave the mark of the last wish", async () => {
  const book = await views.openBook(960);
  const own = await views.openWindow(book.project, 960);
  const [first, second] = [hold(), hold()];
  views.state.held = first.until;
  views.resize(own.body, 700);
  await wait(350);
  views.resize(own.body, 500);
  await wait(350);
  views.state.held = second.until;
  first.end();
  await wait(MARKED);
  assert.equal(says(own.body), "ページを描いています…", "the last wish is still being drawn");
  second.end();
  await settled();
  await wait(100);
  assert.equal(says(own.body), null);
});

test("ADR 0354 I3, I5, I6: a PDF file is drawn with the mark in the middle, again at the top, and none after it is closed", async () => {
  const path = "/files/waits.pdf";
  views.papers.set(path, [{ media: A4, trim: A4 }]);
  const { drawPdf, closePdf } = await views.load("/app/preview/pdf.ts");
  const pane = Object.assign(fakeNode(), { clientWidth: 960 });
  const draw = () => drawPdf(pane, path, "/files", 0, (error: unknown) => assert.fail(String(error)));
  let shem = hold();
  views.state.held = shem.until;
  draw();
  await wait(MARKED);
  assert.deepEqual([markOf(pane)?.text, markOf(pane)?.at], ["ページを描いています…", "middle"]);
  shem.end();
  await settled();
  assert.equal(says(pane), null);
  const shown = pane.querySelector(":scope > .pages");
  assert.ok(shown);

  shem = hold();
  views.state.held = shem.until;
  views.resize(pane, 700);
  await wait(300 + MARKED);
  assert.deepEqual([markOf(pane)?.text, markOf(pane)?.at], ["ページを描いています…", "top"]);
  assert.equal(pane.querySelector(":scope > .pages"), shown);
  shem.end();
  await settled();
  assert.equal(says(pane), null);

  // changed outside: the pane is emptied, as before
  shem = hold();
  views.state.held = shem.until;
  draw();
  await wait(MARKED);
  assert.equal(markOf(pane)?.at, "middle");
  assert.equal(pane.querySelector(":scope > .pages"), null);
  closePdf(pane);
  assert.equal(says(pane), null);
  shem.end();
  await wait(MARKED);
  assert.equal(says(pane), null);
});
