import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Ctx } from "./ctx.ts";
import type { Doc } from "./store.ts";

const grid = { vertical: false, chars: 100, lines: 30, size: 13 };
const emetDoc = (path: string, project: string | null, saved: string, text = saved): Doc => ({
  path,
  text,
  saved,
  project,
  workspace: "/w",
  kind: "emet",
  grid,
});

const withEmetWasm = async (
  fn: (mods: {
    api: typeof import("./api.ts").api;
    buildEmetWasm: typeof import("./emet-wasm.ts").buildEmetWasm;
    clearEmetWasmProblems: typeof import("./emet-wasm.ts").clearEmetWasmProblems;
    emetWasmMenuItem: typeof import("./emet-wasm.ts").emetWasmMenuItem;
    emetWasmProblems: typeof import("./emet-wasm.ts").emetWasmProblems;
    fromEmetDiagnostics: typeof import("./emet-wasm.ts").fromEmetDiagnostics;
    isEmetPath: typeof import("./emet-wasm.ts").isEmetPath;
    createStore: typeof import("./store.ts").createStore;
  }) => Promise<void>,
) => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const [{ api }, emetWasm, { createStore }] = await Promise.all([
      server.ssrLoadModule("/app/api.ts"),
      server.ssrLoadModule("/app/emet-wasm.ts"),
      server.ssrLoadModule("/app/store.ts"),
    ]);
    await fn({
      api,
      buildEmetWasm: emetWasm.buildEmetWasm,
      clearEmetWasmProblems: emetWasm.clearEmetWasmProblems,
      emetWasmMenuItem: emetWasm.emetWasmMenuItem,
      emetWasmProblems: emetWasm.emetWasmProblems,
      fromEmetDiagnostics: emetWasm.fromEmetDiagnostics,
      isEmetPath: emetWasm.isEmetPath,
      createStore,
    });
  } finally {
    await server.close();
  }
};

const makeCtx = (createStore: typeof import("./store.ts").createStore, docs: Doc[], focusIndex = 0) => {
  const store = createStore();
  store.dispatch({ type: "workspace", path: "/w" });
  if (docs.length) {
    store.dispatch({ type: "open", docs });
    if (focusIndex > 0 && docs[focusIndex]) {
      store.dispatch({ type: "selectTab", pane: 0, index: focusIndex });
    }
  }
  const notices: { message: string; level?: string; sticky?: boolean }[] = [];
  const refreshes: string[][] = [];
  let problemsOpened = 0;
  const ctx = {
    store,
    editors: new Map(),
    projects: ["/w/book"],
    commands: [],
    config: {} as Ctx["config"],
    save: async (paths: string[]) => {
      for (const p of paths) store.dispatch({ type: "saved", path: p, text: docs.find((d) => d.path === p)?.text ?? "" });
      return true;
    },
    notify: (n: { message: string; level?: string; sticky?: boolean }) => {
      notices.push(n);
      return { close: () => {}, update: () => {} };
    },
    toast: (m: string) => notices.push({ message: m }),
    refresh: (parts: string[]) => refreshes.push(parts),
    statusActions: { problems: () => { problemsOpened++; } },
  } as unknown as Ctx;
  return { ctx, notices, refreshes, getProblemsOpened: () => problemsOpened };
};

test("ADR 0252 I1: menu item appears only for .emet files and converts the clicked file even when another tab is focused", async () => {
  await withEmetWasm(async ({ api, buildEmetWasm, clearEmetWasmProblems, emetWasmMenuItem, isEmetPath, createStore }) => {
    clearEmetWasmProblems();
    const a = emetDoc("/w/book/functions/a.emet", "/w/book", "a = 1\n");
    const b = emetDoc("/w/book/functions/b.emet", "/w/book", "b = 2\n");
    const { ctx, notices } = makeCtx(createStore, [a, b], 1);

    assert.equal(isEmetPath("/w/book/functions/a.emet"), true);
    assert.equal(isEmetPath("/w/book/chapters/01.gm"), false);
    assert.equal(emetWasmMenuItem(ctx, "/w/book/chapters/01.gm", "file:build-wasm"), null);
    assert.ok(emetWasmMenuItem(ctx, a.path, "file:build-wasm"));

    const planned: string[] = [];
    const ran: string[] = [];
    const origPlan = api.planEmetWasm;
    const origRun = api.runEmetWasm;
    api.planEmetWasm = async (source) => {
      planned.push(source);
      return {
        input: source,
        project: "/w/book",
        destination: "/w/book/build/wasm/functions/a.wasm",
        overwrite: false,
        revision: "rev-a",
        needsDestination: false,
      };
    };
    api.runEmetWasm = async (source, _project, destination) => {
      ran.push(source);
      return {
        status: "succeeded",
        input: source,
        destination: destination ?? "",
        sha256: "a".repeat(64),
      };
    };
    try {
      const ok = await buildEmetWasm(ctx, a.path);
      assert.equal(ok, true);
      assert.deepEqual(planned, [a.path]);
      assert.deepEqual(ran, [a.path]);
      assert.ok(notices.some((n) => n.message.includes("a.wasm") && n.message.includes("a".repeat(64))));
    } finally {
      api.planEmetWasm = origPlan;
      api.runEmetWasm = origRun;
    }
  });
});

