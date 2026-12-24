import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Entry } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { normalize } from "../config.ts";
import { fakeProjectSettings } from "../project-settings-fake.ts";

test("ADR 0070 I1, I2, I3, ADR 0066 I1, I2, ADR 0074 I1: tree handlers act on the clicked row", async (t) => {
  const listeners = new Map<string, (event: unknown) => void>();
  let answer = "";
  let menuElement: FakeElement | null = null;

  type FakeElement = {
    dataset: Record<string, string>;
    className: string;
    tagName: string;
    isConnected: boolean;
    style: Record<string, string>;
    children: FakeElement[];
    handlers: Map<string, (event: unknown) => void>;
    content: { firstElementChild: FakeElement };
    value: string;
    innerHTML: string;
    onclick?: (event: unknown) => Promise<void>;
    onkeydown?: (event: unknown) => void;
    matches: (selector: string) => boolean;
    ondblclick?: (event: unknown) => Promise<void>;
    addEventListener: (name: string, handler: (event: unknown) => void) => void;
    append: (child: FakeElement) => void;
    querySelector: (selector: string) => FakeElement | null;
    getBoundingClientRect: () => { bottom: number; left: number; top: number; width: number; height: number };
    focus: () => void;
    select: () => void;
    remove: () => void;
    contains: (target: unknown) => boolean;
  };
  const element = (): FakeElement => {
    const el = {
      dataset: {}, className: "", tagName: "", isConnected: true, style: {}, children: [], handlers: new Map(), content: null, value: "", innerHTML: "",
      addEventListener(name: string, handler: (event: unknown) => void) { el.handlers.set(name, handler); },
      append(child: FakeElement) {
        el.children.push(child);
        if (child.className.split(" ").includes("menu")) menuElement = child;
        if (child.innerHTML.includes('class="dim"')) {
          queueMicrotask(() => child.handlers.get("click")?.({ target: { closest: (selector: string) => selector === "[data-ok]" } }));
        }
      },
      querySelector(selector: string) { return selector === "input" ? Object.assign(element(), { value: answer }) : null; },
      getBoundingClientRect() { return { top: 0, bottom: 25, left: 0, width: 100, height: 25 }; },
      insertBefore(child: FakeElement, next: FakeElement | null) {
        if (next) el.children.splice(el.children.indexOf(next), 0, child);
        else el.children.push(child);
      },
      classList: { contains: () => false, toggle: () => {} },
      setAttribute() {},
      replaceChildren() { el.children.length = 0; },
      focus() {}, select() {}, remove() {}, contains(target: unknown) { return target === el || el.children.includes(target as FakeElement); },
      matches(selector: string) { return selector === ".file-tree .r"; },
    } as unknown as FakeElement;
    el.content = { firstElementChild: el };
    return el;
  };

  const redrawnRow = element();
  const fakeDocument = {
    body: element(),
    activeElement: null as FakeElement | null,
    createElement: (tag: string) => Object.assign(element(), { tagName: tag.toUpperCase() }),
    addEventListener: (name: string, handler: (event: unknown) => void) => listeners.set(name, handler),
    removeEventListener: () => {},
    querySelector: (selector: string) => selector.includes("manifest.toml") ? redrawnRow : null,
  };
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const previousCSS = globalThis.CSS;
  const fakeWindow = Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 800 });
  Object.assign(globalThis, { document: fakeDocument, window: fakeWindow, CSS: { escape: (value: string) => value } });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    fakeProjectSettings(api);
    const { mountTree, treeMenus } = await server.ssrLoadModule("/app/ui/tree.ts");
    const renamed: [string, string][] = [];
    api.listTree = async () => [{ path: "/w/book", name: "book", dir: true, children: [{ path: "/w/book/manifest.toml", name: "manifest.toml", dir: false, children: [] }] }];
    api.readText = async () => "";
    api.exists = async () => false;
    api.rename = async (from: string, to: string) => { renamed.push([from, to]); };
    const state = { workspace: "/w", workspaces: ["/w"], expanded: [] as string[], panes: [], open: [], selected: [], plot: null };
    const ctx = {
      sidebar: {}, settings: [], commands: [], beforeRename: [], onRename: [], projects: ["/w/book"], decor: [], titles: new Map(), editors: new Map(),
      config: normalize({}), status: [], saveConfig: async () => {},
      store: { get: () => state, dispatch: () => {}, subscribe: () => () => {} },
      save: async () => {}, refresh: () => {}, toast: () => {},
    } as unknown as Ctx;
    mountTree(ctx);
    const tree = element();
    await ctx.sidebar.files!.render(tree as unknown as HTMLElement, ctx);
    const eventFor = (path: string, dir = false) => ({ target: { closest: () => Object.assign(element(), { dataset: dir ? { dir: path } : { file: path } }) } });

    await t.test("ADR 0255 A1, A2, I2: adr0255_a1_open, adr0255_a2_locks, adr0255_i2_select", async () => {
      const { openPaths } = await server.ssrLoadModule("/app/docs.ts");
      const { notifications } = await server.ssrLoadModule("/app/ui/notices.ts");
      const { openListedFile, reloadTree } = await server.ssrLoadModule("/app/ui/tree.ts");
      const { mountKeybind } = await server.ssrLoadModule("/app/keybind.ts");
      const { mountQuickOpen } = await server.ssrLoadModule("/app/quickopenmount.ts");
      const file = (path: string): Entry => ({ path, name: path.split("/").at(-1)!, dir: false, children: [] });
      const folder = (path: string, children: Entry[]) => ({ ...file(path), dir: true, children });
      const tex = "/w/book/chapter/a.TEX";
      const gm = "/w/book/chapter/a.gm";
      const lockNames = ["plugins.lock", "suite.lock.toml"];
      const books = ["/w/book", "/w/second"];
      const fixtures = new Map(books.flatMap((book) => [
        [`${book}/manifest.toml`, 'chapters = ["chapter/a.gm"]\n'],
        ...lockNames.map((name) => [`${book}/${name}`, `name = "${book}/${name}"\r\n`]),
      ]) as [string, string][]);
      fixtures.set(tex, "\\documentclass{book}\r\n");
      fixtures.set(gm, "本文\n");
      const invalid = "/w/book/chapter/invalid.tex";
      const bytes = new Map([...fixtures].map(([path, data]) => [path, Buffer.from(data)]));
      bytes.set(invalid, Buffer.from([0xff]));
      const before = [...bytes].map(([path, data]) => [path, Buffer.from(data)]);
      const activeListTree = api.listTree, activeReadText = api.readText, activeTreeTitle = api.treeTitle;
      const activeDispatch = ctx.store.dispatch;
      const activeTool = api.tool, activeWriteText = api.writeText;
      const rename = ctx.commands.find((command) => command.id === "tree.rename")!;
      const activeRename = rename.run;
      const activeCommands = [...ctx.commands];
      const activeBindings = ctx.config.keyBindings;
      let toolCalls = 0, writeCalls = 0, renameCalls = 0;
      api.tool = async () => { toolCalls++; throw new Error("Unexpected tool call"); };
      api.writeText = async () => { writeCalls++; throw new Error("Unexpected write"); };
      rename.run = () => { renameCalls++; };
      const activeOpen = ctx.open, activeOpeners = ctx.openers, activeFindSheets = ctx.findSheets;
      const originalGitIgnored = ctx.config.showGitignoredFiles;
      const opened: { path: string; kind: string; text: string }[] = [];
      const pending: Promise<void>[] = [];
      const originalExpanded = state.expanded;
      api.listTree = async (_root: string, options?: { showIgnored: boolean }) => books.map((book) => folder(book, [
        file(`${book}/manifest.toml`),
        ...lockNames.map((name) => file(`${book}/${name}`)),
        ...(book === books[0] ? [folder(`${book}/chapter`, [file(tex), file(gm), file(invalid)])] : []),
        ...(options?.showIgnored === false ? [] : [file(`${book}/ignored.tex`), file(`${book}/ignored.gm`)]),
      ]));
      api.readText = async (path: string) => {
        if (path.endsWith("/style.toml")) return "";
        assert.ok(bytes.has(path), path);
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.get(path)!);
      };
      api.treeTitle = async () => null;
      ctx.store.dispatch = (action) => {
        assert.equal(action.type, "open");
        if (action.type === "open") opened.push(...action.docs);
      };
      ctx.openers = [];
      ctx.open = (paths, at, options) => {
        const opening = openPaths(ctx, paths, at, options) as Promise<void>;
        pending.push(opening);
        return opening;
      };
      state.expanded = [...books, "/w/book/chapter"];
      ctx.config.showGitignoredFiles = false;
      try {
        await reloadTree(ctx);
        await ctx.sidebar.files!.render(tree as unknown as HTMLElement, ctx);
        assert.ok(tree.innerHTML.includes(`data-file="${tex}"`));
        await tree.onclick!(eventFor(tex));
        mountKeybind(ctx);
        const texRow = Object.assign(element(), { dataset: { file: tex } });
        fakeDocument.activeElement = texRow;
        const pressKey = (key: string) => {
          const event = Object.assign(new Event("keydown", { cancelable: true }), { key, code: key });
          Object.defineProperty(event, "target", { value: texRow });
          tree.onkeydown!(event);
          fakeWindow.dispatchEvent(event);
          return event.defaultPrevented;
        };
        assert.equal(pressKey("Enter"), true);
        assert.equal(renameCalls, 0, "handled Enter cannot also run the window's default rename");
        ctx.config.keyBindings = { "tree.rename": ["F8"] };
        assert.equal(pressKey("F8"), true);
        assert.equal(renameCalls, 1, "an alternate binding can still rename a TeX file");
        fakeDocument.activeElement = null;
        await Promise.all(pending);
        assert.deepEqual(opened.map(({ path, kind }) => [path, kind]), [[tex, "tex"], [tex, "tex"]]);
        mountQuickOpen(ctx);
        assert.deepEqual(ctx.findSheets!("ignored.tex"), []);
        assert.deepEqual(ctx.findSheets!("ignored.gm").map((sheet) => sheet.detail),
          books.map((book) => `${book.slice(3)}/ignored.gm`));
        for (const name of lockNames) {
          const candidates = ctx.findSheets!(name);
          assert.deepEqual(candidates.map((s) => s.detail), books.map((book) => `${book.slice(3)}/${name}`));
          for (const candidate of candidates) candidate.run(false);
        }
        await Promise.all(pending);
        for (const doc of opened) {
          assert.deepEqual(Buffer.from(doc.text), bytes.get(doc.path));
          if (doc.path !== tex) assert.equal(doc.kind, "toml");
        }
        await tree.onclick!(eventFor(gm));
        await Promise.all(pending);
        assert.equal(opened.at(-1)?.path, gm);
        await reloadTree(ctx);
        await ctx.sidebar.files!.render(tree as unknown as HTMLElement, ctx);
        for (const path of [tex, gm, ...books.flatMap((book) => lockNames.map((name) => `${book}/${name}`))]) {
          assert.equal(tree.innerHTML.split(`data-file="${path}"`).length - 1, 1, path);
        }
        const count = opened.length;
        await openListedFile(ctx, invalid, false);
        assert.equal(opened.length, count);
        assert.match(notifications().history().at(-1)?.message ?? "", /invalid\.tex.+UTF-8/i);
        assert.deepEqual([...bytes], before);
        assert.deepEqual([toolCalls, writeCalls], [0, 0]);
      } finally {
        api.listTree = activeListTree;
        api.readText = activeReadText;
        api.treeTitle = activeTreeTitle;
        ctx.store.dispatch = activeDispatch;
        api.tool = activeTool;
        api.writeText = activeWriteText;
        rename.run = activeRename;
        ctx.config.keyBindings = activeBindings;
        fakeDocument.activeElement = null;
        ctx.open = activeOpen;
        ctx.openers = activeOpeners;
        ctx.findSheets = activeFindSheets;
        ctx.config.showGitignoredFiles = originalGitIgnored;
        state.expanded = originalExpanded;
        ctx.commands.splice(0, ctx.commands.length, ...activeCommands);
        await reloadTree(ctx);
      }
    });

    for (const name of ["plot.csv", "manifest.toml", "style.toml"]) {
      const path = `/w/book/${name}`;
      await tree.ondblclick!(eventFor(path));
      menuElement = null;
      listeners.get("contextmenu")?.({
        target: { closest: (selector: string) => name === "plot.csv" && selector.includes(":not([data-plot])") ? null : Object.assign(element(), { dataset: { file: path } }) },
        preventDefault: () => {}, stopPropagation: () => {}, clientX: 20, clientY: 20,
      });
      assert.equal((menuElement as FakeElement | null)?.children.some((child: FakeElement) => child.innerHTML.includes("名前を変える")) ?? false, false);
    }
    assert.deepEqual(renamed, []);
    assert.equal(fakeDocument.body.children.some((child) => child.innerHTML.includes('class="dim"')), false);

    await t.test("ADR 0265 I1: both ordinary rename commands stop before any write without a complete plan", async () => {
      const messages: string[] = [];
      (ctx as unknown as { notify: (notice: { message: string }) => void }).notify = (notice) => { messages.push(notice.message); };
      const writes: string[] = [];
      ctx.save = async () => { writes.push("save"); return new Set<string>(); };
      ctx.beforeRename.push(() => { writes.push("beforeRename"); });
      const chapter = "/w/book/chapters/old.gm";
      const image = "/w/book/images/figure.png";
      assert.equal(treeMenus.flatMap((f: (p: string, d: boolean, c: Ctx) => unknown[]) => f(chapter, false, ctx)).some((x: { label?: string }) => x.label === "名前を変える"), true);

      answer = "new.gm";
      await tree.ondblclick!(eventFor(chapter));
      answer = "figure-new.png";
      listeners.get("contextmenu")?.({ target: { closest: () => Object.assign(element(), { dataset: { file: image } }) }, preventDefault: () => {}, stopPropagation: () => {}, clientX: 20, clientY: 20 });
      const renameItem = (menuElement as FakeElement | null)?.children.find((child: FakeElement) => child.innerHTML.includes("名前を変える"));
      assert.ok(renameItem);
      (menuElement as FakeElement | null)?.handlers.get("click")?.({ target: renameItem, detail: 0 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(renamed, []);
      assert.deepEqual(writes, []);
      // the bundled Golem, or none, announces no contract 2: both commands end with the same notice
      assert.equal(messages.filter((message) => message.includes("すべての参照")).length, 2, messages.join("\n"));
    });

    await t.test("ADR 0199 I5: a folder's and a project's rows show the writer's section", () => {
      let toggled = 0;
      (ctx.commands as unknown[]).push({ id: "bookmark.toggle", label: "ブックマークを切り替える", when: () => true, run: () => void toggled++ });
      ctx.config.contextMenus = { tree: ["bookmark.toggle"] };
      for (const dir of ["/w/book/chapters", "/w/book"]) {
        menuElement = null;
        listeners.get("contextmenu")?.({ target: { closest: () => Object.assign(element(), { dataset: { dir } }) }, preventDefault: () => {}, stopPropagation: () => {}, clientX: 20, clientY: 20 });
        const children = (menuElement as FakeElement | null)?.children ?? [];
        const at = children.findIndex((child: FakeElement) => child.innerHTML.includes("ブックマークを切り替える"));
        assert.ok(at > 0, dir);
        // after the row's own items, one separator between
        assert.equal(children[at - 1].tagName, "HR");
        assert.equal(at, children.length - 1);
        (menuElement as FakeElement | null)?.handlers.get("click")?.({ target: children[at], detail: 0 });
      }
      assert.equal(toggled, 2);
      ctx.config.contextMenus = {};
      ctx.commands.length = 0;
    });

    let manifest = 'chapters = ["a.gm"]\n';
    let exported: { path: string; live: string | null }[] = [];
    api.listTree = async () => [{ path: "/w/book", name: "book", dir: true, children: [
      { path: "/w/book/manifest.toml", name: "manifest.toml", dir: false, children: [] },
      { path: "/w/book/a.gm", name: "a.gm", dir: false, children: [] },
      { path: "/w/book/b.gm", name: "b.gm", dir: false, children: [] },
    ] }];
    api.readText = async (path: string) => path.endsWith("manifest.toml") ? manifest : "# Sheet\n";
    api.updateManifestChapter = async (project: string, chapter: string, mode: string) => {
      assert.deepEqual([project, chapter, mode], ["/w/book", "/w/book/a.gm", "toggle"]);
      manifest = "chapters = []\n";
      return { text: manifest, registered: false };
    };
    api.exportChapters = async (parts: typeof exported) => { exported = parts; return true; };
    (state as { selected: string[]; expanded: string[] }).selected = ["/w/book/b.gm", "/w/book/a.gm"];
    (state as { expanded: string[] }).expanded = ["/w/book"];
    await (await server.ssrLoadModule("/app/ui/tree.ts")).reloadTree(ctx);
    const menuFor = (path: string) => treeMenus.flatMap((f: (p: string, d: boolean, c: Ctx) => { label?: string; run?: () => void }[]) => f(path, false, ctx));
    assert.ok(menuFor("/w/book/ruby.emet").some((item: { label?: string }) => item.label === "共有ライブラリにコピー"), "ADR 0163 A1: right-click offers shared copy for supported files");
    assert.equal(menuFor("/w/book/notes.md").some((item: { label?: string }) => item.label === "共有ライブラリにコピー"), false);
    const exportItem = menuFor("/w/book/a.gm").find((item: { label?: string }) => item.label === "選択した原稿を書き出す");
    assert.ok(exportItem?.run, "ADR 0066 I2: selected gm files have an export action");
    exportItem.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(exported.map((part) => part.path), ["/w/book/a.gm", "/w/book/b.gm"]);
    assert.deepEqual((state as { selected: string[] }).selected, ["/w/book/b.gm", "/w/book/a.gm"]);
    (ctx.store as unknown as { dispatch: (action: { type: string; paths?: string[] }) => void }).dispatch = (action) => {
      if (action.type === "select") (state as { selected: string[] }).selected = action.paths ?? [];
    };
    listeners.get("contextmenu")?.({ target: { closest: () => Object.assign(element(), { dataset: { file: "/w/book/b.gm" } }) }, preventDefault: () => {}, stopPropagation: () => {}, clientX: 20, clientY: 20 });
    assert.deepEqual((state as { selected: string[] }).selected, ["/w/book/b.gm", "/w/book/a.gm"]);
    await t.test("ADR 0095 I1: selecting an unselected file anchors its menu to the redrawn row", () => {
      const file = "/w/book/manifest.toml";
      const oldRow = Object.assign(element(), { dataset: { file } });
      redrawnRow.getBoundingClientRect = () => ({ top: 120, bottom: 145, left: 50, width: 90, height: 25 });
      const dispatch = ctx.store.dispatch;
      ctx.store.dispatch = (action) => {
        dispatch(action);
        oldRow.isConnected = false;
      };
      listeners.get("contextmenu")?.({ target: { closest: () => oldRow }, preventDefault: () => {}, stopPropagation: () => {}, clientX: 20, clientY: 20 });
      assert.deepEqual((state as { selected: string[] }).selected, [file]);
      assert.equal((menuElement as FakeElement | null)?.style.top, "149px");
      ctx.store.dispatch = dispatch;
    });
    const removeItem = menuFor("/w/book/a.gm").find((item: { label?: string }) => item.label === "chapters から削除");
    assert.ok(removeItem?.run, "ADR 0066 I1: the clicked registered chapter can be removed");
    removeItem.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(manifest, "chapters = []\n");

    // The same menu path used by a real context click updates the order and redraws the tree.
    api.listTree = async () => [
      { path: "/w/book", name: "book", dir: true, children: [{ path: "/w/book/manifest.toml", name: "manifest.toml", dir: false, children: [] }] },
      { path: "/w/notes", name: "notes", dir: true, children: [] },
      { path: "/w/second", name: "second", dir: true, children: [{ path: "/w/second/manifest.toml", name: "manifest.toml", dir: false, children: [] }] },
    ];
    await (await server.ssrLoadModule("/app/ui/tree.ts")).reloadTree(ctx);
    const projectMenu = treeMenus.flatMap((f: (p: string, d: boolean, c: Ctx) => { label: string; run: () => void }[]) => f("/w/book", true, ctx));
    assert.equal(projectMenu.some((item: { label: string }) => item.label === "一つ上へ"), false);
    const down = projectMenu.find((item: { label: string }) => item.label === "一つ下へ");
    assert.ok(down);
    down.run();
    await ctx.sidebar.files!.render(tree as unknown as HTMLElement, ctx);
    assert.ok(tree.innerHTML.indexOf('data-dir="/w/second"') < tree.innerHTML.indexOf('data-dir="/w/notes"'));
    assert.ok(tree.innerHTML.indexOf('data-dir="/w/notes"') < tree.innerHTML.indexOf('data-dir="/w/book"'));
    assert.deepEqual(ctx.config.projectOrder["/w"][""], ["second", "book"]);
  } finally {
    await server.close();
    Object.assign(globalThis, { document: previousDocument, window: previousWindow, CSS: previousCSS });
  }
});

