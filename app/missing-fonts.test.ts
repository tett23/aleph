import assert from "node:assert/strict";
import { test } from "node:test";
import { problemActions } from "./frame-overflow.ts";
import type { Fs } from "./library.ts";
import {
  copyMissingFonts,
  dispatchMissingFontRowClick,
  missingFontButtonHtml,
  missingFontNames,
  shouldShowRightSidebarCopyButton,
  type CopyMissingFontsDeps,
} from "./missing-fonts.ts";
import type { Action } from "./notify.ts";
import { problemLocation } from "./problem-navigation.ts";
import type { Problem } from "./problems.ts";

const makeMemFs = (files: Record<string, string>, dirs: Record<string, string[]> = {}) => {
  const store = new Map(Object.entries(files));
  const copied: Array<{ from: string; to: string }> = [];
  const written: Array<{ path: string; text: string }> = [];
  const fs: Fs = {
    exists: async (p) => store.has(p),
    readBytes: async (p) => new TextEncoder().encode(store.get(p) ?? "").buffer,
    readText: async (p) => {
      if (!store.has(p)) throw new Error(`missing: ${p}`);
      return store.get(p)!;
    },
    writeText: async (p, t) => {
      written.push({ path: p, text: t });
      store.set(p, t);
    },
    copyFile: async (from, to) => {
      if (store.has(to)) throw new Error(`already exists: ${to}`);
      copied.push({ from, to });
      store.set(to, store.get(from) ?? "");
    },
    listDir: async (p) => dirs[p] ?? [],
  };
  return { fs, store, copied, written };
};

const makeDeps = (overrides: Partial<CopyMissingFontsDeps> & { fs: Fs }) => {
  const calls = {
    reloadTree: 0,
    refresh: [] as string[][],
    recheck: [] as string[][],
    changed: [] as string[],
    order: [] as string[],
    reruns: [] as string[],
    toasts: [] as string[],
    copyErrors: [] as unknown[],
    missing: [] as Array<{ missing: string[]; actions: Action[] }>,
    openLibrary: [] as Array<{ scope: string | undefined; kind: string | undefined }>,
  };
  const deps: CopyMissingFontsDeps = {
    libraryDir: "/lib",
    reloadTree: async () => { calls.reloadTree += 1; },
    refresh: (parts) => { calls.refresh.push(parts); },
    recheck: async (projects) => { calls.recheck.push(projects); calls.order.push("lint"); },
    changed: (project) => { calls.changed.push(project); },
    recheckPreflight: async () => { calls.order.push("preflight?"); },
    reruns: new Map(),
    onCopyError: (error) => { calls.copyErrors.push(error); },
    onMissing: (missing, actions) => { calls.missing.push({ missing, actions }); },
    toast: (msg) => { calls.toasts.push(msg); },
    openLibrary: (scope, kind) => { calls.openLibrary.push({ scope, kind }); },
    ...overrides,
  };
  return { deps, calls };
};

const problem = (overrides: Partial<Problem> = {}): Problem => ({
  file: "/proj/style.toml",
  line: 1,
  col: 1,
  severity: "error",
  message: "フォントのファイルがありません: fonts/ja.otf",
  source: "lint",
  code: "G08002",
  ...overrides,
});

