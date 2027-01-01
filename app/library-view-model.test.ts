import assert from "node:assert/strict";
import test from "node:test";
import {
  canAcceptLibraryDrop, initialLibraryViewState, latestOnly, libraryDropOverlayInfo, libraryImportFeedback, libraryToolbarConfig, matchesLibraryEntry, requiresSharedLibrary, sampleFor, withSample, withScope, type LibraryEntry,
} from "./library-view-model.ts";
import { readFileSync } from "node:fs";

const file = (changes: Partial<LibraryEntry> = {}): LibraryEntry => ({
  kind: "emet", name: "見出し.emet", path: "/w/book/functions/見出し.emet", relative: "functions/見出し.emet",
  workspace: "/w", project: "/w/book", shared: false, declaration: null, copyable: true, disabled: false, ...changes,
});

test("ADR 0136 I1: all, shared and workspace entries remain distinct without a configured shared folder", () => {
  const state = initialLibraryViewState();
  assert(matchesLibraryEntry(file(), state));
  assert(!matchesLibraryEntry(file(), { ...state, scope: "common" }));
  assert(matchesLibraryEntry(file({ project: null }), { ...state, scope: "workspace:/w" }));
  assert(!matchesLibraryEntry(file({ project: null }), { ...state, scope: "project:/w/book" }));
});

test("ADR 0136 I1: search matches project, workspace and relative path", () => {
  for (const query of ["BOOK", "/w", "functions", "見出し"]) {
    assert(matchesLibraryEntry(file(), { ...initialLibraryViewState(), query }));
  }
  assert(!matchesLibraryEntry(file(), { ...initialLibraryViewState(), query: "none" }));
});

test("ADR 0136 I4: app and Golem plugins can be filtered independently", () => {
  const state = { ...initialLibraryViewState("common"), kind: "plugin" as const };
  const app = file({ kind: "aleph", workspace: null, project: null });
  const golem = file({ kind: "golem", shared: true, workspace: null, project: null });
  assert(matchesLibraryEntry(app, { ...state, pluginKind: "aleph" }));
  assert(!matchesLibraryEntry(golem, { ...state, pluginKind: "aleph" }));
  assert(matchesLibraryEntry(golem, { ...state, pluginKind: "golem" }));
});

test("ADR 0149 I1: images with the same name retain their owners and relative paths in search", () => {
  const state = { ...initialLibraryViewState(), kind: "image" as const, query: "logo" };
  const shared = file({ kind: "image", name: "logo.svg", path: "/shared/images/logo.svg", relative: "images/logo.svg", shared: true, workspace: null, project: null });
  const project = file({ kind: "image", name: "logo.svg", path: "/w/book/images/logo.svg", relative: "images/logo.svg" });
  assert(matchesLibraryEntry(shared, state));
  assert(matchesLibraryEntry(project, state));
  assert.notEqual(shared.path, project.path);
  assert(matchesLibraryEntry(project, { ...state, query: "book" }));
  assert(matchesLibraryEntry(project, { ...state, query: "images/logo" }));
  assert(!matchesLibraryEntry(shared, { ...state, scope: "project:/w/book" }));
});

test("ADR 0161 I1: shared font assets omit workspace and project fonts regardless of the remembered scope", () => {
  const shared = file({ kind: "font", name: "Mincho.ttf", path: "/shared/fonts/Mincho.ttf", relative: "fonts/Mincho.ttf", shared: true, workspace: null, project: null });
  const workspace = file({ kind: "font", name: shared.name, path: "/w/fonts/Mincho.ttf", relative: shared.relative, project: null });
  const project = file({ kind: "font", name: shared.name, path: "/w/book/fonts/Mincho.ttf", relative: shared.relative });
  for (const scope of ["all", "common", "workspace:/w", "project:/w/book"]) {
    const state = { ...initialLibraryViewState(scope), kind: "font" as const, query: "mincho" };
    assert.deepEqual([shared, workspace, project].filter(entry => matchesLibraryEntry(entry, state)), [shared]);
  }
});

test("ADR 0172 I1: partial success keeps the footer and describes the failure in one toast", () => {
  const error = "対象外：メモ.txt";
  const result = libraryImportFeedback({ imported: 1, errors: [error] });
  assert.equal(result.footer, `1 件のフォントを取り込みました。\n${error}`);
  const [heading, ...lines] = result.toast?.message.split("\n") ?? [];
  assert.ok(heading.startsWith("warning[A07151]: 取り込めなかったファイルがあります。"), heading);
  assert.deepEqual(lines, [error]);
  assert.deepEqual({ ...result.toast, message: "" }, { message: "", level: "warning", sticky: true });
});

test("ADR 0172 I1: multiple failures list their original names and reasons on separate lines", () => {
  const errors = ["broken.zip：ZIP を開けません", "font.otf：ファイルを読み込めません"];
  const result = libraryImportFeedback({ imported: 0, errors });
  assert.equal(result.footer, errors.join("\n"));
  const [heading, ...lines] = result.toast?.message.split("\n") ?? [];
  assert.ok(heading.startsWith("error[A07151]: 取り込めなかったファイルがあります。"), heading);
  assert.deepEqual(lines, errors);
  assert.deepEqual({ ...result.toast, message: "" }, { message: "", level: "error", sticky: true });
});

