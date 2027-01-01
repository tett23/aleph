// Which PDF the page preview shows after a build (docs/adr/0348): the preview and the build are
// mounted together, with stand-ins for the elements and for the commands.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer, type ViteDevServer } from "vite";
import type { PagePreviewOutput } from "../api.ts";
import { markRegion, quietWindow } from "../waiting-fixture.ts";
import { previewDir } from "./view-fixture.ts";

type Args = { stop: number; project: string; output: PagePreviewOutput; name: string; args: string[]; cwd: string; path: string; manifest: string; export?: boolean };
type Out = { code: number; stdout: string; stderr: string };
type Command = { id: string; run: (ctx: unknown) => unknown };

const settle = () => new Promise((next) => setTimeout(next, 60));

const node = () => {
  let html = "";
  const mark = markRegion();
  const el = {
    mark, over: null as { mark: typeof mark } | null,
    after(added: { mark: typeof mark }) { el.over = added; },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    dataset: {} as Record<string, string>,
    children: [] as unknown[],
    childNodes: [],
    style: { setProperty() {} },
    isConnected: true,
    clientWidth: 500, clientHeight: 0,
    onclick: null as ((e: unknown) => void) | null,
    onchange: null as ((e: unknown) => void) | null,
    get innerHTML() { return html; },
    set innerHTML(value: string) { html = value; mark.innerHTML = value; },
    get firstElementChild() { return html || el.children.length ? {} : null; },
    querySelector: (selector: string): unknown => (selector === "[data-wait-seconds]" ? mark.querySelector(selector) : ["[data-preview-status]", "img", ".gutter-band"].includes(selector) ? node() : null),
    querySelectorAll: () => [],
    append(...nodes: unknown[]) { el.children.push(...nodes); },
    insertBefore(added: unknown) { el.children.push(added); },
    decode: async () => {},
    replaceChildren(...nodes: unknown[]) { el.children = nodes; },
    addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, remove() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
  };
  return el;
};

const Observer = function () { return { observe() {}, disconnect() {} }; } as unknown as { new (): object };
const Button = function (this: { dataset: object; value: string; closest: () => null }, value: string) {
  this.dataset = { previewPdfOutput: "" };
  this.value = value;
  this.closest = () => null;
} as unknown as { new (value: string): object };

let server: ViteDevServer;
/** The names each project's manifest.toml has. */
const names = new Map<string, string[]>();
/** Golem's runs, "<project> <target>", with "(preview)" for the preview's own. */
const runs: string[] = [];
/** What each build through `tool` tells Rust of itself: `true` for an export. */
const marks: (boolean | undefined)[] = [];
/** What the previews ask Rust to build. */
const asked: PagePreviewOutput[] = [];
/** The end of the next builds from the build settings, when a test holds them. */
let held: Promise<Out> | null = null;
let answer: Out = { code: 0, stdout: "", stderr: "[]" };

/** The ends of the preview's next builds, by their numbers, when a test holds them. */
let heldPages: Map<number, (out: Out | null) => void> | null = null;
let numbers = 0;
const stopped: number[] = [];
/** What the preview's builds end with, whether they write no PDF, and the folders and files read. */
let madePages: Out = { code: 0, stdout: "", stderr: "[]" };
let noPdf = false;
const listed: string[] = [];
const texts: string[] = [];

