import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Ctx } from "../ctx.ts";
import { normalize } from "../config.ts";
import { fakeProjectSettings } from "../project-settings-fake.ts";

// docs/adr/0217: a new project in the right-clicked folder, and the failures of golem new.

const LABEL = "このフォルダに新しいプロジェクト（golem new）…";

type FakeElement = {
  dataset: Record<string, string>;
  style: Record<string, string>;
  children: FakeElement[];
  handlers: Map<string, (event: unknown) => void>;
  content: { firstElementChild: FakeElement };
  innerHTML: string;
  value: string;
  [key: string]: unknown;
};

test("ADR 0217 I1, I2, I3, I4, I5, I6, I7: a new project in a folder from the tree's menu", async (t) => {
  // The name dialog is answered with `answer`, or cancelled when it is null; `onAsk` runs while it asks.
  let answer: string | null = "";
  let onAsk = () => {};
  const element = (): FakeElement => {
    const el = {
      dataset: {}, style: {}, children: [], handlers: new Map(), content: null, value: "", innerHTML: "", isConnected: true,
      addEventListener(name: string, handler: (event: unknown) => void) { el.handlers.set(name, handler); },
      append(child: FakeElement) {
        el.children.push(child);
        if (child.innerHTML.includes('class="dim"')) {
          onAsk();
          const button = answer === null ? "[data-x]" : "[data-ok]";
          queueMicrotask(() => child.handlers.get("click")?.({ target: { closest: (selector: string) => selector === button } }));
        }
      },
      querySelector(selector: string) { return selector === "input" ? Object.assign(element(), { value: answer ?? "" }) : null; },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { top: 0, bottom: 25, left: 0, width: 100, height: 25 }; },
      focus() {}, select() {}, remove() {}, contains() { return false; }, setAttribute() {}, toggleAttribute() {}, insertBefore() {}, prepend() {}, replaceChildren() {},
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    } as unknown as FakeElement;
    el.content = { firstElementChild: el };
    return el;
  };
  const fakeDocument = {
    body: element(),
    createElement: () => element(),
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const previous = { document: globalThis.document, window: globalThis.window, CSS: globalThis.CSS };
  const fakeWindow = Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 800, setTimeout: () => 0 });
  Object.assign(globalThis, { document: fakeDocument, window: fakeWindow, CSS: { escape: (value: string) => value } });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    fakeProjectSettings(api);
    const { mountTree, treeMenus, runTreeAct } = await server.ssrLoadModule("/app/ui/tree.ts");
    const file = (path: string) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), dir: false, children: [] });
    const folder = (path: string, children: unknown[] = []) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), dir: true, children });
    let tree: unknown[] = [];
    api.listTree = async () => tree;
    api.readText = async () => "";
    api.treeTitle = async () => null;
    api.exists = async () => false;

    // what golem was asked, and what it answers
    let calls: { cwd: string; args: string[] }[] = [];
    let reply: () => Promise<{ code: number; stdout: string; stderr: string }> = async () => ({ code: 0, stdout: "", stderr: "" });
    api.tool = async (name: string, cwd: string, args: string[]) => {
      assert.equal(name, "golem");
      calls.push({ cwd, args });
      return reply();
    };

    const state = { workspace: "/w", workspaces: ["/w", "/o"], templateWorkspace: null as string | null, expanded: [] as string[], panes: [], open: [], selected: [], plot: null };
    let expanded: string[] = [];
    let opened: string[][] = [];
    let prepared: string[] = [];
    let notices: { message: string; level?: string; sticky?: boolean }[] = [];
    const ctx = {
      sidebar: {}, settings: [], commands: [], beforeRename: [], onRename: [], projects: [] as string[], decor: [], titles: new Map(), editors: new Map(),
      config: normalize({}), saveConfig: async () => {},
      store: {
        get: () => state,
        dispatch: (action: { type: string; path?: string; on?: boolean }) => { if (action.type === "expand" && action.on) expanded.push(action.path!); },
        subscribe: () => () => {},
      },
      onNewProject: [async (path: string) => { prepared.push(path); }],
      open: async (paths: string[]) => { opened.push(paths); },
      notify: (notice: { message: string; level?: string; sticky?: boolean }) => { notices.push(notice); return { close() {} }; },
      save: async () => {}, refresh: () => {}, toast: () => {},
    } as unknown as Ctx;
    mountTree(ctx);

    type Item = { label?: string; run?: () => unknown };
    const menu = (path: string, dir = true): Item[] => treeMenus.flatMap((f: (p: string, d: boolean, c: Ctx) => Item[]) => f(path, dir, ctx));
    const labels = (path: string, dir = true) => menu(path, dir).map((item) => item.label);
    const reset = () => { calls = []; expanded = []; opened = []; prepared = []; notices = []; answer = ""; onAsk = () => {}; };
    const runItem = async (path: string) => {
      const item = menu(path).find((i) => i.label === LABEL);
      assert.ok(item?.run, path);
      await item.run();
    };

    await t.test("ADR 0217 I1, I2: the item is on folders that are neither projects nor inside one, right after シートを追加", () => {
      Object.assign(state, { workspace: "/w", workspaces: ["/w", "/o"], templateWorkspace: null });
      ctx.projects = ["/w/book", "/o/other"];
      for (const dir of ["/w/works", "/w/works/a/b/c"]) {
        const list = labels(dir);
        assert.equal(list.filter((l) => l === LABEL).length, 1, dir);
        assert.equal(list.indexOf(LABEL), list.indexOf("シートを追加") + 1, dir);
      }
      for (const dir of ["/w", "/o/x", "/o/other", "/w/book", "/w/book/chapters"]) assert.equal(labels(dir).includes(LABEL), false, dir);
      assert.equal(labels("/w/works/a.gm", false).includes(LABEL), false);
      // a workspace whose root is a project
      Object.assign(state, { workspace: "/r", workspaces: ["/r"] });
      ctx.projects = ["/r"];
      for (const dir of ["/r", "/r/chapters"]) assert.equal(labels(dir).includes(LABEL), false, dir);
      // the template workspace
      Object.assign(state, { workspace: "/t", workspaces: ["/w"], templateWorkspace: "/t" });
      ctx.projects = [];
      assert.equal(labels("/t/x").includes(LABEL), false);
      Object.assign(state, { workspace: "/w", workspaces: ["/w", "/o"], templateWorkspace: null });
      ctx.projects = ["/w/book"];
    });

    await t.test("ADR 0217 I3, I5: a name runs golem new once in the folder and opens the first chapter", async () => {
      reset();
      answer = "book2";
      tree = [folder("/w/works", [folder("/w/works/book2", [file("/w/works/book2/manifest.toml")])])];
      await runItem("/w/works");
      assert.deepEqual(calls, [{ cwd: "/w/works", args: ["new", "book2", "--no-fonts"] }]);
      assert.deepEqual(prepared, ["/w/works/book2"]);
      assert.ok(expanded.includes("/w/works"));
      assert.ok(expanded.includes("/w/works/book2"));
      assert.deepEqual(opened, [["/w/works/book2/chapters/01.gm"]]);
      assert.deepEqual(notices.filter((n) => n.level === "error"), []);
    });

    await t.test("ADR 0217 I4: an option-like name, an empty name, a cancel and a switched workspace do not run golem", async () => {
      ctx.projects = ["/w/book"];
      for (const [name, during] of [["-x", () => {}], ["", () => {}], [null, () => {}], ["book", () => { state.workspace = "/o"; }]] as const) {
        reset();
        answer = name;
        onAsk = during;
        await runItem("/w/works");
        state.workspace = "/w";
        assert.deepEqual(calls, [], String(name));
        assert.deepEqual(opened, [], String(name));
        assert.deepEqual(prepared, [], String(name));
      }
    });

    await t.test("ADR 0217 I6: a failing exit and a refused call give one sticky error and nothing else", async () => {
      ctx.projects = ["/w/book"];
      const failures: [string, () => Promise<{ code: number; stdout: string; stderr: string }>][] = [
        ["book", async () => ({ code: 1, stdout: "", stderr: "exists" })],
        ["a/b", async () => { throw new Error("refused name"); }],
        ["..", async () => Promise.reject("refused name")],
      ];
      for (const [name, failure] of failures) {
        reset();
        answer = name;
        reply = failure;
        await runItem("/w/works");
        assert.equal(calls.length, 1, name);
        assert.equal(notices.length, 1, name);
        assert.equal(notices[0].level, "error");
        assert.equal(notices[0].sticky, true);
        assert.match(notices[0].message, /golem new でプロジェクト/);
        assert.deepEqual(prepared, [], name);
        assert.deepEqual(opened, [], name);
      }
      assert.match(notices[0].message, /refused name/);
      reply = async () => ({ code: 0, stdout: "", stderr: "" });
    });

    await t.test("ADR 0217 I7: the button makes the project at the root and reports a refused call", async () => {
      reset();
      ctx.projects = ["/w/book"];
      answer = "book3";
      tree = [folder("/w/book3", [file("/w/book3/manifest.toml")])];
      await runTreeAct(ctx, "new-project");
      assert.deepEqual(calls, [{ cwd: "/w", args: ["new", "book3", "--no-fonts"] }]);
      assert.deepEqual(prepared, ["/w/book3"]);
      assert.ok(expanded.includes("/w/book3"));
      assert.deepEqual(opened, [["/w/book3/chapters/01.gm"]]);

      reset();
      answer = "a/b";
      reply = async () => { throw new Error("refused name"); };
      await runTreeAct(ctx, "new-project");
      assert.equal(calls.length, 1);
      assert.equal(notices.length, 1);
      assert.equal(notices[0].level, "error");
      assert.equal(notices[0].sticky, true);
      assert.match(notices[0].message, /refused name/);
      assert.deepEqual(opened, []);
      assert.deepEqual(prepared, []);
    });
  } finally {
    await server.close();
    Object.assign(globalThis, previous);
  }
});
