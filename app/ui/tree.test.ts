import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Ctx } from "../ctx.ts";
import { normalize } from "../config.ts";

test("ADR 0070 invariants 1-3, ADR 0066 invariants 1-2, ADR 0074 invariant 1: tree handlers act on the clicked row", async (t) => {
  const listeners = new Map<string, (event: unknown) => void>();
  let answer = "";
  let menuElement: FakeElement | null = null;

  type FakeElement = {
    dataset: Record<string, string>;
    isConnected: boolean;
    style: Record<string, string>;
    children: FakeElement[];
    handlers: Map<string, (event: unknown) => void>;
    content: { firstElementChild: FakeElement };
    value: string;
    innerHTML: string;
    onmouseup?: (event: { button: number }) => void;
    onclick?: (event: unknown) => void;
    ondblclick?: (event: unknown) => Promise<void>;
    addEventListener: (name: string, handler: (event: unknown) => void) => void;
    append: (child: FakeElement) => void;
    querySelector: (selector: string) => FakeElement | null;
    getBoundingClientRect: () => { bottom: number; left: number; top: number; width: number; height: number };
    focus: () => void;
    select: () => void;
    remove: () => void;
    contains: () => boolean;
  };
  const element = (): FakeElement => {
    const el = {
      dataset: {}, isConnected: true, style: {}, children: [], handlers: new Map(), content: null, value: "", innerHTML: "",
      addEventListener(name: string, handler: (event: unknown) => void) { el.handlers.set(name, handler); },
      append(child: FakeElement) {
        el.children.push(child);
        if (child.innerHTML.includes('class="menu"')) menuElement = child;
        if (child.innerHTML.includes('class="dim"')) {
          queueMicrotask(() => child.handlers.get("click")?.({ target: { closest: (selector: string) => selector === "[data-ok]" } }));
        }
      },
      querySelector(selector: string) { return selector === "input" ? Object.assign(element(), { value: answer }) : null; },
      getBoundingClientRect() { return { top: 0, bottom: 25, left: 0, width: 100, height: 25 }; },
      focus() {}, select() {}, remove() {}, contains() { return false; },
    } as unknown as FakeElement;
    el.content = { firstElementChild: el };
    return el;
  };

  const redrawnRow = element();
  const fakeDocument = {
    body: element(),
    createElement: () => element(),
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
    const { mountTree, treeMenus } = await server.ssrLoadModule("/app/ui/tree.ts");
    const renamed: [string, string][] = [];
    api.listTree = async () => [{ path: "/w/book", name: "book", dir: true, children: [{ path: "/w/book/manifest.toml", name: "manifest.toml", dir: false, children: [] }] }];
    api.readText = async () => "";
    api.exists = async () => false;
    api.rename = async (from: string, to: string) => { renamed.push([from, to]); };
    const state = { workspace: "/w", workspaces: ["/w"], expanded: [], panes: [], open: [], selected: [], plot: null };
    const ctx = {
      sidebar: {}, settings: [], commands: [], beforeRename: [], onRename: [], projects: ["/w/book"], decor: [], titles: new Map(), editors: new Map(),
      config: normalize({}), saveConfig: async () => {},
      store: { get: () => state, dispatch: () => {}, subscribe: () => () => {} },
      save: async () => {}, refresh: () => {}, toast: () => {},
    } as unknown as Ctx;
    mountTree(ctx);
    const tree = element();
    await ctx.sidebar.files!.render(tree as unknown as HTMLElement, ctx);
    const eventFor = (path: string, dir = false) => ({ target: { closest: () => Object.assign(element(), { dataset: dir ? { dir: path } : { file: path } }) } });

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

    answer = "new.gm";
    await tree.ondblclick!(eventFor("/w/book/chapters/old.gm"));
    assert.deepEqual(renamed, [["/w/book/chapters/old.gm", "/w/book/chapters/new.gm"]]);
    assert.equal(treeMenus.flatMap((f: (p: string, d: boolean, c: Ctx) => unknown[]) => f("/w/book/chapters/old.gm", false, ctx)).some((x: { label?: string }) => x.label === "名前を変える"), true);

    answer = "renamed";
    listeners.get("contextmenu")?.({ target: { closest: () => Object.assign(element(), { dataset: { dir: "/w/book/chapters" } }) }, preventDefault: () => {}, stopPropagation: () => {}, clientX: 20, clientY: 20 });
    const renameItem = (menuElement as FakeElement | null)?.children.find((child: FakeElement) => child.innerHTML.includes("名前を変える"));
    assert.ok(renameItem);
    renameItem.onmouseup?.({ button: 0 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(renamed[1], ["/w/book/chapters", "/w/book/renamed"]);

    await tree.ondblclick!(eventFor("/w/book/chapters", true));
    assert.equal(renamed.length, 2);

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
        assert.match(children[at - 1].innerHTML, /<hr/);
        assert.equal(at, children.length - 1);
        children[at].onmouseup?.({ button: 0 });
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
    assert.ok(menuFor("/w/book/ruby.emet").some((item: { label?: string }) => item.label === "共有ライブラリにコピー"), "Aleph ADR 0163 A1");
    assert.equal(menuFor("/w/book/notes.md").some((item: { label?: string }) => item.label === "共有ライブラリにコピー"), false);
    const exportItem = menuFor("/w/book/a.gm").find((item: { label?: string }) => item.label === "選択した原稿を書き出す");
    assert.ok(exportItem?.run, "ADR 0066 invariant 2: selected gm files have an export action");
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
    assert.ok(removeItem?.run, "ADR 0066 invariant 1: the clicked registered chapter can be removed");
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

test("ADR 0067 invariant 2: display filters do not change the base tree used by search and trash", async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    const { reloadTree, treeEntries, treeTitlesRead } = await server.ssrLoadModule("/app/ui/tree.ts");
    const sheet = (path: string) => ({ path, name: path.split("/").at(-1)!, dir: false, children: [] });
    api.listTree = async (_root: string, options?: { showHidden: boolean; showIgnored: boolean }) =>
      options?.showHidden ? [sheet("/w/.draft.gm")] : options?.showIgnored === false ? [] : [sheet("/w/ignored.gm")];
    api.readText = async () => "";
    // the headings are read from the head of each sheet after the tree is drawn (Aleph ADR 0186)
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

test("ADR 0067 invariant 2: trash identifies a visible hidden folder and all its descendants", async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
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
