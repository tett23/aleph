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
