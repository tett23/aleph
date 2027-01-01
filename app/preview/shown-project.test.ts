// 「表示するもの」 of the page preview (docs/adr/0355): the choice by itself, and the preview mounted
// with stand-ins for the elements and for shem.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { buildMap, indexOf, pageRuns, rectPt, touchingRuns } from "./layout-map-fixture.ts";
import { chooseProject, keptChoice, projectOptions, projectShown, type ProjectChoice } from "./shown-project.ts";
import { previewDir, settled, startViews, wait, type FakeNode, type Views } from "./view-fixture.ts";

/** Where the pages of the project are placed. */
const pagesDir = (project: string) => previewDir(project, { kind: "pdf", sourceMap: true });

const BOOK = "/w/book";
const JACKET = `${BOOK}/cover/jacket`;
const CASE = `${BOOK}/cover/case`;
const PROJECTS = [BOOK, CASE, JACKET, "/w/other"];
const gm = (project: string) => ({ kind: "gm", project });
const style = (project: string) => ({ kind: "toml", project });

test("ADR 0355 I1, I3: the options are the book and the projects inside it by path, and none for a book by itself", () => {
  const options = [{ value: BOOK, label: "本" }, { value: CASE, label: "cover/case" }, { value: JACKET, label: "cover/jacket" }];
  for (const project of [BOOK, CASE, JACKET]) assert.deepEqual(projectOptions(project, PROJECTS), options);
  assert.deepEqual(projectOptions("/w/other", PROJECTS), []);
  assert.deepEqual(projectOptions(BOOK, []), []);
});

test("ADR 0355 I2, I4: every order of three sheets after a choice keeps it until a sheet of another project is shown", () => {
  const sheets = [gm(BOOK), gm(CASE), gm(JACKET), style(BOOK), style(JACKET), { kind: "gm", project: null }, null];
  const own = sheets.filter((doc) => doc?.kind === "gm" && doc.project);
  for (const from of own) for (const to of [BOOK, CASE, JACKET]) {
    const first = chooseProject(from!.project!, to);
    assert.equal(first === null, to === from!.project);
    for (const a of sheets) for (const b of sheets) for (const c of sheets) {
      let choice: ProjectChoice = first;
      let ended = first === null;
      for (const doc of [a, b, c]) {
        choice = keptChoice(choice, doc, PROJECTS);
        ended ||= own.includes(doc) && doc!.project !== from!.project;
        assert.deepEqual(choice, ended ? null : first);
        if (own.includes(doc)) assert.equal(projectShown(choice, doc), ended ? doc!.project : to);
      }
    }
  }
});

test("ADR 0355 I1: a choice ends when the project shown leaves the tree", () => {
  const choice = chooseProject(BOOK, JACKET);
  assert.deepEqual(keptChoice(choice, gm(BOOK), PROJECTS), choice);
  assert.equal(keptChoice(choice, gm(BOOK), [BOOK, CASE]), null);
});

// ---- the preview ----

let views: Views;
before(async () => { views = await startViews(); });
after(() => views.close());

type Doc = { path: string; project: string; kind: string; workspace: string; text: string; saved: string };
type State = { open: Doc[]; panes: { active: number; tabs: { open: Doc[] }[] }[]; composeMode: string };
const TEXT = "甲乙丙丁";

/** The tab of a new book with a jacket and a case, and what the tests do to it. */
const openCovers = async () => {
  const opened = await views.openBook(500);
  const { project: book, ctx, head, body } = opened;
  const jacket = `${book}/cover/jacket`;
  const cover = `${book}/cover/case`;
  const store = ctx.store as { get: () => State };
  const toasts: string[] = [];
  Object.assign(ctx, { projects: [book, cover, jacket], toast: (text: string) => { toasts.push(text); } });
  (ctx.view as { previewProjectsRead: () => void }).previewProjectsRead();
  await settled();
  const Button = (globalThis as unknown as { HTMLButtonElement: { prototype: object } }).HTMLButtonElement;
  const place = () => /data-preview-project[\s\S]*?<\/button>/.exec(head.innerHTML)?.[0].replace(/^[^>]*>/, "").replace(/<[^>]*>/g, "").trim() ?? null;
  return {
    ...opened, book, jacket, cover, toasts, store, place,
    /** The project whose images are in the pane now, by the last drawing. */
    drawnFor: () => views.drawn.at(-1)?.pdf.replace(/\/book\.pdf$/, "") ?? null,
    choose: async (value: string) => {
      const target = Object.assign(Object.create(Button.prototype), { dataset: { previewProject: "" }, value, closest: () => null });
      head.onchange!({ target });
      await settled();
    },
    open: async (path: string, project: string, kind = "gm") => {
      const doc = { path, project, kind, workspace: "/", text: TEXT, saved: TEXT };
      const s = store.get();
      s.open = [doc];
      s.panes[0].tabs[0].open = [doc];
      ctx.refresh();
      await settled();
      return doc;
    },
    body: body as FakeNode & { scrollTop: number },
  };
};

