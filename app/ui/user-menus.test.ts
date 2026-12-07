// The writer's section of the context menus (docs/adr/0199), with a ctx: built from
// config.json's contextMenus, after the menu's own items, and run as from the palette.
import assert from "node:assert/strict";
import test from "node:test";
import { createServer, type ViteDevServer } from "vite";
import { normalize } from "../config.ts";
import type { Command } from "../commands.ts";

const withModules = async (f: (load: (p: string) => Promise<Record<string, any>>) => Promise<void>) => {
  const saved = { document: globalThis.document, window: globalThis.window };
  Object.assign(globalThis, {
    document: { body: {}, addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null, createElement: () => ({}) },
    window: Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 800 }),
  });
  const server: ViteDevServer = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    await f((p) => server.ssrLoadModule(p));
  } finally {
    await server.close();
    Object.assign(globalThis, saved);
  }
};

const ctxWith = (contextMenus: unknown, commands: Command[]) => ({
  commands,
  config: normalize({ contextMenus }),
  store: { get: () => ({}) },
});

test("ADR 0199 I5: a tab without a path shows the section after its own items", async () => {
  await withModules(async (load) => {
    const { withUserSection } = await load("/app/ui/user-menus.ts");
    const { uiState } = await load("/app/uistate.ts");
    let toggled = 0;
    const ctx = ctxWith({ tabs: ["bookmark.toggle"] }, [{ id: "bookmark.toggle", label: "ブックマークを切り替える", when: () => true, run: () => void toggled++ }]);
    // a tab with no path has no "Finder で表示" and no plugin items
    const items = withUserSection(ctx, "tabs", [{ label: "タブを閉じる", run: () => {} }]);
    assert.deepEqual(items.map((x: { label?: string } | "-") => (x === "-" ? "-" : x.label)), ["タブを閉じる", "-", "ブックマークを切り替える"]);
    items[2].run();
    assert.equal(toggled, 1);
    assert.equal(uiState().get("recentCommands", [])[0], "bookmark.toggle");
  });
});

test("ADR 0199 I5: an empty place or unavailable commands leave the menu as it was", async () => {
  await withModules(async (load) => {
    const { withUserSection } = await load("/app/ui/user-menus.ts");
    const own = [{ label: "コピー", run: () => {} }];
    const off = { id: "bookmark.toggle", label: "ブックマーク", when: () => false, run: () => {} };
    assert.deepEqual(withUserSection(ctxWith({ editor: [] }, [off]), "editor", own), own);
    assert.deepEqual(withUserSection(ctxWith({ tree: ["bookmark.toggle", "-"] }, [off]), "tree", own), own);
    assert.deepEqual(withUserSection(ctxWith({}, [off]), "tabs", own), own);
  });
});
