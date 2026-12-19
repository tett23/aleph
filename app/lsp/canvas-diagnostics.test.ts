import assert from "node:assert/strict";
import test from "node:test";
import { passToCanvas } from "./canvas-diagnostics.ts";

test("ADR 0230 I1: diagnostics that arrived after the send of the text shown go to the Canvas editor", () => {
  assert.equal(passToCanvas({ sent: { text: "本文", at: 1 }, receivedAt: 2 }, "本文"), true);
});

test("ADR 0230 I1: a character changed after the send keeps the diagnostics from the Canvas editor", () => {
  assert.equal(passToCanvas({ sent: { text: "本文", at: 1 }, receivedAt: 2 }, "本文。"), false);
});

test("ADR 0230 I1: diagnostics of the old text that arrive before the didChange of the new text are not passed", () => {
  // the text changed; the old text's diagnostics arrive before the change is sent
  assert.equal(passToCanvas({ sent: { text: "古い本文", at: 1 }, receivedAt: 2 }, "新しい本文"), false);
  // the change is sent; the diagnostics that arrived before it are still of the old text
  assert.equal(passToCanvas({ sent: { text: "新しい本文", at: 3 }, receivedAt: 2 }, "新しい本文"), false);
});

test("ADR 0230 I1: nothing sent or nothing received passes nothing", () => {
  assert.equal(passToCanvas({}, ""), false);
  assert.equal(passToCanvas({ sent: { text: "本文", at: 1 } }, "本文"), false);
  assert.equal(passToCanvas({ receivedAt: 2 }, "本文"), false);
});

test("ADR 0230 I1: the LSP mount passes the Canvas editor only the diagnostics of the text last sent and shown", async () => {
  const { createServer } = await import("vite");
  const previousWindow = globalThis.window;
  Object.assign(globalThis, { window: { addEventListener() {}, setTimeout, clearTimeout } });
  const fixture = globalThis as typeof globalThis & { __canvasLsp?: { handlers: { onDiagnostics: (uri: string, list: unknown[]) => void }[]; sent: string[] } };
  fixture.__canvasLsp = { handlers: [], sent: [] };
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, ws: false, hmr: false }, appType: "custom",
    plugins: [{
      name: "canvas-diagnostics-lsp-test", enforce: "pre",
      resolveId: (source, importer) => source === "./client.ts" && importer?.endsWith("/lsp/mount.ts") ? "virtual:canvas-diagnostics-client" : null,
      load: id => id === "virtual:canvas-diagnostics-client" ? `
        export const startClient = (_root, handlers) => {
          globalThis.__canvasLsp.handlers.push(handlers);
          return {
            state: () => "ready", ready: Promise.resolve(true), legend: () => null, stop() {}, request: () => Promise.resolve(null),
            notify(method, params) {
              if (method === "textDocument/didOpen") globalThis.__canvasLsp.sent.push(params.textDocument.text);
              if (method === "textDocument/didChange") globalThis.__canvasLsp.sent.push(params.contentChanges[0].text);
            },
          };
        };` : null,
    }],
  });
  try {
    const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
    const { mountLsp, attachCanvasLspDiagnostics } = await server.ssrLoadModule("/app/lsp/mount.ts");
    const { uriOf } = await server.ssrLoadModule("/app/lsp/protocol.ts");
    const project = "/w/diagnostics-0230";
    const path = project + "/chapter.gm";
    const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
    store.dispatch({ type: "open", docs: [{ path, workspace: "/w", project, kind: "gm", text: "一行目", saved: "一行目", grid: { chars: 40, lines: 16, vertical: false } }] });
    const ctx = { store, editors: new Map(), editorPlugins: [], onRename: [], status: [], settings: [], titles: new Map(), refresh() {} };
    mountLsp(ctx);
    let text = "一行目";
    const given: { messages: string[]; source: string }[] = [];
    const stop = attachCanvasLspDiagnostics({ path: () => path, text: () => text, setDiagnostics: (list: { message: string }[], source: string) => given.push({ messages: list.map(d => d.message), source }) });
    await Promise.resolve();
    assert.deepEqual(given, [], "nothing arrived yet");
    const publish = (message: string) => fixture.__canvasLsp!.handlers.at(-1)!.onDiagnostics(uriOf(path), [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 1, message, source: "golem" }]);

    publish("送った本文の診断");
    assert.deepEqual(given, [{ messages: ["送った本文の診断"], source: "default" }]);

    // the text changes; the old text's diagnostics arrive before the change is sent
    text = "一行目。";
    store.dispatch({ type: "edit", path, text });
    publish("古い本文の診断");
    assert.equal(given.length, 1, "the diagnostics of the old text are not passed");

    // the change is sent after its delay; the diagnostics that arrive after it are passed
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(fixture.__canvasLsp!.sent.at(-1), "一行目。");
    publish("新しい本文の診断");
    assert.deepEqual(given.at(-1), { messages: ["新しい本文の診断"], source: "default" });
    stop();
  } finally {
    delete fixture.__canvasLsp;
    Object.assign(globalThis, { window: previousWindow });
    await server.close();
  }
});

