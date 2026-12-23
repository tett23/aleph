import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { chooseFormat, clickOn, fakeElement, outputFixture, settle } from "./output-fixture.ts";

type View = typeof import("./publication-view.ts");

let fixture: Awaited<ReturnType<typeof outputFixture>>;
let view: View;
before(async () => {
  fixture = await outputFixture();
  view = (await fixture.load("/app/preview/publication-view.ts")) as View;
});
after(() => fixture.close());

/** One head and one body, as in the preview tab. */
const region = () => {
  const head = fakeElement();
  const body = fakeElement();
  const redraws: string[] = [];
  return {
    head,
    body,
    redraws,
    status: () => head.querySelector("[data-preview-status]")?.textContent,
    draw: async (project: string, save: () => Promise<void> = async () => {}, unsaved = false) => {
      const ctx = { config: { golemPath: `/golem${project}` }, commands: [], store: { get: () => ({}) } };
      void view.drawPublicationOutput(
        head as unknown as HTMLElement,
        body as unknown as HTMLElement,
        ctx as unknown as Parameters<View["drawPublicationOutput"]>[2],
        project,
        unsaved,
        save,
        () => void redraws.push(project),
      );
      await settle();
    },
  };
};

const pagesOf = (body: ReturnType<typeof fakeElement>) => body.querySelector(".pub-pages");

test("ADR 0343 I1: one draw of one book shows its pages and 最新", async () => {
  const { body, draw, status } = region();
  await draw("/one");
  await fixture.answer("build", "/one");
  await fixture.answer("pages", "/one");
  assert.equal(pagesOf(body)?.children.length, 1);
  assert.match(body.innerHTML, /出力情報/);
  assert.equal(status(), "最新");
});

test("ADR 0343 I1: a build that ends after another book is drawn leaves that book's status", async () => {
  const { body, draw, status } = region();
  await draw("/build-a");
  await draw("/build-b");
  await fixture.answer("build", "/build-a");
  assert.equal(status(), "出力中…");
  assert.match(body.innerHTML, /出力中…/);
  assert.equal(view.getPublicationSession("/build-a").state.status, "fresh", "the result is still recorded for its book");
});

test("ADR 0343 I1: a build that fails after another book is drawn leaves that book's region", async () => {
  const { body, draw, status } = region();
  await draw("/fail-a");
  await draw("/fail-b");
  await fixture.refuse("build", "/fail-a", "A の理由");
  assert.equal(status(), "出力中…");
  assert.doesNotMatch(body.innerHTML, /A の理由/);
  assert.equal(view.getPublicationSession("/fail-a").state.status, "failed");
});

test("ADR 0343 I1: pages that end after another book failed leave its reason", async () => {
  const { body, draw, status } = region();
  await draw("/pages-a");
  await fixture.answer("build", "/pages-a");
  await draw("/pages-b");
  await fixture.refuse("build", "/pages-b", "B の理由");
  await fixture.answer("pages", "/pages-a");
  assert.match(body.innerHTML, /B の理由/);
  assert.equal(pagesOf(body), null);
  assert.equal(status(), "更新失敗");
});

test("ADR 0343 I2: another book's pages leave at once", async () => {
  const { head, body, draw } = region();
  await draw("/shown-a");
  await fixture.answer("build", "/shown-a");
  await fixture.answer("pages", "/shown-a");
  fixture.slowTargets.add("/shown-b");
  await draw("/shown-b");
  assert.equal(head.innerHTML, "");
  assert.match(body.innerHTML, /出力中…/);
  await fixture.answer("targets", "/shown-b");
  assert.equal(fixture.waits("build", "/shown-b"), 1);
  assert.equal(pagesOf(body), null);
  assert.doesNotMatch(body.innerHTML, /出力情報/);
});

test("ADR 0343 I2: the same book's pages stay while it is drawn again", async () => {
  const { body, draw } = region();
  await draw("/again");
  await fixture.answer("build", "/again");
  await fixture.answer("pages", "/again");
  const shown = pagesOf(body);
  assert.notEqual(shown, null);
  await draw("/again");
  assert.equal(pagesOf(body), shown);
});

test("ADR 0343 I1, I3: the first pages of a book drawn, left and drawn again do not replace the second ones", async () => {
  const { body, draw, status } = region();
  await draw("/back-a");
  await fixture.answer("build", "/back-a");
  await draw("/back-b");
  await draw("/back-a");
  await fixture.answer("build", "/back-a");
  assert.equal(fixture.waits("pages", "/back-a"), 2);
  await fixture.answer("pages", "/back-a"); // the first draw's
  assert.equal(pagesOf(body), null);
  await fixture.answer("pages", "/back-a");
  assert.equal(pagesOf(body)?.children.length, 1);
  assert.equal(status(), "最新");
});

