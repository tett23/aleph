// The language server as the page preview asks it for one sheet (docs/adr/0361): mountLsp with a client that notes
// what it was sent.
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Editor, EditorPlugin } from "../editor/types.ts";
import type { SheetServer } from "../preview/sheet-preview.ts";
import { createStore, initialState, type Doc } from "../store.ts";
import { uriOf } from "./protocol.ts";

type Sent = { method: string; params: unknown; signal?: AbortSignal };
const project = "/w/book";
const path = `${project}/a.gm`;

test("ADR 0361 I4, ADR 0372 I3: the request for a sheet goes after the text on the screen, only to a Golem that builds one, and one server at a time speaks for the project", async (t) => {
  const sent: Sent[] = [];
  const golem = { sent, sheets: true, starts: true, held: false, exit: () => {}, end: () => {}, settle: () => {} };
  Object.assign(globalThis, {
    __sheetPdfGolem: golem,
    window: { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms).unref(), addEventListener() {} },
  });
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom",
    plugins: [{
      name: "sheet-pdf-test",
      enforce: "pre",
      resolveId: (source, importer) => (source === "./client.ts" && importer?.endsWith("/lsp/mount.ts") ? "virtual:sheet-pdf-client" : null),
      load: (id) => (id === "virtual:sheet-pdf-client" ? `
        const golem = globalThis.__sheetPdfGolem;
        export const startClient = (_root, handlers) => {
          let state = "starting";
          let end = () => {};
          const client = {
            ready: Promise.resolve().then(() => { state = golem.starts ? "ready" : "failed"; return golem.starts; }),
            state: () => state,
            legend: () => null,
            supportsInlayHints: () => false,
            supportsSheetPdf: () => golem.sheets,
            symbolCapabilities: () => ({ definition: false, references: false, rename: false, hover: false, typeDefinition: false, prepareRename: false }),
            notify: (method, params) => { golem.sent.push({ method, params }); },
            notifyAndWait: async (method, params) => { golem.sent.push({ method, params }); },
            request: (method, params, signal) => {
              golem.sent.push({ method, params, signal });
              return golem.held ? new Promise((_, reject) => { end = () => reject(new Error("LSP ended")); }) : Promise.resolve(null);
            },
            stop: () => { state = "stopped"; end(); },
          };
          golem.end = () => end();
          golem.settle = () => handlers.onSheetRefresh();
          golem.exit = () => { state = "failed"; handlers.onExit(client); };
          return client;
        };` : null),
    }],
  });
  t.after(() => server.close());
  const { mountLsp } = await server.ssrLoadModule("/app/lsp/mount.ts");
  const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
  const refreshed: string[] = [];
  const ctx = {
    store, editors: new Map<string, Editor>(), config: {}, editorPlugins: [] as ((doc: Doc, ctx: unknown) => EditorPlugin | null)[],
    refresh: (what: string[]) => { refreshed.push(...what); }, onRename: [], status: [], settings: [], titles: new Map(), sheetServer: undefined as SheetServer | undefined,
    resetLspAfterMove: undefined as ((projects: string[]) => void) | undefined, syncLsp: undefined as (() => void) | undefined,
    lspFilesChanged: undefined as ((project: string, files: { path: string; change: string }[]) => void) | undefined,
  };
  mountLsp(ctx);
  const doc: Doc = { path, workspace: "/w", project, kind: "gm", text: "a", saved: "a", grid: { chars: 40, lines: 20, vertical: false } };
  store.dispatch({ type: "open", docs: [doc], newTab: true });
  let text = "a";
  const editor = { text: () => text, revision: () => 0, setLayer() {}, setDiagnostics() {} } as unknown as Editor;
  ctx.editors.set(path, editor);
  ctx.editorPlugins[0](doc, ctx)?.attach?.(editor);
  const sheets = ctx.sheetServer!;
  const params = { textDocument: { uri: uriOf(path) }, outputDir: "/t/sheet", approvedFonts: [] };
  const { signal } = new AbortController();
  const settled: string[] = [];
  const quiet = sheets.onRefresh((of) => { settled.push(of); });

  assert.equal(sheets.supported(project), null, "not known until the server has started");
  await sheets.request(project, params, signal);
  assert.equal(sheets.supported(project), true);
  assert.deepEqual(settled, [], "the first server takes nobody's place");

  text = "a not saved";
  store.dispatch({ type: "edit", path, text });
  await sheets.request(project, params, signal);
  const last = sent.slice(-2);
  assert.deepEqual(last.map((one) => one.method), ["textDocument/didChange", "golem/sheetPdf"]);
  assert.match(JSON.stringify(last[0].params), /a not saved/);
  assert.deepEqual([last[1].params, last[1].signal], [params, signal]);

  golem.sheets = false;
  assert.equal(sheets.supported(project), false);
  const before = sent.length;
  await assert.rejects(sheets.request(project, params, signal), /シートだけの組版に対応していません/);
  assert.equal(sent.length, before);

  // the files changed on disk go before the request that follows them
  golem.sheets = true;
  ctx.lspFilesChanged!(project, [{ path: `${project}/style.toml`, change: "changed" }, { path: `${project}/lib.emet`, change: "created" }, { path: `${project}/old.emet`, change: "deleted" }]);
  await sheets.request(project, params, signal);
  assert.deepEqual(sent.slice(-2).map((one) => one.method), ["workspace/didChangeWatchedFiles", "golem/sheetPdf"]);
  assert.deepEqual(sent.at(-2)!.params, { changes: [
    { uri: uriOf(`${project}/style.toml`), type: 2 }, { uri: uriOf(`${project}/lib.emet`), type: 1 }, { uri: uriOf(`${project}/old.emet`), type: 3 },
  ] });
  const told = sent.length;
  ctx.lspFilesChanged!(project, []);
  ctx.lspFilesChanged!("/w/other", [{ path: "/w/other/style.toml", change: "changed" }]);
  assert.equal(sent.length, told);

  // a server started again while it builds the sheet leaves the request to the new one
  golem.held = true;
  const asked = sheets.request(project, params, signal);
  await new Promise((done) => setImmediate(done));
  assert.equal(sent.at(-1)!.method, "golem/sheetPdf");
  golem.held = false;
  const once = sent.length;
  ctx.resetLspAfterMove!([project]);
  ctx.syncLsp!();
  await asked;
  assert.deepEqual(sent.slice(once).map((one) => one.method).filter((method) => method === "textDocument/didOpen" || method === "golem/sheetPdf"), ["textDocument/didOpen", "golem/sheetPdf"]);

  // ADR 0372: the server's notification is the project's, but not once another server took its place; a new server
  // stands for the notification that the old one did not send, unless a request goes to it anyway
  assert.deepEqual(settled, [], "the new server has the request that the old one left");
  golem.settle();
  assert.deepEqual(settled, [project]);
  const old = golem.settle;
  ctx.resetLspAfterMove!([project]);
  old();
  ctx.syncLsp!();
  old();
  assert.deepEqual(settled, [project], "the old server's word is dropped");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(settled, [project, project], "the new one is ready");
  old();
  assert.deepEqual(settled, [project, project]);
  const other0 = sheets.onRefresh(() => { throw new Error("it was taken back"); });
  other0();
  golem.settle();
  assert.equal(settled.length, 3);

  // one that ended by itself leaves the error, is down, and the pages are drawn again to say so
  refreshed.length = 0;
  golem.held = true;
  const lost = sheets.request(project, params, signal);
  await new Promise((done) => setImmediate(done));
  golem.exit();
  golem.end();
  await assert.rejects(lost, /LSP ended/);
  golem.held = false;
  assert.equal(sheets.supported(project), "down");
  assert.ok(refreshed.includes("previewTab"));

  // one that cannot start is down too, and stays so while it is tried again
  golem.starts = false;
  const other = "/w/other";
  store.dispatch({ type: "open", docs: [{ ...doc, path: `${other}/b.gm`, project: other }], newTab: true });
  assert.equal(sheets.supported(other), null, "it is waited for while it starts");
  await new Promise((done) => setImmediate(done));
  assert.equal(sheets.supported(other), "down");
  // and a sheet asked for then fails at once
  await assert.rejects(sheets.request(other, params, signal), /言語サーバー/);
  quiet();
});
