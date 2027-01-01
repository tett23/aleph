// The pages of the open sheet alone (docs/adr/0361), on the real clock: the preview tab is mounted with stand-ins for
// the elements, and a language server that answers when a test says so.
import assert from "node:assert/strict";
import test, { after, afterEach, before } from "node:test";
import type { SheetPdfParams, SheetPdfResult, SheetSupport } from "./sheet-preview.ts";
import { markOf, previewDir, settled, startViews, wait, type FakeNode, type Views } from "./view-fixture.ts";

let views: Views;
let whole = 0;
const windows: string[] = [];
before(async () => {
  views = await startViews();
  const w = globalThis.window as unknown as { setTimeout: (fn: () => void, ms: number) => unknown };
  const real = w.setTimeout;
  // the 60 s before the whole is built behind the sheet pass in 600 ms
  w.setTimeout = (fn, ms) => real(fn, ms > 50_000 ? ms / 100 : ms);
  views.commands["plugin:window|get_all_windows"] = () => windows;
  // the text preview builds HTML with golem after a save: only the PDF of the whole is counted
  const build = views.commands.build_page_preview;
  views.commands.build_page_preview = (a) => (a.output.kind === "html" ? { code: 0, stdout: "", stderr: "[]", dir: "/t", files: [] } : build(a));
  fresh();
});
after(() => views.close());
const golemBuilds = () => { whole++; return Promise.resolve({ code: 0, stdout: "", stderr: "[]" }); };
const fresh = () => {
  whole = 0;
  windows.length = 0;
  Object.assign(views.state, { golem: golemBuilds, held: null, images: null });
  views.commands.approved_sheet_fonts = () => [];
  views.commands.approve_sheet_fonts = () => { throw new Error("no font is asked for"); };
};
afterEach(fresh);

type Ask = { params: SheetPdfParams; signal: AbortSignal; answer: (given: SheetPdfResult) => void; fail: (reason: Error) => void };
const built = (params: SheetPdfParams, more: Partial<Extract<SheetPdfResult, { kind: "built" }>> = {}): SheetPdfResult => ({
  kind: "built", pdf: `${params.outputDir}/sheet.pdf`, layoutMap: `${params.outputDir}/layout-map.json`,
  firstPage: { physical: 5, shown: "5" }, pageNumbers: "current", position: "current", ...more,
});

