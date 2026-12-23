import assert from "node:assert/strict";
import test from "node:test";
import {
  centerSourceRange,
  composeModeSwitchHtml,
  createModePreviewCache,
  galleyPdfFilename,
  galleyPdfRequest,
  readGalleyStyle,
  resolveTargetPlace,
  type RedlineTicketInput,
} from "./galley-mode.ts";
import { buildMap, indexOf, pageRuns, positionAt, rectPt, touchingRuns } from "./layout-map-fixture.ts";
import { geometryFor } from "./page-geometry.ts";
import { initialState, reduce } from "../store.ts";

test("ADR 0245 I1: initial mode is final and switching preserves manuscript text and open state", () => {
  const doc = {
    path: "/w/book/01.gm",
    kind: "gm",
    text: "吾輩は猫である。",
    saved: "吾輩は猫である。",
    project: "/w/book",
    workspace: "/w",
    grid: { chars: 40, lines: 16, vertical: false },
  };
  let state = initialState();
  assert.equal(state.composeMode, "final");
  state = reduce(state, { type: "open", docs: [doc] });
  const beforeText = state.open[0].text;
  const switched = reduce(state, { type: "composeMode", mode: "galley" });
  assert.equal(switched.composeMode, "galley");
  assert.equal(switched.open[0].text, beforeText);
  const back = reduce(switched, { type: "composeMode", mode: "final" });
  assert.equal(back.composeMode, "final");
  assert.equal(back.open[0].text, beforeText);
});

test("ADR 0245 I1: adr0245_i1_switch ignores stale mode results arriving out of order", () => {
  const cache = createModePreviewCache<string>();
  const sha = "a".repeat(64);

  // 1. User starts in final, switches to galley (gen 1), then rapidly switches back to final (gen 2)
  cache.setMode("galley", 1);
  cache.setMode("final", 2);

  // Final (gen 2) finishes first
  assert.equal(cache.accept({ mode: "final", inputSha256: sha, generation: 2 }), true);
  assert.equal(cache.store({ mode: "final", inputSha256: sha, generation: 2 }, "final-pdf"), true);

  // Galley (gen 1) arrives late — must be rejected from display
  assert.equal(cache.accept({ mode: "galley", inputSha256: sha, generation: 1 }), false);
  assert.equal(cache.store({ mode: "galley", inputSha256: sha, generation: 1 }, "galley-pdf"), false);
  assert.equal(cache.current()?.value, "final-pdf");
  assert.equal(cache.current()?.key.mode, "final");

  // Cached galley result is still available if user later switches to galley with same hash
  assert.equal(cache.getCached("galley", sha), "galley-pdf");
});

test("ADR 0245 I2: adr0245_i2_privacy excludes redline text and author names when showRedlines is off by default", () => {
  const secretTicket: RedlineTicketInput = {
    redline_id: "rl-01900000-0000-7000-8000-000000000001",
    target_file: "01.gm",
    anchor: { state: "confirmed", byte_range: [0, 6], exact: "旧表現" },
    author: { id: "u-1", name: "校閲花子", email: "hanako@example.com" },
    created_at: "2026-12-01T10:00:00+09:00",
    kind: "suggestion",
    intent: "表記統一のため変更",
    status: "open",
    assignee: "u-2",
    suggestion_text: "新表現",
    thread: [{ body: "内部コメント" }],
  };

  // Default (showRedlines omitted / false)
  const reqDefault = galleyPdfRequest({ hasUnsavedOrFiltered: true, snapshotPath: "/tmp/redlines.json", tickets: [secretTicket] });
  assert.equal(reqDefault.snapshot, null);
  assert.equal(reqDefault.args.includes("--galley"), true);
  assert.equal(reqDefault.args.includes("--target"), false);
  assert.equal(reqDefault.args.includes("--show-redlines"), false);
  assert.equal(reqDefault.args.includes("--galley-redlines"), false);
  const serializedArgs = JSON.stringify(reqDefault);
  assert.equal(serializedArgs.includes("校閲花子"), false);
  assert.equal(serializedArgs.includes("表記統一のため変更"), false);
  assert.equal(serializedArgs.includes("hanako@example.com"), false);

  // Explicit showRedlines: true strips email, assignee, and thread history
  const reqWithRedlines = galleyPdfRequest({
    showRedlines: true,
    hasUnsavedOrFiltered: true,
    snapshotPath: "/tmp/redlines.json",
    tickets: [secretTicket],
  });
  assert.equal(reqWithRedlines.args.includes("--show-redlines"), true);
  assert.equal(reqWithRedlines.args.includes("--galley-redlines"), true);
  assert.equal(reqWithRedlines.snapshot?.length, 1);
  const entry = reqWithRedlines.snapshot![0];
  assert.equal(entry.author, "校閲花子");
  assert.match(entry.text, /表記統一のため変更/);
  assert.match(entry.text, /旧表現/);
  assert.match(entry.text, /新表現/);
  assert.equal(JSON.stringify(entry).includes("hanako@example.com"), false);
  assert.equal(JSON.stringify(entry).includes("u-2"), false);
  assert.equal(JSON.stringify(entry).includes("内部コメント"), false);

  assert.equal(galleyPdfFilename("book.pdf"), "book-galley.pdf");
  assert.equal(galleyPdfFilename("book-galley.pdf"), "book-galley.pdf");
});