test("ADR 0172 I2: successful and empty results do not show a failure toast", () => {
  assert.deepEqual(libraryImportFeedback({ imported: 1, errors: [] }, 2), {
    footer: "2 件を共有アセットに追加しました。\n1 件のフォントを取り込みました。",
    toast: null,
  });
  assert.deepEqual(libraryImportFeedback({ imported: 0, errors: [] }), { footer: "", toast: null });
});

test("ADR 0136 I2: switching the scope changes the scope and nothing else", () => {
  const state = {
    ...initialLibraryViewState(), query: "見出し", selected: "k", targets: ["/w/book"],
    samples: { "/w/book": { language: "ja" as const, text: "あ" } },
  };
  const next = withScope(state, "project:/w/book");
  assert.equal(next.scope, "project:/w/book");
  assert.deepEqual({ ...next, scope: state.scope }, state);
  assert.equal(state.scope, "all", "the state before is kept");
  // the scope select changes the library's own state only: nothing of the main window is told
  const view = readFileSync(new URL("./library-view.ts", import.meta.url), "utf8");
  assert.match(view, /scope\.onchange = \(\) => \{ state = withScope\(state, scope\.value\); filters\(\); \};/);
  const filters = /const filters = \(\) => \{[^}]*\}/.exec(view)?.[0] ?? "";
  assert.ok(filters, "filters() is in library-view.ts");
  assert.doesNotMatch(filters, /options\.on(?!Change)|invoke\(|api\./, "filters() opens, switches or writes nothing");
});

test("ADR 0136 I5: a list or comparison that arrives after a newer request is dropped", async () => {
  const requests = latestOnly();
  const shown: string[] = [];
  const deferred = () => { let resolve!: (v: string) => void; return { promise: new Promise<string>(r => { resolve = r; }), resolve }; };
  const load = async (pending: Promise<string>) => {
    const token = requests.begin();
    const result = await pending;
    if (requests.current(token)) shown.push(result);
  };
  const older = deferred(), newer = deferred();
  const a = load(older.promise); // the scope or row chosen first
  const b = load(newer.promise); // then another
  newer.resolve("project B");
  await b;
  older.resolve("project A");
  await a;
  assert.deepEqual(shown, ["project B"]);
  assert.equal(requests.current(requests.latest()), true);
  const view = readFileSync(new URL("./library-view.ts", import.meta.url), "utf8");
  assert.doesNotMatch(view, /Epoch/, "the list and the comparisons go through latestOnly");
});

test("ADR 0136 I7: the specimen text keeps line breaks and blanks, for its own scope only", () => {
  const typed = { language: "ja" as const, text: "一行目\n\n  三行目 " };
  const state = withSample(initialLibraryViewState(), "/w/book", typed);
  assert.deepEqual(sampleFor(state, "/w/book", "en"), typed);
  const empty = withSample(state, "/w/other", { language: "en", text: "" });
  assert.deepEqual(sampleFor(empty, "/w/other", "en"), { language: "en", text: "" }, "a blank text stays blank");
  assert.deepEqual(sampleFor(empty, "/w/book", "en"), typed, "the other scope's text is unchanged");
  assert.notEqual(sampleFor(empty, "/shared", "ja").text, "", "a scope never typed in shows the default");
  assert.deepEqual(state.samples["/w/other"], undefined, "the state before is kept");
});

