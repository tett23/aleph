// ADR 0251: the read-only glyph browser as pure functions of a `font batch inspect` view.
// Nothing here edits the view; the browser has no editing API before Golem v3.

import { guidesOf, shownByDefault, type FontMetrics, type Guide, type GuideGroup } from "./font-glyph-guides.ts";

export type Point = [number, number];
export type QuadPoint = {x: number; y: number; on_curve: boolean};
export type PathCommand =
  | {op: "move" | "line"; to: Point}
  | {op: "quad"; control: Point; to: Point}
  | {op: "cubic"; first: Point; second: Point; to: Point}
  | {op: "close"};
/** A TrueType component; `matrix` is [xx, yx, xy, yy] and `flags` the glyf component flags. */
export type Component = {glyph: number; flags?: number; args: Point; matrix: [number, number, number, number]};
export type Outline =
  | {kind: "empty" | "unavailable"}
  | {kind: "quadratic"; contours: QuadPoint[][]}
  | {kind: "cubic"; contours: PathCommand[][]}
  | {kind: "composite"; components: Component[]};
export type InspectAxis = {tag: string; min: number; default: number; max: number};
export type NameView = {id: number; platform: number; encoding: number; language: number; text: string};
export type Glyph = {
  id: number;
  name: string | null;
  advance: number;
  left_side_bearing: number;
  vertical?: [number, number] | null;
  /** The y of the vertical origin stored in VORG. */
  vertical_origin?: number | null;
  outline: Outline;
};
export type Pair = {
  left: number;
  right: number;
  x_advance: number;
  y_advance?: number;
  lookup: number;
  subtable: number;
  features: string[];
};

export type FontBatchView = {
  sha256: string;
  face: number;
  units_per_em: number;
  names?: NameView[];
  characters: Record<string, number>;
  glyphs: Glyph[];
  axes?: InspectAxis[];
  pairs: Pair[];
  conditional_pairs: {kind: "class" | "context" | "featureVariation"}[];
  positioning_unavailable: string | null;
  /** ktav ADR 0091; an older ktav leaves both out. */
  metrics?: FontMetrics;
  axis_values?: Record<string, number>;
};

/** ADR 0251 型: a segment keeps its control points from start to end. */
export type Segment =
  | {kind: "line"; points: [Point, Point]}
  | {kind: "quadratic"; points: [Point, Point, Point]}
  | {kind: "cubic"; points: [Point, Point, Point, Point]};
/** `implied` is a TrueType midpoint between successive off-curve points, not stored in the font. */
export type Mark = {at: Point; kind: "on" | "off" | "implied"};
export type Bounds = {xMin: number; xMax: number; yMin: number; yMax: number};

const point = ({x, y}: QuadPoint): Point => [x, y];
const midpoint = (a: QuadPoint, b: QuadPoint): Point => [(a.x + b.x) / 2, (a.y + b.y) / 2];
const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];

export function outlineCommands(outline: Outline): PathCommand[] {
  if (outline.kind === "cubic") return outline.contours.flat();
  if (outline.kind !== "quadratic") return [];
  return outline.contours.flatMap((contour): PathCommand[] => {
    if (!contour.length) return [];
    const first = contour[0]!, last = contour.at(-1)!;
    // Implied endpoints lie halfway between successive off-curve points.
    const start = first.on_curve ? point(first) : last.on_curve ? point(last) : midpoint(last, first);
    const commands: PathCommand[] = [{op: "move", to: start}];
    const from = first.on_curve ? 1 : 0;
    const end = last.on_curve && !first.on_curve ? contour.length - 1 : contour.length;
    for (let i = from; i < end; i++) {
      const current = contour[i]!, next = contour[(i + 1) % contour.length]!;
      if (current.on_curve) {
        commands.push({op: "line", to: point(current)});
      } else {
        commands.push({op: "quad", control: point(current), to: next.on_curve ? point(next) : midpoint(current, next)});
        if (next.on_curve) i++;
      }
    }
    commands.push({op: "close"});
    return commands;
  });
}

export function segmentsOf(commands: PathCommand[]): Segment[] {
  const segments: Segment[] = [];
  let start: Point | null = null, current: Point | null = null;
  for (const command of commands) {
    if (command.op === "move") { start = current = command.to; continue; }
    if (command.op === "close") {
      if (current && start && !same(current, start)) segments.push({kind: "line", points: [current, start]});
      current = start;
      continue;
    }
    if (!current) continue;
    if (command.op === "line") segments.push({kind: "line", points: [current, command.to]});
    else if (command.op === "quad") segments.push({kind: "quadratic", points: [current, command.control, command.to]});
    else if (command.op === "cubic") segments.push({kind: "cubic", points: [current, command.first, command.second, command.to]});
    current = command.to;
  }
  return segments;
}

