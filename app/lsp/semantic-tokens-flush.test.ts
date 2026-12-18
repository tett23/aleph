import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import type { Editor, EditorPlugin } from "../editor/types.ts";
import { createStore, initialState, type Doc } from "../store.ts";
import { uriOf } from "./protocol.ts";

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 200 && !condition(); i++) await delay(10);
  assert.ok(condition(), "timed out waiting for expected state");
};

test("ADR 0302 I1, I2: flush and flushLatest request semanticTokens/full after didChange", async (t) => {
  const sent: { method: string; params: unknown }[] = [];
  let tokenReply = [0, 0, 2, 0, 0];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const previousWindow = globalThis.window;
  Object.assign(globalThis, {
    window: {
      setTimeout: (fn: () => void, ms: number) => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          fn();
        }, ms);
        if (ms > 1000) timer.unref();
        else timers.add(timer);
        return timer;
      },
      addEventListener() {},
    },
  });

  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    plugins: [{
      name: "semantic-tokens-flush-test",
      enforce: "pre",
      resolveId: (source, importer) =>
        source === "./client.ts" && importer?.endsWith("/lsp/mount.ts") ? "virtual:semantic-tokens-flush-client" : null,
      load: (id) => id === "virtual:semantic-tokens-flush-client" ? `
        export const startClient = () => {
          let state = "starting";
          return {
            ready: Promise.resolve().then(() => { state = "ready"; return true; }),
            state: () => state,
            legend: () => ({ tokenTypes: ["number"], tokenModifiers: [] }),
            supportsInlayHints: () => false,
            symbolCapabilities: () => ({ definition: false, references: false, rename: false, hover: true, typeDefinition: false, prepareRename: false }),
            notify: (method, params) => globalThis.__semanticTokensFlushSend(method, params),
            request: async (method, params) => {
              globalThis.__semanticTokensFlushSend(method, params);
              if (method === "textDocument/semanticTokens/full") return { data: globalThis.__semanticTokensFlushReply() };
              if (method === "textDocument/hover") return { contents: "hovered" };
              return null;
            },
          };
        }; ` : null,
    }],
  });

  const g = globalThis as typeof globalThis & {
    __semanticTokensFlushSend?: (method: string, params: unknown) => void;
    __semanticTokensFlushReply?: () => number[];
  };
  g.__semanticTokensFlushSend = (method, params) => sent.push({ method, params });
  g.__semanticTokensFlushReply = () => tokenReply;

  try {
    const { mountLsp, semanticTokensFor, subscribeSemanticTokens } = await server.ssrLoadModule("/app/lsp/mount.ts");
    const project = "/w/book";
    const gmPath = `${project}/draft.gm`;
    const tomlPath = `${project}/style.toml`;
    const grid = { chars: 40, lines: 20, vertical: false };
    const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
    const editors = new Map<string, Editor>();
    const ctx = {
      store,
      editors,
      config: {},
      editorPlugins: [] as ((doc: Doc, ctx: unknown) => EditorPlugin | null)[],
      refresh() {},
      onRename: [],
      status: [],
      settings: [],
      titles: new Map(),
    };
    mountLsp(ctx);

    const texts = new Map<string, string>();
    const openSheet = (path: string, text: string, kind: Doc["kind"]) => {
      texts.set(path, text);
      const doc: Doc = { path, workspace: "/w", project, kind, text, saved: text, grid };
      store.dispatch({ type: "open", docs: [doc], newTab: true });
      const editor = {
        text: () => texts.get(path)!,
        revision: () => 0,
        setLayer() {},
        setDiagnostics() {},
      } as unknown as Editor;
      editors.set(path, editor);
      const plugin = ctx.editorPlugins[0](doc, ctx);
      plugin?.attach?.(editor);
      return plugin!;
    };

    const gmPlugin = openSheet(gmPath, "12", "gm");
    openSheet(tomlPath, "name = \"a\"\n", "toml");
    await until(() => sent.some((s) => s.method === "textDocument/semanticTokens/full"));

    const tokenEvents: string[] = [];
    const unsubscribe = subscribeSemanticTokens((path: string) => tokenEvents.push(path));

    await t.test("ADR 0302 I1: flush on save requests semanticTokens/full after didChange", async () => {
      const before = sent.length;
      const updated = "1234";
      tokenReply = [0, 0, 4, 0, 0];
      texts.set(gmPath, updated);
      store.dispatch({ type: "edit", path: gmPath, text: updated });
      store.dispatch({ type: "saved", path: gmPath, text: updated });

      await until(() =>
        sent.slice(before).some((s) =>
          s.method === "textDocument/semanticTokens/full" &&
          (s.params as { textDocument?: { uri?: string } }).textDocument?.uri === uriOf(gmPath),
        ),
      );
      await until(() => (semanticTokensFor(gmPath, updated)?.length ?? 0) === 1);

      const methods = sent.slice(before).map((s) => s.method);
      const changeIdx = methods.indexOf("textDocument/didChange");
      const tokenIdx = methods.indexOf("textDocument/semanticTokens/full");
      assert.ok(changeIdx !== -1 && tokenIdx > changeIdx, `expected semanticTokens/full after didChange, got ${methods.join(", ")}`);
      assert.deepEqual(semanticTokensFor(gmPath, updated), [{ from: 0, to: 4, cls: "expr" }]);
      assert.ok(tokenEvents.includes(gmPath));
    });

    await t.test("ADR 0302 I2: flushLatest on hover requests semanticTokens/full after didChange", async () => {
      const before = sent.length;
      const updated = "56789";
      tokenReply = [0, 0, 5, 0, 0];
      texts.set(gmPath, updated);

      const hovered = await gmPlugin.hover?.(1);
      assert.equal(hovered, "hovered");
      await until(() =>
        sent.slice(before).some((s) =>
          s.method === "textDocument/semanticTokens/full" &&
          (s.params as { textDocument?: { uri?: string } }).textDocument?.uri === uriOf(gmPath),
        ),
      );
      await until(() => (semanticTokensFor(gmPath, updated)?.length ?? 0) === 1);

      const methods = sent.slice(before).map((s) => s.method);
      const changeIdx = methods.indexOf("textDocument/didChange");
      const tokenIdx = methods.indexOf("textDocument/semanticTokens/full");
      assert.ok(changeIdx !== -1 && tokenIdx > changeIdx, `expected semanticTokens/full after didChange, got ${methods.join(", ")}`);
      assert.deepEqual(semanticTokensFor(gmPath, updated), [{ from: 0, to: 5, cls: "expr" }]);
    });

    await t.test("non-LSP sheet does not request semanticTokens/full on flush", async () => {
      const before = sent.length;
      const updated = "name = \"b\"\n";
      texts.set(tomlPath, updated);
      store.dispatch({ type: "edit", path: tomlPath, text: updated });
      store.dispatch({ type: "saved", path: tomlPath, text: updated });

      await until(() => sent.slice(before).some((s) => s.method === "textDocument/didChange"));
      await delay(30);
      assert.equal(
        sent.slice(before).some((s) => s.method === "textDocument/semanticTokens/full"),
        false,
      );
    });

    unsubscribe();
  } finally {
    for (const timer of timers) clearTimeout(timer);
    Object.assign(globalThis, { window: previousWindow });
    delete g.__semanticTokensFlushSend;
    delete g.__semanticTokensFlushReply;
    await server.close();
  }
});
