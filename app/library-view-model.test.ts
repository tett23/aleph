import assert from "node:assert/strict";
import test from "node:test";
import { initialLibraryViewState, matchesLibraryEntry, type LibraryEntry } from "./library-view-model.ts";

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
