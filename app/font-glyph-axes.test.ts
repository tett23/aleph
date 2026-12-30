import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createGlyphScreen, defaultsOf, glyphTitle, glyphsToRead, viewOnlyNote, withAxis, type AxisValues, type GlyphsAt,
} from "./font-glyph-axes.ts";
import { createFontBatchSession, previewBatchView } from "./font-batch-session.ts";
import { guidesOf, type FontMetrics } from "./font-glyph-guides.ts";
import { initialState, panelLines, shownGuides, type FontBatchView, type Glyph } from "./font-glyph-model.ts";
import type { InspectAxis } from "./library-ktav-type-controls.ts";

const wght: InspectAxis = {tag: "wght", min: 100, default: 400, max: 900};
const wdth: InspectAxis = {tag: "wdth", min: 75, default: 100, max: 125};
const metrics = (more: Partial<FontMetrics> = {}): FontMetrics => ({
  x_height: 500, cap_height: 700, typo: [880, -120, 0], hhea: [880, -120, 0], win: null, vhea: null, baselines: [], cjk: false, ...more,
});
// The top of every outline tells the weight that it was read at.
const glyphAt = (id: number, weight: number): Glyph => ({
  id, name: `g${id}`, advance: 500 + id, left_side_bearing: 0, outline: {kind: "cubic", contours: [[
    {op: "move", to: [0, 0]}, {op: "line", to: [100, 0]}, {op: "line", to: [100, weight + id]}, {op: "close"},
  ]]},
});
const font = (more: Partial<FontMetrics> = {}): FontBatchView => ({
  sha256: "a".repeat(64), face: 0, units_per_em: 1000, characters: {"65": 0, "66": 1, "72": 2, "120": 3},
  glyphs: [0, 1, 2, 3].map(id => glyphAt(id, 400)), axes: [wght], axis_values: {wght: 400},
  pairs: [], conditional_pairs: [], positioning_unavailable: null, metrics: metrics(more),
});

type Read = {values: AxisValues; glyphs: number[]; answer: (at?: GlyphsAt) => Promise<void>; fail: () => Promise<void>};
/** A screen whose reads wait for the test to answer them. */
function open(view = font(), axes = [wght]) {
  const reads: Read[] = [], failures: AxisValues[] = [], reading: boolean[] = [];
  const settled = () => new Promise<void>(resolve => setTimeout(resolve));
  let running = 0, most = 0;
  const screen = createGlyphScreen(initialState(view, 1000, 560), axes, (values, glyphs) => {
    most = Math.max(most, ++running);
    return new Promise((resolve, reject) => {
      reads.push({
        values, glyphs,
        answer: at => { running--; resolve(at ?? {glyphs: glyphs.map(id => glyphAt(id, values.wght!)), metrics: view.metrics}); return settled(); },
        fail: () => { running--; reject(new Error("ktav: broken")); return settled(); },
      });
    });
  }, {changed: () => {}, reading: value => reading.push(value), failed: values => failures.push(values)});
  const top = () => {
    const {outline} = screen.state().view.glyphs[screen.state().glyph]!;
    return outline.kind === "cubic" && outline.contours[0]![2]!.op === "line" ? outline.contours[0]![2]!.to[1] : null;
  };
  // I8 in every state: the title's values are those of the drawn outline.
  const weight = () => {
    assert.equal(top()! - screen.state().glyph, screen.values().wght, "the outline is at the values of the title");
    assert.equal(screen.atDefault(), screen.values().wght === 400);
    return screen.values().wght;
  };
  return {screen, reads, failures, reading, weight, most: () => most};
}
const lines = (state: Parameters<typeof panelLines>[0]) => panelLines(state).map(line => line.text);

test("ADR 0364 I8, I11: values passed while a glyph is read are skipped, and the last one is drawn", async () => {
  const {screen, reads, weight, reading, most} = open();
  screen.choose({wght: 500});
  assert.equal(weight(), 400);
  for (const value of [600, 700, 800]) screen.choose({wght: value});
  await reads[0]!.answer();
  assert.equal(weight(), 500);
  await reads[1]!.answer();
  assert.deepEqual([reads.map(read => read.values.wght), weight(), most(), reading.at(-1)], [[500, 800], 800, 1, false]);
  assert.ok(lines(screen.state()).includes("既定の軸の値でのカーニングです。"));
});

