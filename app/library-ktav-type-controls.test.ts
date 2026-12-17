import assert from "node:assert/strict";
import { test } from "node:test";
import { familyStyles, styleOptionsMarkup, type FamilyStyle, type KtavFontEntry } from "./library-ktav.ts";
import {
  axisValue, createTypeControls, debounceRedraw, featureLabel, featuresArgument, featureTags, inspectReasons, readInspectFace,
  typeControlsMarkup, variationsArgument,
} from "./library-ktav-type-controls.ts";

// ADR 0198: features and axes read with `ktav font inspect`.
type Ref = {index: number; tag: string | null};
const ref = (tag: string | null, index = 0): Ref => ({index, tag});
const table = (status: "present" | "missing" | "unreadable", features: (string | null)[] = [], extra: {required?: string; complete?: boolean} = {}) => ({
  status, complete: extra.complete ?? true,
  scripts: status === "present" ? [{tag: "latn", languages: [
    {tag: null, required: extra.required ? ref(extra.required) : null, features: features.map((tag, i) => ref(tag, i))},
  ]}] : [],
});
const axis = (tag: string, min: number, defaultValue: number, max: number) => ({tag, min, default: defaultValue, max});
const inspected = (face: Record<string, unknown>) => readInspectFace({axes: [], gsub: table("missing"), gpos: table("missing"), ...face});

test("ADR 0198 I1, I8: a face with neither features nor axes says so", () => {
  const face = inspected({});
  assert.deepEqual(featureTags(face), []);
  assert.deepEqual(inspectReasons(face), ["このフェイスには OpenType の機能も可変軸もありません"]);
});

test("ADR 0198 I1, ADR 0169 I1: features join GSUB and GPOS, once each, sorted, with required ones and without null tags", () => {
  const face = inspected({
    gsub: table("present", ["liga", null, "kern", "calt"], {required: "rqd1"}),
    gpos: table("present", ["kern", "mark"]),
  });
  assert.deepEqual(featureTags(face), ["calt", "kern", "liga", "mark", "rqd1"]);
  assert.deepEqual(inspectReasons(face), []);
});

test("ADR 0198 I1, I8: an unreadable or null table adds no features and gives its reason", () => {
  assert.deepEqual(inspectReasons(inspected({gsub: null, gpos: table("present", ["kern"])})), ["機能の一覧を読めません"]);
  assert.deepEqual(inspectReasons(inspected({gsub: null, gpos: null})), ["機能の一覧を読めません"]);
  const unreadable = inspected({gsub: table("present", ["liga"]), gpos: {status: "unreadable", complete: false, scripts: [
    {tag: "latn", languages: [{tag: null, required: null, features: [ref("kern")]}]}]}});
  assert.deepEqual(featureTags(unreadable), ["liga"]);
  assert.deepEqual(inspectReasons(unreadable), ["GPOS を読めません"]);
  assert.deepEqual(inspectReasons(inspected({gsub: table("unreadable")})), ["GSUB を読めません"]);
  const partial = inspected({gsub: table("present", ["liga"], {complete: false})});
  assert.deepEqual(featureTags(partial), ["liga"]);
  assert.deepEqual(inspectReasons(partial), ["機能の一覧は途中までです"]);
  assert.deepEqual(inspectReasons(inspected({axes: [axis("wght", 100, 400, 900)]})), [], "axes alone are listed without a reason");
  assert.throws(() => readInspectFace({axes: "wght", gsub: null, gpos: null}));
  assert.throws(() => readInspectFace(null));
});

// ADR 0198
test("features carry Aleph's names, style sets and character variants by number", () => {
  assert.equal(featureLabel("liga"), "liga 標準の合字");
  assert.equal(featureLabel("palt"), "palt プロポーショナル幅");
  assert.equal(featureLabel("ss01"), "ss01 スタイルセット 1");
  assert.equal(featureLabel("ss20"), "ss20 スタイルセット 20");
  assert.equal(featureLabel("ss21"), "ss21");
  assert.equal(featureLabel("cv07"), "cv07 字形の変種 7");
  assert.equal(featureLabel("cv99"), "cv99 字形の変種 99");
  assert.equal(featureLabel("cv00"), "cv00");
  assert.equal(featureLabel("zzzz"), "zzzz");
});

test("ADR 0198 I2, ADR 0169 I2: only features off the default go to --features, in list order", () => {
  const tags = ["kern", "liga", "ss01"];
  assert.equal(featuresArgument(tags, new Map()), undefined);
  assert.equal(featuresArgument(tags, new Map([["liga", "default"]])), undefined);
  assert.equal(featuresArgument(tags, new Map([["ss01", "on"], ["liga", "off"]])), "-liga,ss01");
});