const OK: Out = { code: 0, stdout: "", stderr: "[]" };
const commands: Record<string, (a: Args) => unknown> = {
  tool: (a) => {
    if (a.name !== "golem") return OK;
    const target = a.args.includes("--target") ? a.args[a.args.indexOf("--target") + 1] : "all";
    runs.push(`${a.cwd} ${target}`);
    marks.push(a.export);
    return held ?? answer;
  },
  new_stop: () => ++numbers,
  tool_stoppable: (a) => commands.tool(a),
  build_page_preview: async ({ project, output, stop }) => {
    asked.push(output);
    runs.push(`${project} ${output.kind === "named-pdf" ? `pdf:${output.name}` : output.kind} (preview)`);
    const out = await (heldPages && stop !== null ? new Promise<Out | null>((end) => heldPages!.set(stop, end)) : madePages);
    return out && { ...out, dir: previewDir(project, output), files: [] };
  },
  page_preview_dir: ({ project, output }) => previewDir(project, output),
  stop_tool: (a) => {
    stopped.push(a.stop);
    heldPages?.get(a.stop)?.(null);
  },
  tool_info: () => ({ version: "golem test" }),
  read_text: (a) => texts.push(a.path) && (a.path.endsWith("/manifest.toml") ? a.path.replace("/manifest.toml", "") : ""),
  // the text of a manifest is the path of its project
  manifest_settings: (a) => ({ chapters: ["a.gm"], pdfOutputs: names.get(a.manifest) ?? [] }),
  list_tree: () => [],
  exists: () => true,
  temp_dir: () => "/t",
  list_dir: (a) => { listed.push(a.path); return a.path.startsWith("/t") ? ["/t/1.png"] : noPdf ? [] : [`${a.path}/book.pdf`]; },
  png_sizes: () => [[420, 596]],
  read_bytes: () => new ArrayBuffer(4),
};

before(async () => {
  let callbacks = 0;
  const stubs = {
    window: quietWindow(), HTMLButtonElement: Button, HTMLElement: function () {}, devicePixelRatio: 1, innerWidth: 1000,
    ResizeObserver: Observer, MutationObserver: Observer, IntersectionObserver: Observer,
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }),
    localStorage: { getItem: () => null, setItem() {} },
    document: Object.assign(node(), { fonts: { ready: Promise.resolve() }, createElement: node, documentElement: node(), body: node() }),
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
    __TAURI_INTERNALS__: {
      transformCallback: () => ++callbacks,
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      invoke: async (name: string, args: Args) => {
        if (name.startsWith("plugin:")) return 0;
        if (!commands[name]) throw new Error(`no command ${name}`);
        return commands[name](args);
      },
    },
  };
  for (const [key, value] of Object.entries(stubs)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
    appType: "custom",
    logLevel: "error",
  });
});
after(() => server.close());

let books = 0;
/** The page preview of a new book with the outputs bunko and shinsho, and its build settings. */
const openBook = async (previewMode = "pages") => {
  const project = `/book${++books}`;
  names.set(project, ["bunko", "shinsho"]);
  answer = OK;
  held = null;
  heldPages = null;
  stopped.length = 0;
  runs.length = 0;
  marks.length = 0;
  asked.length = 0;
  texts.length = 0;
  const { uiState } = await server.ssrLoadModule("/app/uistate.ts");
  uiState().set("buildOptions", {});
  const { mountPreview } = await server.ssrLoadModule("/app/preview/mount.ts");
  const { mountProjectBuild } = await server.ssrLoadModule("/app/projectbuildmount.ts");
  const docOf = (of: string) => ({ path: `${of}/a.gm`, project: of, kind: "gm", workspace: "/", text: "", saved: "" });
  const stateOf = (of: string) => {
    const doc = docOf(of);
    const sheet = { id: 1, open: [doc], focus: 0, plot: null };
    const preview = { id: 2, open: [], focus: 0, plot: null, preview: true };
    return { open: [doc], focus: 0, pane: 0, followed: 1, workspace: "/", previewMode: "pages", composeMode: "final", vertical: {}, panes: [{ active: 0, tabs: [sheet] }, { active: 0, tabs: [preview] }] };
  };
  let state = { ...stateOf(project), previewMode };
  const head = node();
  const body = node();
  const list: Command[] = [];
  const told: string[] = [];
  const base: Record<string | symbol, unknown> = {
    config: { dpi: 72, golemPath: "" }, view: {}, kindViews: {}, settings: [], commands: list, status: [], statusActions: {}, titles: new Map(),
    store: { get: () => state, subscribe() {}, dispatch() {} },
    toast() {},
    notify: ({ message }: { message: string }) => { told.push(message); },
    refresh: (what: string[] = ["previewTab"]) => {
      if (what.includes("previewTab")) (base.view as { previewTab: (...a: unknown[]) => void }).previewTab(head, body, ctx);
    },
  };
  // the registries that the mounts add to
  const ctx = new Proxy(base, {
    get: (t, k) => (k in t || typeof k === "symbol" || !/^editor|Extensions$|Views$|Menu/.test(k) ? t[k] : (t[k] = [])),
  }) as Record<string, unknown> & { refresh: (what?: string[]) => void };
  mountPreview(ctx);
  mountProjectBuild(ctx);
  ctx.refresh();
  await settle();
  const opened = { runs: [...runs], marks: [...marks] };
  runs.length = 0;
  marks.length = 0;
  return {
    project, opened, told,
    /** The choice in the head. */
    shown: () => /data-preview-pdf-output[\s\S]*?<\/button>/.exec(head.innerHTML)?.[0].replace(/^[^>]*>/, "").replace(/<[^>]*>/g, "").trim() ?? null,
    listed: () => head.innerHTML,
    mark: () => body.over?.mark.seen() ?? null,
    choose: async (target: string) => {
      head.onchange!({ target: new Button(target) });
      await settle();
    },
    setTarget: (target: string) => uiState().set("buildOptions", { target }),
    build: async (target: string, out: Out = OK) => {
      answer = out;
      uiState().set("buildOptions", { target });
      runs.length = 0;
      list.find((c) => c.id === "project.build")!.run(ctx);
      await settle();
    },
    open: async (of: string) => {
      state = stateOf(of);
      ctx.refresh();
      await settle();
    },
    rebuildPages: async () => {
      head.onclick!({ target: { closest: (selector: string) => (selector === "[data-act=build]" ? {} : null) } });
      await settle();
    },
  };
};
const previews = () => runs.filter((run) => run.endsWith("(preview)"));

