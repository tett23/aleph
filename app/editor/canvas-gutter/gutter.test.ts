import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { GUTTER, hitTest, layoutGutter, lineNumberAt, type GutterMark, type GutterRow } from "./gutter.ts";

const step = 30;
const horizontal: GutterRow[] = [1, 2, 3].map(line => ({ line, x: 100, y: 20 + line * step, step }));
const vertical: GutterRow[] = [1, 2, 3].map(line => ({ line, x: 300 - line * step, y: 100, step }));
const change = (line: number, shape: GutterMark["shape"] = "bar"): GutterMark =>
  ({ line, column: "before", shape, color: "#0a0", key: "change:" + line });
const dot = (line: number): GutterMark => ({ line, column: "after", shape: "dot", color: "#a00", key: "diagnostic:" + line });
const keyAt = (rows: GutterRow[], marks: GutterMark[], isVertical: boolean, x: number, y: number) =>
  hitTest(layoutGutter(rows, marks, isVertical), x, y)?.mark.key ?? null;

test("ADR 0195 I3: a document without marks hits nothing", () => {
  for (const [rows, isVertical] of [[horizontal, false], [vertical, true]] as const) {
    const layout = layoutGutter(rows, [], isVertical);
    assert.equal(layout.marks.length, 0);
    for (let x = 0; x <= 320; x += 0.5) {
      for (let y = 0; y <= 160; y += 2) assert.equal(hitTest(layout, x, y), null);
    }
  }
});

test("ADR 0195 I2: marks of the same column and shape sit at the same position along every line", () => {
  // The added and the modified lines differ only in colour.
  const marks = [change(1), { ...change(2), color: "#c80" }, change(3)];
  const placed = layoutGutter(horizontal, marks, false).marks;
  assert.deepEqual(new Set(placed.map(({ visual }) => `${visual.left}-${visual.right}`)).size, 1);
  assert.equal(placed[0].visual.left, 100 - GUTTER.size);
  assert.equal(placed[0].visual.right - placed[0].visual.left, GUTTER.bar);
  const turned = layoutGutter(vertical, marks, true).marks;
  assert.equal(new Set(turned.map(({ visual }) => `${visual.top}-${visual.bottom}`)).size, 1);
  assert.equal(turned[0].visual.top, 100 - GUTTER.size);
  const dots = layoutGutter(horizontal, [dot(1), dot(3)], false).marks;
  assert.equal(dots[0].visual.left, dots[1].visual.left);
});

test("ADR 0195 I3: the change mark's hit region reaches exactly 6 CSS px beyond its drawn edges", () => {
  const marks = [change(2)];
  const [{ visual }] = layoutGutter(horizontal, marks, false).marks;
  const y = (visual.top + visual.bottom) / 2;
  assert.equal(keyAt(horizontal, marks, false, visual.right + 6, y), "change:2");
  assert.equal(keyAt(horizontal, marks, false, visual.left - 6, y), "change:2");
  assert.equal(keyAt(horizontal, marks, false, visual.right + 6.01, y), null);
  assert.equal(keyAt(horizontal, marks, false, visual.left - 6.01, y), null);
  // The whole step of the row, beyond the drawn bar's inset.
  assert.equal(keyAt(horizontal, marks, false, visual.left, horizontal[1].y - step / 2), "change:2");
  assert.equal(keyAt(horizontal, marks, false, visual.left, horizontal[1].y + step / 2 - 0.01), "change:2");
  // The old slot of 9 CSS px lies inside.
  for (let u = 0; u <= GUTTER.before; u += 0.5) assert.equal(keyAt(horizontal, marks, false, 100 - GUTTER.size + u, y), "change:2");
});

test("ADR 0195 I3, I4: a point on the border of two rows belongs to the later row only", () => {
  const marks = [change(1), change(2), dot(1), dot(2)];
  const border = horizontal[0].y + step / 2;
  assert.equal(keyAt(horizontal, marks, false, 100 - GUTTER.size + 1, border), "change:2");
  assert.equal(keyAt(horizontal, marks, false, 100 - GUTTER.size + 1, border - 0.01), "change:1");
  assert.equal(keyAt(horizontal, marks, false, 100 - 7, border), "diagnostic:2");
  // In vertical writing a column starts at its right edge.
  const right = vertical[1].x + step / 2;
  assert.equal(keyAt(vertical, marks, true, right, 100 - GUTTER.size + 1), "change:2");
  assert.equal(keyAt(vertical, marks, true, right + 0.01, 100 - GUTTER.size + 1), "change:1");
});

