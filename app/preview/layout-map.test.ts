// The selections over the answers for a table (docs/adr/0352), against the same ones made over the whole table,
// which are written here as they were while the webview read it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { regionsOf } from "../editor/page-breaks.ts";
import { centerSourceRange, resolveTargetPlace } from "./galley-mode.ts";
import {
  buildMap, columnFirsts, indexOf, pageRuns, rectPt, sharedFile, sharedTable, SHARED_TEXTS, sp, touchingRuns, type LayoutMap,
} from "./layout-map-fixture.ts";
import type { Run, Source } from "./layout-map.ts";
import { geometryFor, toPdf } from "./page-geometry.ts";
import { byteAt, clickSources, firstRunOf, pagePlace, runAtCaret } from "./page-jump.ts";

const table = sharedTable();
const index = indexOf(table);
const files = [...Object.keys(SHARED_TEXTS), "missing.gm"];
const length = (file: string) => new TextEncoder().encode((SHARED_TEXTS as Record<string, string>)[file] ?? "").length;
const RANK = { body: 0, ruby: 1, copy: 2, generated: 3 };
const area = (r: Run) => (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]);

const whole = {
  first: (map: LayoutMap, file: string) => map.runs.find((run) => run.role === "body" && run.sources.some((s) => s.file === file)),
  caret: (map: LayoutMap, file: string, byte: number, shownPage: number | null, fileEnd: boolean) => map.runs
    .filter((run) => run.role !== "generated" && run.sources.some((s) => s.file === file && ((s.start.byte <= byte && byte < s.end.byte) || (fileEnd && s.end.byte === byte))))
    .sort((a, b) => RANK[a.role] - RANK[b.role] || Number(b.page === shownPage) - Number(a.page === shownPage) || a.id - b.id)[0],
  click: (map: LayoutMap, page: number, [x, y]: [number, number]) => map.runs
    .filter((r) => r.page === page && r.sources.length > 0 && r.rect[0] <= x && x < r.rect[2] && r.rect[1] <= y && y < r.rect[3])
    .sort((a, b) => area(a) - area(b) || a.id - b.id)[0]?.sources ?? [],
  landing: (map: LayoutMap, anchor: Source | null, file: string | null) => {
    const overlap = anchor ? map.runs.filter((run) => run.sources.some((s) => s.file === anchor.file && s.start.byte < anchor.end.byte && anchor.start.byte < s.end.byte)) : [];
    return overlap.find((run) => run.role === "body") ?? overlap[0]
      ?? (anchor ? whole.first(map, anchor.file) : undefined) ?? (file ? whole.first(map, file) : undefined)
      ?? map.runs.find((run) => run.role === "body" && run.sources.length > 0) ?? map.runs[0];
  },
};

test("ADR 0352 I1: the file that cargo test reads is the table and the answers built here", () => {
  assert.equal(readFileSync(new URL("./layout-map-fixture.json", import.meta.url), "utf8"), sharedFile());
});

test("ADR 0352 I1: a sheet's first line and the run of every caret are those of the whole table", () => {
  for (const file of files) {
    assert.equal(firstRunOf(index, file)?.id, whole.first(table, file)?.id, file);
    for (let byte = 0; byte <= length(file) + 1; byte++) for (const shownPage of [null, 1, 3]) for (const fileEnd of [false, true]) {
      const run = runAtCaret(touchingRuns(table, file, byte, byte), file, byte, { shownPage, fileEnd });
      assert.equal(run?.id, whole.caret(table, file, byte, shownPage, fileEnd)?.id, `${file} ${byte} ${shownPage} ${fileEnd}`);
    }
  }
  // at the end of a file, the run of the character before it
  const end = byteAt(SHARED_TEXTS["a.gm"], SHARED_TEXTS["a.gm"].length);
  assert.equal(runAtCaret(touchingRuns(table, "a.gm", end, end), "a.gm", end, { shownPage: null, fileEnd: true })?.sources[0].end.byte, end);
});

