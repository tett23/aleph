import assert from "node:assert/strict";
import test from "node:test";
import { initialLibraryViewState, libraryImportFeedback, matchesLibraryEntry, type LibraryEntry } from "./library-view-model.ts";

const file = (changes: Partial<LibraryEntry> = {}): LibraryEntry => ({
  kind: "emet", name: "見出し.emet", path: "/w/book/functions/見出し.emet", relative: "functions/見出し.emet",
  workspace: "/w", project: "/w/book", shared: false, declaration: null, copyable: true, disabled: false, ...changes,
});

test("Aleph ADR 0136 I1: all, shared and workspace entries remain distinct without a configured shared folder", () => {
  const state = initialLibraryViewState();
  assert(matchesLibraryEntry(file(), state));
  assert(!matchesLibraryEntry(file(), { ...state, scope: "common" }));
  assert(matchesLibraryEntry(file({ project: null }), { ...state, scope: "workspace:/w" }));
  assert(!matchesLibraryEntry(file({ project: null }), { ...state, scope: "project:/w/book" }));
});

test("Aleph ADR 0136 I1: search matches project, workspace and relative path", () => {
  for (const query of ["BOOK", "/w", "functions", "見出し"]) {
    assert(matchesLibraryEntry(file(), { ...initialLibraryViewState(), query }));
  }
  assert(!matchesLibraryEntry(file(), { ...initialLibraryViewState(), query: "none" }));
});

test("Aleph ADR 0136 I4: app and Golem plugins can be filtered independently", () => {
  const state = { ...initialLibraryViewState("common"), kind: "plugin" as const };
  const app = file({ kind: "aleph", workspace: null, project: null });
  const golem = file({ kind: "golem", shared: true, workspace: null, project: null });
  assert(matchesLibraryEntry(app, { ...state, pluginKind: "aleph" }));
  assert(!matchesLibraryEntry(golem, { ...state, pluginKind: "aleph" }));
  assert(matchesLibraryEntry(golem, { ...state, pluginKind: "golem" }));
});

test("Aleph ADR 0149 I1: images with the same name retain their owners and relative paths in search", () => {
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

test("Aleph ADR 0161 I1: shared font assets omit workspace and project fonts regardless of the remembered scope", () => {
  const shared = file({ kind: "font", name: "Mincho.ttf", path: "/shared/fonts/Mincho.ttf", relative: "fonts/Mincho.ttf", shared: true, workspace: null, project: null });
  const workspace = file({ kind: "font", name: shared.name, path: "/w/fonts/Mincho.ttf", relative: shared.relative, project: null });
  const project = file({ kind: "font", name: shared.name, path: "/w/book/fonts/Mincho.ttf", relative: shared.relative });
  for (const scope of ["all", "common", "workspace:/w", "project:/w/book"]) {
    const state = { ...initialLibraryViewState(scope), kind: "font" as const, query: "mincho" };
    assert.deepEqual([shared, workspace, project].filter(entry => matchesLibraryEntry(entry, state)), [shared]);
  }
});

test("Aleph ADR 0172 I1: partial success keeps the footer and describes the failure in one toast", () => {
  const error = "対象外：メモ.txt";
  const result = libraryImportFeedback({ imported: 1, errors: [error] });
  assert.equal(result.footer, `1 件のフォントを取り込みました。\n${error}`);
  assert.deepEqual(result.toast, { message: `取り込めなかったファイルがあります。\n${error}`, level: "warning", sticky: true });
});

test("Aleph ADR 0172 I1: multiple failures list their original names and reasons on separate lines", () => {
  const errors = ["broken.zip：ZIP を開けません", "font.otf：ファイルを読み込めません"];
  const result = libraryImportFeedback({ imported: 0, errors });
  assert.equal(result.footer, errors.join("\n"));
  assert.deepEqual(result.toast, {
    message: ["取り込めなかったファイルがあります。", ...errors].join("\n"),
    level: "error",
    sticky: true,
  });
});

test("Aleph ADR 0172 I2: successful and empty results do not show a failure toast", () => {
  assert.deepEqual(libraryImportFeedback({ imported: 1, errors: [] }, 2), {
    footer: "2 件を共有アセットに追加しました。\n1 件のフォントを取り込みました。",
    toast: null,
  });
  assert.deepEqual(libraryImportFeedback({ imported: 0, errors: [] }), { footer: "", toast: null });
});
