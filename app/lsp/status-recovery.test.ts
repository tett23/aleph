import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import { createStore, initialState, type Doc } from "../store.ts";

test("ADR 0147 I1, I2: only stopped LSP status explains the existing recovery controls", async () => {
  const previousWindow = globalThis.window;
  Object.assign(globalThis, { window: { addEventListener() {}, setTimeout } });
  const fixture = globalThis as typeof globalThis & { __statusLsp?: { state: string; starts: number } };
  fixture.__statusLsp = { state: "starting", starts: 0 };
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom",
    plugins: [{
      name: "status-lsp-test", enforce: "pre",
      resolveId: (source, importer) => source === "./client.ts" && importer?.endsWith("/lsp/mount.ts") ? "virtual:status-lsp-test" : null,
      load: id => id === "virtual:status-lsp-test" ? `
        export const startClient = () => {
          const fixture = globalThis.__statusLsp;
          fixture.starts++;
          return { state: () => fixture.state, ready: new Promise(() => {}), notify() {} };
        };` : null,
    }],
  });
  try {
    const { mountLsp } = await server.ssrLoadModule("/app/lsp/mount.ts");
    const project = "/w/book";
    const doc: Doc = { path: project + "/draft.gm", workspace: "/w", project, kind: "gm", text: "a", saved: "a",
      grid: { chars: 40, lines: 16, vertical: false } };
    const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
    store.dispatch({ type: "open", docs: [doc] });
    const ctx = { store, editors: new Map(), editorPlugins: [], onRename: [], status: [], settings: [], titles: new Map(), refresh() {} };
    mountLsp(ctx);
    const status = ctx.status[0] as (state: ReturnType<typeof store.get>) => string;
    assert.match(status(store.get()), /LSP 起動中/);
    assert.doesNotMatch(status(store.get()), /再読み込み|選択/);
    fixture.__statusLsp.state = "ready";
    assert.match(status(store.get()), />● LSP</);
    assert.doesNotMatch(status(store.get()), /再読み込み|選択/);
    fixture.__statusLsp.state = "stopped";
    const stopped = status(store.get());
    assert.match(stopped, /LSP 停止/);
    for (const label of ["title=", "設定", "Golem・shem・ktav", "Golem", "再読み込み", "選択"]) assert.ok(stopped.includes(label), label);
    fixture.__statusLsp.state = "failed";
    assert.match(status(store.get()), /title="設定 → Golem・shem・ktav/);
    assert.equal(fixture.__statusLsp.starts, 1);
  } finally {
    delete fixture.__statusLsp;
    Object.assign(globalThis, { window: previousWindow });
    await server.close();
  }
});