test("ADR 0315 I2, I7: missingFontButtonHtml toggles enabled/disabled state without changing problemActions or problemLocation", () => {
  const lintMissing = problem({ source: "lint", code: "G08002" });
  const buildMissing = problem({ source: "build", code: "G03010", file: null, line: null, col: null });
  const emetSameCode = problem({ source: "emet", code: "G08002" });

  assert.equal(
    missingFontButtonHtml(true, lintMissing, "/lib"),
    `<button type="button" class="btn small" data-copy-missing-fonts>共有ライブラリからコピー</button>`,
  );
  assert.equal(
    missingFontButtonHtml(true, buildMissing, "/lib"),
    `<button type="button" class="btn small" data-copy-missing-fonts>共有ライブラリからコピー</button>`,
  );
  assert.equal(missingFontButtonHtml(false, lintMissing, "/lib"), "");
  assert.equal(missingFontButtonHtml(true, emetSameCode, "/lib"), "");

  const disabledHtml = missingFontButtonHtml(true, lintMissing, "");
  assert.match(disabledHtml, /<button type="button" class="btn small" data-copy-missing-fonts disabled /);
  assert.match(disabledHtml, /title="設定の「共有ライブラリ」でフォルダを指定してください"/);
  assert.match(disabledHtml, /aria-label="共有ライブラリからコピー（共有ライブラリ未設定）"/);

  assert.deepEqual(problemActions(lintMissing), { frames: false, rest: false });
  assert.deepEqual(problemLocation(lintMissing), { file: "/proj/style.toml", at: { line: 1, col: 0 } });
  assert.deepEqual(problemActions(buildMissing), { frames: false, rest: false });
  assert.equal(problemLocation(buildMissing), null);
});

test("ADR 0315 I3, I7: row button click cancels single-click navigation and skips when disabled or libraryDir is empty", () => {
  let canceled = 0;
  let copied: Array<{ project: string; rerunSource: string }> = [];
  let opened = 0;

  const invoke = (overrides: Partial<Parameters<typeof dispatchMissingFontRowClick>[0]>) => {
    const handled = dispatchMissingFontRowClick({
      problem: problem({ source: "build", code: "G03010" }),
      project: "/proj",
      libraryDir: "/lib",
      disabled: false,
      cancelSingleClick: () => { canceled += 1; },
      copy: (project, rerunSource) => { copied.push({ project, rerunSource }); },
      ...overrides,
    });
    if (!handled) opened += 1;
  };

  invoke({});
  assert.equal(canceled, 1);
  assert.equal(opened, 0);
  assert.deepEqual(copied, [{ project: "/proj", rerunSource: "build" }]);

  // Disabled button or empty libraryDir still consumes the click and does not copy or navigate
  invoke({ disabled: true });
  invoke({ libraryDir: "" });
  invoke({ project: null });
  assert.equal(canceled, 4);
  assert.equal(opened, 0);
  assert.equal(copied.length, 1);
});

test("ADR 0315 I4, I6: existing project fonts and manifest.toml are never overwritten and trigger no reload or recheck", async () => {
  const mem = makeMemFs(
    {
      "/proj/style.toml": `main = "fonts/ja.otf"\n`,
      "/proj/fonts/ja.otf": "project-version",
      "/proj/manifest.toml": "title = 'orig'\n",
      "/lib/fonts/ja.otf": "library-version",
    },
    { "/lib/fonts": ["/lib/fonts/ja.otf"] },
  );
  const { deps, calls } = makeDeps({ fs: mem.fs });

  await copyMissingFonts(deps, "/proj", false, true, { recheck: true, rerunSource: "build" });

  assert.deepEqual(mem.copied, []);
  assert.deepEqual(mem.written, []);
  assert.equal(mem.store.get("/proj/fonts/ja.otf"), "project-version");
  assert.equal(mem.store.get("/proj/manifest.toml"), "title = 'orig'\n");
  assert.equal(calls.reloadTree, 0);
  assert.deepEqual(calls.refresh, []);
  assert.deepEqual(calls.recheck, []);
  assert.deepEqual(calls.reruns, []);
});