/** The handle lines from each end of a curve to its neighbouring control point. */
export function handlesOf(segments: Segment[]): [Point, Point][] {
  return segments.flatMap((segment): [Point, Point][] => {
    if (segment.kind === "quadratic") return [[segment.points[0], segment.points[1]], [segment.points[1], segment.points[2]]];
    if (segment.kind === "cubic") return [[segment.points[0], segment.points[1]], [segment.points[2], segment.points[3]]];
    return [];
  });
}

const ARGS_ARE_XY_VALUES = 0x0002;
const SCALED_COMPONENT_OFFSET = 0x0800;

function transformSegment(segment: Segment, map: (p: Point) => Point): Segment {
  return {kind: segment.kind, points: segment.points.map(map)} as Segment;
}

type Placed<T> = {items: T[]; unresolved: number[]};

/** Places what `leaf` returns for each simple component of a composite, through every level. */
function placeComponents<T>(
  view: FontBatchView, glyph: Glyph, leaf: (child: Glyph) => T[], move: (item: T, map: (p: Point) => Point) => T,
  depth = 0, path: number[] = [],
): Placed<T> {
  if (glyph.outline.kind !== "composite") return {items: leaf(glyph), unresolved: []};
  const items: T[] = [];
  const unresolved: number[] = [];
  for (const component of glyph.outline.components) {
    const child = view.glyphs.find(candidate => candidate.id === component.glyph);
    if (!child || depth >= 32 || path.includes(component.glyph) || child.id === glyph.id) {
      unresolved.push(component.glyph);
      continue;
    }
    const [xx, yx, xy, yy] = component.matrix;
    const linear = ([x, y]: Point): Point => [x * xx + y * xy, x * yx + y * yy];
    const flags = component.flags ?? ARGS_ARE_XY_VALUES;
    if (!(flags & ARGS_ARE_XY_VALUES)) unresolved.push(component.glyph);
    const offset: Point = !(flags & ARGS_ARE_XY_VALUES) ? [0, 0] : flags & SCALED_COMPONENT_OFFSET ? linear(component.args) : component.args;
    const inner = placeComponents(view, child, leaf, move, depth + 1, [...path, glyph.id]);
    unresolved.push(...inner.unresolved);
    items.push(...inner.items.map(item => move(item, p => {
      const [x, y] = linear(p);
      return [x + offset[0], y + offset[1]];
    })));
  }
  return {items, unresolved};
}

/**
 * The segments of a glyph in its own font units, with composite components placed.
 * `unresolved` lists the component glyph IDs that could not be placed: missing glyphs,
 * reference cycles, chains deeper than 32, and components anchored by point numbers.
 */
export function glyphSegments(view: FontBatchView, glyph: Glyph): {segments: Segment[]; unresolved: number[]} {
  const {items, unresolved} = placeComponents(view, glyph, child => segmentsOf(outlineCommands(child.outline)), transformSegment);
  return {segments: items, unresolved};
}

/** The points of a glyph; a composite shows those of its placed components (ADR 0364). */
export function glyphMarks(view: FontBatchView, glyph: Glyph): Mark[] {
  const {outline} = glyph;
  if (outline.kind === "composite") return placeComponents(view, glyph, child => glyphMarks(view, child),
    (mark, map) => ({...mark, at: map(mark.at)})).items;
  if (outline.kind === "quadratic") {
    return outline.contours.flatMap(contour => contour.flatMap((current, index): Mark[] => {
      const next = contour[(index + 1) % contour.length]!;
      const mark: Mark = {at: point(current), kind: current.on_curve ? "on" : "off"};
      return !current.on_curve && !next.on_curve && contour.length > 1
        ? [mark, {at: midpoint(current, next), kind: "implied"}]
        : [mark];
    }));
  }
  if (outline.kind !== "cubic") return [];
  return outline.contours.flat().flatMap((command): Mark[] => {
    switch (command.op) {
      case "move": case "line": return [{at: command.to, kind: "on"}];
      case "quad": return [{at: command.control, kind: "off"}, {at: command.to, kind: "on"}];
      case "cubic": return [{at: command.first, kind: "off"}, {at: command.second, kind: "off"}, {at: command.to, kind: "on"}];
      case "close": return [];
    }
  });
}