test("ADR 0343 I1, I3: the last answer of a left draw does not replace the pages shown", async () => {
  const { body, draw } = region();
  await draw("/last-a");
  await fixture.answer("build", "/last-a");
  await draw("/last-b");
  await draw("/last-a");
  await fixture.refuse("build", "/last-a", "二回目の理由");
  await fixture.answer("pages", "/last-a");
  assert.match(body.innerHTML, /二回目の理由/);
  assert.equal(pagesOf(body), null);
});

test("ADR 0343 I1, I3: a PDF's pages do not appear after EPUB 3.3 is chosen", async () => {
  const { head, body, draw } = region();
  await draw("/format");
  await fixture.answer("build", "/format");
  head.onchange!(chooseFormat("Epub33"));
  await settle();
  await fixture.answer("pages", "/format");
  assert.equal(pagesOf(body), null);
  await fixture.refuse("build", "/format", "EPUB の理由");
  assert.match(body.innerHTML, /EPUB の理由/);
});

test("ADR 0343 I3: a second switch of the Markdown view during the read is the one shown", async () => {
  const { body, draw } = region();
  view.getPublicationSession("/md").format = "Markdown";
  const file = "/cache/md/book.md";
  await draw("/md");
  await fixture.answer("build", "/md");
  await fixture.answer("read", file);
  body.onclick!(clickOn("md-mode", "raw"));
  await settle();
  await fixture.answer("build", "/md");
  body.onclick!(clickOn("md-mode", "render"));
  await settle();
  await fixture.answer("build", "/md");
  assert.equal(fixture.waits("read", file), 2);
  const shown = body.innerHTML;
  await fixture.answer("read", file); // of the first switch
  assert.equal(body.innerHTML, shown);
  await fixture.answer("read", file);
  assert.match(body.innerHTML, /data-md-mode="render" class="on"/);
  assert.match(body.innerHTML, /pub-md-rendered/);
});

test("ADR 0343 I1: a switch pressed on the old Markdown does not stop the draw under way", async () => {
  const { body, draw } = region();
  view.getPublicationSession("/md-old").format = "Markdown";
  const file = "/cache/md-old/book.md";
  await draw("/md-old");
  await fixture.answer("build", "/md-old");
  await fixture.answer("read", file);
  await draw("/md-old");
  body.onclick!(clickOn("md-mode", "raw"));
  await settle();
  await fixture.answer("build", "/md-old");
  await fixture.answer("read", file);
  assert.match(body.innerHTML, /data-md-mode="raw" class="on"/);
});

test("ADR 0343 I1, I4: a draw left while it waits for the targets starts no build", async () => {
  const { body, draw } = region();
  fixture.slowTargets.add("/targets-a");
  await draw("/targets-a");
  await draw("/targets-b");
  await fixture.refuse("build", "/targets-b", "B の理由");
  await fixture.answer("targets", "/targets-a");
  assert.equal(fixture.waits("build", "/targets-a"), 0);
  assert.match(body.innerHTML, /B の理由/);
});

test("ADR 0343 I4: a draw left while it waits for the project's earlier build starts no build", async () => {
  const { draw } = region();
  await draw("/queue-a");
  await draw("/queue-a");
  await draw("/queue-b");
  await fixture.answer("build", "/queue-a");
  assert.equal(fixture.waits("build", "/queue-a"), 0);
});

test("ADR 0343 I1: pages that end after the text is shown leave the text", async () => {
  const { head, body, draw } = region();
  await draw("/text");
  await fixture.answer("build", "/text");
  view.beginPreviewDraw(body as unknown as HTMLElement, null);
  head.innerHTML = "本文の見出し";
  body.innerHTML = "本文";
  await fixture.answer("pages", "/text");
  assert.equal(head.innerHTML, "本文の見出し");
  assert.equal(body.innerHTML, "本文");
});

test("ADR 0343 I1: the head of a left draw does nothing", async () => {
  const { head, body, draw, redraws } = region();
  await draw("/head");
  await fixture.refuse("build", "/head", "理由");
  view.beginPreviewDraw(body as unknown as HTMLElement, null);
  head.onclick!(clickOn("pub-act", "refresh"));
  head.onclick!(clickOn("pub-back", "plain"));
  head.onchange!(chooseFormat("Markdown"));
  await settle();
  assert.equal(fixture.waits("build", "/head"), 0);
  assert.equal(view.getPublicationSession("/head").format, "PdfX4");
  assert.deepEqual(redraws, []);
});

test("ADR 0343 I1: 保存して更新 draws the preview tab again once the save ends, not the book it was pressed on", async () => {
  const { head, draw, redraws } = region();
  let saved = () => {};
  await draw("/save-a", () => new Promise((done) => { saved = done; }), true);
  await fixture.refuse("build", "/save-a", "理由");
  head.onclick!(clickOn("pub-act", "save-refresh"));
  await draw("/save-b");
  assert.deepEqual(redraws, []);
  saved();
  await settle();
  assert.deepEqual(redraws, ["/save-a"]);
  assert.equal(fixture.waits("build", "/save-a"), 0);
  assert.equal(fixture.waits("build", "/save-b"), 1);
});