test("ADR 0245 A1: adr0245_a1_anchor keeps the same body text across galley and final with different page counts", () => {
  const texts = { "01.gm": "第一章の冒頭。二番目の段落。三番目の段落。" };
  // Galley has 3 pages, Final has 2 pages
  const galleyMap = buildMap(texts, [
    { runs: [{ file: "01.gm", from: 0, to: 7, rect: rectPt(50, 500, 300, 520) }] },
    { runs: [{ file: "01.gm", from: 7, to: 14, rect: rectPt(50, 300, 300, 320) }] },
    { runs: [{ file: "01.gm", from: 14, to: 21, rect: rectPt(50, 100, 300, 120) }] },
  ]);
  const finalMap = buildMap(texts, [
    { runs: [{ file: "01.gm", from: 0, to: 10, rect: rectPt(50, 400, 300, 420) }] },
    { runs: [{ file: "01.gm", from: 10, to: 21, rect: rectPt(50, 200, 300, 220) }] },
  ]);

  const geom = geometryFor({ pdfSha256: galleyMap.pdfSha256, page: 2, box: galleyMap.pages[1].mediaBox, dpi: 72 });
  const center = centerSourceRange(pageRuns(galleyMap, 2), 2, geom, 420, { x: 150, y: 285 });
  assert.ok(center);
  assert.equal(center.file, "01.gm");
  assert.equal(center.start.byte, positionAt(texts["01.gm"], 7).byte);

  const landed = resolveTargetPlace(indexOf(finalMap), touchingRuns(finalMap, center.file, center.start.byte, center.end.byte), center, "01.gm");
  assert.ok(landed);
  assert.equal(landed.page, 1);

  // Fallback to document start when anchor file is missing in target map
  const fallback = resolveTargetPlace(indexOf(finalMap), touchingRuns(finalMap, "missing.gm", 0, 3), {
    file: "missing.gm",
    start: { byte: 0, line: 0, column: 0 },
    end: { byte: 3, line: 0, column: 1 },
  }, null);
  assert.equal(fallback?.page, 1);
});

test("ADR 0245 I1: readGalleyStyle merges [galley] on top of defaults and [page] writing-mode", () => {
  const style = readGalleyStyle(`
[page]
writing-mode = "vertical"

[galley]
font-size = "12pt"
line-height = 2.0
characters = 36
`);
  assert.equal(style.vertical, true);
  assert.equal(style.fontSize, 16); // 12pt = 16px
  assert.equal(style.lineHeight, 2.0);
  assert.equal(style.chars, 36);

  const overrideHoriz = readGalleyStyle(`
[page]
writing-mode = "vertical"

[galley]
writing-mode = "horizontal"
`);
  assert.equal(overrideHoriz.vertical, false);
});

test("ADR 0245 I1: composeModeSwitchHtml uses type=button controls", () => {
  const html = composeModeSwitchHtml("galley");
  assert.match(html, /type="button"/);
  assert.match(html, /data-compose-mode="galley"[^>]*aria-pressed="true"/);
  assert.match(html, /data-compose-mode="final"[^>]*aria-pressed="false"/);
});