function evaluate(values: number[], t: number): number {
  const u = 1 - t;
  if (values.length === 2) return u * values[0]! + t * values[1]!;
  if (values.length === 3) return u * u * values[0]! + 2 * u * t * values[1]! + t * t * values[2]!;
  return u * u * u * values[0]! + 3 * u * u * t * values[1]! + 3 * u * t * t * values[2]! + t * t * t * values[3]!;
}

/** The parameters in (0, 1) where one coordinate of a curve turns. */
function turns(values: number[]): number[] {
  if (values.length === 3) {
    const [p0, p1, p2] = values as [number, number, number];
    const denominator = p0 - 2 * p1 + p2;
    return denominator === 0 ? [] : [(p0 - p1) / denominator];
  }
  if (values.length !== 4) return [];
  const [p0, p1, p2, p3] = values as [number, number, number, number];
  const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), c = p1 - p0;
  if (Math.abs(a) < 1e-12) return b === 0 ? [] : [-c / b];
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const root = Math.sqrt(discriminant);
  return [(-b + root) / (2 * a), (-b - root) / (2 * a)];
}

/** The exact bounds of the curves, which can lie inside the box of their control points. */
export function boundsOf(segments: Segment[]): Bounds | null {
  if (!segments.length) return null;
  const xs: number[] = [], ys: number[] = [];
  for (const segment of segments) {
    for (const [axis, values] of [[xs, segment.points.map(p => p[0])], [ys, segment.points.map(p => p[1])]] as const) {
      axis.push(values[0]!, values.at(-1)!);
      for (const t of turns(values)) if (t > 0 && t < 1) axis.push(evaluate(values, t));
    }
  }
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return {xMin: round(Math.min(...xs)), xMax: round(Math.max(...xs)), yMin: round(Math.min(...ys)), yMax: round(Math.max(...ys))};
}

export function fontFormat(view: FontBatchView): string {
  if (view.glyphs.some(glyph => glyph.outline.kind === "quadratic" || glyph.outline.kind === "composite")) return "TrueType（二次）";
  if (view.glyphs.some(glyph => glyph.outline.kind === "cubic")) return "CFF（三次）";
  return "不明";
}

const codeLabel = (codepoint: number) => "U+" + codepoint.toString(16).toUpperCase().padStart(4, "0");
const glyphLabel = (view: FontBatchView, id: number) => view.glyphs.find(glyph => glyph.id === id)?.name ?? `グリフ ${id}`;

// A large font maps tens of thousands of characters, which every redraw would otherwise scan.
const codepointIndex = new WeakMap<Record<string, number>, Map<number, number[]>>();

/** The characters of a glyph in ascending order. */
export function codepointsOf({characters}: Pick<FontBatchView, "characters">, id: number): number[] {
  let index = codepointIndex.get(characters);
  if (!index) {
    index = new Map();
    // Integer keys of an object come in ascending order.
    for (const [codepoint, glyph] of Object.entries(characters)) {
      const codes = index.get(glyph);
      if (codes) codes.push(Number(codepoint));
      else index.set(glyph, [Number(codepoint)]);
    }
    codepointIndex.set(characters, index);
  }
  return index.get(id) ?? [];
}

export const codesOf = (view: FontBatchView, id: number): string[] => codepointsOf(view, id).map(codeLabel);

export function glyphProperties(view: FontBatchView, glyph: Glyph) {
  const {segments, unresolved} = glyphSegments(view, glyph);
  const bounds = boundsOf(segments);
  const components = glyph.outline.kind === "composite"
    ? glyph.outline.components.map(({glyph: id, args, matrix, flags}) => {
      const name = view.glyphs.find(candidate => candidate.id === id)?.name;
      return `${name ? `${name}（グリフ ${id}）` : `グリフ ${id}`}` +
      ` · ${(flags ?? ARGS_ARE_XY_VALUES) & ARGS_ARE_XY_VALUES ? "移動" : "点の対応"} (${args.join(", ")}) · 行列 [${matrix.join(", ")}]`;
    })
    : [];
  return {
    codes: codesOf(view, glyph.id),
    id: glyph.id,
    name: glyph.name,
    unitsPerEm: view.units_per_em,
    // Font units place the baseline at y = 0.
    baseline: 0,
    advance: glyph.advance,
    leftSideBearing: glyph.left_side_bearing,
    // A whole unit as ktav gives the left one; the outline has fractions at chosen axis values (ADR 0364).
    rightSideBearing: bounds ? Math.round(glyph.advance - bounds.xMax) : null,
    ...(glyph.vertical ? {verticalAdvance: glyph.vertical[0], topSideBearing: glyph.vertical[1]} : {}),
    bounds,
    format: fontFormat(view),
    outline: glyph.outline.kind,
    components,
    unresolved,
  };
}

