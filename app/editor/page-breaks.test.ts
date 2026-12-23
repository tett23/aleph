import assert from "node:assert/strict";
import test from "node:test";
import { A5, buildMap, columnFirsts, indexOf, positionAt, rectPt, type PageSpec } from "../preview/layout-map-fixture.ts";
import { breaksOf, breaksOfPagesJson, regionsOf } from "./page-breaks.ts";
import { buildPagedRegions, createPagedSession } from "./paged-view.ts";

const line = (n: number) => rectPt(40, 540 - n * 14, 380, 552 - n * 14);
const col = (c: number) => rectPt(40 + c * 120, 40, 150 + c * 120, 550);
const three = [col(0), col(1), col(2)];
const sha = "1".repeat(64);
const inputs = (file: string, digest = sha) => ({ ["manuscript:" + file]: digest });
const one = (file: string, text: string, pages: PageSpec[]) => ({ map: buildMap({ [file]: text }, pages, "a".repeat(64), inputs(file)), text });

test("ADR 0242 I1, I2, I3: breaks fall on the character that starts each page and column, and only there", () => {
  // a long line of one column broken across two pages
  const long = one("a.gm", "甲乙丙丁", [
    { runs: [{ file: "a.gm", from: 0, to: 2, rect: line(0) }] },
    { runs: [{ file: "a.gm", from: 2, to: 4, rect: line(0) }] },
  ]);
  assert.deepEqual(breaksOf(indexOf(long.map), "a.gm", long.text, sha), [{ path: "a.gm", offset: 2, page: 2, column: 1, kind: "page" }]);
  // the version of the manuscript differs: nothing is drawn
  assert.deepEqual(breaksOf(indexOf(long.map), "a.gm", long.text, "2".repeat(64)), []);

  // three columns with an explicit column break kept in the text, and the same word repeated
  const cmd = "花花\n#改段\n花花花";
  const three1 = one("a.gm", cmd, [{ columns: three, runs: [
    { file: "a.gm", from: 0, to: 2, column: 1, rect: col(0) },
    { file: "a.gm", from: 7, to: 8, column: 2, rect: col(1) },
    { file: "a.gm", from: 8, to: 10, column: 3, rect: col(2) },
  ] }]);
  assert.deepEqual(breaksOf(indexOf(three1.map), "a.gm", three1.text, sha).map((b) => [b.offset, b.kind, b.page, b.column]), [[7, "column", 1, 2], [8, "column", 1, 3]]);

  // the first column of the second page is empty: one page break before the second column's text
  const empty = one("a.gm", "一二", [
    { columns: three, runs: [{ file: "a.gm", from: 0, to: 1, column: 1, rect: col(0) }] },
    { columns: three, runs: [{ file: "a.gm", from: 1, to: 2, column: 2, rect: col(1) }] },
  ]);
  assert.deepEqual(breaksOf(indexOf(empty.map), "a.gm", empty.text, sha), [{ path: "a.gm", offset: 1, page: 2, column: 2, kind: "page" }]);

  // CRLF, a ruby before the body, a ligature, and two files on one page
  const texts = { "a.gm": "甲\r\n乙丙", "b.gm": "😀がき" };
  const map = buildMap(texts, [
    { runs: [{ file: "a.gm", from: 0, to: 1, rect: line(0) }] },
    { runs: [
      { file: "a.gm", from: 3, to: 4, role: "ruby", rect: line(0) },
      { file: "a.gm", from: 3, to: 5, rect: line(1) },
      { file: "b.gm", from: 0, to: 2, rect: line(2) },
    ] },
    { runs: [{ file: "b.gm", from: 2, to: 5, rect: line(0) }] },
  ], "a".repeat(64), { ...inputs("a.gm"), ...inputs("b.gm") });
  assert.deepEqual(breaksOf(indexOf(map), "a.gm", texts["a.gm"], sha).map((b) => b.offset), [3]);
  // b starts in the middle of page 2: no mark there; page 3 starts before the emoji's neighbour
  assert.deepEqual(breaksOf(indexOf(map), "b.gm", texts["b.gm"], sha).map((b) => [b.offset, b.page]), [[2, 3]]);

  // a start inside the combining sound mark, inside an emoji, or out of range is not drawn
  const broken = (position: { byte: number; line: number; column: number }) => buildMap(texts, [
    { runs: [{ file: "b.gm", from: 0, to: 2, rect: line(0) }] },
    { runs: [{ file: "b.gm", from: 2, to: 5, rect: line(0) }], starts: [{ file: "b.gm", position }] },
  ], "a".repeat(64), inputs("b.gm"));
  const b = texts["b.gm"];
  assert.deepEqual(breaksOf(indexOf(broken(positionAt(b, 3))), "b.gm", b, sha), []);
  assert.deepEqual(breaksOf(indexOf(broken({ byte: 2, line: 0, column: 1 })), "b.gm", b, sha), []);
  assert.deepEqual(breaksOf(indexOf(broken({ byte: 99, line: 0, column: 9 })), "b.gm", b, sha), []);
  assert.deepEqual(breaksOf(indexOf(broken(positionAt(b, 4))), "b.gm", b, sha).map((x) => x.offset), [4]);
  // a start that names another file than its first run is of unknown origin
  const other = buildMap(texts, [
    { runs: [{ file: "b.gm", from: 0, to: 2, rect: line(0) }] },
    { runs: [{ file: "b.gm", from: 2, to: 5, rect: line(0) }], starts: [{ file: "a.gm", position: positionAt(texts["a.gm"], 3) }] },
  ], "a".repeat(64), inputs("a.gm"));
  assert.deepEqual(breaksOf(indexOf(other), "a.gm", texts["a.gm"], sha), []);
  // the running head that repeats a line is not a start
  const copied = one("a.gm", "甲乙", [
    { runs: [{ file: "a.gm", from: 0, to: 1, rect: line(0) }] },
    { runs: [{ file: "a.gm", from: 0, to: 1, role: "copy", rect: line(0) }, { file: "a.gm", from: 1, to: 2, rect: line(1) }] },
  ]);
  assert.deepEqual(breaksOf(indexOf(copied.map), "a.gm", copied.text, sha).map((x) => x.offset), [1]);
});

