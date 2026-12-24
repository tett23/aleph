import { test } from "node:test";
import assert from "node:assert/strict";
import { countProblems, fromEditor, fromGolem, GOLEM_PROBLEM_SOURCES, groupProblems, isMissingFontProblem, MISSING_FONT_CODES, panelHeight, problemsCopyText, problemSourceText, type Problem } from "./problems.ts";
import { problemRows } from "./problem-explain.ts";
import { noteRowHtml } from "./notice-html.ts";
import type { Note } from "./notify.ts";

const p = (file: string | null, line: number | null, message: string, severity: Problem["severity"] = "error", source = "golem"): Problem => ({
  file,
  line,
  col: line === null ? null : 1,
  severity,
  message,
  source,
  code: "",
});

test("problems are grouped by file: the focused sheet first, the others by relative path, the ones without a place last", () => {
  const g = groupProblems([p("/w/p/b.gm", 1, "b"), p(null, null, "nowhere"), p("/w/p/a.gm", 2, "a"), p("/w/p/z.gm", 1, "z")], "/w/p/z.gm", "/w");
  assert.deepEqual(
    g.map((x) => [x.file, x.label]),
    [
      ["/w/p/z.gm", "p/z.gm"],
      ["/w/p/a.gm", "p/a.gm"],
      ["/w/p/b.gm", "p/b.gm"],
      [null, "（位置のない診断）"],
    ],
  );
});

test("a file's problems are in line and column order", () => {
  const list = [p("/w/a.gm", 9, "nine"), { ...p("/w/a.gm", 2, "two-b"), col: 5 }, p("/w/a.gm", 2, "two-a")];
  assert.deepEqual(
    groupProblems(list, null, "/w")[0].items.map((x) => x.message),
    ["two-a", "two-b", "nine"],
  );
});

test("the same message at the same place of the same file is shown once", () => {
  const g = groupProblems([p("/w/a.gm", 2, "same", "error", "golem"), p("/w/a.gm", 2, "same", "error", "check"), p("/w/a.gm", 2, "other")], null, "/w");
  assert.deepEqual(
    g[0].items.map((x) => x.message),
    ["same", "other"],
  );
});

test("problems are counted by severity", () => {
  assert.deepEqual(countProblems([p("/a", 1, "e"), p("/a", 2, "w", "warning"), p("/a", 3, "i", "info"), p("/a", 4, "e2")]), { errors: 2, warnings: 1, others: 1 });
});

test("golem's results become problems under the project, notices and infos as others", () => {
  const out = fromGolem("/w/p", "lint", [
    { code: "G03120", severity: "notice", message: "n", span: { file: "manifest.toml", line: 1, column: 1 } },
    { code: "G09014", severity: "error", message: "e" },
  ]);
  assert.deepEqual(out, [
    { file: "/w/p/manifest.toml", line: 1, col: 1, columnUnits: "codePoint", severity: "info", message: "n", source: "lint", code: "G03120" },
    { file: null, line: null, col: null, severity: "error", message: "e", source: "lint", code: "G09014" },
  ]);
});

test("the panel's height is kept between its bounds, and a malformed value is the default", () => {
  assert.equal(panelHeight(300, 1000), 300);
  assert.equal(panelHeight(20, 1000), 80);
  assert.equal(panelHeight(900, 1000), 700);
  assert.equal(panelHeight("big", 1000), 220);
  assert.equal(panelHeight(Number.NaN, 1000), 220);
  // a short column still gets the minimum
  assert.equal(panelHeight(300, 100), 80);
});