export function pairsOf(view: FontBatchView, id: number): Pair[] {
  return view.pairs.filter(pair => pair.left === id || pair.right === id);
}

/** The pen advance of the left glyph before and after the pair's adjustment. */
export function pairAdjustment(view: FontBatchView, pair: Pair) {
  const before = view.glyphs.find(glyph => glyph.id === pair.left)?.advance ?? 0;
  return {before, after: before + pair.x_advance, delta: pair.x_advance};
}

/** Screen = (x·scale + x0, y0 − y·scale): font units keep y upward. */
export type ViewMatrix = {scale: number; x: number; y: number};
const MIN_SCALE = 1e-4, MAX_SCALE = 1e3;

export const toScreen = (m: ViewMatrix, [x, y]: Point): Point => [x * m.scale + m.x, m.y - y * m.scale];
export const toFont = (m: ViewMatrix, [x, y]: Point): Point => [(x - m.x) / m.scale, (m.y - y) / m.scale];

/** Scales about a font point so that the point stays where it is on screen. */
export function zoomAbout(m: ViewMatrix, anchor: Point, factor: number): ViewMatrix {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, m.scale * factor));
  const [sx, sy] = toScreen(m, anchor);
  return {scale, x: sx - anchor[0] * scale, y: sy + anchor[1] * scale};
}

export type Rect = {x: number; y: number; w: number; h: number};

export function fitMatrix(bounds: Bounds, rect: Rect, padding = 24): ViewMatrix {
  const width = Math.max(bounds.xMax - bounds.xMin, 1), height = Math.max(bounds.yMax - bounds.yMin, 1);
  const scale = Math.max(MIN_SCALE, Math.min((rect.w - padding * 2) / width, (rect.h - padding * 2) / height));
  return {
    scale,
    x: rect.x + (rect.w - (bounds.xMin + bounds.xMax) * scale) / 2,
    y: rect.y + (rect.h + (bounds.yMin + bounds.yMax) * scale) / 2,
  };
}

/** The nearest mark within `radius` pixels, found through the inverse matrix. */
export function pointAt(m: ViewMatrix, marks: Mark[], screen: Point, radius = 6): number | null {
  const [fx, fy] = toFont(m, screen);
  let best: number | null = null, distance = radius / m.scale;
  marks.forEach((mark, index) => {
    const d = Math.hypot(mark.at[0] - fx, mark.at[1] - fy);
    if (d <= distance && (best === null || d < distance)) { best = index; distance = d; }
  });
  return best;
}

export type BrowserAction =
  | {type: "glyph"; index: number}
  | {type: "glyphBy"; delta: number}
  | {type: "zoom"; factor: number; at?: Point}
  | {type: "pan"; dx: number; dy: number}
  | {type: "fit"}
  | {type: "pointAt"; at: Point}
  | {type: "pointBy"; delta: number}
  | {type: "clearPoint"}
  | {type: "pair"; index: number | null}
  | {type: "pairBy"; delta: number}
  | {type: "menu"; menu: MenuId | null}
  | {type: "tool"; tool: Tool}
  | {type: "show"; layer: Layer}
  | {type: "panelScroll"; lines: number}
  | {type: "details"}
  | {type: "scroll"; rows: number}
  | {type: "resize"; width: number; height: number}
  | {type: "character"; text: string}
  | {type: "cancel"};
export type MenuId = "view" | "select";
export type Tool = "select" | "pan";
export type Layer = GuideGroup | "points" | "handles";
/** What the user switched; the rest follows the glyph (ADR 0364). */
export type Layers = Readonly<Partial<Record<Layer, boolean>>>;
export const layerShown = (state: Pick<BrowserState, "view" | "glyph" | "layers">, layer: Layer): boolean => {
  const glyph = state.view.glyphs[state.glyph];
  return state.layers[layer] ?? (layer === "points" || layer === "handles" || (!!glyph && shownByDefault(state.view, glyph, layer)));
};

export type BrowserState = {
  view: FontBatchView;
  width: number;
  height: number;
  /** Index into view.glyphs. */
  glyph: number;
  matrix: ViewMatrix;
  /** Index into glyphMarks of the glyph. */
  point: number | null;
  /** Index into pairsOf of the glyph. */
  pair: number | null;
  listTop: number;
  menu: MenuId | null;
  tool: Tool;
  layers: Layers;
  panelTop: number;
  /** Whether the panel names the source tables of the guides. */
  details: boolean;
  notice: string | null;
  closed: boolean;
  /** Always null: browsing publishes no edited font (ADR 0251 I2). */
  published: null;
};