test("ADR 0242 I1, I3: pages.json alone gives the page breaks and no column breaks", () => {
  const text = "甲\r\n乙丙丁";
  const pages = [
    { page: 1, file: "a.gm", line: 0, character: 0 },
    { page: 2, file: "a.gm", line: 1, character: 1 },
    { page: 3, file: "b.gm", line: 0, character: 0 },
    { page: 4, file: "a.gm", line: 9, character: 0 },
  ];
  assert.deepEqual(breaksOfPagesJson(pages, "a.gm", text), [{ path: "a.gm", offset: 4, page: 2, column: 1, kind: "page" }]);
  assert.deepEqual(breaksOfPagesJson(pages, "c.gm", text), []);
});

test("ADR 0242 I5: the regions of a file joined in reading order are its whole text, once", () => {
  const texts = { "a.gm": "前の章", "b.gm": "#題\n甲乙丙丁戊己" };
  const map = buildMap(texts, [
    { columns: three, runs: [
      { file: "a.gm", from: 0, to: 3, column: 1, rect: col(0) },
      // b starts in the middle of the second column
      { file: "a.gm", from: 2, to: 3, column: 2, rect: col(1) },
      { file: "b.gm", from: 3, to: 5, column: 2, rect: col(1) },
      { file: "b.gm", from: 5, to: 7, column: 3, rect: col(2) },
    ] },
    // an empty page
    { columns: three, runs: [] },
    { columns: three, runs: [{ file: "b.gm", from: 7, to: 9, column: 2, rect: col(1) }] },
  ], "a".repeat(64), { ...inputs("a.gm"), ...inputs("b.gm") });
  const result = regionsOf(indexOf(map), columnFirsts(map, "b.gm"), "b.gm", texts["b.gm"]);
  assert.ok("regions" in result);
  const ranges = result.regions.map((r) => r.range && [r.page, r.column, r.range.start, r.range.end]);
  assert.deepEqual(ranges.filter(Boolean), [[1, 2, 0, 5], [1, 3, 5, 7], [3, 2, 7, 9]]);
  assert.equal(result.regions.map((r) => r.range ? texts["b.gm"].slice(r.range.start, r.range.end) : "").join(""), texts["b.gm"]);
  // the first column is a's, the empty page and the empty columns take no text
  assert.deepEqual(result.regions.filter((r) => !r.range).map((r) => [r.page, r.column]), [[1, 1], [2, 1], [2, 2], [2, 3], [3, 1], [3, 3]]);
  assert.equal(result.regions[0].otherFile, "a.gm");
  assert.equal(result.regions.find((r) => r.page === 2 && r.column === 1)?.otherFile, undefined);
  assert.deepEqual(result.regions[0].rect, col(0));

  // the same text placed again out of order cannot be split
  const repeated = buildMap(texts, [{ columns: three, runs: [
    { file: "b.gm", from: 5, to: 7, column: 1, rect: col(0) },
    { file: "b.gm", from: 3, to: 5, column: 2, rect: col(1) },
  ] }]);
  assert.ok("reason" in regionsOf(indexOf(repeated), columnFirsts(repeated, "b.gm"), "b.gm", texts["b.gm"]));
  assert.ok("reason" in regionsOf(indexOf(map), columnFirsts(map, "missing.gm"), "missing.gm", ""));
  assert.equal(A5.length, 4);
});

