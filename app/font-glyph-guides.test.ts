import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  characterFace, emBox, guidesOf, marginLabels, placeLabels, type Baseline, type FontMetrics, type Guide, type MarginLabel,
} from "./font-glyph-guides.ts";
import {
  browserLayout, glyphMarks, glyphSegments, handlesOf, initialState, layerShown, panelLines, shownGuides, step, switchedOn, toScreen,
  type BrowserAction, type BrowserState, type FontBatchView, type Glyph, type Layer, type Outline, type PathCommand, type Point,
} from "./font-glyph-model.ts";

const box = (xMin: number, yMin: number, xMax: number, yMax: number): Outline => ({kind: "cubic", contours: [[
  {op: "move", to: [xMin, yMin]}, {op: "line", to: [xMax, yMin]}, {op: "line", to: [xMax, yMax]}, {op: "line", to: [xMin, yMax]}, {op: "close"},
] as PathCommand[]]});
const glyph = (id: number, advance: number, outline: Outline, more: Partial<Glyph> = {}): Glyph =>
  ({id, name: null, advance, left_side_bearing: 0, outline, ...more});
const base = (axis: Baseline["axis"], script: string, tag: string, value: number): Baseline => ({axis, script, tag, value});
const metrics = (more: Partial<FontMetrics> = {}): FontMetrics => ({
  x_height: 538, cap_height: 743, typo: [880, -120, 0], hhea: [880, -120, 0], win: null, vhea: null, baselines: [], cjk: true, ...more,
});
const HAN = 0x56fd, SMALL_X = 120, CAPITAL_H = 72;
const font = (more: Partial<FontMetrics> | null = {}, glyphs: Glyph[] = []): FontBatchView => ({
  sha256: "a".repeat(64), face: 0, units_per_em: 1000,
  characters: {[SMALL_X]: 1, [CAPITAL_H]: 2, [HAN]: 3, [0x30fc]: 4, [0x3001]: 5, "65": 6},
  glyphs: [
    glyph(0, 250, {kind: "empty"}), glyph(1, 500, box(10, 0, 490, 511)), glyph(2, 700, box(10, 0, 690, 733)),
    glyph(3, 1000, box(60, -70, 940, 830), {vertical: [1000, 50]}),
    glyph(4, 1000, box(60, 300, 940, 400)), glyph(5, 1000, box(60, -70, 300, 100)), glyph(6, 600, box(10, 0, 590, 700)),
    ...glyphs,
  ],
  pairs: [], conditional_pairs: [], positioning_unavailable: null, ...(more ? {metrics: metrics(more)} : {}),
});
const guides = (view: FontBatchView, id = 3) => guidesOf(view, view.glyphs.find(item => item.id === id)!);
const named = (list: Guide[], name: string) => list.find(guide => guide.name === name);
const frame = (guide: Guide | undefined) => guide?.shape === "box" ? [guide.xMin, guide.yMin, guide.xMax, guide.yMax] : guide;
const at = (view: FontBatchView, id: number): BrowserState =>
  step(initialState(view, 1000, 560), {type: "glyph", index: view.glyphs.findIndex(item => item.id === id)});
const groups = (state: BrowserState) => [...new Set(shownGuides(state).map(guide => guide.group))];
const texts = (state: BrowserState) => panelLines(state).map(line => line.text);

test("ADR 0364 I1: a missing x-height or cap height is the top of the x or H outline, marked as estimated", () => {
  const view = font({x_height: null, cap_height: null});
  const x = named(guides(view), "x ハイト")!, cap = named(guides(view), "キャップ")!;
  assert.deepEqual([x.shape === "line" && x.y, x.estimated, x.source], [511, true, "x の輪郭の上端"]);
  assert.deepEqual([cap.shape === "line" && cap.y, cap.estimated], [733, true]);
  assert.ok(texts(at(view, 6)).includes("x ハイト 511（推定）"));
  assert.ok(texts(at(font(), 6)).includes("x ハイト 538"));
});

test("ADR 0364 I1: without an x the missing x-height is not drawn", () => {
  const view = font({x_height: null});
  delete view.characters[SMALL_X];
  assert.equal(named(guides(view), "x ハイト"), undefined);
  assert.equal(named(guides(view), "キャップ")!.estimated, false);
});