export const ROW = 22, LINE = 20;
const MENU_HEIGHT = 24, TOOLBAR_HEIGHT = 32;

export const menuDefinitions: {id: MenuId; label: string; items: {label: string; action: BrowserAction}[]}[] = [
  {id: "view", label: "表示", items: [
    {label: "拡大", action: {type: "zoom", factor: 2}},
    {label: "縮小", action: {type: "zoom", factor: 0.5}},
    {label: "全体を表示", action: {type: "fit"}},
    {label: "x ハイトとキャップハイト", action: {type: "show", layer: "heights"}},
    {label: "アセンダーとディセンダー", action: {type: "show", layer: "ascent"}},
    {label: "仮想ボディ", action: {type: "show", layer: "body"}},
    {label: "平均字面", action: {type: "show", layer: "face"}},
    {label: "縦組みの送り", action: {type: "show", layer: "vertical"}},
    {label: "点", action: {type: "show", layer: "points"}},
    {label: "ハンドル", action: {type: "show", layer: "handles"}},
    {label: "基準の値の出どころ", action: {type: "details"}},
  ]},
  {id: "select", label: "選択", items: [
    {label: "前の字形", action: {type: "glyphBy", delta: -1}},
    {label: "次の字形", action: {type: "glyphBy", delta: 1}},
    {label: "次の点", action: {type: "pointBy", delta: 1}},
    {label: "点の選択を外す", action: {type: "clearPoint"}},
    {label: "次のペア", action: {type: "pairBy", delta: 1}},
  ]},
];

export const toolDefinitions: {label: string; action: BrowserAction}[] = [
  {label: "選択", action: {type: "tool", tool: "select"}},
  {label: "移動", action: {type: "tool", tool: "pan"}},
  {label: "拡大", action: {type: "zoom", factor: 2}},
  {label: "縮小", action: {type: "zoom", factor: 0.5}},
  {label: "全体", action: {type: "fit"}},
];

export type PanelLine = {text: string; heading?: boolean; pair?: number; action?: BrowserAction};

/** The margins around the drawing hold the names, so that no text lies over the glyph. */
export const MARGIN = {left: 80, right: 70, bottom: 18} as const;

export function browserLayout(width: number, height: number) {
  const top = MENU_HEIGHT + TOOLBAR_HEIGHT;
  const listWidth = Math.min(200, Math.max(120, Math.round(width * 0.22)));
  const panelWidth = Math.min(260, Math.max(160, Math.round(width * 0.28)));
  const list: Rect = {x: 0, y: top, w: listWidth, h: Math.max(0, height - top)};
  const panel: Rect = {x: Math.max(listWidth, width - panelWidth), y: top, w: Math.min(panelWidth, width - listWidth), h: Math.max(0, height - top)};
  const outline: Rect = {
    x: listWidth + MARGIN.left, y: top,
    w: Math.max(0, panel.x - listWidth - MARGIN.left - MARGIN.right), h: Math.max(0, height - top - MARGIN.bottom),
  };
  const menus = menuDefinitions.map((menu, index): Rect & {id: MenuId; label: string} =>
    ({id: menu.id, label: menu.label, x: 8 + index * 56, y: 0, w: 52, h: MENU_HEIGHT}));
  const tools = toolDefinitions.map((tool, index) => ({...tool, rect: {x: 8 + index * 60, y: MENU_HEIGHT + 4, w: 56, h: TOOLBAR_HEIGHT - 8}}));
  return {
    width, height, list, panel, outline, menus, tools,
    rows: Math.max(1, Math.floor(list.h / ROW)),
    menuItems(id: MenuId) {
      const anchor = menus.find(menu => menu.id === id)!;
      return menuDefinitions.find(menu => menu.id === id)!.items.map((item, index) =>
        ({...item, rect: {x: anchor.x, y: MENU_HEIGHT + index * 24, w: 216, h: 24}}));
    },
    panelLines,
  };
}
export type BrowserLayout = ReturnType<typeof browserLayout>;

const glyphAt = (state: BrowserState) => state.view.glyphs[state.glyph];

const units = (value: number) => String(Math.round(value * 100) / 100);
export const guideValue = (guide: Guide): string =>
  guide.shape === "line" ? units(guide.y)
  : guide.shape === "vertical" ? `${units(guide.yMax)} から ${units(guide.yMin)}`
  : `${units(guide.yMin)} から ${units(guide.yMax)}`;

