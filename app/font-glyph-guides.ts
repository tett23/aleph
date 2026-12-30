// ADR 0364: the reference lines and frames of a glyph as pure functions of the font's own metrics.
import { boundsOf, codepointsOf, glyphSegments, type FontBatchView, type Glyph } from "./font-glyph-model.ts";

export type Baseline = {axis: "horizontal" | "vertical"; script: string; tag: string; value: number};
/** ktav ADR 0091: values as the font stores them, at the axis values of the view; null where it has none. */
export type FontMetrics = {
  x_height: number | null;
  cap_height: number | null;
  typo: [number, number, number] | null;
  hhea: [number, number, number];
  win: [number, number] | null;
  vhea: [number, number, number] | null;
  baselines: Baseline[];
  cjk: boolean;
};

export type GuideGroup = "heights" | "ascent" | "body" | "face" | "vertical";
/** `estimated` marks a value that the font does not state. */
export type Guide = {group: GuideGroup; label: string; /** The short name in the margin. */ name: string; source: string; estimated: boolean} & (
  | {shape: "line"; y: number}
  | {shape: "box"; xMin: number; xMax: number; yMin: number; yMax: number}
  | {shape: "vertical"; x: number; yMin: number; yMax: number}
);

const SCRIPTS = ["hani", "kana", "DFLT"];

/**
 * The BASE values of one axis, all from one script: the first of hani, kana and DFLT that states
 * `ideo` or `icfb`, else the first of the table that does. Scripts are never mixed.
 */
function baselinesOf(metrics: FontMetrics, axis: Baseline["axis"]): (tag: string) => number | null {
  const values = metrics.baselines.filter(item => item.axis === axis);
  const stating = values.filter(({tag}) => tag === "ideo" || tag === "icfb").map(({script}) => script);
  const script = SCRIPTS.find(name => stating.includes(name)) ?? stating[0];
  return tag => values.find(item => item.script === script && item.tag === tag)?.value ?? null;
}

export type Edges = {bottom: number; top: number; right: number; source: string; estimated: boolean};

/** The ideographic em-box of the OpenType baseline tags chapter, or Golem's 0.88/0.12 em as an estimate. */
export function emBox(metrics: FontMetrics, upm: number): Edges {
  const across = baselinesOf(metrics, "horizontal");
  const ideo = across("ideo");
  const right = baselinesOf(metrics, "vertical")("idtp") ?? upm;
  if (ideo !== null) {
    return {
      bottom: ideo, top: across("idtp") ?? ideo + upm, right, source: "BASE", estimated: false,
    };
  }
  if (metrics.cjk && metrics.typo && metrics.typo[0] - metrics.typo[1] === upm) {
    return {bottom: metrics.typo[1], top: metrics.typo[0], right, source: "OS/2", estimated: false};
  }
  return {bottom: -0.12 * upm, top: 0.88 * upm, right, source: "Golem の組版の値", estimated: true};
}

/** The ideographic character face; null when BASE has no horizontal `icfb`. */
export function characterFace(metrics: FontMetrics, upm: number): (Edges & {left: number}) | null {
  const across = baselinesOf(metrics, "horizontal"), down = baselinesOf(metrics, "vertical");
  const bottom = across("icfb");
  const body = emBox(metrics, upm);
  if (bottom === null || body.estimated) return null;
  const margin = bottom - body.bottom;
  const left = down("icfb") ?? margin;
  return {
    bottom, top: across("icft") ?? body.top - margin,
    left, right: down("icft") ?? body.right - left, source: "BASE", estimated: false,
  };
}

function letterTop(view: FontBatchView, letter: string): number | null {
  const id = view.characters[String(letter.codePointAt(0))];
  const glyph = id === undefined ? undefined : view.glyphs.find(candidate => candidate.id === id);
  return glyph ? boundsOf(glyphSegments(view, glyph).segments)?.yMax ?? null : null;
}