test("ADR 0067 I2: display filters do not change the base tree used by search and trash", async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    fakeProjectSettings(api);
    const { reloadTree, treeEntries, treeTitlesRead } = await server.ssrLoadModule("/app/ui/tree.ts");
    const sheet = (path: string) => ({ path, name: path.split("/").at(-1)!, dir: false, children: [] });
    api.listTree = async (_root: string, options?: { showHidden: boolean; showIgnored: boolean }) =>
      options?.showHidden ? [sheet("/w/.draft.gm")] : options?.showIgnored === false ? [] : [sheet("/w/ignored.gm")];
    api.readText = async () => "";
    // the headings are read from the head of each sheet after the tree is drawn (ADR 0186)
    api.treeTitle = async () => "Heading";
    const ctx = {
      config: { showHiddenFiles: true, showGitignoredFiles: false },
      store: { get: () => ({ workspace: "/w", workspaces: ["/w"], expanded: [] }) },
      titles: new Map<string, string>(), projects: [], refresh: () => {},
    } as unknown as Ctx;
    await reloadTree(ctx);
    await treeTitlesRead();
    assert.deepEqual(treeEntries().map((entry: { path: string }) => entry.path), ["/w/ignored.gm"]);
    assert.equal(ctx.titles.get("/w/.draft.gm"), "Heading");
    assert.equal(ctx.titles.get("/w/ignored.gm"), "Heading");
  } finally {
    await server.close();
  }
});