/** True when an axis is away from its default, where the glyphs can only be viewed (ADR 0364). */
export const atOtherAxisValues = ({axes = [], axis_values: values = {}}: FontBatchView): boolean =>
  axes.some(axis => (values[axis.tag] ?? axis.default) !== axis.default);

/** Whether a command that switches the display is on; null for the other commands. */
export function switchedOn(state: BrowserState, action: BrowserAction): boolean | null {
  return action.type === "show" ? layerShown(state, action.layer) : action.type === "details" ? state.details : null;
}

export const shownGuides = (state: BrowserState): Guide[] => {
  const glyph = glyphAt(state);
  return glyph ? guidesOf(state.view, glyph).filter(guide => layerShown(state, guide.group)) : [];
};

export function panelLines(state: BrowserState): PanelLine[] {
  const glyph = glyphAt(state);
  if (!glyph) return [{text: "このフェイスに字形がありません。"}];
  const p = glyphProperties(state.view, glyph);
  const lines: PanelLine[] = [
    {text: "プロパティ", heading: true},
    {text: `文字コード ${p.codes.join("、") || "なし"}`},
    {text: `グリフ ID ${p.id}`},
    {text: `名前 ${p.name ?? "なし"}`},
    {text: `UPM ${p.unitsPerEm}`},
    {text: `基線 y = ${p.baseline}`},
    {text: `送り幅 ${p.advance}`},
    {text: `左サイドベアリング ${p.leftSideBearing}`},
    {text: `右サイドベアリング ${p.rightSideBearing ?? "なし"}`},
    ...(p.verticalAdvance !== undefined ? [
      {text: `垂直送り ${p.verticalAdvance}`},
      {text: `上側サイドベアリング ${p.topSideBearing}`},
    ] : []),
    {text: `形式 ${p.format}`},
    ...(p.outline === "empty" ? [{text: "輪郭なし"}] : []),
    ...(p.outline === "unavailable" ? [{text: "この形式の輪郭を表示できません"}] : []),
  ];
  const mark = state.point === null ? undefined : glyphMarks(state.view, glyph)[state.point];
  if (mark) lines.push({text: `選択点 (${mark.at.map(value => Math.round(value * 100) / 100).join(", ")}) ${markLabel[mark.kind]}`});
  const guides = shownGuides(state);
  if (!state.view.metrics) lines.push({text: "基準", heading: true}, {text: "この ktav は基準の値を返しません"});
  if (guides.length) {
    lines.push({text: "基準", heading: true}, ...guides.flatMap(guide => [
      {text: `${guide.label} ${guideValue(guide)}${guide.estimated ? "（推定）" : ""}`},
      ...(state.details ? [{text: `  ${guide.source}`}] : []),
    ]));
    if (state.details) {
      const {typo, hhea, win} = state.view.metrics!;
      if (typo && (typo[0] !== hhea[0] || typo[1] !== hhea[1])) lines.push({text: `hhea の上下 ${hhea[0]}、${hhea[1]}`});
      if (win && typo && (typo[0] !== win[0] || typo[1] !== -win[1])) lines.push({text: `usWin の上下 ${win[0]}、${-win[1]}`});
    }
    lines.push({text: `${state.details ? "▾" : "▸"} 出どころ`, action: {type: "details"}});
  }
  if (p.components.length) {
    // A component takes two lines, so that its transform fits the panel.
    lines.push({text: "部品", heading: true}, ...p.components.flatMap(text => {
      const [name, ...rest] = text.split(" · ");
      return [{text: name!}, {text: `  ${rest.join(" · ")}`}];
    }));
    if (p.unresolved.length) lines.push({text: `配置できない部品 ${p.unresolved.join(", ")}`});
  }
  lines.push({text: "カーニングのペア", heading: true});
  if (atOtherAxisValues(state.view)) lines.push({text: "既定の軸の値でのカーニングです。"});
  if (state.view.positioning_unavailable) lines.push({text: state.view.positioning_unavailable});
  const pairs = pairsOf(state.view, glyph.id);
  if (!pairs.length) lines.push({text: "この字形に個別ペアはありません。"});
  pairs.forEach((pair, index) => lines.push({
    text: `${glyphLabel(state.view, pair.left)} → ${glyphLabel(state.view, pair.right)} · ${pair.x_advance}`,
    pair: index,
  }));
  if (state.view.conditional_pairs.length) {
    lines.push({text: `条件つきのペア ${state.view.conditional_pairs.length} 件`}, {text: "  （クラス・文脈・可変軸、一覧の外）"});
  }
  const target = state.pair === null ? undefined : pairs[state.pair];
  if (target) {
    const {before, after} = pairAdjustment(state.view, target);
    lines.push({text: "対象ペア", heading: true}, {text: `調整前の送り ${before}`}, {text: `調整後の送り ${after}`});
  }
  return lines;
}