test("ADR 0303 I1, I2: noteRowHtml renders <button type=\"button\"> when actions exist even if not live, and omits when empty", () => {
  const icon = (name: string) => `<i data-icon="${name}"></i>`;
  const base: Note = {
    id: 7,
    message: "問題があります",
    level: "warning",
    sticky: false,
    actions: [
      { label: "直す", run: () => {}, primary: true },
      { label: "詳細", run: () => {} },
    ],
    key: null,
    at: 0,
    repeats: 1,
    live: false,
    progress: null, wait: null,
  };
  const html = noteRowHtml(base, icon, "12:00:00");
  assert.match(html, /<button type="button" class="btn pri" data-nid="7" data-na="0">直す<\/button>/);
  assert.match(html, /<button type="button" class="btn" data-nid="7" data-na="1">詳細<\/button>/);
  assert.doesNotMatch(html, /<span class="btn/);

  const cleared = noteRowHtml({ ...base, actions: [] }, icon, "12:00:00");
  assert.doesNotMatch(cleared, /<button/);
  assert.doesNotMatch(cleared, /class="btns"/);
});

test("ADR 0315 I1: isMissingFontProblem matches G08002 and G03010 only for the six Golem sources", () => {
  assert.deepEqual([...MISSING_FONT_CODES].sort(), ["G03010", "G08002"]);
  assert.deepEqual([...GOLEM_PROBLEM_SOURCES].sort(), ["build", "check", "lint", "migrate", "preflight", "試し組み"]);
  for (const code of ["G08002", "G03010"]) {
    for (const source of GOLEM_PROBLEM_SOURCES) {
      assert.equal(isMissingFontProblem({ ...p("/w/p/style.toml", 1, "missing", "error", source), code }), true, `${source}/${code}`);
    }
    assert.equal(isMissingFontProblem({ ...p("/w/p/style.toml", 1, "missing", "error", "emet"), code }), false, `emet/${code}`);
    assert.equal(isMissingFontProblem({ ...p("/w/p/style.toml", 1, "missing", "error", ""), code }), false, `empty/${code}`);
  }
  assert.equal(isMissingFontProblem({ ...p("/w/p/style.toml", 1, "other", "error", "lint"), code: "G07139" }), false);
  assert.equal(isMissingFontProblem({ ...p("/w/p/style.toml", 1, "other", "error", "build"), code: "" }), false);
});

test("ADR 0319 I4, A1: editor diagnostics keep their source and code without leaking the default bucket name", () => {
  const out = fromEditor("/w/p/chapter.gm", [
    { line: 3, col: 2, severity: "error", message: "golem err", source: "golem", code: "G05004" },
    { line: 4, col: 1, severity: "warning", message: "emet warn", source: "emet", code: "emet/E02102" },
    { line: 5, col: 1, severity: "hint", message: "bare" },
  ]);
  assert.deepEqual(out, [
    { file: "/w/p/chapter.gm", line: 3, col: 2, severity: "error", message: "golem err", source: "golem", code: "G05004" },
    { file: "/w/p/chapter.gm", line: 4, col: 1, severity: "warning", message: "emet warn", source: "emet", code: "emet/E02102" },
    { file: "/w/p/chapter.gm", line: 5, col: 1, severity: "info", message: "bare", source: "", code: "" },
  ]);
  const copy = problemsCopyText(groupProblems(out, "/w/p/chapter.gm", "/w"));
  assert.match(copy, /エラー golem G05004 \[3, 2\] golem err/);
  assert.match(copy, /警告 emet emet\/E02102 \[4, 1\] emet warn/);
  assert.match(copy, /情報 \[5, 1\] bare/);
  assert.doesNotMatch(copy, /\bdefault\b/);
  assert.deepEqual(problemRows(out, new Set()).map((r) => r.toggle), ["closed", "closed", null]);
});

// ADR 0350: what the bottom panel does with the diagnostics of a stale preflight
test("a stale result's problems say so in their source text and the copy, and keep their source value", () => {
  const items = [{ code: "G08002", severity: "error" as const, message: "missing", span: { file: "style.toml", line: 1, column: 2 } }];
  const [fresh] = fromGolem("/w/p", "preflight", items);
  const [stale] = fromGolem("/w/p", "preflight", items, true);
  assert.deepEqual(stale, { ...fresh, stale: true });
  assert.equal(problemSourceText(fresh), "preflight");
  assert.equal(problemSourceText(stale), "preflight（古い）");
  assert.equal(isMissingFontProblem(stale), true);
  assert.equal(problemsCopyText(groupProblems([stale], null, "/w")), "p/style.toml\nエラー preflight（古い） G08002 [1, 2] missing");
});

test("of the same message at the same place, the one that is not stale stays, wherever it comes", () => {
  const stale = { ...p("/w/a.gm", 2, "same", "error", "preflight"), stale: true };
  const fresh = p("/w/a.gm", 2, "same", "error", "build");
  for (const list of [[stale, fresh], [fresh, stale]]) assert.deepEqual(groupProblems(list, null, "/w")[0].items, [fresh]);
  assert.deepEqual(groupProblems([stale, { ...stale }], null, "/w")[0].items, [stale]);
});