test("ADR 0364 I11: moving to another glyph during a read ends at that glyph and the last values", async () => {
  const {screen, reads, weight, most} = open();
  screen.choose({wght: 700});
  screen.dispatch({type: "glyphBy", delta: 1});
  screen.dispatch({type: "glyphBy", delta: 1});
  screen.dispatch({type: "zoom", factor: 2});
  assert.equal(screen.state().glyph, 0);
  await reads[0]!.answer();
  assert.deepEqual([screen.state().glyph, weight()], [0, 400]);
  await reads[1]!.answer();
  assert.deepEqual([reads.map(read => read.glyphs), screen.state().glyph, weight(), most()], [[[0], [2]], 2, 700, 1]);
});

test("ADR 0364 I8: a failed read keeps the picture and puts the values back to it", async () => {
  const {screen, reads, failures, weight} = open();
  screen.choose({wght: 600});
  await reads[0]!.answer();
  screen.choose({wght: 900});
  await reads[1]!.fail();
  assert.deepEqual([weight(), screen.wanted(), failures, reads.length], [600, {wght: 600}, [{wght: 900}], 2]);
  // The same value can be tried again.
  screen.choose({wght: 900});
  await reads[2]!.answer();
  assert.equal(weight(), 900);
});

test("ADR 0364 I8: a failed read of another glyph puts the selection back to the drawn one", async () => {
  const {screen, reads, failures, weight} = open();
  screen.choose({wght: 600});
  await reads[0]!.answer();
  screen.dispatch({type: "character", text: "B"});
  await reads[1]!.fail();
  assert.deepEqual([screen.state().glyph, weight(), failures.length], [0, 600, 1]);
  screen.dispatch({type: "glyphBy", delta: 1});
  await reads[2]!.answer();
  assert.deepEqual([screen.state().glyph, weight()], [1, 600]);
});

test("ADR 0364 I11: a read that fails after the choice changed is dropped, and the last choice is read", async () => {
  const {screen, reads, failures, weight} = open();
  screen.choose({wght: 600});
  screen.choose({wght: 800});
  await reads[0]!.fail();
  await reads[1]!.answer();
  screen.choose({wght: 500});
  screen.dispatch({type: "glyph", index: 1});
  await reads[2]!.fail();
  await reads[3]!.answer();
  assert.deepEqual([failures, screen.state().glyph, weight()], [[], 1, 500]);
});

test("ADR 0364 I8: a response without the asked glyph is a failure", async () => {
  const {screen, reads, failures, weight} = open();
  screen.choose({wght: 600});
  await reads[0]!.answer({glyphs: [glyphAt(1, 600)], metrics: metrics()});
  assert.deepEqual([failures.length, weight()], [1, 400]);
});

test("ADR 0364 I8, I11: the defaults come back at once without a read, and a read under way is dropped", async () => {
  const {screen, reads, weight, reading} = open();
  screen.choose({wght: 600});
  screen.choose({wght: 400});
  assert.equal(weight(), 400);
  await reads[0]!.answer();
  assert.deepEqual([weight(), reads.length, reading], [400, 1, [true, false]]);
  screen.dispatch({type: "glyphBy", delta: 1});
  assert.deepEqual([screen.state().glyph, reads.length], [1, 1]);
  screen.choose({wght: 600});
  screen.close();
  await reads[1]!.answer();
  assert.equal(screen.state().view.axis_values!.wght, 400);
});

test("ADR 0364 I5: other axis values keep the glyph, the point, the matrix and the switches", async () => {
  const {screen, reads} = open();
  for (const action of [{type: "glyph", index: 1}, {type: "pointBy", delta: 2}, {type: "zoom", factor: 3}, {type: "show", layer: "face"}] as const) screen.dispatch(action);
  const before = screen.state();
  screen.choose({wght: 700});
  await reads[0]!.answer();
  const {glyph, point, matrix, layers} = screen.state();
  assert.deepEqual({glyph, point, matrix, layers}, {glyph: before.glyph, point: before.point, matrix: before.matrix, layers: before.layers});
});

test("ADR 0364 I1, I8: the estimated x-height is read with the glyph, at its axis values", async () => {
  const view = font({x_height: null, cap_height: null});
  const {screen, reads} = open(view);
  screen.choose({wght: 700});
  assert.deepEqual(reads[0]!.glyphs, [0, 3, 2]);
  await reads[0]!.answer();
  const shown = shownGuides(screen.state()).filter(guide => guide.group === "heights");
  assert.deepEqual(shown.map(guide => [guide.shape === "line" && guide.y, guide.estimated]), [[703, true], [702, true]]);
  assert.deepEqual(glyphsToRead(font(), 1), [1]);
  assert.deepEqual(glyphsToRead(view, 3), [3, 2]);
  assert.deepEqual(glyphsToRead({...view, characters: {}}, 1), [1]);
  const {metrics: _, ...old} = view;
  assert.deepEqual(glyphsToRead(old, 1), [1]);
});

