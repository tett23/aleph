// The toolbar's command items (docs/adr/0199): buttons named by the command, disabled
// while it cannot run, and run once per press as from the palette.
import assert from "node:assert/strict";
import test from "node:test";
import { createServer, type ViteDevServer } from "vite";
import { initialState, type State } from "../store.ts";
import type { Command } from "../commands.ts";
import { normalize } from "../config.ts";

const withShell = async (f: (m: Record<string, any>, server: ViteDevServer) => Promise<void>) => {
  const saved = { document: globalThis.document, window: globalThis.window, CSS: globalThis.CSS };
  Object.assign(globalThis, {
    document: { body: {}, addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null, createElement: () => ({}) },
    window: Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 800 }),
    CSS: { escape: (v: string) => v },
  });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    await f(await server.ssrLoadModule("/app/ui/shell.ts"), server);
  } finally {
    await server.close();
    Object.assign(globalThis, saved);
  }
};

const makeCtx = async (server: ViteDevServer, s: State, toolbar?: unknown) => {
  const { mountCommands } = await server.ssrLoadModule("/app/palette.ts");
  const ctx = {
    commands: [] as Command[],
    settings: [],
    editors: new Map(),
    debug: false,
    statusActions: {},
    config: normalize({ toolbar }),
    toast: () => {},
    store: { get: () => s, dispatch: () => {} },
  };
  mountCommands(ctx);
  return ctx;
};

const drawn = (renderToolbar: (...a: unknown[]) => void, s: State, ctx: unknown) => {
  const bar = { innerHTML: "", querySelector: () => null, contains: () => false };
  renderToolbar({ querySelector: () => bar }, s, ctx, new Map());
  return bar.innerHTML;
};

/** A fake button the handlers find from the event's target. */
const button = (cmd: string, disabled: boolean) => {
  const b = { dataset: { cmd } as Record<string, string>, disabled, closest: () => b };
  return b;
};

test("ADR 0199 I1: without toolbar the toolbar draws the same items in the same order", async () => {
  await withShell(async ({ renderToolbar }, server) => {
    const s = initialState();
    const ctx = await makeCtx(server, s);
    const html = drawn(renderToolbar, s, ctx);
    const order = [...html.matchAll(/data-toolbar="([^"]+)"|class="title"/g)].map((m) => m[1] ?? "title");
    // with no sheet open: no switch, preview, build or other actions, as before
    assert.deepEqual(order, ["sidebar", "title", "right-sidebar"]);
    // built-in items stay spans
    assert.doesNotMatch(html, /<button/);
  });
});

test("ADR 0199 I2, I4: file.save is a named button at its place, disabled with no sheet open", async () => {
  await withShell(async ({ renderToolbar }, server) => {
    const s = initialState();
    const ctx = await makeCtx(server, s, ["toolbar.sidebar", "file.save", "toolbar.title"]);
    const html = drawn(renderToolbar, s, ctx);
    const save = html.match(/<button\b[^>]*data-cmd="file\.save"[^>]*>/)?.[0];
    assert.ok(save, html);
    assert.match(save, /type="button"/);
    assert.match(save, /aria-label="保存"/);
    assert.match(save, /title="保存（⌘S）"|title="保存（Ctrl\+S）"/);
    assert.match(save, / disabled/);
    assert.ok(html.indexOf('data-toolbar="sidebar"') < html.indexOf("file.save"));
    assert.ok(html.indexOf("file.save") < html.indexOf('class="title"'));
    assert.doesNotMatch(html, /right-sidebar/);
  });
});

test("ADR 0199 I4: a disabled command runs neither on a click nor on Enter", async () => {
  await withShell(async ({ wireToolbarCommands }, server) => {
    const s = initialState();
    const ctx = await makeCtx(server, s);
    let runs = 0;
    ctx.commands.push({ id: "test.count", label: "数える", when: () => false, run: () => void runs++ });
    const handlers = new Map<string, (e: unknown) => void>();
    wireToolbarCommands({ addEventListener: (k: string, h: (e: unknown) => void) => handlers.set(k, h) }, ctx);
    const b = button("test.count", true);
    handlers.get("mouseup")!({ button: 0, target: b });
    handlers.get("click")!({ detail: 1, target: b });
    handlers.get("click")!({ detail: 0, target: b });
    // drawn enabled, unavailable by the press: checked again
    const stale = button("test.count", false);
    handlers.get("mouseup")!({ button: 0, target: stale });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(runs, 0);
  });
});

test("ADR 0199 I4: an available command runs once per click and once per Enter, as from the palette", async () => {
  await withShell(async ({ wireToolbarCommands }, server) => {
    const s = initialState();
    const ctx = await makeCtx(server, s);
    const { uiState } = await server.ssrLoadModule("/app/uistate.ts");
    let runs = 0;
    ctx.commands.push({ id: "test.count", label: "数える", when: () => true, run: () => void runs++ });
    const handlers = new Map<string, (e: unknown) => void>();
    wireToolbarCommands({ addEventListener: (k: string, h: (e: unknown) => void) => handlers.set(k, h) }, ctx);
    const b = button("test.count", false);
    // a mouse press: mouseup runs it, the click after it does not run it again
    handlers.get("mouseup")!({ button: 0, target: b });
    handlers.get("click")!({ detail: 1, target: b });
    assert.equal(runs, 1);
    // Tab to the button and Enter: a click with no pointer (detail 0)
    handlers.get("click")!({ detail: 0, target: b });
    assert.equal(runs, 2);
    // the palette's path: remembered as a recent command
    assert.equal(uiState().get("recentCommands", [])[0], "test.count");
    // a press elsewhere runs nothing
    handlers.get("mouseup")!({ button: 0, target: { closest: () => null } });
    handlers.get("mouseup")!({ button: 2, target: b });
    assert.equal(runs, 2);
  });
});

test("ADR 0199 I9, I6: the settings' toolbar list has no 外す on the title, and a full list cannot be added to", async () => {
  await withShell(async (_, server) => {
    const { renderSection } = await server.ssrLoadModule("/app/toolbar-settings.ts");
    const ctx = await makeCtx(server, initialState());
    const html: string = renderSection(ctx);
    const toolbar = html.slice(html.indexOf('data-tm-place="toolbar"'), html.indexOf('data-tm-place="editor"'));
    const title = toolbar.match(/<li[^>]*aria-label="タイトル"[^>]*>.*?<\/li>/s)?.[0];
    assert.ok(title, toolbar);
    assert.doesNotMatch(title, /data-tm-rm/);
    assert.equal((toolbar.match(/data-tm-rm/g) ?? []).length, 6);
    assert.match(toolbar, /data-tm-add>/);
    // twenty items, separators aside: "追加" is disabled
    ctx.config.contextMenus = { tree: ["-", ...Array.from({ length: 20 }, (_, i) => `a.c${i + 1}`)] };
    const full: string = renderSection(ctx);
    const tree = full.slice(full.indexOf('data-tm-place="tree"'), full.indexOf('data-tm-place="tabs"'));
    assert.match(tree, /data-tm-add disabled/);
    assert.equal((tree.match(/data-tm-row=/g) ?? []).length, 21);
  });
});