export function guidesOf(view: FontBatchView, glyph: Glyph): Guide[] {
  const {metrics, units_per_em: upm} = view;
  if (!metrics) return [];
  const guides: Guide[] = [];
  const height = (label: string, name: string, stored: number | null, letter: string) => {
    const y = stored ?? letterTop(view, letter);
    if (y !== null) guides.push({
      group: "heights", shape: "line", label, name, y, estimated: stored === null,
      source: stored === null ? `${letter} の輪郭の上端` : "OS/2",
    });
  };
  height("x ハイト", "x ハイト", metrics.x_height, "x");
  height("キャップハイト", "キャップ", metrics.cap_height, "H");
  const [ascender, descender] = metrics.typo ?? metrics.hhea;
  const source = metrics.typo ? "OS/2 sTypo" : "hhea";
  guides.push({group: "ascent", shape: "line", label: "アセンダー", name: "アセンダー", y: ascender, source, estimated: false});
  guides.push({group: "ascent", shape: "line", label: "ディセンダー", name: "ディセンダー", y: descender, source, estimated: false});
  const body = emBox(metrics, upm);
  guides.push({
    group: "body", shape: "box", label: "仮想ボディ", name: "仮想ボディ", xMin: 0, xMax: glyph.advance, yMin: body.bottom, yMax: body.top,
    source: body.source, estimated: body.estimated,
  });
  const face = characterFace(metrics, upm);
  // The face describes full-width ideographs; for another advance only its top and bottom apply.
  if (face) {
    if (glyph.advance === body.right) guides.push({
      group: "face", shape: "box", label: "平均字面", name: "平均字面", xMin: face.left, xMax: face.right, yMin: face.bottom, yMax: face.top,
      source: face.source, estimated: false,
    });
    else for (const [label, y] of [["平均字面の上端", face.top], ["平均字面の下端", face.bottom]] as const) {
      guides.push({group: "face", shape: "line", label, name: label.replace("の", ""), y, source: face.source, estimated: false});
    }
  }
  if (glyph.vertical) {
    const top = glyph.vertical_origin ?? null;
    const bounds = top === null ? boundsOf(glyphSegments(view, glyph).segments) : null;
    const origin = top ?? (bounds ? bounds.yMax + glyph.vertical[1] : null);
    if (origin !== null) guides.push({
      group: "vertical", shape: "vertical", label: "縦組みの送り", name: "縦組み", x: glyph.advance / 2, yMax: origin, yMin: origin - glyph.vertical[0],
      source: top === null ? "vmtx" : "VORG・vmtx", estimated: false,
    });
  }
  return guides;
}

const IDEOGRAPHIC = /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]/u;

/** Whether a glyph is one of the ideographs and kana of ADR 0364, by its characters or its full width. */
function isIdeographic(view: FontBatchView, glyph: Glyph, metrics: FontMetrics): boolean {
  return codepointsOf(view, glyph.id).some(code => IDEOGRAPHIC.test(String.fromCodePoint(code)))
    || (metrics.cjk && glyph.advance === emBox(metrics, view.units_per_em).right);
}

/** Guides that say little about a glyph stay hidden until the user asks for them. */
export function shownByDefault(view: FontBatchView, glyph: Glyph, group: GuideGroup): boolean {
  if (!view.metrics || group === "vertical") return false;
  if (group === "body") return true;
  return (group === "face") === isIdeographic(view, glyph, view.metrics);
}

/** `at` is the height of the line and `y` the middle of its name, in pixels of the screen. */
export type MarginLabel = {name: string; estimated: boolean; group: GuideGroup | "baseline"; at: number};
export type PlacedLabel = MarginLabel & {y: number; h: number};

/**
 * Stacks the names of one margin inside `top`..`bottom` without overlap, in the order of their lines.
 * Lines out of view get no name, and the lowest names go when not all of them fit.
 */
export function placeLabels(labels: MarginLabel[], top: number, bottom: number, line = 13): PlacedLabel[] {
  const placed = labels.filter(({at}) => at >= top && at <= bottom).sort((a, b) => a.at - b.at)
    .map(label => ({...label, y: label.at, h: label.estimated ? line * 2 : line}));
  while (placed.reduce((sum, {h}) => sum + h, 0) > bottom - top) placed.pop();
  let floor = top;
  for (const label of placed) {
    label.y = Math.max(label.y, floor + label.h / 2);
    floor = label.y + label.h / 2;
  }
  let ceiling = bottom;
  for (const label of [...placed].reverse()) {
    label.y = Math.min(label.y, ceiling - label.h / 2);
    ceiling = label.y - label.h / 2;
  }
  return placed;
}

/** The names beside the drawing: the baseline and lines at the left, frames and the vertical advance at the right. */
export function marginLabels(guides: Guide[], screenY: (y: number) => number, top: number, bottom: number) {
  const left: MarginLabel[] = [{name: "基線", estimated: false, group: "baseline", at: screenY(0)}];
  const right: MarginLabel[] = [];
  for (const guide of guides) {
    const {name, estimated, group} = guide;
    if (guide.shape === "line") left.push({name, estimated, group, at: screenY(guide.y)});
    else {
      const upper = screenY(guide.yMax);
      // A frame whose top is out of view is named at its bottom.
      right.push({name, estimated, group, at: upper >= top && upper <= bottom ? upper : screenY(guide.yMin)});
    }
  }
  return {left: placeLabels(left, top, bottom), right: placeLabels(right, top, bottom)};
}
