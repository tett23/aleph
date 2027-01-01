import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { clickOn, fakeNode, settled, wait, startViews, type Views } from "./view-fixture.ts";

let views: Views;
let pdf: Awaited<ReturnType<Views["load"]>>;
before(async () => { views = await startViews(); pdf = await views.load("/app/preview/pdf.ts"); });
after(() => views.close());

const open = async (count: number) => {
  const path = `/direct/${Math.random()}.pdf`;
  views.papers.set(path, Array.from({ length: count }, () => ({ media: [8.27, 11.7] as [number, number], trim: [8.27, 11.7] as [number, number] })));
  const pane = Object.assign(fakeNode(), { clientWidth: 800, clientHeight: 600 });
  pdf.drawPdf(pane, path, "/direct", 72, (error: unknown) => assert.fail(String(error)));
  await settled();
  return { pane, close: () => pdf.closePdf(pane) };
};

test("ADR 0274 I4, I5, I8: a one-page PDF skips the failed first stage and uses the full render", async () => {
  views.drawn.length = 0;
  views.state.tempDirs.length = 0;
  const one = await open(1);
  assert.deepEqual(views.drawn.map(({ firstPages }) => firstPages), [4, undefined]);
  assert.equal(views.drawn[0].dir, views.drawn[1].dir);
  assert.equal(views.state.tempDirs.length, 1);
  assert.ok(one.pane.querySelector(":scope > .pages"));
  one.close();
});

test("ADR 0274 I4, I8: four and five pages render the first four, then all, in one directory", async () => {
  for (const count of [4, 5]) {
    views.drawn.length = 0;
    views.state.tempDirs.length = 0;
    const opened = await open(count);
    assert.deepEqual(views.drawn.map(({ firstPages }) => firstPages), [4, undefined]);
    assert.equal(views.drawn[0].dir, views.drawn[1].dir);
    assert.equal(views.state.tempDirs.length, 1);
    assert.ok(opened.pane.querySelector(":scope > .pages"));
    opened.close();
  }
});

test("ADR 0274 I4: the first four pages mount before the full render finishes", async () => {
  views.drawn.length = 0;
  let release!: () => void;
  views.state.fullHeld = new Promise<void>((done) => { release = done; });
  const path = `/direct/${Math.random()}.pdf`;
  views.papers.set(path, Array.from({ length: 5 }, () => ({ media: [8.27, 11.7] as [number, number], trim: [8.27, 11.7] as [number, number] })));
  const pane = Object.assign(fakeNode(), { clientWidth: 800, clientHeight: 600 });
  pdf.drawPdf(pane, path, "/direct", 72, (error: unknown) => assert.fail(String(error)));
  try {
    await wait(50);
    assert.deepEqual(views.drawn.map(({ firstPages }) => firstPages), [4, undefined]);
    assert.ok(pane.querySelector(":scope > .pages"));
    assert.ok(pane.children.find(({ className }) => className === "book-file-head")?.innerHTML.includes("残りのページを描いています"));
  } finally {
    release();
    views.state.fullHeld = null;
    await settled();
    pdf.closePdf(pane);
  }
});

test("ADR 0274 I6: a full-render failure removes the provisional four pages", async () => {
  views.state.fullError = true;
  try {
    const opened = await open(5);
    assert.equal(opened.pane.querySelector(":scope > .pages"), null);
    assert.ok(opened.pane.querySelector(":scope > .pview")?.innerHTML.includes("shem で描けない"));
    opened.close();
  } finally { views.state.fullError = false; }
});

test("ADR 0274 I5: a failed first stage continues to a successful full render", async () => {
  views.state.firstError = true;
  try {
    const opened = await open(5);
    assert.ok(opened.pane.querySelector(":scope > .pages"));
    opened.close();
  } finally { views.state.firstError = false; }
});

test("ADR 0274 I6: canceling a provisional trim restores the stable media pages", async () => {
  const opened = await open(5);
  const head = opened.pane.children.find(({ className }) => className === "book-file-head")!;
  let release!: () => void;
  views.state.fullHeld = new Promise<void>((done) => { release = done; });
  try {
    (head.onclick as (event: unknown) => void)(clickOn("book-mode", "facing"));
    (head.onchange as (event: unknown) => void)({ target: { hasAttribute: (name: string) => name === "data-book-binding", value: "left" } });
    await wait(50);
    assert.ok(head.innerHTML.includes("残りのページを描いています"));
    (head.onclick as (event: unknown) => void)(clickOn("book-mode", "single"));
  } finally {
    release();
    views.state.fullHeld = null;
    await settled();
  }
  assert.ok(opened.pane.querySelector(":scope > .pages"));
  assert.ok(!head.innerHTML.includes("残りのページを描いています"));
  opened.close();
});