test("ADR 0198 I3, ADR 0169 I4: axis input rounds to two places, clamps to the range, and keeps the last value for non-numbers", () => {
  const wght = axis("wght", 100, 400, 900);
  assert.equal(axisValue(wght, "1200", 400), 900);
  assert.equal(axisValue(wght, "50", 400), 100);
  assert.equal(axisValue(axis("opsz", 8, 12, 144), "12.345", 12), 12.35);
  assert.equal(axisValue(wght, "heavy", 700), 700);
  assert.equal(axisValue(wght, "", 650), 650);
  assert.equal(axisValue(wght, "  ", 650), 650);
  const axes = [axis("wght", 100, 400, 900), axis("opsz", 8, 12, 144)];
  assert.equal(variationsArgument(axes, new Map()), undefined);
  assert.equal(variationsArgument(axes, new Map([["wght", 400], ["opsz", 12]])), undefined);
  assert.equal(variationsArgument(axes, new Map([["opsz", 12.5], ["wght", 700]])), "wght=700,opsz=12.5");
  assert.equal(variationsArgument(axes, new Map([["wght", 2000]])), "wght=900", "values stay within the range");
});

const loadedControls = async (face: Record<string, unknown>) => {
  const controls = createTypeControls(async () => ({axes: [], gsub: table("missing"), gpos: table("missing"), ...face}), () => {});
  await controls.load("/f.ttf", 0);
  return controls;
};

test("ADR 0198 I2, I3, I9, ADR 0169 I2: the request follows the choices, and restoring the defaults drops both lists", async () => {
  const controls = await loadedControls({
    axes: [axis("wght", 100, 400, 900), axis("opsz", 8, 12, 144)],
    gsub: table("present", ["liga", "ss01"]),
  });
  assert.deepEqual(controls.request(), {});
  controls.choose("liga", "off");
  controls.choose("ss01", "on");
  controls.setValue("opsz", "12.345");
  controls.setValue("wght", "heavy");
  assert.deepEqual(controls.request(), {features: "-liga,ss01", variations: "opsz=12.35"});
  controls.applyStyle(1, {wght: 700});
  assert.equal(controls.style(), 1);
  assert.deepEqual(controls.request(), {features: "-liga,ss01", variations: "wght=700,opsz=12.35"});
  controls.setValue("wght", "650");
  assert.equal(controls.style(), 1, "moving an axis by hand keeps the chosen style");
  controls.restore();
  assert.deepEqual(controls.request(), {});
  assert.equal(controls.style(), undefined);
  assert.equal(controls.choice("liga"), "default");
  assert.equal(controls.value("wght"), 400);
});

const variableFace = (id: string, style: string, extra: Partial<KtavFontEntry> = {}): KtavFontEntry =>
  ({id, family: "Var", style, origin: "import", version: "1", ...extra});
const slots = (styles: FamilyStyle[]) => styles.map(({label, font, axes}) => [label, font?.id, axes]);

test("ADR 0198 I5: Bold comes from wght only when its range holds 700 and no Bold face exists", () => {
  const regular = variableFace("r", "Regular");
  assert.deepEqual(slots(familyStyles([regular], regular, [axis("wght", 100, 400, 700)])), [
    ["Regular", "r", {wght: 400}], ["Bold", "r", {wght: 700}], ["Italic", undefined, undefined], ["Bold Italic", undefined, undefined],
  ]);
  assert.deepEqual(slots(familyStyles([regular], regular, [axis("wght", 100, 400, 699)]))[1], ["Bold", undefined, undefined]);
  const bold = variableFace("b", "Bold");
  assert.deepEqual(slots(familyStyles([regular, bold], regular, [axis("wght", 100, 400, 900)]))[1], ["Bold", "b", undefined],
    "a real face comes first");
  assert.deepEqual(slots(familyStyles([regular], regular))[1], ["Bold", undefined, undefined], "nothing before the list is read");
  const options = styleOptionsMarkup(familyStyles([regular], regular, [axis("wght", 100, 400, 700)]), 1);
  assert.match(options, /<option value="1" selected>Bold<\/option>/);
  assert.doesNotMatch(options, /<option value="0" selected>/);
});

