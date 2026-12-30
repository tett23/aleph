import assert from "node:assert/strict";
import { test } from "node:test";
import {
  browserLayout, describeState, glyphMarks, glyphProperties, glyphSegments, handlesOf, hitTarget, initialState,
  pairAdjustment, pairsOf, panelLines, pointAt, step, toFont, toScreen, zoomAbout,
  type BrowserAction, type FontBatchView, type Point, type ViewMatrix,
} from "./font-glyph-model.ts";

const quadratic = {kind: "quadratic" as const, contours: [[
  {x: 0, y: 0, on_curve: true}, {x: 100, y: 300, on_curve: false},
  {x: 300, y: 300, on_curve: false}, {x: 400, y: 0, on_curve: true},
]]};
const cubic = {kind: "cubic" as const, contours: [[
  {op: "move" as const, to: [50, -20] as Point},
  {op: "cubic" as const, first: [80, 600] as Point, second: [420, 600] as Point, to: [450, -20] as Point},
  {op: "close" as const},
]]};

const font = (): FontBatchView => ({
  sha256: "a".repeat(64), face: 0, units_per_em: 1000,
  characters: {"32": 0, "65": 1, "66": 2, "67": 3},
  glyphs: [
    {id: 0, name: "space", advance: 250, left_side_bearing: 0, outline: {kind: "empty"}},
    {id: 1, name: "A", advance: 500, left_side_bearing: 0, outline: quadratic},
    {id: 2, name: "B", advance: 520, left_side_bearing: 50, outline: cubic},
    {id: 3, name: "Aacute", advance: 500, left_side_bearing: 0, outline: {kind: "composite", components: [
      {glyph: 1, flags: 0x0002, args: [10, 20], matrix: [1, 0, 0, 1]},
      {glyph: 2, flags: 0x0002, args: [0, 700], matrix: [0.5, 0, 0, 0.5]},
    ]}},
  ],
  pairs: [{left: 1, right: 2, x_advance: -40, lookup: 0, subtable: 1, features: ["kern"]}],
  conditional_pairs: [{kind: "class"}], positioning_unavailable: null,
});

const close = (actual: Point, expected: Point) =>
  assert.ok(Math.abs(actual[0] - expected[0]) < 1e-9 && Math.abs(actual[1] - expected[1]) < 1e-9,
    `${actual} != ${expected}`);

test("ADR 0251 I1: zooming about the selected point keeps its font coordinates and its hit for quadratic and cubic points", () => {
  const view = font();
  for (const glyph of [1, 2]) {
    const marks = glyphMarks(view, view.glyphs[glyph]!);
    marks.forEach(mark => {
      let matrix: ViewMatrix = {scale: 0.4, x: 120, y: 360};
      for (const factor of [1 / 64, 0.5, 2, 8, 64, 1000]) {
        const screen = toScreen(matrix, mark.at);
        matrix = zoomAbout(matrix, mark.at, factor);
        close(toFont(matrix, toScreen(matrix, mark.at)), mark.at);
        close(toScreen(matrix, mark.at), screen);
        const hit = pointAt(matrix, marks, toScreen(matrix, mark.at));
        assert.ok(hit !== null);
        close(marks[hit].at, mark.at);
      }
    });
  }
  // The reducer anchors zoom commands at the selected point as well, with font y upward.
  let state = step(initialState(view, 900, 520), {type: "glyph", index: 2});
  state = step(state, {type: "pointBy", delta: 2});
  const selected = glyphMarks(view, view.glyphs[2]!)[state.point!]!.at;
  for (const action of [{type: "zoom", factor: 3}, {type: "zoom", factor: 0.1}, {type: "fit"}, {type: "zoom", factor: 40}] as BrowserAction[]) {
    const before = toScreen(state.matrix, selected);
    state = step(state, action);
    close(glyphMarks(view, view.glyphs[2]!)[state.point!]!.at, selected);
    if (action.type === "zoom") close(toScreen(state.matrix, selected), before);
  }
  assert.ok(toScreen(state.matrix, [0, 100])[1] < toScreen(state.matrix, [0, 0])[1]);
});

test("ADR 0251 I1: TrueType implied midpoints are hollow marks distinct from stored points", () => {
  const view = font();
  const marks = glyphMarks(view, view.glyphs[1]!);
  assert.deepEqual(marks.map(mark => [mark.at, mark.kind]), [
    [[0, 0], "on"], [[100, 300], "off"], [[200, 300], "implied"], [[300, 300], "off"], [[400, 0], "on"],
  ]);
  assert.deepEqual(glyphSegments(view, view.glyphs[1]!).segments.map(segment => segment.kind),
    ["quadratic", "quadratic", "line"]);
});

