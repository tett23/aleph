// Where a window of its own and the 3D book look for what a preview built (docs/adr/0377).
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { previewDir, settled, startViews, wait, type FakeNode, type Views } from "./view-fixture.ts";

let views: Views;
before(async () => {
  views = await startViews();
  // the one image of a chapter, as the browser's parser gives it
  const DOMParser = function () {
    return { parseFromString: (html: string) => ({ body: { childNodes: [{ nodeType: 1, tagName: "IMG", attributes: [{ name: "data-src", value: html }, { name: "src", value: "./images/b.png" }, { name: "alt", value: "図" }], childNodes: [] }] } }) };
  };
  Object.assign(globalThis, { DOMParser, Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 } });
});
after(() => views.close());

/** All the HTML written in the element. */
const text = (of: FakeNode): string => of.innerHTML + of.children.map(text).join("");

/** What the text window draws of the image, when the window that sent the text says `project`. */
const drawn = async (own: Awaited<ReturnType<Views["openWindow"]>>, project: string, image: string, generation: number) => {
  views.commands["plugin:event|emit"]({
    event: "aleph:plain",
    payload: { target: { mode: "plain", workspace: "/", project, paths: [`${project}/a.gm`], vertical: false }, generation, sections: [{ path: `${project}/a.gm`, title: "a", html: image }] },
  } as never);
  await wait(50);
  await settled();
  return text(own.body);
};

test("ADR 0377 I8: the text window asks Rust for the folder of the previews, and draws the images there", async () => {
  const project = "/w/book";
  const own = await views.openWindow(project, 620, "plain");
  const root = previewDir(project, { kind: "html" });
  assert.match(await drawn(own, project, `${root}/images/a.png`, 1), new RegExp(`data-src="${root}/images/a.png"`));
  for (const [at, outside] of ["/cache/other/a.png", "/etc/a.png"].entries()) {
    const html = await drawn(own, project, outside, at + 2);
    assert.doesNotMatch(html, /data-src/, outside);
    assert.match(html, /class="img-alt"/, outside);
  }
});

test("ADR 0377 I5, I8: the main window takes the images of the text from beside its chapters in the cache", async () => {
  const book = await views.openBook(960);
  const root = previewDir(book.project, { kind: "html" });
  const { read_text: read } = views.commands;
  views.commands.read_text = (a) => (a.path === `${root}/a.html` ? "<body></body>" : read(a));
  try {
    (book.ctx as unknown as { store: { get: () => { previewMode: string } } }).store.get().previewMode = "plain";
    book.ctx.refresh();
    await settled();
    await settled();
  } finally {
    views.commands.read_text = read;
  }
  assert.match(text(book.body), new RegExp(`data-src="${root}/images/b.png"`));
});

test("ADR 0377 I5: the covers for the 3D book are looked for beside the pages of the preview, not in build/", async () => {
  const { findCoverCandidates } = await views.load("/app/preview/book3d-host.ts");
  const dir = previewDir("/w/book", { kind: "pdf", sourceMap: true });
  assert.deepEqual(await findCoverCandidates("/w/book", "/shown.pdf"), [{ label: "book.pdf", path: `${dir}/book.pdf` }]);
  assert.deepEqual(await findCoverCandidates("/w/book", `${dir}/book.pdf`), []);
});