test("ADR 0252 I2: unsaved edits, overwrite cancellation, and duplicate in-flight builds do not overwrite output", async () => {
  await withEmetWasm(async ({ api, buildEmetWasm, clearEmetWasmProblems, createStore }) => {
    clearEmetWasmProblems();
    const dirtyDoc = emetDoc("/w/book/functions/dirty.emet", "/w/book", "x = 1\n", "x = 2\n");
    const { ctx } = makeCtx(createStore, [dirtyDoc], 0);
    let ranCount = 0;
    const origPlan = api.planEmetWasm;
    const origRun = api.runEmetWasm;
    api.planEmetWasm = async (source) => ({
      input: source,
      project: "/w/book",
      destination: "/w/book/build/wasm/functions/dirty.wasm",
      overwrite: true,
      revision: "rev-d",
      needsDestination: false,
    });
    api.runEmetWasm = async (source, _project, destination) => {
      ranCount++;
      return { status: "succeeded", input: source, destination: destination ?? "", sha256: "b".repeat(64) };
    };
    try {
      const cancelled = await buildEmetWasm(ctx, dirtyDoc.path, {
        askSave: async () => false,
        confirmOverwrite: async () => true,
      });
      assert.equal(cancelled, false);
      assert.equal(ranCount, 0);

      const overwriteCancelled = await buildEmetWasm(ctx, dirtyDoc.path, {
        askSave: async () => true,
        confirmOverwrite: async () => false,
      });
      assert.equal(overwriteCancelled, false);
      assert.equal(ranCount, 0);

      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      api.runEmetWasm = async (source, _project, destination) => {
        ranCount++;
        await gate;
        return { status: "succeeded", input: source, destination: destination ?? "", sha256: "b".repeat(64) };
      };
      const first = buildEmetWasm(ctx, dirtyDoc.path, {
        askSave: async () => true,
        confirmOverwrite: async () => true,
      });
      await new Promise((r) => setTimeout(r, 10));
      const second = await buildEmetWasm(ctx, dirtyDoc.path, {
        askSave: async () => true,
        confirmOverwrite: async () => true,
      });
      assert.equal(second, false);
      release();
      assert.equal(await first, true);
      assert.equal(ranCount, 1);
    } finally {
      api.planEmetWasm = origPlan;
      api.runEmetWasm = origRun;
    }
  });
});

test("ADR 0252 A1: failed build maps emet diagnostics with source location into the problems panel", async () => {
  await withEmetWasm(async ({ api, buildEmetWasm, clearEmetWasmProblems, emetWasmProblems, fromEmetDiagnostics, createStore }) => {
    clearEmetWasmProblems();
    const doc = emetDoc("/w/book/functions/bad.emet", "/w/book", "bad = 1 + \"x\"\n");
    const { ctx, getProblemsOpened } = makeCtx(createStore, [doc], 0);
    const origPlan = api.planEmetWasm;
    const origRun = api.runEmetWasm;
    api.planEmetWasm = async (source) => ({
      input: source,
      project: "/w/book",
      destination: "/w/book/build/wasm/functions/bad.wasm",
      overwrite: false,
      revision: "rev-bad",
      needsDestination: false,
    });
    api.runEmetWasm = async (source) => ({
      status: "failed",
      input: source,
      diagnostics: [
        { file: "functions/bad.emet", line: 1, col: 11, severity: "error", message: "type mismatch", code: "E03001" },
      ],
      rawOutput: "",
    });
    try {
      const ok = await buildEmetWasm(ctx, doc.path);
      assert.equal(ok, false);
      assert.equal(getProblemsOpened(), 1);
      const problems = emetWasmProblems();
      assert.equal(problems.length, 1);
      assert.deepEqual(problems[0], {
        file: "/w/book/functions/bad.emet",
        line: 1,
        col: 11,
        columnUnits: "codePoint",
        severity: "error",
        message: "type mismatch",
        source: "emet",
        code: "E03001",
      });

      const mapped = fromEmetDiagnostics("/w/book", doc.path, [
        { file: null, line: null, col: null, severity: "warning", message: "unused", code: "E00001" },
      ]);
      assert.equal(mapped[0]?.file, doc.path);
      assert.equal(mapped[0]?.severity, "warning");
    } finally {
      api.planEmetWasm = origPlan;
      api.runEmetWasm = origRun;
    }
  });
});

test("ADR 0341 I4: 「Finder で表示」 of the finished file says why nothing opened", async () => {
  await withEmetWasm(async ({ api, buildEmetWasm, createStore }) => {
    const doc = emetDoc("/w/book/a.emet", "/w/book", "a = 1\n");
    const { ctx, notices } = makeCtx(createStore, [doc]);
    const { planEmetWasm, runEmetWasm, revealPath } = api;
    const destination = "/w/book/build/wasm/a.wasm";
    api.planEmetWasm = async (source) => ({ input: source, project: "/w/book", destination, overwrite: false, revision: "rev-a", needsDestination: false });
    api.runEmetWasm = async (source) => ({ status: "succeeded", input: source, destination, sha256: "a".repeat(64) });
    api.revealPath = async () => { throw "表示できませんでした（gone）"; };
    try {
      await buildEmetWasm(ctx, doc.path);
      const done = notices.at(-1) as { actions?: { run: () => void }[] };
      done.actions![0].run();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(notices.at(-1), { message: "表示できませんでした（gone）", level: "error", sticky: true });
    } finally {
      Object.assign(api, { planEmetWasm, runEmetWasm, revealPath });
    }
  });
});