test("ADR 0318 I3: libraryToolbarConfig returns unified single-toolbar controls per kind and font mode", () => {
  const base = initialLibraryViewState();
  assert.deepEqual(
    libraryToolbarConfig({ kind: "font", fontMode: "assets" }, { hasShared: true, hasTemplateWorkspace: true }),
    {
      search: { visible: true, placeholder: "名前・パスで検索", ariaLabel: "共有フォントを検索" },
      scope: false,
      pluginKind: false,
      ktavSource: false,
      purpose: false,
      refresh: true,
      primaryAction: "none",
    },
  );
  assert.deepEqual(
    libraryToolbarConfig({ kind: "font", fontMode: "catalog" }, { hasShared: true, hasTemplateWorkspace: true, ktavSource: "catalog" }),
    {
      search: { visible: true, placeholder: "ファミリー名・スタイルで検索", ariaLabel: "フォントを検索" },
      scope: false,
      pluginKind: false,
      ktavSource: true,
      purpose: false,
      refresh: false,
      primaryAction: "ktav-update",
    },
  );
  assert.equal(
    libraryToolbarConfig({ kind: "font", fontMode: "catalog" }, { hasShared: true, hasTemplateWorkspace: true, ktavSource: "import" }).primaryAction,
    "none",
  );
  assert.equal(
    libraryToolbarConfig({ kind: "font", fontMode: "catalog" }, { hasShared: true, hasTemplateWorkspace: true, ktavSource: "all" }).primaryAction,
    "ktav-update",
  );
  assert.deepEqual(
    libraryToolbarConfig({ kind: "font", fontMode: "local" }, { hasShared: true, hasTemplateWorkspace: true }),
    {
      search: { visible: true, placeholder: "ファミリー名・スタイルで検索", ariaLabel: "取り込み済みフォントを検索" },
      scope: false,
      pluginKind: false,
      ktavSource: false,
      purpose: false,
      refresh: false,
      primaryAction: "pick-font-imports",
    },
  );
  assert.deepEqual(
    libraryToolbarConfig({ kind: "font", fontMode: "compose" }, { hasShared: true, hasTemplateWorkspace: true }),
    {
      search: { visible: false, placeholder: "", ariaLabel: "" },
      scope: false,
      pluginKind: false,
      ktavSource: false,
      purpose: false,
      refresh: false,
      primaryAction: "none",
    },
  );
  assert.equal(libraryToolbarConfig({ ...base, kind: "emet" }, { hasShared: true, hasTemplateWorkspace: true }).scope, true);
  assert.equal(libraryToolbarConfig({ ...base, kind: "emet" }, { hasShared: true, hasTemplateWorkspace: true }).primaryAction, "none");
  const pluginCfg = libraryToolbarConfig({ ...base, kind: "plugin" }, { hasShared: true, hasTemplateWorkspace: true });
  assert.equal(pluginCfg.scope, true);
  assert.equal(pluginCfg.pluginKind, true);
  assert.equal(pluginCfg.refresh, true);
  assert.equal(pluginCfg.primaryAction, "plugin-menu");
  assert.equal(libraryToolbarConfig({ ...base, kind: "image" }, { hasShared: true, hasTemplateWorkspace: true }).scope, true);
  assert.equal(
    libraryToolbarConfig({ ...base, kind: "template" }, { hasShared: true, hasTemplateWorkspace: true }).primaryAction,
    "open-template-workspace",
  );
  assert.equal(
    libraryToolbarConfig({ ...base, kind: "template" }, { hasShared: false, hasTemplateWorkspace: true }).primaryAction,
    "none",
  );
  const purposeCfg = libraryToolbarConfig({ ...base, kind: "purpose" }, { hasShared: false, hasTemplateWorkspace: false });
  assert.equal(purposeCfg.search.visible, true);
  assert.equal(purposeCfg.purpose, true);
  assert.equal(purposeCfg.refresh, false);
  assert.equal(purposeCfg.primaryAction, "none");
});

test("ADR 0318 I4, I7: requiresSharedLibrary and drag-drop helpers distinguish shared-required and droppable kinds", () => {
  assert.equal(requiresSharedLibrary({ kind: "font", fontMode: "assets" }), true);
  assert.equal(requiresSharedLibrary({ kind: "font", fontMode: "catalog" }), true);
  assert.equal(requiresSharedLibrary({ kind: "font", fontMode: "local" }), true);
  assert.equal(requiresSharedLibrary({ kind: "font", fontMode: "compose" }), true);
  assert.equal(requiresSharedLibrary({ kind: "template" }), true);
  assert.equal(requiresSharedLibrary({ kind: "emet" }), false);
  assert.equal(requiresSharedLibrary({ kind: "plugin" }), false);
  assert.equal(requiresSharedLibrary({ kind: "image" }), false);
  assert.equal(requiresSharedLibrary({ kind: "purpose" }), false);

  assert.equal(canAcceptLibraryDrop("font"), true);
  assert.equal(canAcceptLibraryDrop("emet"), true);
  assert.equal(canAcceptLibraryDrop("plugin"), true);
  assert.equal(canAcceptLibraryDrop("image"), true);
  assert.equal(canAcceptLibraryDrop("template"), false);
  assert.equal(canAcceptLibraryDrop("purpose"), false);

  assert.equal(libraryDropOverlayInfo("font").destination, "取り込み");
  assert.match(libraryDropOverlayInfo("font").extensions, /\.ttf/);
  assert.equal(libraryDropOverlayInfo("image").destination, "共有ライブラリ");
  assert.match(libraryDropOverlayInfo("image").extensions, /\.wasm/);
});

test("ADR 0322 I1: the last item of the library's category tree is 見本の本, and it shows the sample books", () => {
  const view = readFileSync(new URL("./library-view.ts", import.meta.url), "utf8");
  const items = [...view.matchAll(/<button type="button" class="resource-library-tree-item" data-kind="([a-z]+)">([^<]+)<\/button>/g)];
  assert.ok(items.length > 0);
  assert.deepEqual(items.at(-1)?.slice(1), ["purpose", "見本の本"]);
  assert.equal(view.includes("用途別"), false);
  const purpose = libraryToolbarConfig({ ...initialLibraryViewState(), kind: "purpose" }, { hasShared: false, hasTemplateWorkspace: false });
  assert.equal(purpose.purpose, true);
  assert.equal(purpose.search.placeholder, "見本の本を検索");
});