test("ADR 0364 I2: stored heights and sTypo are used as they are, and hhea stands in for a missing sTypo", () => {
  const list = guides(font());
  assert.deepEqual(["x ハイト", "キャップ", "アセンダー", "ディセンダー"].map(name => {
    const guide = named(list, name)!;
    return [guide.shape === "line" && guide.y, guide.source, guide.estimated];
  }), [[538, "OS/2", false], [743, "OS/2", false], [880, "OS/2 sTypo", false], [-120, "OS/2 sTypo", false]]);
  const hhea = named(guides(font({typo: null, hhea: [900, -200, 0]})), "アセンダー")!;
  assert.deepEqual([hhea.shape === "line" && hhea.y, hhea.source, hhea.estimated], [900, "hhea", false]);
});

test("ADR 0364 I2: a BASE with only ideo puts the top of the em-box one em above it", () => {
  const body = named(guides(font({baselines: [base("horizontal", "hani", "ideo", -110)]})), "仮想ボディ")!;
  assert.deepEqual([frame(body), body.source, body.estimated], [[0, -110, 1000, 890], "BASE", false]);
});

test("ADR 0364 I1, I2: a CJK font uses sTypo for the em-box only when it spans one em, else Golem's estimate", () => {
  assert.deepEqual(emBox(metrics(), 1000), {bottom: -120, top: 880, right: 1000, source: "OS/2", estimated: false});
  for (const other of [metrics({typo: [1069, -271, 0]}), metrics({typo: null}), metrics({cjk: false})]) {
    const body = emBox(other, 1000);
    assert.deepEqual([body.bottom, body.top, body.estimated], [-120, 880, true]);
  }
  const estimated = texts(at(font({cjk: false}), 3));
  assert.ok(estimated.includes("仮想ボディ -120 から 880（推定）"), estimated.join("\n"));
});

test("ADR 0364 I2: the vertical idtp of BASE is the width of the em-box, whatever gives its height", () => {
  const width = [base("vertical", "hani", "ideo", 0), base("vertical", "hani", "idtp", 900)];
  assert.equal(emBox(metrics({baselines: width}), 1000).right, 900);
  assert.equal(emBox(metrics({baselines: [...width, base("horizontal", "hani", "ideo", -120)]}), 1000).right, 900);
});

test("ADR 0364 I1, I2: icfb alone gives the four edges with sTypo, and no face with an estimated em-box", () => {
  const only = {baselines: [base("horizontal", "hani", "icfb", -76)]};
  assert.deepEqual(frame(named(guides(font(only)), "平均字面")), [44, -76, 956, 836]);
  assert.equal(characterFace(metrics({...only, cjk: false}), 1000), null);
  assert.equal(named(guides(font({...only, cjk: false})), "平均字面"), undefined);
  assert.equal(named(guides(font()), "平均字面"), undefined);
});

test("ADR 0364 I2: each stated edge of the character face replaces the derived one", () => {
  const face = characterFace(metrics({baselines: [
    base("horizontal", "hani", "ideo", -120), base("horizontal", "hani", "icfb", -76), base("horizontal", "hani", "icft", 830),
    base("vertical", "hani", "icfb", 30), base("vertical", "hani", "icft", 960),
  ]}), 1000)!;
  assert.deepEqual([face.left, face.bottom, face.right, face.top], [30, -76, 960, 830]);
});

test("ADR 0364 I2: BASE values come from one script of an axis and are never mixed", () => {
  const body = (baselines: Baseline[]) => emBox(metrics({baselines}), 1000);
  const mixed = body([base("horizontal", "hani", "ideo", -120), base("horizontal", "latn", "idtp", 700)]);
  assert.deepEqual([mixed.bottom, mixed.top], [-120, 880]);
  // hani, kana, DFLT, then the order of the table among those that state ideo or icfb.
  const each = (scripts: string[]) => scripts.map((script, index) => base("horizontal", script, "ideo", -100 - index));
  assert.equal(body(each(["latn", "DFLT", "kana", "hani"])).bottom, -103);
  assert.equal(body(each(["latn", "DFLT", "kana"])).bottom, -102);
  assert.equal(body(each(["latn", "DFLT"])).bottom, -101);
  assert.equal(body([base("horizontal", "hani", "romn", 0), ...each(["latn", "cyrl"])]).bottom, -100);
});

test("ADR 0364 I2: a half-width glyph has only the top and bottom lines of the character face", () => {
  const view = font({baselines: [base("horizontal", "hani", "icfb", -76)]});
  assert.deepEqual(guides(view, 1).filter(guide => guide.group === "face").map(guide => [guide.name, guide.shape === "line" && guide.y]),
    [["平均字面上端", 836], ["平均字面下端", -76]]);
});