test("ADR 0352 I1: a click takes the sources that the whole table gives, the left edge in and the right edge out", () => {
  for (const [n, { mediaBox }] of table.pages.entries()) {
    const page = n + 1;
    const g = geometryFor({ pdfSha256: table.pdfSha256, page, box: mediaBox, dpi: 72 });
    const runs = pageRuns(table, page);
    for (let x = 1; x < g.width; x += 5) for (let y = 1; y < g.height; y += 5) {
      assert.deepEqual(clickSources(runs, g, { width: g.width }, page, { x, y }), whole.click(table, page, toPdf(g, x, y)!), `${page} ${x} ${y}`);
    }
  }
  const map = buildMap({ "a.gm": "甲" }, [{ runs: [{ file: "a.gm", from: 0, to: 1, rect: rectPt(40, 500, 52, 512) }] }]);
  const g = geometryFor({ pdfSha256: map.pdfSha256, page: 1, box: map.pages[0].mediaBox, dpi: 72 });
  const at = (x: number) => clickSources(pageRuns(map, 1), g, { width: g.width }, 1, { x, y: 90 }).length;
  assert.deepEqual([at(40), at(52)], [1, 0]);
  assert.equal(sp(40), map.runs[0].rect[0]);
});

test("ADR 0352 I1: the place after a switch of the mode is the one that the whole table gives", () => {
  const anchors = table.pages.flatMap((_, n) => {
    const g = geometryFor({ pdfSha256: table.pdfSha256, page: n + 1, box: table.pages[n].mediaBox, dpi: 72 });
    return [{ x: 0, y: 0 }, { x: 60, y: 60 }, { x: 45, y: 330 }, { x: 400, y: 590 }].map((at) => centerSourceRange(pageRuns(table, n + 1), n + 1, g, g.width, at));
  });
  assert.ok(anchors.filter(Boolean).length > 4);
  const zero = { byte: 0, line: 0, column: 0 };
  const other = buildMap(SHARED_TEXTS, [{ runs: [{ file: "a.gm", from: 1, to: 2, role: "ruby", rect: rectPt(1, 1, 2, 2) }, { file: "a.gm", from: 0, to: 6, rect: rectPt(1, 1, 2, 2) }] }]);
  const bare = buildMap({}, [{ runs: [{ role: "generated", rect: rectPt(1, 1, 2, 2) }] }]);
  const empty = buildMap({}, [{ runs: [] }]);
  for (const map of [table, other, bare, empty]) for (const file of [null, ...files]) {
    for (const anchor of [...anchors, null, { file: "missing.gm", start: zero, end: zero }]) {
      const touching = anchor ? touchingRuns(map, anchor.file, anchor.start.byte, anchor.end.byte) : [];
      assert.equal(resolveTargetPlace(indexOf(map), touching, anchor, file)?.id, whole.landing(map, anchor, file)?.id);
    }
  }
  assert.equal(resolveTargetPlace(indexOf(empty), [], null, "a.gm"), null);
  assert.equal(firstRunOf(indexOf(empty), "a.gm"), null);
});

test("ADR 0352 I1: the regions of a sheet name the other sheet of a column that has none of it", () => {
  const text = SHARED_TEXTS["part/b.gm"];
  const built = regionsOf(index, columnFirsts(table, "part/b.gm"), "part/b.gm", text);
  assert.ok("regions" in built, "reason" in built ? built.reason : "");
  assert.deepEqual(built.regions.map((r) => [r.page, r.column, r.range?.start, r.range?.end]), [[3, 1, 0, 6], [3, 2, 6, 7]]);
  const a = regionsOf(index, columnFirsts(table, "a.gm"), "a.gm", SHARED_TEXTS["a.gm"]);
  assert.ok("regions" in a);
  assert.deepEqual(a.regions.map((r) => r.otherFile ?? null), [null, null, null, null, null, "part/b.gm"]);
  assert.ok("reason" in regionsOf(index, columnFirsts(table, "missing.gm"), "missing.gm", ""));
  assert.equal(pagePlace(index.firstRun!, geometryFor({ pdfSha256: table.pdfSha256, page: 1, box: table.pages[0].mediaBox, dpi: 72 }), { width: 420 }).page, 1);
});