test("ADR 0315 I4, I6: copying fonts with recheck=false reloads tree and refreshes sidebars without rechecking", async () => {
  const mem = makeMemFs(
    {
      "/proj/style.toml": `main = "fonts/ja.otf"\n`,
      "/proj/manifest.toml": "title = 'orig'\n",
      "/lib/fonts/ja.otf": "library-version",
    },
    { "/lib/fonts": ["/lib/fonts/ja.otf"] },
  );
  const reruns = new Map([["build", async () => { calls.reruns.push("build"); }]]);
  const { deps, calls } = makeDeps({ fs: mem.fs, reruns });

  await copyMissingFonts(deps, "/proj", false, true, { recheck: false, rerunSource: "build" });

  assert.deepEqual(mem.copied, [{ from: "/lib/fonts/ja.otf", to: "/proj/fonts/ja.otf" }]);
  assert.deepEqual(mem.written, []);
  assert.equal(calls.reloadTree, 1);
  assert.deepEqual(calls.refresh, [["sidebar", "rightSidebar"]]);
  assert.deepEqual(calls.recheck, []);
  assert.deepEqual(calls.reruns, []);
});

test("ADR 0315 I6: recheck=true runs diagHooks.recheck and registered rerunSource hook without rerun guidance toast", async () => {
  const mem = makeMemFs(
    {
      "/proj/style.toml": `main = "fonts/ja.otf"\n`,
      "/lib/fonts/ja.otf": "library-version",
    },
    { "/lib/fonts": ["/lib/fonts/ja.otf"] },
  );
  const reruns = new Map([["build", async (project: string) => { calls.reruns.push(`build:${project}`); }]]);
  const { deps, calls } = makeDeps({ fs: mem.fs, reruns });

  await copyMissingFonts(deps, "/proj", false, true, { recheck: true, rerunSource: "build" });

  assert.equal(calls.reloadTree, 1);
  assert.deepEqual(calls.refresh, [["sidebar", "rightSidebar"]]);
  assert.deepEqual(calls.recheck, [["/proj"]]);
  assert.deepEqual(calls.reruns, ["build:/proj"]);
  assert.equal(calls.toasts.length, 1);
  assert.doesNotMatch(calls.toasts[0], /再ビルドまたは再検査/);
});

test("ADR 0315 I6: unregistered non-recheck rerunSource appends rerun guidance to toast, while lint/preflight do not", async () => {
  const makeCase = async (rerunSource: string) => {
    const mem = makeMemFs(
      {
        "/proj/style.toml": `main = "fonts/ja.otf"\n`,
        "/lib/fonts/ja.otf": "library-version",
      },
      { "/lib/fonts": ["/lib/fonts/ja.otf"] },
    );
    const { deps, calls } = makeDeps({ fs: mem.fs });
    await copyMissingFonts(deps, "/proj", false, true, { recheck: true, rerunSource });
    return calls;
  };

  const buildCalls = await makeCase("build");
  assert.deepEqual(buildCalls.recheck, [["/proj"]]);
  assert.match(buildCalls.toasts[0], /再ビルドまたは再検査/);

  const lintCalls = await makeCase("lint");
  assert.deepEqual(lintCalls.recheck, [["/proj"]]);
  assert.doesNotMatch(lintCalls.toasts[0], /再ビルドまたは再検査/);

  const preflightCalls = await makeCase("preflight");
  assert.deepEqual(preflightCalls.recheck, [["/proj"]]);
  assert.doesNotMatch(preflightCalls.toasts[0], /再ビルドまたは再検査/);
});

test("ADR 0315 I5: missing fonts after copy emit warning notification with open-library action targeting font kind", async () => {
  const mem = makeMemFs(
    { "/proj/style.toml": `main = "fonts/absent.otf"\n` },
    { "/lib/fonts": [] },
  );
  const { deps, calls } = makeDeps({ fs: mem.fs });

  await copyMissingFonts(deps, "/proj", false, true, { recheck: true });

  assert.equal(calls.missing.length, 1);
  assert.deepEqual(calls.missing[0].missing, ["fonts/absent.otf"]);
  assert.equal(calls.missing[0].actions.length, 1);
  const action = calls.missing[0].actions[0];
  assert.equal(action.label, "ライブラリで開く");
  assert.equal(action.primary, true);
  action.run();
  assert.deepEqual(calls.openLibrary, [{ scope: undefined, kind: "font" }]);
});