test("ADR 0364 I12: unsaved edits and their undo and redo outlive other axis values, whose picture leaves them out", async () => {
  const view = font();
  const {screen, reads} = open(view);
  const session = createFontBatchSession({sha256: view.sha256, face: 0}, async () => ({font: "", record: ""}), () => {});
  const apply = () => screen.edit(previewBatchView(view, session.pending()));
  session.append([{op: "setAdvance", glyph: {existing: 0}, value: 640}]);
  session.append([{op: "setAdvance", glyph: {existing: 1}, value: 650}]);
  session.undo();
  apply();
  const edited = screen.state().view, pending = session.pending();
  screen.choose({wght: 700});
  await reads[0]!.answer();
  assert.deepEqual([screen.state().view.glyphs[0]!.advance, screen.atDefault()], [500, false]);
  assert.equal(viewOnlyNote(session.editCount()),
    "既定以外の軸の値では、閲覧だけできます。保存していない変更 1 件はこの表示に含めていません。既定に戻すと続けられます。");
  screen.choose(defaultsOf([wght]));
  assert.equal(screen.state().view, edited);
  assert.deepEqual([screen.state().view.glyphs[0]!.advance, screen.atDefault(), session.pending(), session.canUndo(), session.canRedo()],
    [640, true, pending, true, true]);
  assert.equal(viewOnlyNote(0), "既定以外の軸の値では、閲覧だけできます。「既定に戻す」を押すと編集できます。");
});

test("ADR 0364 I10: the title has the style name at the default values only, and the slant always", () => {
  const upright = {family: "Source Han Sans", style: "ExtraLight"}, italic = {family: "Serif", style: "Bold Italic"};
  assert.equal(glyphTitle(upright, [wght], {wght: 400}), "Source Han Sans ExtraLight（太さ 400）の字形");
  assert.equal(glyphTitle(upright, [wght, wdth], {wght: 400}), "Source Han Sans ExtraLight（太さ 400）の字形");
  assert.equal(glyphTitle(upright, [wght, wdth], {wght: 900, wdth: 87.5}), "Source Han Sans（太さ 900、幅 87.5）の字形");
  assert.equal(glyphTitle(italic, [wght], {wght: 700}), "Serif Italic（太さ 700）の字形");
  assert.equal(glyphTitle({family: "Sans", style: "Oblique"}, [wght], {wght: 700}), "Sans Oblique（太さ 700）の字形");
  assert.equal(glyphTitle(upright, [wdth], {}), "Source Han Sans ExtraLight の字形");
  assert.equal(glyphTitle(upright, [wdth], {wdth: 75}), "Source Han Sans（幅 75）の字形");
  assert.equal(glyphTitle(upright, [], {}), "Source Han Sans ExtraLight の字形");
});

test("ADR 0364 I7, I8: a font without readable axis values stays at the defaults", () => {
  // The dialog passes no axis for a ktav that answers without axis_values.
  const {axis_values: _, metrics: __, ...old} = font();
  const {screen, reads} = open(old, []);
  screen.choose({wght: 700});
  screen.dispatch({type: "glyphBy", delta: 1});
  assert.deepEqual([screen.state().glyph, screen.atDefault(), reads.length], [1, true, 0]);
  assert.deepEqual(guidesOf(screen.state().view, screen.state().view.glyphs[1]!), []);
});

// ADR 0364: an axis takes what ktav accepts, and the rounded default is the default.
test("an axis value stays in its range, and a value that reads as the default is the default", () => {
  const thirds: InspectAxis = {tag: "wdth", min: 50, default: 100 / 3 + 50, max: 200};
  const set = (input: string) => withAxis([wght, thirds], {wght: 400, wdth: 90}, "wdth", input).wdth;
  assert.deepEqual([set("300"), set("1"), set("abc"), set("83.33"), set("90.126")], [200, 50, 90, thirds.default, 90.13]);
  assert.deepEqual(withAxis([wght], {wght: 400}, "slnt", "3"), {wght: 400});
});