test("ADR 0319 I1: the LSP mount keeps diagnostic source and code while passing the default bucket key", async () => {
  const { createServer } = await import("vite");
  const previousWindow = globalThis.window;
  Object.assign(globalThis, { window: { addEventListener() {}, setTimeout, clearTimeout } });
  const fixture = globalThis as typeof globalThis & { __canvasLsp?: { handlers: { onDiagnostics: (uri: string, list: unknown[]) => void }[]; sent: string[] } };
  fixture.__canvasLsp = { handlers: [], sent: [] };
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, ws: false, hmr: false }, appType: "custom",
    plugins: [{
      name: "canvas-diagnostics-source-code-test", enforce: "pre",
      resolveId: (source, importer) => source === "./client.ts" && importer?.endsWith("/lsp/mount.ts") ? "virtual:canvas-diagnostics-source-code-client" : null,
      load: id => id === "virtual:canvas-diagnostics-source-code-client" ? `
        export const startClient = (_root, handlers) => {
          globalThis.__canvasLsp.handlers.push(handlers);
          return {
            state: () => "ready", ready: Promise.resolve(true), legend: () => null, stop() {}, request: () => Promise.resolve(null),
            notify() {},
          };
        };` : null,
    }],
  });
  try {
    const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
    const { mountLsp, attachCanvasLspDiagnostics } = await server.ssrLoadModule("/app/lsp/mount.ts");
    const { uriOf } = await server.ssrLoadModule("/app/lsp/protocol.ts");
    const project = "/w/diagnostics-source-code";
    const path = project + "/chapter.gm";
    const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
    store.dispatch({ type: "open", docs: [{ path, workspace: "/w", project, kind: "gm", text: "一行目", saved: "一行目", grid: { chars: 40, lines: 16, vertical: false } }] });
    const ctx = { store, editors: new Map(), editorPlugins: [], onRename: [], status: [], settings: [], titles: new Map(), refresh() {} };
    mountLsp(ctx);
    const given: { list: { message: string; source?: string; code?: string }[]; bucket: string }[] = [];
    const stop = attachCanvasLspDiagnostics({
      path: () => path,
      text: () => "一行目",
      setDiagnostics: (list: { message: string; source?: string; code?: string }[], bucket: string) => given.push({ list, bucket }),
    });
    await Promise.resolve();
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    fixture.__canvasLsp!.handlers.at(-1)!.onDiagnostics(uriOf(path), [
      { range, severity: 1, message: "golem msg", source: "golem", code: "G05004" },
      { range, severity: 2, message: "emet msg", source: "golem", code: "emet/E02102" },
      { range, severity: 3, message: "num code", source: "golem", code: 42 },
      { range, severity: 3, message: "blank code", source: "golem", code: "   " },
      { range, severity: 4, message: "plain msg" },
    ]);
    assert.equal(given.length, 1);
    assert.equal(given[0]!.bucket, "default");
    assert.deepEqual(
      given[0]!.list.map((d) => ({ message: d.message, source: d.source, code: d.code })),
      [
        { message: "golem msg", source: "golem", code: "G05004" },
        { message: "emet msg", source: "golem", code: "emet/E02102" },
        { message: "num code", source: "golem", code: "42" },
        { message: "blank code", source: "golem", code: undefined },
        { message: "plain msg", source: undefined, code: undefined },
      ],
    );
    stop();
  } finally {
    delete fixture.__canvasLsp;
    Object.assign(globalThis, { window: previousWindow });
    await server.close();
  }
});