test("ADR 0358 I1, I2: provisional text reads only one page and unlocks the fifth after the full stage", async () => {
  const calls: number[] = [];
  views.commands.pdf_text = (args) => {
    const page = Number((args as unknown as { page: number }).page);
    const maxPage = Number((args as unknown as { maxPage: number }).maxPage);
    assert.ok(page <= maxPage);
    calls.push(page);
    return { text: `page ${page}` };
  };
  views.commands.new_pdf_text_stop = () => 1;
  views.commands.stop_pdf_text = () => {};
  let release!: () => void;
  views.state.fullHeld = new Promise<void>((done) => { release = done; });
  const path = `/direct/${Math.random()}.pdf`;
  views.papers.set(path, Array.from({ length: 6 }, () => ({ media: [8.27, 11.7] as [number, number], trim: [8.27, 11.7] as [number, number] })));
  const pane = Object.assign(fakeNode(), { clientWidth: 800, clientHeight: 600 });
  pdf.drawPdf(pane, path, "/direct", 72, (error: unknown) => assert.fail(String(error)));
  try {
    await wait(50);
    const head = pane.children.find(({ className }) => className === "book-file-head")!;
    (head.onclick as (event: unknown) => void)(clickOn("pdf-action", "text"));
    await wait(10);
    assert.deepEqual(calls, [1]);
    assert.ok(head.innerHTML.includes("4 ページまで準備済み"));
    for (let i = 0; i < 4; i++) {
      (head.onclick as (event: unknown) => void)(clickOn("pdf-action", "next"));
      await wait(10);
    }
    assert.deepEqual(calls, [1, 2, 3, 4]);
    release();
    views.state.fullHeld = null;
    await wait(50);
    assert.ok(head.innerHTML.includes("4 / 6"));
    (head.onclick as (event: unknown) => void)(clickOn("pdf-action", "next"));
    await wait(10);
    assert.deepEqual(calls, [1, 2, 3, 4, 5]);
  } finally {
    if (views.state.fullHeld) { release(); views.state.fullHeld = null; }
    pdf.closePdf(pane);
  }
});

test("ADR 0358 I2, I4: a late old page is discarded and a limited page offers the PDF app", async () => {
  let finish!: (value: { text: string }) => void;
  const pending = new Promise<{ text: string }>((done) => { finish = done; });
  const called: number[] = [];
  const stopped: number[] = [];
  views.commands.new_pdf_text_stop = () => 7;
  views.commands.stop_pdf_text = (args) => { stopped.push(Number((args as unknown as { stop: number }).stop)); };
  views.commands.pdf_text = (args) => {
    const page = Number((args as unknown as { page: number }).page);
    called.push(page);
    return page === 1 ? pending : { reason: "limit" };
  };
  const opened = await open(5);
  try {
    const head = opened.pane.children.find(({ className }) => className === "book-file-head")!;
    (head.onclick as (event: unknown) => void)(clickOn("pdf-action", "text"));
    await wait(10);
    (head.onclick as (event: unknown) => void)(clickOn("pdf-action", "next"));
    finish({ text: "old page" });
    await wait(20);
    const body = opened.pane.children.find(({ className }) => className === "pdf-text-view")!.children[1];
    assert.deepEqual(called, [1, 2]);
    assert.deepEqual(stopped, [7]);
    assert.match(body.children[0].textContent, /^error\[A11028\]: このページの本文を読み取れません。.*（error\[A11032\]: 出力の上限を超えました）$/);
    assert.equal(body.children[1].textContent, "既定の PDF アプリで開く");
  } finally { finish({ text: "old page" }); opened.close(); }
});

test("ADR 0358 I1, I2: an invalidated stop number is released before the next page starts", async () => {
  let giveStop!: (id: number) => void;
  const firstStop = new Promise<number>((done) => { giveStop = done; });
  let requested = 0;
  const stopped: number[] = [];
  const pages: number[] = [];
  views.commands.new_pdf_text_stop = () => ++requested === 1 ? firstStop : 2;
  views.commands.stop_pdf_text = (args) => { stopped.push(Number((args as unknown as { stop: number }).stop)); };
  views.commands.pdf_text = (args) => {
    pages.push(Number((args as unknown as { page: number }).page));
    return { text: "ready" };
  };
  const opened = await open(5);
  try {
    const head = opened.pane.children.find(({ className }) => className === "book-file-head")!;
    (head.onclick as (event: unknown) => void)(clickOn("pdf-action", "text"));
    await wait(10);
    (head.onclick as (event: unknown) => void)(clickOn("pdf-action", "next"));
    giveStop(1);
    await wait(20);
    assert.deepEqual(stopped, [1]);
    assert.deepEqual(pages, [2]);
  } finally { giveStop(1); opened.close(); }
});