test("ADR 0242 I6: edits at and across boundaries match continuous mode in text, selection, and undo", () => {
  const text = "甲乙丙丁戊己";
  const built = one("a.gm", text, [
    { columns: three, runs: [
      { file: "a.gm", from: 0, to: 2, column: 1, rect: col(0) },
      { file: "a.gm", from: 2, to: 4, column: 2, rect: col(1) },
      { file: "a.gm", from: 4, to: 6, column: 3, rect: col(2) },
    ] },
  ]);
  const layout = { map: indexOf(built.map), pagesJson: [] };

  const continuous = createPagedSession(text);
  const paged = createPagedSession(text);
  paged.applyLayout(layout, columnFirsts(built.map, "a.gm"), "a.gm", sha);
  paged.setMode("paged");

  const snap = (s: ReturnType<typeof createPagedSession>) => ({
    text: s.text(),
    selection: s.selection(),
    dirty: s.dirty(),
  });
  const assertSame = (label: string) => {
    assert.deepEqual(snap(paged), snap(continuous), label);
    const joined = paged.view().regions.map((r) => r.range ? paged.text().slice(r.range.start, r.range.end) : "").join("");
    assert.equal(joined, paged.text(), `${label}: regions still join to full text`);
  };

  // 1. Insert from the previous side of boundary at offset 2
  continuous.clickBoundary(2, "previous");
  paged.clickBoundary(2, "previous");
  assert.equal(paged.activeRegionIndex(), 0);
  continuous.insert("あ");
  paged.insert("あ");
  assertSame("insert on previous side");
  assert.equal(paged.view().state, "pending");
  assert.equal(paged.view().regions[0].range?.end, 3);
  assert.equal(paged.view().regions[1].range?.start, 3);

  // 2. Insert from the next side of boundary at offset 3 (formerly 2)
  continuous.clickBoundary(3, "next");
  paged.clickBoundary(3, "next");
  assert.equal(paged.activeRegionIndex(), 1);
  continuous.insert("い");
  paged.insert("い");
  assertSame("insert on next side");
  assert.equal(paged.view().regions[1].range?.start, 3);

  // 3. Backspace from start of next region (offset 3) deletes once across boundary
  continuous.clickBoundary(3, "next");
  paged.clickBoundary(3, "next");
  continuous.backspace();
  paged.backspace();
  assertSame("backspace at next region start");

  // 4. Delete from end of previous region (offset 2) deletes once across boundary
  continuous.clickBoundary(2, "previous");
  paged.clickBoundary(2, "previous");
  continuous.deleteForward();
  paged.deleteForward();
  assertSame("delete at previous region end");

  // 5. Cross-boundary selection, copy, cut, paste, undo, redo
  continuous.select(1, 1);
  paged.select(1, 1);
  for (let i = 0; i < 4; i++) {
    continuous.move("right", true);
    paged.move("right", true);
  }
  assertSame("cross-boundary extend selection");
  assert.equal(paged.copy(), continuous.copy());

  assert.equal(paged.cut(), continuous.cut());
  assertSame("cross-boundary cut");
  // Swallowed boundary temporarily merges regions
  assert.equal(paged.view().regions.filter((r) => r.range !== null).length, 1);

  continuous.paste("XYZ");
  paged.paste("XYZ");
  assertSame("paste after cross-boundary cut");

  while (continuous.undo()) {
    assert.equal(paged.undo(), true);
    assertSame("undo step");
  }
  assert.equal(paged.undo(), false);

  while (continuous.redo()) {
    assert.equal(paged.redo(), true);
    assertSame("redo step");
  }
  assert.equal(paged.redo(), false);

  // 6. Mode switching preserves backward selection direction and dirty state
  paged.select(5, 2);
  continuous.select(5, 2);
  paged.setMode("continuous");
  assertSame("switch back to continuous");
  paged.setMode("paged");
  assertSame("switch back to paged");
});

test("ADR 0242 I6: pages.json alone refuses paged mode, and IME composition defers layout replacement", () => {
  const text = "甲乙丙丁";
  const built = one("a.gm", text, [
    { columns: three, runs: [
      { file: "a.gm", from: 0, to: 2, column: 1, rect: col(0) },
      { file: "a.gm", from: 2, to: 4, column: 2, rect: col(1) },
    ] },
  ]);

  const pagesOnly = buildPagedRegions({ map: null, pagesJson: [{ page: 1, file: "a.gm", line: 0, character: 0 }] }, null, "a.gm", text, sha);
  assert.equal(pagesOnly.ok, false);
  if (!pagesOnly.ok) assert.match(pagesOnly.reason, /pages\.json/);

  const wrongMode = buildPagedRegions({ map: indexOf(built.map), pagesJson: [] }, columnFirsts(built.map, "a.gm"), "a.gm", text, sha, "galley");
  assert.equal(wrongMode.ok, false);

  const session = createPagedSession(text);
  session.setMode("paged");
  session.setComposing(true);
  session.applyLayout({ map: indexOf(built.map), pagesJson: [] }, columnFirsts(built.map, "a.gm"), "a.gm", sha);
  assert.equal(session.view().deferredLayout, true);
  assert.equal(session.view().regions.length, 0);

  session.setComposing(false);
  assert.equal(session.view().deferredLayout, false);
  assert.equal(session.view().state, "current");
  assert.equal(session.view().regions.filter((r) => r.range !== null).length, 2);
});