test("ADR 0251 I1: one cubic segment has two handles and a quadratic segment has one control point", () => {
  const view = font();
  const cubicSegments = glyphSegments(view, view.glyphs[2]!).segments;
  assert.deepEqual(cubicSegments[0], {kind: "cubic", points: [[50, -20], [80, 600], [420, 600], [450, -20]]});
  assert.deepEqual(handlesOf(cubicSegments), [[[50, -20], [80, 600]], [[420, 600], [450, -20]]]);
  const quadSegments = glyphSegments(view, view.glyphs[1]!).segments;
  assert.deepEqual(quadSegments[0], {kind: "quadratic", points: [[0, 0], [100, 300], [200, 300]]});
  assert.deepEqual(handlesOf([quadSegments[0]!]), [[[0, 0], [100, 300]], [[100, 300], [200, 300]]]);
});

test("ADR 0251 I1: an empty glyph has no points and shows only its advance and the font format", () => {
  const view = font();
  const state = initialState(view, 900, 520);
  const empty = step(state, {type: "glyph", index: 0});
  assert.deepEqual(glyphMarks(view, view.glyphs[0]!), []);
  assert.deepEqual(glyphSegments(view, view.glyphs[0]!).segments, []);
  const properties = glyphProperties(view, view.glyphs[0]!);
  assert.equal(properties.advance, 250);
  assert.equal(properties.rightSideBearing, null);
  assert.equal(properties.format, "TrueType（二次）");
  assert.equal(empty.point, null);
  assert.match(describeState(empty), /輪郭なし/);
  assert.match(describeState(empty), /送り幅 250/);
});

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

test("ADR 0251 I2: every browsing action and a cancel leave the font view unmodified and publish nothing", () => {
  const view = deepFreeze(font());
  const snapshot = JSON.stringify(view);
  const layout = browserLayout(900, 520);
  const actions: BrowserAction[] = [
    {type: "glyphBy", delta: 1}, {type: "glyphBy", delta: 1}, {type: "pointBy", delta: 1},
    {type: "zoom", factor: 2}, {type: "pan", dx: 30, dy: -12}, {type: "fit"},
    {type: "pointAt", at: [layout.outline.x + 40, layout.outline.y + 40]},
    {type: "pairBy", delta: 1}, {type: "menu", menu: "view"}, {type: "menu", menu: null},
    {type: "tool", tool: "pan"}, {type: "scroll", rows: 3}, {type: "character", text: "C"},
    {type: "resize", width: 640, height: 400}, {type: "glyph", index: 3}, {type: "cancel"},
  ];
  let state = initialState(view, 900, 520);
  for (const action of actions) {
    const next = step(state, action);
    assert.equal(next.view, view);
    assert.equal(next.published, null);
    state = next;
  }
  assert.equal(state.closed, true);
  assert.equal(JSON.stringify(view), snapshot);
});

// ADR 0251: composite glyphs show component names, references and transforms.
test("composite glyphs expand their components and list names, references and transforms", () => {
  const view = font();
  const glyph = view.glyphs[3]!;
  const {segments} = glyphSegments(view, glyph);
  assert.deepEqual(segments[0], {kind: "quadratic", points: [[10, 20], [110, 320], [210, 320]]});
  assert.deepEqual(segments.find(segment => segment.kind === "cubic"),
    {kind: "cubic", points: [[25, 690], [40, 1000], [210, 1000], [225, 690]]});
  assert.deepEqual(glyphProperties(view, glyph).components, [
    "A（グリフ 1） · 移動 (10, 20) · 行列 [1, 0, 0, 1]",
    "B（グリフ 2） · 移動 (0, 700) · 行列 [0.5, 0, 0, 0.5]",
  ]);
});

test("ADR 0364 I4: a composite glyph has the points of its placed components", () => {
  const view = font();
  assert.deepEqual(glyphMarks(view, view.glyphs[3]!).map(mark => [mark.at, mark.kind]), [
    [[10, 20], "on"], [[110, 320], "off"], [[210, 320], "implied"], [[310, 320], "off"], [[410, 20], "on"],
    [[25, 690], "on"], [[40, 1000], "off"], [[210, 1000], "off"], [[225, 690], "on"],
  ]);
});

// ADR 0251: properties and the before and after of the target pair.
test("properties give code points, side bearings and the target pair before and after adjustment", () => {
  const view = font();
  const a = glyphProperties(view, view.glyphs[1]!);
  assert.deepEqual([a.codes, a.id, a.name, a.unitsPerEm, a.baseline, a.advance, a.leftSideBearing, a.rightSideBearing],
    [["U+0041"], 1, "A", 1000, 0, 500, 0, 100]);
  // The bounds of a cubic glyph come from the curve, not from its control points.
  const b = glyphProperties(view, view.glyphs[2]!);
  assert.equal(b.rightSideBearing, 70);
  assert.deepEqual(b.bounds, {xMin: 50, xMax: 450, yMin: -20, yMax: 445});
  assert.deepEqual(pairsOf(view, 1), [view.pairs[0]]);
  assert.deepEqual(pairAdjustment(view, view.pairs[0]!), {before: 500, after: 460, delta: -40});
  let state = step(initialState(view, 900, 520), {type: "pairBy", delta: 1});
  assert.equal(state.pair, 0);
  assert.match(describeState(state), /A → B · 調整前 500 · 調整後 460/);
  state = step(state, {type: "glyph", index: 0});
  assert.equal(state.pair, null);
});