type Options = { supported?: SheetSupport; scope?: "all" | "sheet" | null; held?: boolean; first?: string; more?: Parameters<typeof built>[1]; config?: object };
const open = async ({ supported = true, scope = "sheet", held = false, first = "a.gm", more = {}, config = {} }: Options = {}) => {
  const asks: Ask[] = [];
  const told: { message: string }[] = [];
  const listeners = new Set<(project: string) => void>();
  const server = { supported, held, more };
  /** What the server is sent, in order. */
  const sent: string[] = [];
  const ctx = {
    config: { dpi: 0, golemPath: "", rebuildOnSave: true, ...config },
    notify: (one: { message: string }) => { told.push(one); return { id: 1, dismiss() {}, update() {} }; },
    lspFilesChanged: (project: string, files: { path: string; change: string }[]) =>
      files.forEach(({ path, change }) => sent.push(`${change} ${path.slice(project.length + 1)}`)),
    sheetServer: {
      supported: () => server.supported,
      request: (_: string, params: SheetPdfParams, signal: AbortSignal) => new Promise<SheetPdfResult>((answer, fail) => {
        asks.push({ params, signal, answer, fail });
        sent.push("golem/sheetPdf");
        if (!server.held) answer(built(params, server.more));
      }),
      onRefresh: (listener: (project: string) => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
  };
  const book = await views.openBook(960, { ctx, first, kept: scope ? { pageScopes: new Proxy({}, { get: () => scope, ownKeys: () => [] }) } : {} });
  const path = `${book.project}/a.gm`;
  const docs = (text: string, saved: string) => {
    const s = (book.ctx.store as { get: () => { open: object[]; panes: { tabs: { open: object[] }[] }[] } }).get();
    const doc = { ...s.open[0], text, saved };
    const panes = structuredClone(s.panes);
    panes[0].tabs[0].open = [doc];
    return { open: [doc], panes };
  };
  return {
    ...book, asks, told, server, sent, path,
    type: (text: string) => book.tell({ type: "edit", path, text }, docs(text, "")),
    save: (text: string, pageSave: "explicit" | "automatic" = "explicit") => book.tell({ type: "saved", path, text, pageSave }, docs(text, text)),
    /** Another file of the project takes the place of the open one. */
    show: (name: string) => {
      const now = docs("", "");
      Object.assign(now.open[0], { path: `${book.project}/${name}`, kind: name.endsWith(".gm") ? "gm" : "toml" });
      book.tell({ type: "open" }, now);
    },
    saveShown: (name: string, text: string) => {
      const now = docs(text, text);
      Object.assign(now.open[0], { path: `${book.project}/${name}` });
      book.tell({ type: "saved", path: `${book.project}/${name}`, text, pageSave: "explicit" }, now);
    },
    /** The server has evaluated the whole book, or another one took its place (docs/adr/0372). */
    settle: (project = book.project) => listeners.forEach((listener) => listener(project)),
    /** The band under the pages. */
    band: () => (book.body as FakeNode).next.find((one) => one.className === "numbers-note")!.textContent,
    says: () => (book.head.querySelector("[data-sheet-status]") as FakeNode).textContent,
    sheetPages: () => (book.pages() as FakeNode | null)?.dataset.generation?.startsWith("sheet/") ?? false,
  };
};
test("ADR 0377 I7: the sheet of a book that was not built whole gives no page values", async () => {
  const { exists } = views.commands;
  const asked: string[] = [];
  views.commands.exists = (a) => { if (!a.path.endsWith("/page-values.json")) return true; asked.push(a.path); return false; };
  try {
    const book = await open();
    assert.equal(book.asks.length, 1);
    assert.equal("pageValues" in book.asks[0].params, false);
    assert.deepEqual(asked, [`${previewDir(book.project, { kind: "pdf", sourceMap: true })}/page-values.json`]);
  } finally {
    views.commands.exists = exists;
  }
});

/** What is remembered of the choices made, by project. */
const scopes = (book: { kept: Map<string, unknown> }) => Object.values(book.kept.get("pageScopes") ?? {});
const button = (head: FakeNode, attribute: string) => new RegExp(`<button[^>]*${attribute}[^>]*>`).exec(head.innerHTML)?.[0] ?? "";

test("ADR 0361 I4: the sheet is asked for into the app's folders, and its pages are shown without a build of the whole", async () => {
  const book = await open();
  assert.equal(book.asks.length, 1);
  const { params } = book.asks[0];
  assert.match(params.textDocument.uri, /\/a\.gm$/);
  assert.match(params.outputDir, /^\/t\//);
  assert.equal(params.pageValues, `${previewDir(book.project, { kind: "pdf", sourceMap: true })}/page-values.json`);
  assert.ok(book.sheetPages());
  assert.equal(views.drawn.at(-1)?.pdf, `${params.outputDir}/sheet.pdf`);
  assert.equal(whole, 0);
  assert.equal(book.says(), "");
  book.click("act", "build");
  await settled();
  assert.equal(book.asks.length, 2);
  assert.notEqual(book.asks[1].params.outputDir, params.outputDir, "the PDF shown is not written over");
  assert.equal(whole, 0);
});

test("ADR 0361 I3: the head says which of the page numbers and the start of the page are provisional", async () => {
  const book = await open({ more: { pageNumbers: "none", position: "provisional" } });
  assert.equal(book.says(), "ページ番号はまだ決まっていません。ページの始まりの位置は仮です");
  book.server.more = { pageNumbers: "provisional" };
  book.click("act", "build");
  await settled();
  assert.equal(book.says(), "ページ番号は前の全体の組版のものです");
});

test("ADR 0361 I4: an edit asks 300 ms after the last one, and ⌘S asks at once", async () => {
  const book = await open();
  book.type("1");
  await wait(200);
  book.type("12");
  await wait(200);
  assert.equal(book.asks.length, 1, "the input has not stopped for 300 ms");
  await wait(200);
  assert.equal(book.asks.length, 2);
  await settled();
  book.type("123");
  book.save("123");
  await wait(50);
  assert.equal(book.asks.length, 3);
  await settled();
  assert.equal(book.asks.length, 3, "the wait of the edit is over too");
  book.save("123");
  await settled();
  assert.equal(book.asks.length, 3, "nothing changed");
});

test("ADR 0361 I4: a new request stops the older, whose late answer is not shown", async () => {
  const book = await open();
  const shown = book.pages();
  book.server.held = true;
  book.type("1");
  await settled();
  book.type("12");
  await settled();
  assert.equal(book.asks.length, 3);
  assert.equal(book.asks[1].signal.aborted, true);
  const drawn = views.drawn.length;
  book.asks[1].answer(built(book.asks[1].params));
  await settled();
  assert.equal(views.drawn.length, drawn);
  assert.equal(book.pages(), shown);
  book.asks[2].answer(built(book.asks[2].params));
  await settled();
  assert.equal(views.drawn.at(-1)?.pdf, `${book.asks[2].params.outputDir}/sheet.pdf`);
  assert.notEqual(book.pages(), shown);
});

test("ADR 0361 I4: the first evaluation has no time limit: the mark goes on until it answers", async () => {
  const book = await open({ held: true });
  await wait(1_000);
  assert.match(markOf(book.body)?.text ?? "", /^組んでいます…/);
  assert.equal(book.told.length, 0);
  book.asks[0].answer(built(book.asks[0].params));
  await settled();
  assert.ok(book.sheetPages());
  assert.equal(markOf(book.body), null);
});

test("ADR 0361 I4: the pages stay when the sheet cannot be built, and the reason is told", async () => {
  const book = await open();
  const shown = book.pages();
  book.server.held = true;
  book.click("act", "build");
  await wait(50);
  book.asks[1].fail(new Error("G0001 壊れた式"));
  await settled();
  assert.equal(book.pages(), shown);
  assert.match(book.told.at(-1)?.message ?? "", /シートのページを組めませんでした.*G0001 壊れた式/s);
  assert.doesNotMatch(book.told.at(-1)!.message, /Error:/);
  assert.equal(book.asks.length, 2, "it is not asked for again by itself");
});

test("ADR 0361 I7: a font that is refused gives no pages, and one that passes is asked for with its approval", async () => {
  const book = await open();
  const shown = book.pages();
  book.server.held = true;
  book.click("act", "build");
  await wait(50);
  const font = { sha256: "f".repeat(64), face: 0, path: "fonts/a.otf" };
  views.commands.approve_sheet_fonts = () => { throw new Error("fonts/a.otf の埋め込みを許可していません"); };
  book.asks[1].answer({ kind: "font-approval", fonts: [font] });
  await settled();
  assert.equal(book.pages(), shown);
  assert.match(book.told.at(-1)?.message ?? "", /許可していません/);
  views.commands.approve_sheet_fonts = () => [{ sha256: font.sha256, face: 0 }];
  book.click("act", "build");
  await wait(50);
  book.asks[2].answer({ kind: "font-approval", fonts: [font] });
  await wait(50);
  assert.deepEqual(book.asks[3].params.approvedFonts, [{ sha256: font.sha256, face: 0 }]);
  book.asks[3].answer(built(book.asks[3].params));
  await settled();
  assert.notEqual(book.pages(), shown);
});

test("ADR 0361 I1, I2: the whole is built once behind a sheet of provisional numbers, the sheet follows it, and an edit stops it", async () => {
  const book = await open({ more: { pageNumbers: "none" } });
  assert.equal(whole, 0);
  await wait(700);
  assert.equal(whole, 1);
  assert.ok(book.sheetPages(), "the sheet stays shown");
  assert.equal(book.asks.length, 2, "the new numbers are taken");
  await wait(900);
  assert.equal(whole, 1, "once for a pause");

  let stopped = 0;
  views.state.golem = () => { whole++; return new Promise((done) => { views.commands.stop_tool = () => { stopped++; done(null); }; }); };
  book.type("1");
  book.save("1");
  await wait(1_100);
  assert.equal(whole, 2);
  assert.equal(stopped, 0);
  book.type("12");
  await wait(20);
  assert.equal(stopped, 1);
});

test("ADR 0361 I1: the whole is not built while the numbers are current or a file is not saved", async () => {
  await open();
  await wait(800);
  assert.equal(whole, 0);
  const book = await open({ more: { pageNumbers: "provisional" } });
  book.type("1");
  await wait(1_200);
  assert.equal(whole, 0);
});

test("ADR 0361 I5: 「シート」 disables what needs the whole, is remembered for this project, and writes no file of the book", async () => {
  let writes = 0;
  for (const name of ["write_text", "write_bytes", "tree_move_write", "replace_files"]) views.commands[name] = () => { writes++; };
  const book = await open({ scope: "all" });
  assert.equal(whole, 1, "the whole, as before");
  book.click("page-scope", "sheet");
  await settled();
  assert.equal(scopes(book).at(-1), "sheet");
  assert.ok(book.sheetPages());
  assert.match(button(book.head, 'data-page-scope="sheet"'), /aria-pressed="true"/);
  for (const name of ['data-act="ink"', 'data-act="proof"', 'data-compose-mode="galley"']) assert.match(button(book.head, name), / disabled/, name);
  assert.match(button(book.head, 'data-act="proof"'), /title="「全体」に切り替えると使えます"/);
  const view = book.ctx.view as { galleyRefused: () => string | null };
  assert.equal(view.galleyRefused(), "「全体」に切り替えると使えます", "the switch over the editor too");
  book.click("page-scope", "all");
  await settled();
  assert.equal(scopes(book).at(-1), "all");
  assert.equal(book.sheetPages(), false);
  assert.doesNotMatch(button(book.head, 'data-act="proof"'), / disabled/);
  assert.equal(whole, 1, "nothing was saved meanwhile");
  assert.equal(book.says(), "");
  assert.equal(view.galleyRefused(), null);
  assert.equal(writes, 0);
});

test("ADR 0361 I5: a Golem that builds no sheet shows the whole, and says why 「シート」 cannot be chosen", async () => {
  const book = await open({ supported: false });
  assert.equal(book.asks.length, 0);
  assert.equal(whole, 1);
  assert.match(button(book.head, 'data-page-scope="sheet"'), /title="この Golem はシートだけの組版に対応していません[^"]*" disabled/);
});

test("ADR 0361 I1: a save builds the whole only for a window that shows it", async () => {
  const book = await open({ scope: "all" });
  book.click("page-scope", "sheet");
  await settled();
  book.type("1");
  book.save("1");
  await settled();
  assert.equal(whole, 1);
  book.click("page-scope", "all");
  await settled();
  assert.equal(whole, 2, "what was saved meanwhile");
  book.click("page-scope", "sheet");
  await settled();
  const hash = Math.abs([...JSON.stringify(["/", book.project])].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
  windows.push(`pages-${hash}`);
  book.type("12");
  book.save("12");
  await settled();
  assert.equal(whole, 3, "the window shows the whole");
  assert.ok(book.sheetPages());
});

test("ADR 0361 I4: with 「保存したらページを組みなおす」 off, only the button asks again", async () => {
  const book = await open({ config: { rebuildOnSave: false } });
  assert.equal(book.asks.length, 1, "a sheet that has no pages yet");
  book.type("1");
  book.save("1");
  await wait(600);
  assert.equal(book.asks.length, 1);
  book.click("act", "build");
  await settled();
  assert.equal(book.asks.length, 2);
});

test("ADR 0361 I4: a manuscript out of the book's order is not asked for, and the reason is told", async () => {
  const book = await open();
  const settings = views.commands.manifest_settings;
  views.commands.manifest_settings = () => ({ chapters: ["b.gm"], pdfOutputs: [] });
  try {
    book.click("act", "build");
    await settled();
  } finally {
    views.commands.manifest_settings = settings;
  }
  assert.equal(book.asks.length, 1);
  assert.match(book.told.at(-1)?.message ?? "", /この原稿は本の並びにないので、シートを組めません/);
  assert.doesNotMatch(book.told.at(-1)!.message, /Error:/);
});

// a manifest whose chapters cannot be read is not taken for one without the sheet
test("a manifest whose chapters cannot be read is told as such", async () => {
  const book = await open();
  const settings = views.commands.manifest_settings;
  const chaptersProblem = "manifest.toml を TOML として読めないので、章の並びが分かりません";
  views.commands.manifest_settings = () => ({ chapters: [], pdfOutputs: [], chaptersProblem });
  try {
    book.click("act", "build");
    await settled();
  } finally {
    views.commands.manifest_settings = settings;
  }
  assert.equal(book.asks.length, 1);
  assert.ok(book.told.at(-1)?.message.includes(chaptersProblem));
});

test("ADR 0361 I6: 「出力形式」 opened from 「シート」 builds the whole book", async () => {
  const book = await open();
  const outputs: object[] = [];
  views.commands.build_output_preview = (a) => { outputs.push(a); return new Promise(() => {}); };
  const targets = JSON.stringify({ version: 1, targets: ["pdf", "pdf-screen", "epub"].map((name) => ({ name })) });
  views.state.golem = async () => ({ code: 0, stdout: targets, stderr: "" });
  book.click("preview-output", "");
  await wait(100);
  assert.equal(outputs.length, 1);
  assert.equal((outputs[0] as { project: string }).project, book.project);
  assert.doesNotMatch(JSON.stringify(outputs[0]), /a\.gm|sheet/, "no build is given a sheet");
  assert.equal(book.asks.length, 1);
});

test("ADR 0362 I1, I2: a project without a choice shows the open sheet, and nothing is remembered until a click", async () => {
  const book = await open({ scope: null });
  assert.ok(book.sheetPages());
  assert.equal(whole, 0);
  assert.deepEqual(scopes(book), []);
  book.click("page-scope", "all");
  await settled();
  assert.deepEqual(book.kept.get("pageScopes"), { [book.project]: "all" });
  assert.equal(book.sheetPages(), false);
});

test("ADR 0362 I2: a Golem that builds no sheet shows the whole, and remembers nothing", async () => {
  const book = await open({ scope: null, supported: false });
  assert.equal(whole, 1);
  assert.ok(book.pages());
  assert.deepEqual(scopes(book), []);
});

test("ADR 0362 I1, I2: style.toml opened first shows the whole, then a sheet is shown alone, and stays for style.toml", async () => {
  const book = await open({ scope: null, first: "style.toml" });
  assert.equal(whole, 1);
  assert.ok(book.pages());
  assert.equal(book.sheetPages(), false);
  assert.equal(book.asks.length, 0);
  assert.deepEqual(scopes(book), []);
  book.show("a.gm");
  await settled();
  assert.equal(book.asks.length, 1);
  assert.ok(book.sheetPages());
  const pages = book.pages();
  book.show("style.toml");
  await settled();
  assert.equal(book.pages(), pages);
  assert.equal(book.asks.length, 1);
  assert.deepEqual(scopes(book), []);
});

test("ADR 0362 I3: 「全体」 remembered is shown", async () => {
  const book = await open({ scope: "all" });
  assert.equal(whole, 1);
  assert.equal(book.asks.length, 0);
});

test("ADR 0362 I1, I2: a server that is down gives the whole with the reason, and 「シート」 comes back once it runs", async () => {
  const book = await open({ scope: null, supported: "down" });
  assert.equal(book.asks.length, 0);
  assert.equal(whole, 1);
  assert.match(button(book.head, 'data-page-scope="sheet"'), /title="Golem の言語サーバーが動いていません[^"]*" disabled/);
  assert.equal(book.told.length, 0);
  book.server.supported = true;
  book.ctx.refresh();
  await settled();
  assert.ok(book.sheetPages());
  assert.deepEqual(scopes(book), []);
});

test("ADR 0362 I1, I2: a server that ends while the sheet is asked for gives the whole with what was saved, and tells no error", async () => {
  const book = await open({ scope: "all" });
  book.click("page-scope", "sheet");
  await settled();
  book.server.held = true;
  book.type("1");
  book.save("1");
  await wait(50);
  assert.equal(whole, 1);
  book.server.supported = "down";
  book.asks.at(-1)!.fail(new Error("the server ended"));
  await settled();
  assert.equal(whole, 2);
  assert.equal(book.sheetPages(), false);
  assert.equal(book.told.length, 0);
  assert.equal(scopes(book).at(-1), "sheet", "the choice stays");
  book.ctx.refresh();
  await settled();
  assert.equal(whole, 2, "once");
});

test("ADR 0361 I4: a setting or an extension changed on disk is told to the server, and then the sheet is asked for", async () => {
  const book = await open();
  const at = (name: string) => `${book.project}/${name}`;
  const texts = new Map([[at("style.toml"), "[page]\n"], [at("manifest.toml"), "x"], [at("lib.emet"), "a = 1"]]);
  const read = views.commands.read_text;
  views.commands.read_text = (a) => texts.get(a.path) ?? read(a);
  const changed = book.ctx.previewInputsChanged as (paths: string[], rescan: string[]) => void;
  Object.assign(book.ctx, { projects: [book.project] });
  try {
    for (const name of ["style.toml", "manifest.toml", "lib.emet"]) {
      changed([at(name)], []);
      await settled();
      texts.set(at(name), `${texts.get(at(name))} # ${name}`);
      book.sent.length = 0;
      changed([at(name)], []);
      await wait(100);
      assert.deepEqual(book.sent, [`changed ${name}`], "300 ms have not passed");
      await settled();
      assert.deepEqual(book.sent, [`changed ${name}`, "golem/sheetPdf"]);
    }
    book.sent.length = 0;
    changed([at("data.csv"), at("build/pdf/book.pdf")], []);
    await settled();
    assert.deepEqual(book.sent, ["changed data.csv"], "what a build writes is not told");
  } finally {
    views.commands.read_text = read;
  }
});

test("ADR 0361 I4: style.toml saved in Aleph is told to the server, and then the sheet is asked for at once", async () => {
  const book = await open();
  book.show("style.toml");
  await settled();
  book.sent.length = 0;
  book.saveShown("style.toml", "[page]\nsize = \"A6\"\n");
  await wait(50);
  assert.deepEqual(book.sent, ["changed style.toml", "golem/sheetPdf"]);
});

test("ADR 0361 I6: the check before submission takes the whole book while 「シート」 is shown", async () => {
  const book = await open();
  const { runDiag } = await views.load("/app/diag/mount.ts");
  const runs: { cwd: string; args: string[] }[] = [];
  const tool = views.commands.tool;
  views.commands.tool = (a) => { runs.push({ cwd: (a as unknown as { cwd: string }).cwd, args: a.args }); return { code: 0, stdout: "", stderr: "[]" }; };
  try {
    await runDiag(book.ctx, book.project, "preflight");
  } finally {
    views.commands.tool = tool;
  }
  assert.ok(book.sheetPages());
  assert.deepEqual(runs, [{ cwd: book.project, args: ["preflight", "--format", "json"] }]);
  assert.equal(book.asks.length, 1);
});

// ---- the numbers of chapters and figures (docs/adr/0372) ----

const WAITS = "番号が決まると、自動で組みなおします。";
const PROVISIONAL = `章や図などの番号は仮です。前に組んだときの番号を使い、まだ決まらない番号は「?」にしています。${WAITS}`;
const NONE = `章や図などの番号は仮です。まだ決まらない番号は「?」にしています。${WAITS}`;

test("ADR 0372 I1, I2: the band and the note of the head each say their own numbers", async () => {
  const book = await open({ more: { numbers: "none", pageNumbers: "none" } });
  assert.equal(book.band(), NONE);
  assert.equal(book.says(), "ページ番号はまだ決まっていません");
  for (const [more, band, says] of [
    [{ numbers: "provisional" }, PROVISIONAL, ""],
    [{ numbers: "current", pageNumbers: "provisional" }, "", "ページ番号は前の全体の組版のものです"],
  ] as const) {
    book.server.more = more;
    book.click("act", "build");
    await settled();
    assert.equal(book.band(), band);
    assert.equal(book.says(), says);
  }
});

test("ADR 0372 I1: the band goes when the whole is in the pane, and not when it is asked for", async () => {
  const book = await open({ more: { numbers: "provisional" } });
  let end = () => {};
  views.state.held = new Promise((done) => { end = done; });
  book.click("page-scope", "all");
  await settled();
  assert.ok(book.sheetPages());
  assert.equal(book.band(), PROVISIONAL);
  views.state.held = null;
  end();
  await settled();
  assert.equal(book.sheetPages(), false);
  assert.equal(book.band(), "");
  book.click("page-scope", "sheet");
  await settled();
  assert.equal(book.band(), PROVISIONAL);
  views.commands.build_output_preview = () => new Promise(() => {});
  book.click("preview-output", "");
  assert.equal(book.band(), "", "出力形式 takes the pages out of the pane");
});

test("ADR 0372 I1, I3, I5: the notification asks once, and the band goes with the pages it was about", async () => {
  const book = await open({ more: { numbers: "provisional" } });
  const shown = book.pages();
  book.server.held = true;
  book.settle();
  await settled();
  assert.equal(book.asks.length, 2);
  assert.equal(book.band(), PROVISIONAL);
  assert.equal(book.pages(), shown);
  book.asks[1].answer(built(book.asks[1].params, { numbers: "current" }));
  await settled();
  assert.notEqual(book.pages(), shown);
  assert.equal(book.band(), "");
  book.settle();
  await settled();
  assert.equal(book.asks.length, 2, "nothing is provisional");
});

test("ADR 0372 I3, I4: a notification while the pages are drawn leaves them to be shown, and then asks once", async () => {
  const book = await open({ held: true });
  let end = () => {};
  views.state.held = new Promise((done) => { end = done; });
  book.asks[0].answer(built(book.asks[0].params, { numbers: "none" }));
  await wait(50);
  book.settle();
  await wait(50);
  assert.equal(book.asks.length, 1);
  assert.equal(book.asks[0].signal.aborted, false);
  let read = () => {};
  views.state.images = new Promise((done) => { read = done; });
  views.state.held = null;
  end();
  await wait(100);
  assert.equal(book.asks.length, 1, "the pages are on their way into the pane");
  read();
  await settled();
  assert.ok(book.sheetPages());
  assert.equal(book.band(), NONE);
  assert.equal(book.asks.length, 2);
  book.asks[1].answer(built(book.asks[1].params));
  await settled();
  assert.equal(book.asks.length, 2);
  assert.equal(book.band(), "");
});

test("ADR 0372 I3, I4, I5: a notification during a request whose answer is current asks for nothing", async () => {
  const book = await open({ held: true });
  book.settle();
  await wait(50);
  assert.equal(book.asks.length, 1);
  assert.equal(book.asks[0].signal.aborted, false);
  book.asks[0].answer(built(book.asks[0].params, { numbers: "current" }));
  await settled();
  assert.equal(book.asks.length, 1);
  book.ctx.refresh();
  await settled();
  assert.equal(book.asks.length, 1);
});

test("ADR 0372 I3: a font that is asked for on the way does not make a second request of the notification", async () => {
  const book = await open({ more: { numbers: "provisional" } });
  book.server.held = true;
  views.commands.approve_sheet_fonts = () => [{ sha256: "f".repeat(64), face: 0 }];
  book.settle();
  await wait(50);
  book.asks[1].answer({ kind: "font-approval", fonts: [{ sha256: "f".repeat(64), face: 0 }] });
  await wait(50);
  assert.equal(book.asks.length, 3);
  book.asks[2].answer(built(book.asks[2].params, { numbers: "provisional" }));
  await settled();
  assert.equal(book.asks.length, 3);
});

test("ADR 0372 I3, I5: a notification while the input goes on is left to the request that follows it", async () => {
  const book = await open({ more: { numbers: "provisional" } });
  book.type("1");
  await wait(200);
  book.settle();
  assert.equal(book.asks.length, 1);
  await wait(50);
  assert.equal(book.asks.length, 1, "300 ms have not passed");
  await settled();
  await settled();
  assert.equal(book.asks.length, 2);
});

test("ADR 0372 I5, I6: a notification while the whole, another project or no pages are shown asks when the sheet comes back", async () => {
  const book = await open({ more: { numbers: "provisional" } });
  book.click("page-scope", "all");
  await settled();
  book.settle("/another");
  book.settle();
  await settled();
  assert.equal(book.asks.length, 1);
  book.server.more = {};
  book.click("page-scope", "sheet");
  await settled();
  await settled();
  assert.equal(book.asks.length, 2);
  assert.equal(book.band(), "");

  const hidden = await open({ more: { numbers: "provisional" } });
  const view = hidden.ctx.view as { pausePreviewTab: (body: unknown) => void };
  view.pausePreviewTab(hidden.body);
  hidden.settle();
  await settled();
  assert.equal(hidden.asks.length, 1);
  hidden.ctx.refresh();
  await settled();
  assert.equal(hidden.asks.length, 2);
});

test("ADR 0372 I3, I5: with 「保存したらページを組みなおす」 off, the notification asks once, and an edit after it does not", async () => {
  const book = await open({ config: { rebuildOnSave: false }, more: { numbers: "provisional" } });
  book.type("1");
  await settled();
  assert.equal(book.asks.length, 1);
  book.server.more = {};
  book.settle();
  await settled();
  assert.equal(book.asks.length, 2);
  assert.equal(book.band(), "");
  book.type("12");
  book.save("12");
  await wait(600);
  assert.equal(book.asks.length, 2);
});

test("ADR 0372 I1, I3: a request of the notification that fails keeps the pages, says so in the band, and is not repeated", async () => {
  const book = await open({ more: { numbers: "provisional" } });
  const shown = book.pages();
  book.server.held = true;
  book.settle();
  await wait(50);
  book.asks[1].fail(new Error("G0001 壊れた式"));
  await settled();
  assert.equal(book.pages(), shown);
  assert.equal(book.band(), PROVISIONAL.replace(WAITS, "組みなおせなかったので、仮のままです。"));
  assert.match(book.told.at(-1)?.message ?? "", /シートのページを組めませんでした.*G0001 壊れた式/s);
  assert.doesNotMatch(book.told.at(-1)!.message, /Error:/);
  book.ctx.refresh();
  await settled();
  assert.equal(book.asks.length, 2);
  book.click("act", "build");
  await wait(50);
  assert.equal(book.band(), PROVISIONAL, "it is composed again");
  book.asks[2].answer(built(book.asks[2].params));
  await settled();
  assert.equal(book.band(), "");
});

test("ADR 0372 I1, I3: an answer that is provisional again keeps the band, and waits for the next notification", async () => {
  const book = await open({ more: { numbers: "provisional" } });
  book.settle();
  await settled();
  await settled();
  assert.equal(book.asks.length, 2);
  assert.equal(book.band(), PROVISIONAL);
  book.server.more = {};
  book.settle();
  await settled();
  assert.equal(book.asks.length, 3);
  assert.equal(book.band(), "");
});

test("ADR 0372 I3, I5: the server that takes the place of one that ended is asked once", async () => {
  const book = await open({ more: { numbers: "provisional" } });
  book.server.supported = "down";
  book.ctx.refresh();
  await settled();
  assert.equal(book.sheetPages(), false);
  assert.equal(book.band(), "");
  book.server.supported = true;
  book.settle();
  book.ctx.refresh();
  await settled();
  await settled();
  assert.equal(book.asks.length, 2);
  assert.ok(book.sheetPages());
  assert.equal(book.band(), PROVISIONAL);
});

test("ADR 0372 I8: a Golem that says nothing of `numbers` has no band, and a new server changes nothing", async () => {
  const book = await open({ more: { pageNumbers: "provisional" } });
  assert.equal(book.band(), "");
  book.settle();
  await wait(100);
  assert.equal(book.asks.length, 1);
  await wait(500);
  assert.equal(whole, 1, "the whole is built behind it, as before");
});

test("ADR 0372 I9: the whole is not built behind a sheet of provisional numbers, but once they are current", async () => {
  const book = await open({ more: { numbers: "provisional", pageNumbers: "none" } });
  await wait(900);
  assert.equal(whole, 0);
  book.server.more = { numbers: "current", pageNumbers: "none" };
  book.settle();
  await settled();
  // the time already passed counts for little here, where 60 s pass in 600 ms
  await wait(500);
  assert.equal(whole, 1);
});