test("ADR 0355 I3: a book with no project inside has no choice in the head", async () => {
  const { head, ctx } = await views.openBook(500);
  assert.doesNotMatch(head.innerHTML, /data-preview-project/);
  Object.assign(ctx, { projects: ["/elsewhere"] });
  ctx.refresh();
  assert.doesNotMatch(head.innerHTML, /data-preview-project/);
});

test("ADR 0355 I1, I4: choosing the jacket draws its pages, and the sheet and what ⇧⌘B builds stay the chapter's", async () => {
  const b = await openCovers();
  assert.equal(b.place(), "本");
  const before = b.store.get();
  const sheets = JSON.stringify(before.open);
  await b.choose(b.jacket);
  assert.equal(b.drawnFor(), pagesDir(b.jacket));
  assert.equal(b.place(), "cover/jacket");
  assert.equal(JSON.stringify(b.store.get().open), sheets);
  assert.equal((b.ctx.view as { previewedProject: () => string }).previewedProject(), b.jacket);
  // another chapter of the book, and a file without pages between them
  await b.open(`${b.book}/b.gm`, b.book);
  assert.equal(b.place(), "cover/jacket");
  await b.open(`${b.jacket}/style.toml`, b.jacket, "toml");
  await b.open(`${b.book}/a.gm`, b.book);
  assert.equal(b.place(), "cover/jacket");
  // a sheet of the case shows the case
  await b.open(`${b.cover}/case.gm`, b.cover);
  assert.equal(b.place(), "cover/case");
  assert.equal(b.drawnFor(), pagesDir(b.cover));
  // and the choice does not come back with the chapter
  await b.open(`${b.book}/a.gm`, b.book);
  assert.equal(b.place(), "本");
});

test("ADR 0355 I1: the chapter's pages come back when the folder of the project shown is deleted", async () => {
  const b = await openCovers();
  await b.choose(b.jacket);
  Object.assign(b.ctx, { projects: [b.book, b.cover] });
  (b.ctx.view as { previewProjectsRead: () => void }).previewProjectsRead();
  await settled();
  assert.equal(b.place(), "本");
});

test("ADR 0355 I4: a sheet of a cover can show the book, and a page of the jacket opens its sheet with the jacket still shown", async () => {
  const b = await openCovers();
  await b.open(`${b.jacket}/jacket.gm`, b.jacket);
  assert.equal(b.place(), "cover/jacket");
  await b.choose(b.book);
  assert.equal(b.place(), "本");
  await b.choose(b.jacket);
  await b.open(`${b.book}/a.gm`, b.book);
  assert.equal(b.place(), "本");
  await b.choose(b.jacket);
  const drawings = views.drawn.length;
  await b.open(`${b.jacket}/jacket.gm`, b.jacket);
  assert.equal(b.place(), "cover/jacket");
  assert.equal(views.drawn.length, drawings);
});

test("ADR 0355 I5: while the jacket is shown the caret of a chapter does not move the pages, and ページへ goes back to the chapter's", async () => {
  const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TEXT)))].map((n) => n.toString(16).padStart(2, "0")).join("");
  const map = buildMap({ "a.gm": TEXT }, [{ runs: [{ file: "a.gm", from: 0, to: 4, rect: rectPt(40, 540, 88, 552) }] }], "a".repeat(64), { "manuscript:a.gm": sha });
  const asked: string[] = [];
  Object.assign(views.commands, {
    layout_map_open: async () => indexOf(map, 1),
    layout_map_page: async () => pageRuns(map, 1),
    layout_map_touching: async (a: unknown) => { asked.push("touching"); const { file, start, end } = a as { file: string; start: number; end: number }; return touchingRuns(map, file, start, end); },
    layout_map_columns: async () => [],
    layout_map_close: async () => {},
  });
  const b = await openCovers();
  const doc = await b.open(`${b.book}/a.gm`, b.book);
  const editor = { text: () => TEXT, range: () => ({ from: 1, to: 1 }), composing: () => false };
  Object.assign(b.ctx, { editors: new Map([[doc.path, editor]]) });
  const commands = b.ctx.commands as { id: string; run: (c: unknown) => void }[];
  const run = (id: string) => commands.find((c) => c.id === id)!.run(b.ctx);
  const caret = async () => {
    (b.ctx.canvasCaret as ((at: object) => void)[]).forEach((f) => f({ path: doc.path, from: 1, to: 1 }));
    await wait(220);
  };
  run("preview.follow.on");
  await caret();
  assert.ok(asked.length > 0, "the chapter's own pages are asked for the caret");
  await b.choose(b.jacket);
  asked.length = 0;
  b.body.scrollTop = 7;
  await caret();
  assert.deepEqual(asked, []);
  assert.equal(b.body.scrollTop, 7);
  assert.equal(b.place(), "cover/jacket");
  run("preview.toPage");
  await settled();
  assert.equal(b.place(), "本");
  assert.deepEqual(asked, ["touching"]);
  assert.deepEqual(b.toasts, []);
  run("preview.follow.off");
});