test("ADR 0364 I2: the vertical advance starts at VORG, or above the outline by the top side bearing", () => {
  const drawn = (more: Partial<Glyph>, outline = box(0, -70, 900, 830)) => {
    const guide = named(guides(font({}, [glyph(9, 1000, outline, more)]), 9), "縦組み");
    return guide?.shape === "vertical" ? [guide.x, guide.yMax, guide.yMin, guide.estimated] : guide;
  };
  assert.deepEqual(drawn({vertical: [1000, 60], vertical_origin: 880}), [500, 880, -120, false]);
  assert.deepEqual(drawn({vertical: [1000, 60], vertical_origin: null}), [500, 890, -110, false]);
  assert.deepEqual(drawn({vertical: [1000, 60], vertical_origin: 880}, {kind: "empty"}), [500, 880, -120, false]);
  assert.equal(drawn({vertical: [1000, 60], vertical_origin: null}, {kind: "empty"}), undefined);
  assert.equal(drawn({vertical: null}), undefined);
  const blank = guides(font({}, [glyph(9, 1000, {kind: "empty"}, {vertical: [1000, 60]})]), 9).map(guide => guide.group);
  assert.deepEqual([...new Set(blank)], ["heights", "ascent", "body"]);
});

test("ADR 0364 I3: a contour of control points only has handles that end at the implied midpoints", () => {
  const outline: Outline = {kind: "quadratic", contours: [[
    {x: 0, y: 0, on_curve: false}, {x: 100, y: 0, on_curve: false}, {x: 100, y: 100, on_curve: false}, {x: 0, y: 100, on_curve: false},
  ]]};
  const view = font({}, [glyph(9, 100, outline)]);
  assert.deepEqual(handlesOf(glyphSegments(view, view.glyphs.at(-1)!).segments), [
    [[0, 50], [0, 0]], [[0, 0], [50, 0]], [[50, 0], [100, 0]], [[100, 0], [100, 50]],
    [[100, 50], [100, 100]], [[100, 100], [50, 100]], [[50, 100], [0, 100]], [[0, 100], [0, 50]],
  ]);
});

test("ADR 0364 I3: a cubic segment has the handles of its two ends", () => {
  assert.deepEqual(handlesOf([{kind: "cubic", points: [[0, 0], [1, 2], [3, 4], [5, 6]]}, {kind: "line", points: [[5, 6], [0, 0]]}]),
    [[[0, 0], [1, 2]], [[3, 4], [5, 6]]]);
});

test("ADR 0364 I4: the points and handles of a two-level composite move as its outline does", () => {
  const leaf: Outline = {kind: "quadratic", contours: [[
    {x: 0, y: 0, on_curve: true}, {x: 50, y: 200, on_curve: false}, {x: 150, y: 200, on_curve: false}, {x: 200, y: 0, on_curve: true},
  ]]};
  const view = font({}, [
    glyph(9, 200, leaf),
    glyph(10, 200, {kind: "composite", components: [{glyph: 9, flags: 2, args: [10, 20], matrix: [0.5, 0, 0, 0.5]}]}),
    glyph(11, 200, {kind: "composite", components: [
      {glyph: 10, flags: 2, args: [100, 0], matrix: [2, 0, 0, 1]}, {glyph: 9, flags: 2, args: [0, 300], matrix: [0, 1, -1, 0]},
    ]}),
  ]);
  const of = (id: number) => view.glyphs.find(item => item.id === id)!;
  const first = ([x, y]: Point): Point => [2 * (0.5 * x + 10) + 100, 0.5 * y + 20], second = ([x, y]: Point): Point => [0 - y, x + 300];
  assert.deepEqual(glyphMarks(view, of(11)),
    [first, second].flatMap(map => glyphMarks(view, of(9)).map(mark => ({...mark, at: map(mark.at)}))));
  const lines = (id: number) => handlesOf(glyphSegments(view, of(id)).segments);
  assert.deepEqual(lines(11), [first, second].flatMap(map => lines(9).map(ends => ends.map(map))));
  // A placed point can be selected as a simple glyph's point can.
  const state = at(view, 11);
  assert.equal(step(state, {type: "pointAt", at: toScreen(state.matrix, first([50, 200]))}).point, 1);
});