export const markLabel = {on: "曲線上", off: "制御点", implied: "暗黙の中点"} as const;

export type Hit = {kind: "menu"; menu: MenuId | null} | {kind: "action"; action: BrowserAction} | {kind: "outline"; at: Point} | null;

const inside = (rect: Rect, [x, y]: Point) => x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;

export function hitTarget(state: BrowserState, layout: BrowserLayout, at: Point): Hit {
  if (state.menu) {
    const item = layout.menuItems(state.menu).find(candidate => inside(candidate.rect, at));
    if (item) return {kind: "action", action: item.action};
  }
  const menu = layout.menus.find(candidate => inside(candidate, at));
  if (menu) return {kind: "menu", menu: state.menu === menu.id ? null : menu.id};
  if (state.menu) return {kind: "menu", menu: null};
  const tool = layout.tools.find(candidate => inside(candidate.rect, at));
  if (tool) return {kind: "action", action: tool.action};
  if (inside(layout.list, at)) {
    const index = state.listTop + Math.floor((at[1] - layout.list.y) / ROW);
    return index < state.view.glyphs.length ? {kind: "action", action: {type: "glyph", index}} : null;
  }
  if (inside(layout.outline, at)) return {kind: "outline", at};
  if (inside(layout.panel, at)) {
    const line = layout.panelLines(state)[state.panelTop + Math.floor((at[1] - layout.panel.y - 8) / LINE)];
    if (line?.action) return {kind: "action", action: line.action};
    return line?.pair === undefined ? null : {kind: "action", action: {type: "pair", index: line.pair}};
  }
  return null;
}

function fitted(state: BrowserState): ViewMatrix {
  const layout = browserLayout(state.width, state.height);
  const glyph = glyphAt(state);
  const upm = state.view.units_per_em || 1000;
  const frame: Bounds = {xMin: 0, xMax: Math.max(glyph?.advance ?? 0, upm / 3), yMin: -upm * 0.2, yMax: upm * 0.8};
  const bounds = glyph ? boundsOf(glyphSegments(state.view, glyph).segments) : null;
  for (const guide of shownGuides(state)) {
    frame.yMin = Math.min(frame.yMin, guide.shape === "line" ? guide.y : guide.yMin);
    frame.yMax = Math.max(frame.yMax, guide.shape === "line" ? guide.y : guide.yMax);
  }
  const union = bounds ? {
    xMin: Math.min(frame.xMin, bounds.xMin), xMax: Math.max(frame.xMax, bounds.xMax),
    yMin: Math.min(frame.yMin, bounds.yMin), yMax: Math.max(frame.yMax, bounds.yMax),
  } : frame;
  return fitMatrix(union, layout.outline, 12);
}

const clampIndex = (index: number, length: number) => Math.min(Math.max(index, 0), Math.max(length - 1, 0));
const cycle = (current: number | null, delta: number, length: number) =>
  length === 0 ? null : current === null ? (delta > 0 ? delta - 1 : length + delta) % length : ((current + delta) % length + length) % length;

function selectGlyph(state: BrowserState, index: number): BrowserState {
  const glyph = clampIndex(index, state.view.glyphs.length);
  const rows = browserLayout(state.width, state.height).rows;
  const listTop = glyph < state.listTop ? glyph : glyph >= state.listTop + rows ? glyph - rows + 1 : state.listTop;
  const next = {...state, glyph, point: null, pair: null, listTop, panelTop: 0, menu: null, notice: null};
  return {...next, matrix: fitted(next)};
}

/** What the user chose to see, which outlives a dialog. */
export type GlyphDisplay = Pick<BrowserState, "layers" | "details">;

export function initialState(
  view: FontBatchView, width: number, height: number, {layers, details}: GlyphDisplay = {layers: {}, details: false},
): BrowserState {
  const preferred = view.characters["65"];
  const index = Math.max(0, view.glyphs.findIndex(glyph => glyph.id === preferred));
  const state: BrowserState = {
    view, width, height, glyph: index, matrix: {scale: 1, x: 0, y: 0}, point: null, pair: null, listTop: 0,
    menu: null, tool: "select", layers, panelTop: 0, details, notice: null, closed: false, published: null,
  };
  return selectGlyph(state, index);
}

