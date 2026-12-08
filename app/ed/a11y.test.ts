import assert from "node:assert/strict";
import test from "node:test";
import {
  createAnnouncer, deletedAtEnd, describeLine, descriptionChanged, nextChange, nextProblem, runA11yCommand,
  type A11yEnv, type Problem,
} from "./a11y.ts";
import { compareLines, type LineMark } from "../diff.ts";

const problem = (from: number, line: number, column: number, severity: Problem["severity"], rank: number, message: string = severity): Problem =>
  ({ from, line, column, severity, rank, message });

test("ADR 0197 I8: a changed line with two problems says the change, the count and the heaviest problem", () => {
  const problems = [problem(5, 2, 1, "warning", 1, "軽い"), problem(9, 2, 5, "error", 0, "重い")];
  assert.equal(describeLine("mod", false, problems), "変更した行。問題 2 件。エラー、重い");
  assert.equal(describeLine("add", false, []), "追加した行");
  assert.equal(describeLine("del", false, []), "この前で削除");
  assert.equal(describeLine("del", true, []), "この後ろで削除");
  // the same weight: the earlier start
  assert.equal(describeLine(undefined, false, [problem(9, 1, 9, "info", 3, "後"), problem(2, 1, 2, "info", 3, "前")]),
    "問題 2 件。情報、前");
  assert.equal(describeLine(undefined, false, [problem(0, 1, 1, "notice", 2, "n")]), "問題 1 件。注意、n");
  assert.equal(describeLine(undefined, false, [problem(0, 1, 1, "hint", 3, "h")]), "問題 1 件。ヒント、h");
});

test("ADR 0197 I8: a line without marks has an empty description", () => {
  assert.equal(describeLine(undefined, false, []), "");
});

test("ADR 0197 I8: the description is rewritten when the line or its marks change, not otherwise", () => {
  assert.equal(descriptionChanged(null, 3, ""), true);
  assert.equal(descriptionChanged({ line: 3, text: "追加した行" }, 3, "追加した行"), false);
  // a new problem on the caret's line without moving the caret
  assert.equal(descriptionChanged({ line: 3, text: "追加した行" }, 3, "追加した行。問題 1 件。エラー、x"), true);
  assert.equal(descriptionChanged({ line: 3, text: "" }, 4, ""), true);
});

test("ADR 0197 I8, I10: a deletion at the end of the document is told apart from one before a line", () => {
  const atEnd = compareLines("a\nb\nc", "a\nb");
  assert.equal(atEnd.marks.get(1), "del");
  assert.equal(deletedAtEnd(atEnd, 1), true);
  const inside = compareLines("a\nb\nc", "a\nc");
  assert.equal(inside.marks.get(1), "del");
  assert.equal(deletedAtEnd(inside, 1), false);
  assert.equal(deletedAtEnd(undefined, 1), false);
});

test("ADR 0197 I9: the next and previous problems are the nearest starts after and before the caret", () => {
  const problems = [problem(10, 1, 11, "info", 3), problem(30, 3, 1, "warning", 1), problem(30, 3, 1, "error", 0), problem(50, 4, 3, "info", 3)];
  assert.equal(nextProblem(problems, 10, 1)?.from, 30);
  assert.equal(nextProblem(problems, 10, 1)?.severity, "error");
  assert.equal(nextProblem(problems, 50, 1), null);
  assert.equal(nextProblem(problems, 30, -1)?.from, 10);
  assert.equal(nextProblem(problems, 10, -1), null);
  // a single problem with the caret on its start: none
  assert.equal(nextProblem([problem(4, 1, 5, "error", 0)], 4, 1), null);
});

test("ADR 0197 I10: the next and previous changes are the nearest marked lines after and before the caret's", () => {
  const marks = new Map<number, LineMark>([[2, "add"], [7, "mod"], [9, "del"]]);
  assert.equal(nextChange(marks.keys(), 2, 1), 7);
  assert.equal(nextChange(marks.keys(), 9, 1), null);
  assert.equal(nextChange(marks.keys(), 7, -1), 2);
  assert.equal(nextChange(marks.keys(), 2, -1), null);
});

const frames = () => {
  const queue = new Map<number, () => void>();
  let id = 0;
  return {
    raf: (f: () => void) => { queue.set(++id, f); return id; },
    cancel: (n: number) => { queue.delete(n); },
    run: () => { const pending = [...queue.values()]; queue.clear(); pending.forEach(f => f()); return pending.length; },
    size: () => queue.size,
  };
};