test("ADR 0364 I5: what a glyph shows at first follows its characters and its width", () => {
  const view = font({baselines: [base("horizontal", "hani", "icfb", -76)]}, [glyph(9, 1000, box(0, 0, 900, 700)), glyph(10, 400, box(0, 0, 300, 700))]);
  view.characters[0x2e] = 10;
  for (const id of [3, 4, 5, 9]) assert.deepEqual(groups(at(view, id)), ["body", "face"], `glyph ${id}`);
  for (const id of [1, 6, 10]) assert.deepEqual(groups(at(view, id)), ["heights", "ascent", "body"], `glyph ${id}`);
  assert.ok(layerShown(at(view, 3), "points") && layerShown(at(view, 3), "handles"));
  // The full width counts in a CJK font only.
  assert.equal(layerShown(at(font({cjk: false}, [glyph(9, 1000, box(0, 0, 900, 700))]), 9), "heights"), true);
});

test("ADR 0364 I5: a switch keeps the glyph, the point and the matrix, and outlives the glyph", () => {
  const view = font();
  let state = step(step(at(view, 3), {type: "pointBy", delta: 1}), {type: "zoom", factor: 3});
  for (const layer of ["heights", "ascent", "body", "face", "vertical", "points", "handles"] as Layer[]) {
    const action: BrowserAction = {type: "show", layer};
    const next = step(state, action);
    assert.deepEqual([next.glyph, next.point, next.matrix], [state.glyph, state.point, state.matrix]);
    assert.equal(switchedOn(next, action), !switchedOn(state, action));
    assert.deepEqual(next.layers, {...state.layers, [layer]: !layerShown(state, layer)});
    state = next;
  }
  const heights = step(at(view, 3), {type: "show", layer: "heights"});
  assert.deepEqual(groups(heights), ["heights", "body"]);
  assert.equal(layerShown(step(heights, {type: "glyph", index: 6}), "heights"), true);
  const hidden = step(at(view, 6), {type: "show", layer: "heights"});
  assert.equal(layerShown(step(hidden, {type: "glyph", index: 1}), "heights"), false);
});

test("ADR 0364 I5: the values list the shown guides, and their sources when unfolded", () => {
  const view = font({hhea: [950, -250, 0], win: [1000, 300]});
  const folded = at(view, 6);
  assert.ok(texts(folded).includes("▸ 出どころ") && !texts(folded).some(text => /sTypo|hhea|usWin/.test(text)));
  const open = step(folded, {type: "details"});
  for (const text of ["  OS/2 sTypo", "hhea の上下 950、-250", "usWin の上下 1000、-300", "▾ 出どころ"]) assert.ok(texts(open).includes(text), text);
  assert.equal(switchedOn(open, {type: "details"}), true);
  assert.ok(!texts(at(view, 3)).some(text => text.startsWith("x ハイト")));
  // An unfolded state goes on into the next dialog.
  assert.equal(initialState(view, 1000, 560, open).details, true);
});

test("ADR 0364 I6: two frames at one height have their names one above the other", () => {
  const label = (name: string, height: number, estimated = false): MarginLabel => ({name, estimated, group: "body", at: height});
  const [a, b] = placeLabels([label("仮想ボディ", 50), label("平均字面", 50)], 0, 200) as [MarginLabel & {y: number; h: number}, MarginLabel & {y: number; h: number}];
  assert.deepEqual([a.name, b.name], ["仮想ボディ", "平均字面"]);
  assert.ok(a.y + a.h / 2 <= b.y - b.h / 2);
  const [top] = placeLabels([label("仮想ボディ", 0, true)], 0, 200);
  assert.deepEqual([top!.y - top!.h / 2, top!.h], [0, 26]);
});

test("ADR 0364 I6: names stay apart, in the order of their lines and inside the margin, and the lowest go first", () => {
  for (let count = 0; count < 12; count++) for (const estimated of [false, true]) for (const spread of [0, 3, 40]) {
    const labels = Array.from({length: count}, (_, index): MarginLabel =>
      ({name: String(index), estimated: estimated && index % 2 === 0, group: "heights", at: 100 - index * spread}));
    const seen = labels.filter(item => item.at >= 10 && item.at <= 100).sort((a, b) => a.at - b.at);
    const placed = placeLabels(labels, 10, 100);
    assert.deepEqual(placed.map(item => item.name), seen.slice(0, placed.length).map(item => item.name));
    placed.forEach((item, index) => {
      assert.ok(item.y - item.h / 2 >= (index ? placed[index - 1]!.y + placed[index - 1]!.h / 2 : 10) - 1e-9);
      assert.ok(item.y + item.h / 2 <= 100 + 1e-9);
    });
    const next = seen[placed.length];
    if (next) assert.ok(placed.reduce((sum, item) => sum + item.h, 0) + (next.estimated ? 26 : 13) > 90);
  }
});