test("ADR 0195 I3: the diagnostic mark's hit region stops at the gutter's edge on the text's side", () => {
  const marks = [dot(2)];
  const [{ visual }] = layoutGutter(horizontal, marks, false).marks;
  const y = horizontal[1].y;
  assert.equal(keyAt(horizontal, marks, false, visual.left - 6, y), "diagnostic:2");
  assert.equal(keyAt(horizontal, marks, false, visual.left - 6.01, y), null);
  assert.equal(keyAt(horizontal, marks, false, 99.99, y), "diagnostic:2");
  assert.equal(keyAt(horizontal, marks, false, 100, y), null);
  assert.equal(keyAt(horizontal, marks, false, visual.right + 6, y), null);
  // The old slot of 14 CSS px lies inside.
  for (let u = 0; u < GUTTER.after; u += 0.5) assert.equal(keyAt(horizontal, marks, false, 100 - GUTTER.after + u, y), "diagnostic:2");
});

test("ADR 0195 I2, I3: vertical writing gives the same results with the line running down", () => {
  const marks = [change(2), dot(2)];
  const across = vertical[1].x;
  const [bar, mark] = layoutGutter(vertical, marks, true).marks;
  assert.equal(keyAt(vertical, marks, true, across, bar.visual.bottom + 6), "change:2");
  assert.equal(keyAt(vertical, marks, true, across, bar.visual.bottom + 6.01), null);
  assert.equal(keyAt(vertical, marks, true, across, bar.visual.top - 6), "change:2");
  assert.equal(keyAt(vertical, marks, true, across, mark.visual.top - 6), "diagnostic:2");
  assert.equal(keyAt(vertical, marks, true, across, mark.visual.top - 6.01), null);
  assert.equal(keyAt(vertical, marks, true, across, 99.99), "diagnostic:2");
  assert.equal(keyAt(vertical, marks, true, across, 100), null);
  assert.equal(keyAt(vertical, marks, true, across - step / 2, 100 - GUTTER.size + 1), null);
});

test("ADR 0195 I4: no two hit regions overlap", () => {
  for (const shape of ["bar", "triangle"] as const) {
    const marks = [1, 2, 3].flatMap(line => [change(line, shape), dot(line)]);
    for (const [rows, isVertical] of [[horizontal, false], [vertical, true]] as const) {
      const layout = layoutGutter(rows, marks, isVertical);
      for (let x = 0; x <= 320; x += 0.5) {
        for (let y = 0; y <= 160; y += 0.5) {
          const found = layout.marks.filter(placed => hitTest({ ...layout, marks: [placed] }, x, y));
          assert.ok(found.length <= 1, `${found.map(({ mark }) => mark.key)} at ${x},${y}`);
        }
      }
    }
  }
});

test("ADR 0195 I5: the gutter module imports nothing from Aleph or Tauri", () => {
  const source = readFileSync(new URL("./gutter.ts", import.meta.url), "utf8");
  const imports = [...source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\bimport\s+["']([^"']+)["']|\brequire\s*\(/g)];
  assert.deepEqual(imports.map(match => match[0].trim()), []);
  assert.doesNotMatch(source, /@tauri-apps/);
});

test("ADR 0240 I2: the line-number target yields to a mark in either writing direction", () => {
  const mark: GutterMark = { column: "after", shape: "dot", key: "diag", color: "red", line: 2 };
  const h = layoutGutter(horizontal, [], false);
  const v = layoutGutter(vertical, [], true);
  assert.equal(lineNumberAt(h, 73, horizontal[1].y)?.line, 2);
  assert.equal(lineNumberAt(v, vertical[1].x, 80)?.line, 2);
  assert.equal(lineNumberAt(h, 105, horizontal[1].y), null);
  assert.equal(lineNumberAt(layoutGutter(horizontal, [mark], false), 85, horizontal[1].y), null);
});
