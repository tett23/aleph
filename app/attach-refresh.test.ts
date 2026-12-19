import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import type { Ctx } from "./ctx.ts";

test("attach tree decorator deduplicates and debounces sidebar refreshes across many projects and sheets", async () => {
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false },
  });
  const previousWindow = globalThis.window;
  Object.assign(globalThis, { window: globalThis });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    const { mountAttach } = await server.ssrLoadModule("/app/attach.ts");
    const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
    const { normalize } = await server.ssrLoadModule("/app/config.ts");

    const ws = "/ws";
    const projects = Array.from({ length: 12 }, (_, i) => `${ws}/p${i}`);
    const sheets = projects.flatMap((p) => Array.from({ length: 5 }, (_, j) => `${p}/0${j}.gm`));
    const resolvers: Array<() => void> = [];
    const readCount = new Map<string, number>();

    api.readText = (path: string) => {
      readCount.set(path, (readCount.get(path) ?? 0) + 1);
      return new Promise<string>((resolve) => {
        resolvers.push(() => resolve(path.endsWith("notes.json") ? "{}" : path.endsWith("manifest.toml") ? "" : "# title\nhello"));
      });
    };
    api.manifestSettings = async () => ({ chapters: [], separators: [], fallback: "blank-line" });
    api.plotTargets = async () => ({});

    const store = createStore({ ...initialState(), workspace: ws, workspaces: [ws] });
    let refreshes = 0;
    const ctx = {
      store,
      config: normalize({}),
      projects,
      beforeRename: [],
      onRename: [],
      rightSidebar: {},
      status: [],
      decor: [],
      settings: [],
      editors: new Map(),
      toast() {},
      refresh() {
        refreshes++;
        // Re-render all sheet decorators just like the sidebar does on refresh.
        for (const s of sheets) {
          for (const d of ctx.decor) d(s, ctx);
        }
      },
    } as unknown as Ctx;

    mountAttach(ctx);
    for (const s of sheets) {
      for (const d of ctx.decor) d(s, ctx);
    }

    // Drain initial reads in waves (notes.json + manifest.toml + sheets).
    for (let wave = 0; wave < 5 && resolvers.length > 0; wave++) {
      const batch = resolvers.splice(0, resolvers.length);
      for (const done of batch) done();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    // Wait for the single 200ms debounced refresh window to fire.
    await new Promise((resolve) => setTimeout(resolve, 260));

    assert.ok(refreshes <= 5, `expected bounded debounced refreshes, got ${refreshes}`);
    for (const p of projects) {
      assert.equal(readCount.get(`${p}/.aleph/notes.json`), 1, `expected single notes.json read for ${p}`);
    }
  } finally {
    await server.close();
    Object.assign(globalThis, { window: previousWindow });
  }
});