test("ADR 0364 I6: a line out of view has no name, and a frame is named at its bottom when only its top is out", () => {
  const list = guides(font({cjk: false}));
  const names = (offset: number) => {
    const {left, right} = marginLabels(list.filter(guide => guide.group !== "vertical"), y => offset - y, 0, 500);
    return {left: left.map(item => item.name), right: right.map(item => [item.name, item.at])};
  };
  assert.deepEqual(names(400), {left: ["基線"], right: []});
  assert.deepEqual(names(300), {left: ["基線", "ディセンダー"], right: [["仮想ボディ", 420]]});
  assert.deepEqual(names(1000), {left: ["アセンダー", "キャップ", "x ハイト"], right: [["仮想ボディ", 120]]});
  const vertical = marginLabels(guides(font()).filter(guide => guide.group === "vertical"), y => 300 - y, 0, 500).right;
  assert.deepEqual(vertical.map(item => [item.name, item.at]), [["縦組み", 420]]);
});

test("ADR 0364 I7: a response without metrics has no guides but the baseline and the advance", () => {
  const view = font(null);
  for (const id of [3, 6]) {
    let state = at(view, id);
    assert.deepEqual(shownGuides(state), []);
    for (const layer of ["heights", "ascent", "body", "face", "vertical"] as Layer[]) {
      assert.equal(layerShown(state, layer), false);
      state = step(state, {type: "show", layer});
    }
    assert.deepEqual(shownGuides(state), []);
    assert.ok(texts(state).includes("この ktav は基準の値を返しません"));
  }
  assert.deepEqual(marginLabels([], y => 300 - y, 0, 500).left.map(item => item.name), ["基線"]);
});

// ADR 0364: fitting covers the shown guides, and what cannot be drawn is told in the properties.
test("the whole view fits the shown guides, and the properties tell of a missing outline", () => {
  const view = font({typo: [1400, -600, 0]}, [glyph(9, 500, {kind: "unavailable"})]);
  const state = at(view, 6), {outline} = browserLayout(1000, 560);
  for (const y of [1400, -600]) {
    const height = toScreen(state.matrix, [0, y])[1];
    assert.ok(height >= outline.y && height <= outline.y + outline.h, `${y} is at ${height}`);
  }
  assert.ok(texts(at(view, 0)).includes("輪郭なし"));
  assert.ok(texts(at(view, 9)).includes("この形式の輪郭を表示できません"));
});

// ADR 0364: WCAG 2.2 success criterion 1.4.11, and 4.5 for the names in the margins.
test("handles have a contrast of 3 on the background and the glyph, and guides 4.5 on the background, in both themes", () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "style.css"), "utf8");
  const block = (selector: string) => new Map([...css.slice(css.indexOf(`${selector} {`)).split("\n}")[0]!
    .matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map(([, name, value]) => [name!, value!]));
  const light = block(":root"), dark = new Map([...light, ...block("body.theme-dark")]);
  type Color = [number, number, number];
  const hex = (value: string): Color => [1, 3, 5].map(start => parseInt(value.slice(start, start + 2), 16)) as Color;
  const over = (value: string, below: Color): Color => {
    const [r, g, b, a] = /rgba\(([^)]+)\)/.exec(value)![1]!.split(",").map(Number) as [number, number, number, number];
    return [r, g, b].map((part, index) => part * a + below[index]! * (1 - a)) as Color;
  };
  const luminance = (color: Color) => color.map(part => part / 255).map(part => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)
    .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index]!, 0);
  const contrast = (a: Color, b: Color) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (high + 0.05) / (low + 0.05);
  };
  assert.equal(Math.round(contrast([0, 0, 0], [255, 255, 255])), 21);
  for (const [theme, colors] of [["light", light], ["dark", dark]] as const) {
    const background = hex(colors.get("--bg")!), fill = over(colors.get("--sel")!, background);
    const check = (name: string, below: Color, least: number) => {
      const ratio = contrast(hex(colors.get(name)!), below);
      assert.ok(ratio >= least, `${theme} ${name} ${ratio.toFixed(2)} < ${least}`);
    };
    for (const name of ["--glyph-handle", "--text"]) { check(name, background, 3); check(name, fill, 3); }
    for (const name of ["--text", "--text-2", "--glyph-heights", "--glyph-body", "--glyph-face", "--glyph-vertical"]) check(name, background, 4.5);
  }
  assert.notEqual(light.get("--glyph-handle"), dark.get("--glyph-handle"));
});
