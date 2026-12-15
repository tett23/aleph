import assert from "node:assert/strict";
import test from "node:test";
import { buildMap, positionAt, rectPt, sp } from "./layout-map-fixture.ts";
import { mapFileOf, mapForPdf, parseLayoutMap, sha256Hex } from "./layout-map.ts";
import { geometryFor, toImage, toPdf } from "./page-geometry.ts";
import { byteAt, clickSources, createJumpLink, firstRunOf, offsetOf, pagePlace, runAtCaret, type Target } from "./page-jump.ts";

const sha = "b".repeat(64);

test("ADR 0238 I4: only the table of the PDF shown is read, and a table of another version is not", async () => {
  const map = buildMap({ "a.gm": "甲" }, [{ runs: [{ file: "a.gm", from: 0, to: 1, rect: rectPt(10, 500, 20, 510) }] }], sha);
  const parsed = parseLayoutMap(JSON.stringify(map));
  assert.deepEqual(parsed, map);
  assert.equal(mapForPdf(parsed, sha), parsed);
  assert.equal(mapForPdf(parsed, "c".repeat(64)), null);
  assert.equal(mapForPdf(null, sha), null);
  assert.equal(parseLayoutMap(JSON.stringify({ ...map, version: 2 })), null);
  assert.equal(parseLayoutMap(JSON.stringify({ ...map, pages: [{ ...map.pages[0], starts: [] }] })), null);
  assert.equal(parseLayoutMap("{"), null);
  assert.equal(await sha256Hex(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(mapFileOf("/w/book", "/w/book/a/chapter.gm"), "a/chapter.gm");
  assert.equal(mapFileOf("/w/book", "/w/other/a.gm"), null);
});

test("ADR 0238 I1: a chapter that starts in the middle of a page is shown from its first line, among chapters of the same name", () => {
  const texts = { "a/chapter.gm": "一\n", "b/chapter.gm": "#命令\n二の章", "c.gm": "三" };
  const map = buildMap(texts, [
    { runs: [{ file: "a/chapter.gm", from: 0, to: 1, rect: rectPt(40, 540, 52, 552) }] },
    { runs: [
      { file: "a/chapter.gm", from: 0, to: 1, role: "copy", rect: rectPt(40, 570, 52, 582) },
      { rect: rectPt(200, 20, 220, 30), role: "generated" },
      { file: "b/chapter.gm", from: 4, to: 5, rect: rectPt(40, 300, 52, 312) },
    ] },
    { runs: [{ file: "c.gm", from: 0, to: 1, rect: rectPt(40, 540, 52, 552) }] },
  ]);
  const first = firstRunOf(map, "b/chapter.gm")!;
  assert.equal(first.page, 2);
  assert.deepEqual(first.sources[0].start, positionAt(texts["b/chapter.gm"], 4));
  assert.equal(firstRunOf(map, "a/chapter.gm")!.page, 1);
  assert.equal(firstRunOf(map, "missing.gm"), null);
  // a page of 420 × 595 pt drawn at 144 dpi, shown at half its pixels
  const g = geometryFor({ pdfSha256: sha, page: 2, box: map.pages[1].mediaBox, dpi: 144 });
  assert.deepEqual([g.width, g.height], [840, 1190]);
  const place = pagePlace(first, g, { width: 420 });
  assert.deepEqual(place, { page: 2, left: 40, top: 595 - 312, right: 52, bottom: 595 - 300 });
});

test("ADR 0238 I5, A3: a round trip on a rotated vertical page moves each side once and shows the same place again", () => {
  const a = "甲乙丙丁\n戊己";
  const b = "庚";
  const texts = { "a.gm": a, "b.gm": b };
  const map = buildMap(texts, [{
    vertical: true,
    runs: [
      { file: "a.gm", from: 0, to: 1, rect: rectPt(380, 560, 392, 572) },
      // a ligature of two characters
      { file: "a.gm", from: 1, to: 3, rect: rectPt(380, 540, 392, 558) },
      { file: "a.gm", from: 3, to: 4, rect: rectPt(380, 528, 392, 540) },
      // the running head repeats the first character
      { file: "a.gm", from: 0, to: 1, role: "copy", rect: rectPt(200, 580, 212, 592) },
      { file: "a.gm", from: 5, to: 6, role: "ruby", rect: rectPt(392, 528, 398, 540) },
      { rect: rectPt(200, 10, 220, 22), role: "generated" },
      // one cluster from two manuscripts
      { file: "a.gm", from: 6, to: 7, more: [{ file: "b.gm", from: 0, to: 1 }], rect: rectPt(366, 560, 378, 572) },
    ],
  }], sha);
  // the PDF's page turned 90 degrees, drawn at 144 dpi and shown at a quarter of its pixels
  const g = geometryFor({ pdfSha256: sha, page: 1, box: map.pages[0].mediaBox, dpi: 144, rotate: 90 });
  assert.deepEqual([g.width, g.height], [1190, 840]);
  const css = { width: g.width / 4 };
  // the corners of the page: the lower left goes to the image's upper left
  assert.deepEqual(toImage(g, [0, 0, 0, 0]), { left: 0, top: 0, right: 0, bottom: 0 });
  assert.deepEqual(toPdf(g, 0, 0), [0, 0]);
  assert.equal(toPdf(g, g.width + 1, 0), null);

  const link = createJumpLink("tab");
  const generation = 7;
  const editorMoves: Target[] = [];
  const previewMoves: Target[] = [];
  const centre = (r: { left: number; top: number; right: number; bottom: number }) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });

  // a click on the ligature selects both of its characters, once
  const ligature = pagePlace(map.runs[1], g, css);
  const [chosen, ...others] = clickSources(map, g, css, 1, centre(ligature));
  assert.equal(others.length, 0);
  const selected: Target = { kind: "source", file: chosen.file, from: offsetOf(a, chosen.start)!, to: offsetOf(a, chosen.end)! };
  assert.deepEqual(selected, { kind: "source", file: "a.gm", from: 1, to: 3 });
  const fromPage = link.issue("preview", generation, { kind: "page", page: 1, x: centre(ligature).x, y: centre(ligature).y })!;
  assert.equal(link.apply(fromPage, generation, selected, () => editorMoves.push(selected)), true);
  // the editor's selection that the jump made is not sent back
  assert.equal(link.issue("editor", generation, selected), null);
  assert.equal(previewMoves.length, 0);

  // back to the page from the caret: the same run, and the place clicked is inside it
  const run = runAtCaret(map, "a.gm", byteAt(a, selected.from), { shownPage: 1, fileEnd: false })!;
  assert.equal(run.id, 1);
  const again = pagePlace(run, g, css);
  assert.ok(again.left <= centre(ligature).x && centre(ligature).x <= again.right);
  assert.ok(again.top <= centre(ligature).y && centre(ligature).y <= again.bottom);
  const toPage: Target = { kind: "page", page: again.page, x: again.left, y: again.top };
  const fromEditor = link.issue("editor", generation, { kind: "source", file: "a.gm", from: 2, to: 2 })!;
  assert.equal(link.apply(fromEditor, generation, toPage, () => previewMoves.push(toPage)), true);
  assert.equal(link.issue("preview", generation, toPage), null);
  assert.equal(editorMoves.length, 1);
  assert.equal(previewMoves.length, 1);

  // the body wins over the running head and the ruby, and the last character takes the end of its file
  assert.equal(runAtCaret(map, "a.gm", 0, { shownPage: 1, fileEnd: false })!.role, "body");
  assert.equal(runAtCaret(map, "a.gm", byteAt(a, 5), { shownPage: 1, fileEnd: false })!.role, "ruby");
  assert.equal(runAtCaret(map, "b.gm", byteAt(b, 1), { shownPage: 1, fileEnd: false }), null);
  assert.equal(runAtCaret(map, "b.gm", byteAt(b, 1), { shownPage: 1, fileEnd: true })!.id, 6);

  // the margin, the page number and a page without a table do not move
  assert.deepEqual(clickSources(map, g, css, 1, { x: 1, y: 1 }), []);
  assert.deepEqual(clickSources(map, g, css, 1, centre(pagePlace(map.runs[5], g, css))), []);
  assert.deepEqual(clickSources(map, g, css, 2, centre(ligature)), []);
  // a cluster of two manuscripts offers both
  assert.deepEqual(clickSources(map, g, css, 1, centre(pagePlace(map.runs[6], g, css))).map((s) => s.file), ["a.gm", "b.gm"]);

  // a late answer for an earlier click and one for an old layout do not move
  const first = link.issue("preview", generation, { kind: "page", page: 1, x: 1, y: 2 })!;
  const second = link.issue("preview", generation, { kind: "page", page: 1, x: 3, y: 4 })!;
  assert.ok(second.sequence > first.sequence);
  assert.equal(link.apply(second, generation, selected, () => editorMoves.push(selected)), true);
  assert.equal(link.apply(first, generation, selected, () => editorMoves.push(selected)), false);
  const stale = link.issue("preview", generation, { kind: "page", page: 1, x: 5, y: 6 })!;
  assert.equal(link.apply(stale, generation + 1, selected, () => editorMoves.push(selected)), false);
  assert.equal(editorMoves.length, 2);
  // a user's own move after an echo is sent again
  assert.ok(link.issue("editor", generation, { kind: "source", file: "a.gm", from: 0, to: 0 }));
});

// ADR 0238
test("UTF-8 bytes and UTF-16 offsets agree only where the table's line and column agree", () => {
  const text = "a\r\n😀b";
  assert.equal(byteAt(text, 3), 3);
  assert.equal(byteAt(text, 5), 7);
  assert.equal(offsetOf(text, positionAt(text, 5)), 5);
  assert.equal(offsetOf(text, { ...positionAt(text, 5), column: 1 }), null);
  assert.equal(offsetOf(text, { byte: 5, line: 1, column: 1 }), null);
  assert.equal(offsetOf(text, { byte: 99, line: 1, column: 3 }), null);
  assert.equal(sp(1), 65536);
});