test("ADR 0355 I4: a window opened while the jacket is shown keeps the jacket", async () => {
  const b = await openCovers();
  await b.choose(b.jacket);
  const window = await views.openWindow(b.jacket, 400);
  await b.open(`${b.cover}/case.gm`, b.cover);
  assert.equal(b.place(), "cover/case");
  assert.ok(window.pages());
  assert.ok(views.drawn.some(({ pdf }) => pdf.startsWith(pagesDir(b.jacket))));
});

/** The projects that golem builds a PDF of, in order, while `run` goes on. */
const builds = async (run: () => unknown) => {
  const { tool, build_page_preview: build } = views.commands;
  const of: string[] = [];
  views.commands.tool = (a) => {
    const { name, args, cwd } = a as unknown as { name: string; args: string[]; cwd: string };
    if (name === "golem" && args[args.indexOf("--target") + 1] === "pdf") of.push(cwd);
    return tool(a);
  };
  views.commands.build_page_preview = (a) => {
    if (a.output.kind === "pdf") of.push(a.project);
    return build(a);
  };
  try {
    await run();
    await settled();
    await settled();
  } finally {
    Object.assign(views.commands, { tool, build_page_preview: build });
  }
  return of;
};

test("ADR 0355 I4: while the jacket is shown ⇧⌘B builds the book of the chapter", async () => {
  const b = await openCovers();
  await b.choose(b.jacket);
  const { mountProjectBuild } = await views.load("/app/projectbuildmount.ts");
  const { uiState } = await views.load("/app/uistate.ts");
  uiState().set("buildOptions", { target: "pdf" });
  mountProjectBuild(b.ctx);
  const build = (b.ctx.commands as { id: string; run: (c: unknown) => void }[]).find((c) => c.id === "project.build")!;
  assert.deepEqual(await builds(() => build.run(b.ctx)), [b.book]);
  assert.equal(b.place(), "cover/jacket");
});

test("ADR 0355 A3: a saved style or manuscript of the jacket composes the jacket alone, and a saved .emet the book too", async () => {
  const b = await openCovers();
  await b.choose(b.jacket);
  Object.assign(b.ctx.config, { rebuildOnSave: true });
  const heard: ((now: object, prev: object, action: object) => void)[] = [];
  Object.assign(b.store, { subscribe: (f: (typeof heard)[number]) => { heard.push(f); } });
  const { mountPreview } = await views.load("/app/preview/mount.ts");
  Object.assign(b.ctx, { commands: [] });
  mountPreview(b.ctx);
  let saves = 0;
  const save = (path: string, project: string, kind: string) => builds(() => {
    const doc = { path, project, kind, workspace: "/", text: `${++saves}`, saved: "" };
    const at = (one: object) => ({ ...b.store.get(), panes: [{ active: 0, tabs: [{ id: 1, open: [one], focus: 0, plot: null }] }, b.store.get().panes[1]] });
    heard.forEach((f) => f(at({ ...doc, saved: doc.text }), at(doc), { type: "saved", path, text: doc.text, pageSave: "explicit" }));
  });
  assert.deepEqual(await save(`${b.jacket}/style.toml`, b.jacket, "toml"), [b.jacket]);
  assert.deepEqual(await save(`${b.jacket}/jacket.gm`, b.jacket, "gm"), [b.jacket]);
  assert.deepEqual((await save(`${b.jacket}/flap.emet`, b.jacket, "emet")).sort(), [b.book, b.jacket]);
  assert.deepEqual(await save(`${b.book}/style.toml`, b.book, "toml"), [b.book]);
});