test("ADR 0067 I2: trash identifies a visible hidden folder and all its descendants", async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    fakeProjectSettings(api);
    const { entryForTrash, filesUnder } = await server.ssrLoadModule("/app/trashpanel.ts");
    api.listTree = async (root: string) => root === "/w"
      ? [{ path: "/w/.draft", name: ".draft", dir: true, children: [] }]
      : [{ path: "/w/.draft/.hidden.gm", name: ".hidden.gm", dir: false, children: [] }, { path: "/w/.draft/ignored.gm", name: "ignored.gm", dir: false, children: [] }];
    assert.equal((await entryForTrash("/w/.draft"))?.dir, true);
    assert.deepEqual(await filesUnder("/w/.draft"), ["/w/.draft/.hidden.gm", "/w/.draft/ignored.gm"]);
  } finally {
    await server.close();
  }
});

test("ADR 0309 I7, A1, A2, A3: toggle-flat-projects switches views per workspace without reloading or clearing state", async (t) => {
  type FakeEl = {
    dataset: Record<string, string>;
    className: string;
    tagName: string;
    isConnected: boolean;
    style: Record<string, string>;
    children: FakeEl[];
    handlers: Map<string, (event: unknown) => void>;
    attrs: Map<string, string>;
    content: { firstElementChild: FakeEl };
    innerHTML: string;
    onclick?: (event: unknown) => Promise<void>;
    onkeydown?: (event: unknown) => void;
    addEventListener: (name: string, handler: (event: unknown) => void) => void;
    setAttribute: (name: string, value: string) => void;
    getAttribute: (name: string) => string | null;
    querySelector: (selector: string) => FakeEl | null;
    querySelectorAll: (selector: string) => FakeEl[];
    append: (child: FakeEl) => void;
    insertBefore: (child: FakeEl, next: FakeEl | null) => void;
    replaceChildren: () => void;
    focus: () => void;
    remove: () => void;
    contains: (target: unknown) => boolean;
    matches: (selector: string) => boolean;
    getBoundingClientRect: () => { top: number; bottom: number; left: number; width: number; height: number };
    classList: { contains: () => boolean; toggle: () => void };
  };
  const makeEl = (): FakeEl => {
    const el = {
      dataset: {}, className: "", tagName: "", isConnected: true, style: {}, children: [],
      handlers: new Map(), attrs: new Map(), content: null, innerHTML: "",
      addEventListener(name: string, handler: (event: unknown) => void) { el.handlers.set(name, handler); },
      setAttribute(name: string, value: string) { el.attrs.set(name, value); },
      getAttribute(name: string) { return el.attrs.get(name) ?? null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      append(child: FakeEl) { el.children.push(child); },
      insertBefore(child: FakeEl, next: FakeEl | null) {
        if (next) el.children.splice(el.children.indexOf(next), 0, child);
        else el.children.push(child);
      },
      replaceChildren() { el.children.length = 0; },
      focus() {}, remove() {},
      contains(target: unknown) { return target === el || el.children.includes(target as FakeEl); },
      matches(selector: string) { return selector === ".file-tree .r"; },
      getBoundingClientRect() { return { top: 0, bottom: 25, left: 0, width: 100, height: 25 }; },
      classList: { contains: () => false, toggle: () => {} },
    } as unknown as FakeEl;
    el.content = { firstElementChild: el };
    return el;
  };

  const listeners = new Map<string, (event: unknown) => void>();
  const fakeDocument = {
    body: makeEl(),
    activeElement: null as FakeEl | null,
    createElement: (tag: string) => Object.assign(makeEl(), { tagName: tag.toUpperCase() }),
    addEventListener: (name: string, handler: (event: unknown) => void) => listeners.set(name, handler),
    removeEventListener: () => {},
    querySelector: () => null,
  };
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const previousCSS = globalThis.CSS;
  const fakeWindow = Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 800 });
  Object.assign(globalThis, { document: fakeDocument, window: fakeWindow, CSS: { escape: (value: string) => value } });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    fakeProjectSettings(api);
    const { mountTree, reloadTree, runTreeAct, treeEntries, treeMenus } = await server.ssrLoadModule("/app/ui/tree.ts");
    const { treeDrop } = await server.ssrLoadModule("/app/tree-move.ts");
    const { navigate } = await server.ssrLoadModule("/app/tree-keys.ts");
    const { notifications } = await server.ssrLoadModule("/app/ui/notices.ts");
    const { setFlatProjects } = await server.ssrLoadModule("/app/config.ts");

    const f = (path: string): Entry => ({ path, name: path.split("/").at(-1)!, dir: false, children: [] });
    const d = (path: string, children: Entry[]): Entry => ({ path, name: path.split("/").at(-1)!, dir: true, children });

    const wsATree: Entry[] = [
      f("/a/README.md"),
      d("/a/math", [
        d("/a/math/cat", [
          f("/a/math/cat/manifest.toml"),
          f("/a/math/cat/01.gm"),
          f("/a/math/cat/02.gm"),
        ]),
        d("/a/math/alg", [f("/a/math/alg/manifest.toml")]),
      ]),
      d("/a/book", [
        f("/a/book/manifest.toml"),
        f("/a/book/ch1.gm"),
        d("/a/book/nested", [f("/a/book/nested/manifest.toml")]),
      ]),
      d("/a/plain", [f("/a/plain/note.md")]),
    ];
    const wsBTree: Entry[] = [
      f("/b/README.md"),
      d("/b/alpha", [f("/b/alpha/manifest.toml")]),
    ];
    const wsEmptyFilesTree: Entry[] = [f("/e/README.md")];
    const wsEmptyTree: Entry[] = [];

    let listCalls = 0;
    api.listTree = async (root: string) => {
      listCalls++;
      if (root === "/a") return wsATree;
      if (root === "/b") return wsBTree;
      if (root === "/e") return wsEmptyFilesTree;
      return wsEmptyTree;
    };
    api.readText = async () => "";
    api.treeTitle = async () => null;

    const state = {
      workspace: "/a" as string | null,
      workspaces: ["/a", "/b", "/e", "/empty"],
      expanded: ["/a/math", "/a/math/cat"],
      panes: [],
      open: [],
      selected: ["/a/math/cat/01.gm"],
      anchor: "/a/math/cat/01.gm" as string | null,
      plot: null,
    };
    const refreshes: string[][] = [];
    let savedConfigs: string[] = [];
    let failSave = false;
    const savedProjectOrder = { "/a": { "": ["book"] } };
    const ctx = {
      sidebar: {}, settings: [], commands: [], beforeRename: [], onRename: [],
      projects: [] as string[],
      decor: [], titles: new Map(), editors: new Map(),
      config: normalize({ workspaces: ["/a", "/b", "/e", "/empty"], projectOrder: savedProjectOrder }),
      status: [],
      saveConfig: async () => {
        if (failSave) throw new Error("disk full");
        savedConfigs.push(JSON.stringify(ctx.config.flatProjects));
      },
      store: {
        get: () => state,
        dispatch: (action: { type: string; paths?: string[]; anchor?: string | null; path?: string; on?: boolean }) => {
          if (action.type === "select") { state.selected = action.paths ?? []; state.anchor = action.anchor ?? null; }
          if (action.type === "expand" && action.path) {
            state.expanded = action.on ? [...new Set([...state.expanded, action.path])] : state.expanded.filter((p) => p !== action.path);
          }
        },
        subscribe: () => () => {},
      },
      save: async () => {},
      refresh: (parts: string[]) => { refreshes.push(parts); },
      toast: () => {},
      open: async () => {},
      notify: (n: { message: string }) => { notifications().push(n); },
    } as unknown as Ctx;

    mountTree(ctx);
    const cmd = ctx.commands.find((c) => c.id === "tree.toggleFlatProjects");
    assert.ok(cmd, "tree.toggleFlatProjects command is registered");
    assert.equal(cmd.label, "ファイルツリー：プロジェクトの平滑化表示を切り替え");
    assert.equal(cmd.when({ ...state, workspace: null } as never), false);
    assert.equal(cmd.when(state as never), true);

    await reloadTree(ctx);
    const baseBefore = treeEntries();
    const projectsBefore = [...ctx.projects];
    const el = makeEl();
    await ctx.sidebar.files!.render(el as unknown as HTMLElement, ctx);

    // Normal mode button attributes
    assert.match(el.innerHTML, /<button[^>]*type="button"[^>]*class="iconbtn"[^>]*data-act="toggle-flat-projects"[^>]*aria-pressed="false"[^>]*title="プロジェクトを平滑化して表示"[^>]*aria-label="プロジェクトを平滑化して表示"/);
    assert.ok(el.innerHTML.includes('data-file="/a/README.md"'));
    // Focus non-project row first so switching to flat hides it and triggers rovingFocus
    el.handlers.get("focusin")?.({ target: Object.assign(makeEl(), { dataset: { file: "/a/README.md" } }) });

    // Toggle ON via toolbar button action
    const listBeforeToggle = listCalls;
    refreshes.length = 0;
    await runTreeAct(ctx, "toggle-flat-projects");
    assert.equal(listCalls, listBeforeToggle, "must not reloadTree on toggle");
    assert.deepEqual(refreshes, [["sidebar"]]);
    assert.deepEqual(ctx.config.flatProjects, { "/a": true });
    assert.deepEqual(savedConfigs.at(-1), '{"/a":true}');
    // State preserved
    assert.deepEqual(treeEntries(), baseBefore);
    assert.deepEqual(ctx.projects, projectsBefore);
    assert.deepEqual(ctx.config.projectOrder, savedProjectOrder);
    assert.deepEqual(state.expanded, ["/a/math", "/a/math/cat"]);
    assert.deepEqual(state.selected, ["/a/math/cat/01.gm"]);

    await ctx.sidebar.files!.render(el as unknown as HTMLElement, ctx);
    assert.match(el.innerHTML, /<button[^>]*class="iconbtn on"[^>]*data-act="toggle-flat-projects"[^>]*aria-pressed="true"[^>]*title="階層ツリーに戻す"[^>]*aria-label="階層ツリーに戻す"/);
    // Focus moved to first row in flat mode (/a/book)
    assert.match(el.innerHTML, /tabindex="0"[^>]*data-dir="\/a\/book"/);
    // Flat order: /a/book, /a/math/alg, /a/math/cat; nested /a/book/nested and non-project rows excluded
    const iBook = el.innerHTML.indexOf('data-dir="/a/book"');
    const iAlg = el.innerHTML.indexOf('data-dir="/a/math/alg"');
    const iCat = el.innerHTML.indexOf('data-dir="/a/math/cat"');
    assert.ok(iBook >= 0 && iBook < iAlg && iAlg < iCat);
    assert.equal(el.innerHTML.includes('data-file="/a/README.md"'), false);
    assert.equal(el.innerHTML.includes('data-dir="/a/plain"'), false);
    assert.equal(el.innerHTML.includes('data-dir="/a/book/nested"'), false);
    // parentRel label and aria-label
    assert.match(el.innerHTML, /<span class="ttl">cat<\/span><span class="fn">math<\/span>/);
    assert.match(el.innerHTML, /aria-label="math\/catの Git 設定を開く"/);
    assert.match(el.innerHTML, /<span class="ttl">book<\/span><button[^>]*aria-label="bookの Git 設定を開く"/);

    // Menu omits folder:up / folder:down in flat mode (even when the project has a sibling under /a/math)
    const flatMenu = treeMenus.flatMap((m: (p: string, d: boolean, c: Ctx) => { id?: string }[]) => m("/a/math/cat", true, ctx));
    assert.equal(flatMenu.some((i: { id?: string }) => i.id === "folder:up" || i.id === "folder:down"), false);

    // A2: independent per workspace + survives reload via normalize
    state.workspace = "/b";
    await reloadTree(ctx);
    await ctx.sidebar.files!.render(el as unknown as HTMLElement, ctx);
    assert.match(el.innerHTML, /data-act="toggle-flat-projects"[^>]*aria-pressed="false"/);
    assert.ok(el.innerHTML.includes('data-file="/b/README.md"'));
    // Re-normalize simulating restart
    ctx.config = normalize(JSON.parse(JSON.stringify(ctx.config)));
    state.workspace = "/a";
    await reloadTree(ctx);
    await ctx.sidebar.files!.render(el as unknown as HTMLElement, ctx);
    assert.match(el.innerHTML, /data-act="toggle-flat-projects"[^>]*aria-pressed="true"/);

    // Empty states
    state.workspace = "/e";
    ctx.config.flatProjects = setFlatProjects(ctx.config.flatProjects, "/e", true);
    await reloadTree(ctx);
    await ctx.sidebar.files!.render(el as unknown as HTMLElement, ctx);
    assert.ok(el.innerHTML.includes("表示できるプロジェクト（manifest.toml）がありません。ツールバーのボタンで階層ツリーに戻れます。"));
    assert.equal(el.innerHTML.includes("disabled"), false);

    state.workspace = "/empty";
    ctx.config.flatProjects = setFlatProjects(ctx.config.flatProjects, "/empty", true);
    await reloadTree(ctx);
    await ctx.sidebar.files!.render(el as unknown as HTMLElement, ctx);
    assert.ok(el.innerHTML.includes("空のワークスペースです。"));

    // Save failure keeps toggled UI state and notifies error
    state.workspace = "/a";
    await reloadTree(ctx);
    failSave = true;
    cmd.run(ctx);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(Object.hasOwn(ctx.config.flatProjects, "/a"), false);
    assert.match(notifications().history().at(-1)?.message ?? "", /保存できませんでした/);
    failSave = false;

    // Normal mode restored: projectOrder and folder:up/down return
    await ctx.sidebar.files!.render(el as unknown as HTMLElement, ctx);
    assert.ok(el.innerHTML.includes('data-file="/a/README.md"'));
    assert.deepEqual(ctx.config.projectOrder, savedProjectOrder);
    const normalMenu = treeMenus.flatMap((m: (p: string, d: boolean, c: Ctx) => { id?: string }[]) => m("/a/math/cat", true, ctx));
    assert.equal(normalMenu.some((i: { id?: string }) => i.id === "folder:down"), true);

    await t.test("ADR 0309 A3: flattened rows keep absolute data paths, keyboard navigation, and drag boundary checks", async () => {
      ctx.config.flatProjects = { "/a": true };
      state.workspace = "/a";
      state.expanded = ["/a/math/cat"];
      await ctx.sidebar.files!.render(el as unknown as HTMLElement, ctx);
      assert.ok(el.innerHTML.includes('data-dir="/a/math/cat"'));
      assert.ok(el.innerHTML.includes('data-file="/a/math/cat/01.gm"'));

      // Keyboard navigation over flattened rows
      const nav = [
        { path: "/a/book", dir: true, open: false, depth: 0 },
        { path: "/a/math/alg", dir: true, open: false, depth: 0 },
        { path: "/a/math/cat", dir: true, open: true, depth: 0 },
        { path: "/a/math/cat/01.gm", dir: false, open: false, depth: 1 },
        { path: "/a/math/cat/02.gm", dir: false, open: false, depth: 1 },
      ];
      assert.deepEqual(navigate(nav, "/a/book", "ArrowDown"), { focus: "/a/math/alg" });
      assert.deepEqual(navigate(nav, "/a/math/cat", "ArrowRight"), { focus: "/a/math/cat/01.gm" });
      assert.deepEqual(navigate(nav, "/a/math/cat/01.gm", "ArrowLeft"), { focus: "/a/math/cat" });

      // Shift/Cmd selection uses rowsNow in flat order
      const opened: string[][] = [];
      ctx.open = async (paths: string[]) => { opened.push(paths); };
      state.selected = ["/a/math/cat/01.gm"];
      state.anchor = "/a/math/cat/01.gm";
      await el.onclick!({
        target: { closest: (sel: string) => sel.includes("[data-file]") ? Object.assign(makeEl(), { dataset: { file: "/a/math/cat/02.gm" } }) : null },
        shiftKey: true, metaKey: false, altKey: false,
      });
      assert.deepEqual(opened, [["/a/math/cat/01.gm", "/a/math/cat/02.gm"]]);

      // Drag boundaries: project into project refused, project onto empty tree moves to root
      const refused = treeDrop("/a/math/alg", "/a/math/cat", "/a", ["/a"], ["/a/book", "/a/math/alg", "/a/math/cat"]);
      assert.equal(refused.kind, "invalid");
      if (refused.kind === "invalid") assert.match(refused.reason, /プロジェクトを含む項目は、ほかのプロジェクトの中へ移せません/);

      const toRoot = treeDrop("/a/math/alg", "/a", "/a", ["/a"], ["/a/book", "/a/math/alg", "/a/math/cat"]);
      assert.deepEqual(toRoot, { kind: "move", to: "/a/alg" });

      const rootNoop = treeDrop("/a/book", "/a", "/a", ["/a"], ["/a/book", "/a/math/alg", "/a/math/cat"]);
      assert.deepEqual(rootNoop, { kind: "noop" });
    });
  } finally {
    await server.close();
    Object.assign(globalThis, { document: previousDocument, window: previousWindow, CSS: previousCSS });
  }
});