test("ADR 0198 I5: Italic needs ital (slnt does not count), and Bold Italic needs Italic and wght", () => {
  const regular = variableFace("r", "Regular");
  const slntOnly = familyStyles([regular], regular, [axis("slnt", -10, 0, 0), axis("wght", 100, 400, 900)]);
  assert.deepEqual(slots(slntOnly).slice(2), [["Italic", undefined, undefined], ["Bold Italic", undefined, undefined]]);
  const withItal = familyStyles([regular], regular, [axis("ital", 0, 0, 1), axis("wght", 100, 400, 900)]);
  assert.deepEqual(slots(withItal).slice(2), [["Italic", "r", {ital: 1}], ["Bold Italic", "r", {wght: 700, ital: 1}]]);
  const italic = variableFace("i", "Italic");
  assert.deepEqual(slots(familyStyles([regular, italic], italic, [axis("wght", 100, 400, 900)])), [
    ["Regular", "r", undefined], ["Bold", undefined, undefined], ["Italic", "i", {}], ["Bold Italic", "i", {wght: 700}],
  ]);
  const light = variableFace("l", "Light");
  assert.deepEqual(slots(familyStyles([light], light, [axis("wght", 100, 300, 900)])).map(([, font]) => font),
    ["l", undefined, undefined, undefined, undefined], "a face outside the four styles makes no axis styles");
});

test("ADR 0198 I6: a list that arrives after another face was chosen is dropped", async () => {
  const pending = new Map<string, (value: unknown) => void>();
  const controls = createTypeControls((path: string) => new Promise(resolve => pending.set(path, resolve)), () => {});
  const old = controls.load("/old.ttf", 0);
  const current = controls.load("/new.ttf", 1);
  pending.get("/new.ttf")!({axes: [axis("wdth", 75, 100, 100)], gsub: table("missing"), gpos: table("missing")});
  await current;
  pending.get("/old.ttf")!({axes: [axis("wght", 100, 400, 900)], gsub: table("present", ["liga"]), gpos: table("missing")});
  await old;
  const state = controls.state();
  assert.equal(state.kind, "ready");
  assert.deepEqual(state.kind === "ready" && state.face.axes.map(item => item.tag), ["wdth"]);
  controls.reset();
  assert.equal(controls.state().kind, "idle");
});

test("ADR 0198 I7, I8: a failed inspect shows its reason and leaves the text, real styles and drawing", async () => {
  const controls = createTypeControls(async () => { throw "ktav: Face 99 does not exist"; }, () => {});
  await controls.load("/f.ttc", 99);
  assert.equal(controls.state().kind, "failed");
  const markup = typeControlsMarkup(true, controls);
  assert.match(markup, /このフェイスの機能と可変軸を読めませんでした/);
  assert.match(markup, /Face 99 does not exist/);
  assert.deepEqual(controls.request(), {}, "drawing still works, without features or axes");
  const regular = variableFace("r", "Regular");
  assert.deepEqual(slots(familyStyles([regular, variableFace("b", "Bold")], regular))[1], ["Bold", "b", undefined]);
  assert.match(typeControlsMarkup(false, controls), /見本を取得すると、機能と可変軸を指定できます/);
});

test("ADR 0198 I8, ADR 0169 I1: the fold lists features with names and axes with their range", async () => {
  const controls = await loadedControls({axes: [axis("wght", 100, 400, 900), axis("XHGT", 0, 0, 100)], gsub: table("present", ["liga", "ss02"], {complete: false})});
  const markup = typeControlsMarkup(true, controls);
  assert.match(markup, /機能の一覧は途中までです/);
  assert.match(markup, /aria-label="liga 標準の合字"/);
  assert.match(markup, /aria-label="ss02 スタイルセット 2"/);
  assert.match(markup, /data-select-value="default"/);
  assert.match(markup, /&quot;value&quot;:&quot;default&quot;,&quot;label&quot;:&quot;既定&quot;,&quot;selected&quot;:true/);
  assert.match(markup, /wght 太さ/);
  assert.match(markup, /最小 100 · 既定 400 · 最大 900/);
  assert.match(markup, /aria-label="XHGT"/);
  assert.match(markup, /data-ktav-types-reset/);
  assert.match(markup, /機能と可変軸を既定に戻す/);
});

// ADR 0198, ADR 0166
test("feature and axis changes redraw 1,000 ms after the last change", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let draws = 0;
  const redraw = debounceRedraw(() => draws++);
  redraw.schedule();
  t.mock.timers.tick(999);
  redraw.schedule();
  t.mock.timers.tick(999);
  assert.equal(draws, 0);
  t.mock.timers.tick(1);
  assert.equal(draws, 1);
  redraw.schedule();
  redraw.cancel();
  t.mock.timers.tick(2000);
  assert.equal(draws, 1);
});