test("the right side bearing is a whole unit and a selected point has two decimals where the outline has fractions", () => {
  const view = font(), glyph = view.glyphs[1]!;
  assert.equal(glyph.outline.kind, "quadratic");
  const moved = structuredClone(view), outline = moved.glyphs[1]!.outline;
  if (outline.kind !== "quadratic") return;
  for (const contour of outline.contours) for (const point of contour) point.x -= 0.179733;
  assert.equal(glyphProperties(moved, moved.glyphs[1]!).rightSideBearing, 100);
  const state = step(initialState(moved, 900, 520), {type: "pointBy", delta: 1});
  const line = panelLines(state).find(({text}) => text.startsWith("選択点"))?.text ?? "";
  assert.match(line, /-?\d+\.\d{2}[,)]/);
  assert.doesNotMatch(line, /\.\d{3}/);
});

// ADR 0251: the off-screen input selects the glyph of the typed (or IME-confirmed) character.
test("a typed character selects its glyph and an unmapped one leaves the selection with a notice", () => {
  const view = font();
  let state = step(initialState(view, 900, 520), {type: "character", text: "xB"});
  assert.equal(state.glyph, 2);
  state = step(state, {type: "character", text: "字"});
  assert.equal(state.glyph, 2);
  assert.match(state.notice ?? "", /U\+5B57/);
});

// ADR 0251: menus, toolbar, list and pairs are canvas regions hit through one layout.
test("canvas hits reach the menus, toolbar, glyph list, outline and pairs", () => {
  const view = font();
  let state = initialState(view, 900, 520);
  const layout = browserLayout(900, 520);
  const menu = layout.menus[0]!;
  assert.deepEqual(hitTarget(state, layout, [menu.x + 2, menu.y + 2]), {kind: "menu", menu: "view"});
  state = step(state, {type: "menu", menu: "view"});
  const item = layout.menuItems(state.menu!)[0]!;
  assert.deepEqual(hitTarget(state, layout, [item.rect.x + 2, item.rect.y + 2]), {kind: "action", action: item.action});
  state = step(state, {type: "menu", menu: null});
  const tool = layout.tools[0]!;
  assert.deepEqual(hitTarget(state, layout, [tool.rect.x + 2, tool.rect.y + 2]), {kind: "action", action: tool.action});
  assert.deepEqual(hitTarget(state, layout, [layout.list.x + 4, layout.list.y + 4 + 22 * 2]), {kind: "action", action: {type: "glyph", index: 2}});
  assert.equal(hitTarget(state, layout, [layout.outline.x + 10, layout.outline.y + 10])?.kind, "outline");
  const pairLine = layout.panelLines(state).findIndex(line => line.pair !== undefined);
  assert.deepEqual(hitTarget(state, layout, [layout.panel.x + 4, layout.panel.y + 8 + pairLine * 20 + 2]),
    {kind: "action", action: {type: "pair", index: 0}});
});

test("ADR 0296 I3: glyphProperties includes vertical metrics when present", () => {
  const view: FontBatchView = {
    ...font(),
    axes: [{tag: "wght", min: 100, default: 400, max: 900}],
    names: [{id: 1, platform: 3, encoding: 1, language: 1033, text: "Sample"}],
    pairs: [{left: 1, right: 2, x_advance: -40, y_advance: 15, lookup: 0, subtable: 1, features: ["vkrn"]}],
  };
  view.glyphs[1] = {...view.glyphs[1]!, vertical: [1000, 120]};
  view.glyphs[2] = {...view.glyphs[2]!, vertical: null};

  const withVertical = glyphProperties(view, view.glyphs[1]!);
  assert.equal(withVertical.verticalAdvance, 1000);
  assert.equal(withVertical.topSideBearing, 120);

  const stateWithVertical = step(initialState(view, 900, 520), {type: "glyph", index: 1});
  const lines = browserLayout(900, 520).panelLines(stateWithVertical).map(line => line.text);
  assert.ok(lines.includes("垂直送り 1000"));
  assert.ok(lines.includes("上側サイドベアリング 120"));

  const withNull = glyphProperties(view, view.glyphs[2]!);
  assert.equal("verticalAdvance" in withNull, false);
  assert.equal("topSideBearing" in withNull, false);

  const withoutVertical = glyphProperties(view, view.glyphs[0]!);
  assert.equal("verticalAdvance" in withoutVertical, false);
  assert.equal("topSideBearing" in withoutVertical, false);
});
