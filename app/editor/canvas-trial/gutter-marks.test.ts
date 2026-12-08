import assert from "node:assert/strict";
import test from "node:test";
import type { Diagnostic } from "../../diag/parse.ts";
import { compareLines } from "../../diff.ts";
import { textOf } from "../../ed/text.ts";
import type { GutterMark, GutterRow } from "../canvas-gutter/gutter.ts";
import { drawDecorations } from "./decorations.ts";
import { changeSnapshot, gutterMarks, gutterOf, readKey } from "./gutter-marks.ts";
import type { Frame } from "./view.ts";

const color = (name: string) => "var(" + name + ")";

test("ADR 0195 I6: the Canvas gutter's notice and the DOM gutter open the same comparison", () => {
  const base = "one\ntwo\nthree\nfour\nfive";
  const text = "one\n2\nthree\nfive\nsix";
  const comparison = { base, text, result: compareLines(base, text) };
  assert.ok(comparison.result.marks.size >= 2);
  for (const [index, mark] of comparison.result.marks) {
    // The DOM gutter's row carries data-line="n" and its hover asks for n - 1.
    const dataLine = String(index + 1);
    const fromDom = changeSnapshot(comparison, Number(dataLine) - 1);
    const [placed] = gutterMarks(index + 1, mark, [], color);
    const notice = readKey(placed.key)!;
    assert.equal(notice.kind, "change");
    const fromGutter = changeSnapshot(comparison, notice.line - 1);
    assert.ok(fromDom);
    assert.deepEqual(fromGutter, fromDom);
  }
  assert.equal(changeSnapshot(comparison, 0), null);
  assert.equal(changeSnapshot(undefined, 1), null);
});

// ADR 0195
test("change and diagnostic marks become plain gutter marks", () => {
  const error = { severity: "error", code: "E1", message: "m" } as Diagnostic;
  const warning = { severity: "warning", code: "W1", message: "m" } as Diagnostic;
  assert.deepEqual(gutterMarks(4, "add", [], color), [{ line: 4, column: "before", shape: "bar", color: "var(--add)", key: "change:4" }]);
  assert.deepEqual(gutterMarks(4, "del", [warning, error], color), [
    { line: 4, column: "before", shape: "triangle", color: "var(--del)", key: "change:4" },
    { line: 4, column: "after", shape: "dot", color: "var(--del)", key: "diagnostic:4" },
  ]);
  assert.equal(gutterMarks(4, undefined, [warning], color)[0].color, "var(--mod)");
  assert.deepEqual(gutterMarks(4, undefined, [], color), []);
  assert.equal(readKey("other:1"), null);
});

test("ADR 0195 I1: drawing decorations leaves no gutter rows in the decoration layer", () => {
  const added: unknown[] = [];
  const layer = {
    append: (...nodes: unknown[]) => added.push(...nodes),
    replaceChildren: (...nodes: unknown[]) => added.push(...nodes),
    classList: { toggle() {} },
  } as unknown as HTMLElement;
  const calls: string[] = [];
  const ctx = new Proxy({}, {
    get: (_, name) => (...args: unknown[]) => { calls.push(String(name)); return args; },
    set: () => true,
  });
  const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement;
  const saved = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (() => ({ getPropertyValue: (name: string) => "var(" + name + ")" })) as unknown as typeof getComputedStyle;
  try {
    const doc = textOf("alpha\nbeta");
    const frame = {
      vertical: false, width: 400, height: 100, totalLines: 2, scrollX: null, scrollY: null, measuredSegments: null,
      selectionRects: [], caret: null,
      lines: [
        { x: 64, y: 15, glyphs: [], stops: [{ x: 64, y: 15, offset: 0 }, { x: 74, y: 15, offset: 1 }] },
        { x: 64, y: 45, glyphs: [], stops: [{ x: 64, y: 45, offset: 6 }, { x: 74, y: 45, offset: 7 }] },
      ],
    } as unknown as Frame;
    const drawn: { rows: readonly GutterRow[]; marks: readonly GutterMark[] }[] = [];
    drawDecorations(layer, canvas, frame, { x: 0, y: 0, width: 400, height: 100, affinity: null }, doc,
      { fontSize: 16, lineStep: 30, chars: 40, family: "serif" },
      new Map([[1, "mod" as const]]), new Map(),
      { draw: (_, rows, marks) => { drawn.push({ rows, marks }); } });
    assert.deepEqual(added, []);
    assert.deepEqual(drawn[0].rows.map(row => row.line), [1, 2]);
    assert.deepEqual(drawn[0].marks.map(mark => mark.key), ["change:2"]);
  } finally {
    globalThis.getComputedStyle = saved;
  }
});

test("ADR 0126 I3: a wrapped line shows its number and marks once, on its first visual line", () => {
  // line 1 wraps over three visual lines, line 2 takes one
  const doc = textOf("あいうえおかきくけこさし\n短い");
  const visuals = [
    { offset: 0, x: 64, y: 15 }, { offset: 5, x: 64, y: 45 }, { offset: 10, x: 64, y: 75 },
    { offset: 13, x: 64, y: 105 },
  ];
  const error = { severity: "error", message: "e", span: { file: "a.gm", line: 1, column: 7 } } as Diagnostic;
  const changes = new Map([[0, "mod" as const]]);
  const lint = new Map([[1, [error]]]);
  const { rows, marks } = gutterOf(visuals, offset => doc.lineAt(offset), 30, changes, lint, color);
  assert.deepEqual(rows, [{ line: 1, x: 64, y: 15, step: 30 }, { line: 2, x: 64, y: 105, step: 30 }]);
  assert.deepEqual(marks.map(mark => [mark.line, mark.key]), [[1, "change:1"], [1, "diagnostic:1"]]);
  // scrolled until line 1's first visual line is out of view: line 1 shows nothing on the rest
  const later = gutterOf(visuals.slice(1), offset => doc.lineAt(offset), 30, changes, lint, color);
  assert.deepEqual(later.rows.map(row => row.line), [2]);
  assert.deepEqual(later.marks, []);
});