test("ADR 0348 I1, I3: building pdf:bunko with nothing chosen shows it, composed once", async () => {
  const book = await openBook();
  assert.equal(book.shown(), "標準 PDF");
  await book.build("pdf:bunko");
  assert.equal(book.shown(), "pdf:bunko");
  assert.deepEqual(runs, [`${book.project} pdf:bunko`, `${book.project} pdf:bunko (preview)`]);
});

test("ADR 0348 I1: a build after 標準 PDF was chosen in the head shows what was built", async () => {
  const book = await openBook();
  await book.choose("pdf");
  await book.build("pdf:bunko");
  assert.equal(book.shown(), "pdf:bunko");
});

test("ADR 0348 I1: a choice in the head after a build shows what was chosen", async () => {
  const book = await openBook();
  await book.build("pdf:bunko");
  await book.choose("pdf:shinsho");
  assert.equal(book.shown(), "pdf:shinsho");
});

test("ADR 0348 I1: building pdf turns pdf:bunko to 標準 PDF", async () => {
  const book = await openBook();
  await book.choose("pdf:bunko");
  await book.build("pdf");
  assert.equal(book.shown(), "標準 PDF");
  assert.deepEqual(previews(), [`${book.project} pdf (preview)`]);
});

test("ADR 0348 I1, I3: building the PDF that is shown composes nothing for the preview", async () => {
  const book = await openBook();
  await book.choose("pdf:bunko");
  await book.build("pdf:bunko");
  assert.equal(book.shown(), "pdf:bunko");
  assert.deepEqual(previews(), []);
});

test("ADR 0348 I2: builds of すべて and html keep what was chosen in the head", async () => {
  const book = await openBook();
  await book.choose("pdf:bunko");
  for (const target of ["all", "html"]) {
    await book.build(target);
    assert.equal(book.shown(), "pdf:bunko");
    assert.deepEqual(previews(), []);
  }
});

test("ADR 0348 I2: a failed build keeps what was chosen in the head", async () => {
  const book = await openBook();
  await book.choose("pdf:shinsho");
  await book.build("pdf:bunko", { code: 1, stdout: "", stderr: "[]" });
  assert.equal(book.shown(), "pdf:shinsho");
  assert.deepEqual(previews(), []);
});

test("ADR 0348 I1: a name just added to manifest.toml is shown and listed once built", async () => {
  const book = await openBook();
  names.set(book.project, ["bunko", "shinsho", "daikatsuji"]);
  await book.build("pdf:daikatsuji");
  assert.equal(book.shown(), "pdf:daikatsuji");
  assert.match(book.listed(), /pdf:daikatsuji/);
});