test("ADR 0315 I5, I8: missing style.toml rejects nothing and hides right-sidebar copy button", async () => {
  const mem = makeMemFs({}, { "/lib/fonts": [] });
  const { deps, calls } = makeDeps({ fs: mem.fs });

  await copyMissingFonts(deps, "/proj", false, true, { recheck: true });
  assert.equal(calls.missing.length, 0);
  assert.deepEqual(await missingFontNames(mem.fs, "/proj"), []);
  assert.equal(await shouldShowRightSidebarCopyButton(mem.fs, "/lib", "/proj"), false);
});

test("ADR 0315 I8: right-sidebar copy button shows only when libraryDir is set and at least one style.toml font is missing", async () => {
  const memAllPresent = makeMemFs({
    "/proj/style.toml": `main = "fonts/ja.otf"\n`,
    "/proj/fonts/ja.otf": "present",
  });
  assert.equal(await shouldShowRightSidebarCopyButton(memAllPresent.fs, "/lib", "/proj"), false);

  const memMissing = makeMemFs({
    "/proj/style.toml": `main = "fonts/ja.otf"\n`,
  });
  assert.equal(await shouldShowRightSidebarCopyButton(memMissing.fs, "/lib", "/proj"), true);
  assert.equal(await shouldShowRightSidebarCopyButton(memMissing.fs, "", "/proj"), false);
  assert.equal(await shouldShowRightSidebarCopyButton(memMissing.fs, "/lib", null), false);
});

const oneMissing = () => makeMemFs(
  { "/proj/style.toml": `main = "fonts/ja.otf"\n`, "/lib/fonts/ja.otf": "library-version", "/lib/fonts/LICENSE": "license" },
  { "/lib/fonts": ["/lib/fonts/ja.otf", "/lib/fonts/LICENSE"] },
);

test("ADR 0350 I3, I6, I7: a copy asked from any place notes one change, runs lint once, then asks once whether preflight runs", async () => {
  for (const rerunSource of ["check", "preflight", undefined]) {
    const { deps, calls } = makeDeps({ fs: oneMissing().fs });
    await copyMissingFonts(deps, "/proj", false, true, { recheck: true, rerunSource });
    assert.deepEqual(calls.changed, ["/proj"]);
    assert.deepEqual(calls.order, ["lint", "preflight?"]);
  }
});

test("ADR 0350 I3, I7: a copy nobody asked for notes the change and runs nothing", async () => {
  const { deps, calls } = makeDeps({ fs: oneMissing().fs });
  await copyMissingFonts(deps, "/proj", true);
  assert.deepEqual(calls.changed, ["/proj"]);
  assert.deepEqual(calls.order, []);
});

test("ADR 0350 I3, I6, I7: a copy of nothing notes no change and runs nothing", async () => {
  const mem = makeMemFs({ "/proj/style.toml": `main = "fonts/absent.otf"\n` }, { "/lib/fonts": [] });
  const { deps, calls } = makeDeps({ fs: mem.fs });
  await copyMissingFonts(deps, "/proj", false, true, { recheck: true, rerunSource: "preflight" });
  assert.deepEqual(calls.changed, []);
  assert.deepEqual(calls.order, []);
});

test("ADR 0350 I3: a font copied before the copy failed is a change", async () => {
  const mem = oneMissing();
  const copyFile: Fs["copyFile"] = async (from, to) => {
    if (from.endsWith("LICENSE")) throw new Error("denied");
    await mem.fs.copyFile(from, to);
  };
  const { deps, calls } = makeDeps({ fs: { ...mem.fs, copyFile } });
  await copyMissingFonts(deps, "/proj", false, true, { recheck: true });
  assert.equal(calls.copyErrors.length, 1);
  assert.deepEqual(calls.changed, ["/proj"]);
});