const env = (overrides: Omit<Partial<A11yEnv>, "caret"> & { at?: number } = {}) => {
  const said: string[] = [];
  const moved: number[] = [];
  let caret = overrides.at ?? 0;
  const lines = ["alpha", "beta", "gamma", "delta"];
  const starts = lines.map((_, i) => lines.slice(0, i).reduce((n, l) => n + l.length + 1, 0));
  const lineOf = (offset: number) => starts.filter((s) => s <= offset).length - 1;
  const base: A11yEnv = {
    caret: () => caret,
    lineOf,
    lineStart: (line) => starts[line],
    problems: () => [],
    marks: () => new Map(),
    deletedAtEnd: () => false,
    goTo: (offset) => { caret = offset; moved.push(offset); },
    announce: (text) => said.push(text),
    showHover: () => {},
    showChange: () => true,
    openChange: () => true,
    ...overrides,
  };
  return { env: base, said, moved, caret: () => caret };
};

test("ADR 0197 I9, I11: past the last problem the caret stays and the command tells there is none", () => {
  const ps = [problem(6, 2, 1, "error", 0, "綴りの誤り")];
  const t = env({ at: 10, problems: () => ps });
  assert.equal(runA11yCommand("editor.nextProblem", t.env), true);
  assert.deepEqual(t.moved, []);
  assert.deepEqual(t.said, ["次の問題はありません"]);
  runA11yCommand("editor.previousProblem", t.env);
  assert.deepEqual(t.moved, [6]);
  assert.equal(t.said[1], "2 行 1 列、エラー、綴りの誤り");
});

test("ADR 0197 I10, I11: a document without changes leaves the caret and tells so", () => {
  const t = env({ at: 8 });
  runA11yCommand("editor.previousChange", t.env);
  assert.deepEqual(t.moved, []);
  assert.deepEqual(t.said, ["前の変更はありません"]);
  runA11yCommand("editor.nextChange", t.env);
  assert.deepEqual(t.said, ["前の変更はありません", "次の変更はありません"]);
});

test("ADR 0197 I10: after deleting the document's last line, the previous change moves to the last line", () => {
  const comparison = compareLines("alpha\nbeta\ngamma\ndelta\nepsilon", "alpha\nbeta\ngamma\ndelta");
  const t = env({ at: 0, marks: () => comparison.marks, deletedAtEnd: (line) => deletedAtEnd(comparison, line) });
  runA11yCommand("editor.nextChange", t.env);
  assert.deepEqual(t.moved, [17]);
  assert.deepEqual(t.said, ["4 行、この後ろで削除"]);
});

// ADR 0197
test("showing a change or a hover with nothing to show only tells", () => {
  const t = env({ at: 0, showChange: () => false, openChange: () => false });
  runA11yCommand("editor.showChange", t.env);
  runA11yCommand("editor.openChangeInDiffTab", t.env);
  assert.deepEqual(t.said, ["この行に変更はありません", "この行に変更はありません"]);
  const marked = env({ at: 0, marks: () => new Map([[0, "add" as const]]) });
  let shown = -1;
  marked.env.showChange = (line) => { shown = line; return true; };
  runA11yCommand("editor.showChange", marked.env);
  assert.equal(shown, 0);
  assert.equal(runA11yCommand("editor.unknown", marked.env), false);
});

test("ADR 0197 I11: the region is emptied and the text put in on the next frame, twice for the same text", () => {
  const region = { textContent: "前の知らせ" as string | null };
  const f = frames();
  const announce = createAnnouncer(region, f.raf, f.cancel);
  announce("2 行 5 列、エラー、x");
  assert.equal(region.textContent, "");
  assert.equal(f.run(), 1);
  assert.equal(region.textContent, "2 行 5 列、エラー、x");
  announce("2 行 5 列、エラー、x");
  assert.equal(region.textContent, "");
  assert.equal(f.size(), 1);
  assert.equal(f.run(), 1);
  assert.equal(region.textContent, "2 行 5 列、エラー、x");
  // a newer text replaces one still waiting for its frame
  announce("a");
  announce("b");
  assert.equal(f.size(), 1);
  f.run();
  assert.equal(region.textContent, "b");
});