test("ADR 0348 I1: a built name taken off manifest.toml gives 標準 PDF once composed again", async () => {
  const book = await openBook();
  await book.build("pdf:bunko");
  names.set(book.project, ["shinsho"]);
  await book.rebuildPages();
  assert.equal(book.shown(), "標準 PDF");
});

test("ADR 0348 I1: a target chosen in the build settings during a build does not change what the build shows", async () => {
  const book = await openBook();
  let end = (_: Out) => {};
  held = new Promise((done) => { end = done; });
  await book.build("pdf:bunko");
  book.setTarget("pdf:shinsho");
  end(OK);
  await settle();
  assert.equal(book.shown(), "pdf:bunko");
});

test("ADR 0348 I1, I4: a build that ends after another book is opened changes only its own book", async () => {
  const book = await openBook();
  const other = `${book.project}-b`;
  names.set(other, ["bunko", "shinsho"]);
  let end = (_: Out) => {};
  held = new Promise((done) => { end = done; });
  await book.build("pdf:bunko");
  book.setTarget("all");
  await book.open(other);
  assert.equal(book.shown(), "標準 PDF");
  runs.length = 0;
  end(OK);
  await settle();
  assert.equal(book.shown(), "標準 PDF");
  assert.deepEqual(runs, []);
  await book.open(book.project);
  assert.equal(book.shown(), "pdf:bunko");
});

test("ADR 0375 I9, ADR 0377 I1: only the build that the writer asks for goes through tool, as an export", async () => {
  const book = await openBook();
  await book.rebuildPages();
  assert.deepEqual([previews().length, marks], [1, []]);
  for (const target of ["all", "pdf", "html", "epub"]) {
    marks.length = 0;
    await book.build(target);
    assert.deepEqual([runs, marks], [[`${book.project} ${target}`], [true]]);
  }
  // the preview of another PDF follows its build
  marks.length = 0;
  asked.length = 0;
  await book.build("pdf:bunko");
  assert.deepEqual([previews().length, marks], [1, [true]]);
  assert.deepEqual(asked, [{ kind: "named-pdf", name: "bunko", sourceMap: true }]);
});

test("ADR 0377 I1, I5: the preview of the text is built and read outside build/", async () => {
  const book = await openBook("plain");
  const dir = previewDir(book.project, { kind: "html" });
  assert.deepEqual(book.opened, { runs: [`${book.project} html (preview)`], marks: [] });
  assert.ok(texts.includes(`${dir}/a.html`));
  assert.deepEqual(texts.filter((path) => path.startsWith(`${book.project}/build`)), []);
});

test("ADR 0377 I1, I5: the pages are read where Rust placed them", async () => {
  const book = await openBook();
  listed.length = 0;
  await book.rebuildPages();
  assert.ok(listed.includes(previewDir(book.project, { kind: "pdf", sourceMap: true })));
  assert.deepEqual(listed.filter((path) => path.startsWith("/book")), []);
});

test("ADR 0377 I5: a build without a PDF says so in one sentence, without a folder", async () => {
  const book = await openBook();
  noPdf = true;
  try {
    await book.rebuildPages();
  } finally {
    noPdf = false;
  }
  assert.match(book.told.at(-1) ?? "", /Golem が本の PDF を作りませんでした。「問題」の一覧を確かめてから、組みなおしてください/);
  assert.doesNotMatch(book.told.at(-1) ?? "", /build\//);
});

test("ADR 0353 I1, I5, I6: a request during the preview's golem stops it without an error, and builds once after it", async () => {
  const book = await openBook();
  heldPages = new Map();
  await book.rebuildPages();
  assert.equal(previews().length, 1);
  const [first] = heldPages.keys();
  await book.rebuildPages();
  assert.deepEqual(stopped, [first]);
  assert.equal(previews().length, 2);
  // the wait is told by its mark (docs/adr/0354)
  await new Promise((next) => setTimeout(next, 600));
  assert.match(book.mark() ?? "", /組んでいます…/);
  assert.doesNotMatch(book.listed(), /更新できませんでした/);
  [...heldPages.values()].at(-1)!(OK);
  await settle();
  assert.equal(previews().length, 2);
  assert.equal(book.mark(), null);
  assert.deepEqual(stopped, [first]);
});