export function step(state: BrowserState, action: BrowserAction): BrowserState {
  const glyph = glyphAt(state);
  const marks = () => glyph ? glyphMarks(state.view, glyph) : [];
  const closeMenu = {...state, menu: null};
  switch (action.type) {
    case "glyph": return selectGlyph(state, action.index);
    case "glyphBy": return selectGlyph(state, state.glyph + action.delta);
    case "zoom": {
      const mark = state.point === null ? undefined : marks()[state.point];
      const outline = browserLayout(state.width, state.height).outline;
      const anchor = action.at ? toFont(state.matrix, action.at)
        : mark ? mark.at : toFont(state.matrix, [outline.x + outline.w / 2, outline.y + outline.h / 2]);
      return {...closeMenu, matrix: zoomAbout(state.matrix, anchor, action.factor)};
    }
    case "pan": return {...closeMenu, matrix: {...state.matrix, x: state.matrix.x + action.dx, y: state.matrix.y + action.dy}};
    case "fit": return {...closeMenu, matrix: fitted(state)};
    case "pointAt": return {...closeMenu, point: pointAt(state.matrix, marks(), action.at)};
    case "pointBy": return {...closeMenu, point: cycle(state.point, action.delta, marks().length)};
    case "clearPoint": return {...closeMenu, point: null};
    case "pair": return {...closeMenu, pair: action.index};
    case "pairBy": return {...closeMenu, pair: cycle(state.pair, action.delta, glyph ? pairsOf(state.view, glyph.id).length : 0)};
    case "menu": return {...state, menu: action.menu};
    case "show": return {...closeMenu, layers: {...state.layers, [action.layer]: !layerShown(state, action.layer)}};
    case "details": return {...closeMenu, details: !state.details};
    case "panelScroll": {
      const visible = Math.floor((browserLayout(state.width, state.height).panel.h - 16) / LINE);
      return {...state, panelTop: clampIndex(state.panelTop + action.lines, Math.max(1, panelLines(state).length - visible + 1))};
    }
    case "tool": return {...closeMenu, tool: action.tool};
    case "scroll": {
      const rows = browserLayout(state.width, state.height).rows;
      return {...state, listTop: clampIndex(state.listTop + action.rows, Math.max(1, state.view.glyphs.length - rows + 1))};
    }
    case "resize": {
      const next = {...state, width: action.width, height: action.height};
      return {...next, matrix: fitted(next)};
    }
    case "character": {
      const codepoint = [...action.text].at(-1)?.codePointAt(0);
      if (codepoint === undefined) return state;
      const id = state.view.characters[String(codepoint)];
      const index = id === undefined ? -1 : state.view.glyphs.findIndex(candidate => candidate.id === id);
      return index < 0 ? {...state, notice: `${codeLabel(codepoint)} に対応する字形はありません。`} : selectGlyph(state, index);
    }
    case "cancel": return {...closeMenu, closed: true};
  }
}

/** The text that the off-screen live region reads for the current selection. */
export function describeState(state: BrowserState): string {
  const glyph = glyphAt(state);
  if (!glyph) return "このフェイスに字形がありません。";
  const p = glyphProperties(state.view, glyph);
  const parts = [
    `グリフ ${p.id}`, p.name ?? "", p.codes.join("、"), `送り幅 ${p.advance}`,
    `左サイドベアリング ${p.leftSideBearing}`, p.rightSideBearing === null ? "" : `右サイドベアリング ${p.rightSideBearing}`,
    ...(p.verticalAdvance !== undefined ? [`垂直送り ${p.verticalAdvance}`, `上側サイドベアリング ${p.topSideBearing}`] : []),
  ];
  if (p.outline === "empty") parts.push("輪郭なし", `形式 ${p.format}`);
  if (p.outline === "unavailable") parts.push("この形式の輪郭を表示できません"); // ADR 0189: not an error text
  if (p.components.length) parts.push(`部品 ${p.components.join(" / ")}`);
  const mark = state.point === null ? undefined : glyphMarks(state.view, glyph)[state.point];
  if (mark) parts.push(`点 ${state.point! + 1} (${mark.at.join(", ")}) ${markLabel[mark.kind]}`);
  const pair = state.pair === null ? undefined : pairsOf(state.view, glyph.id)[state.pair];
  if (pair) {
    const {before, after} = pairAdjustment(state.view, pair);
    parts.push(`${glyphLabel(state.view, pair.left)} → ${glyphLabel(state.view, pair.right)} · 調整前 ${before} · 調整後 ${after}`);
  }
  if (state.notice) parts.push(state.notice);
  return parts.filter(Boolean).join(" · ");
}
