// ADR 0198: the features and axes of a specimen face, read with `ktav font inspect`,
// and the Sofel request they make.
import { withCause } from "./messages.ts";
import { esc } from "./esc.ts";
import { selectMenuHtml } from "./ui/select-menu.ts";

export type InspectAxis = {tag: string; min: number; default: number; max: number};
type FeatureRef = {tag: string | null};
type Language = {required: FeatureRef | null; features: FeatureRef[]};
type LayoutTable = {status: "missing" | "unreadable" | "present"; complete: boolean; scripts: {languages: Language[]}[]};
export type InspectFace = {axes: InspectAxis[]; gsub: LayoutTable | null; gpos: LayoutTable | null};
export type FeatureChoice = "default" | "on" | "off";

const unreadable = () => new Error("error[A07162]: ktav の結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください");
const record = (value: unknown): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw unreadable();
  return value as Record<string, unknown>;
};
const list = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw unreadable();
  return value;
};
const finite = (value: unknown) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw unreadable();
  return value;
};
const featureRef = (value: unknown): FeatureRef => {
  const tag = record(value).tag;
  if (tag !== null && typeof tag !== "string") throw unreadable();
  return {tag};
};
const layoutTable = (value: unknown): LayoutTable | null => {
  if (value === null) return null;
  const table = record(value);
  if (table.status !== "missing" && table.status !== "unreadable" && table.status !== "present") throw unreadable();
  return {
    status: table.status,
    complete: table.complete !== false,
    scripts: list(table.scripts ?? []).map(script => ({
      languages: list(record(script).languages ?? []).map(language => {
        const fields = record(language);
        return {
          required: fields.required === null || fields.required === undefined ? null : featureRef(fields.required),
          features: list(fields.features ?? []).map(featureRef),
        };
      }),
    })),
  };
};

// One face of the inspect result, checked; malformed output throws.
export function readInspectFace(value: unknown): InspectFace {
  const face = record(value);
  return {
    axes: list(face.axes).map(axis => {
      const fields = record(axis);
      if (typeof fields.tag !== "string") throw unreadable();
      const [min, defaultValue, max] = [finite(fields.min), finite(fields.default), finite(fields.max)];
      return {tag: fields.tag, min, default: defaultValue, max};
    }),
    gsub: layoutTable(face.gsub),
    gpos: layoutTable(face.gpos),
  };
}

const presentTables = (face: InspectFace) =>
  [face.gsub, face.gpos].filter((table): table is LayoutTable => table?.status === "present");

// I1: the non-null tags of GSUB and GPOS, once each, in ascending order.
export function featureTags(face: InspectFace): string[] {
  const tags = presentTables(face).flatMap(table => table.scripts.flatMap(script => script.languages.flatMap(language =>
    [language.required, ...language.features].flatMap(ref => ref?.tag == null ? [] : [ref.tag]))));
  return [...new Set(tags)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

// I8: the reasons the fold shows for one inspect result.
export function inspectReasons(face: InspectFace): string[] {
  const missingTable = face.gsub === null || face.gpos === null;
  const unreadableReasons = ([["GSUB", face.gsub], ["GPOS", face.gpos]] as const)
    .flatMap(([name, table]) => table?.status === "unreadable" ? [`${name} を読めません`] : []);
  const partial = presentTables(face).some(table => !table.complete);
  const empty = !missingTable && unreadableReasons.length === 0 && featureTags(face).length === 0 && face.axes.length === 0;
  return [
    ...missingTable ? ["機能の一覧を読めません"] : [],
    ...unreadableReasons,
    ...partial ? ["機能の一覧は途中までです"] : [],
    ...empty ? ["このフェイスには OpenType の機能も可変軸もありません"] : [],
  ];
}

// Japanese names of registered OpenType Layout tags (OpenType Layout tag registry).
const featureNames: Record<string, string> = {
  aalt: "すべての代替字", afrc: "縦組みの分数", calt: "前後関係に依存する字形", case: "大文字に合わせた形",
  ccmp: "字形の合成と分解", clig: "前後関係に依存する合字", dlig: "任意の合字", expt: "略字", frac: "分数",
  fwid: "全角", halt: "半角幅", hist: "歴史的な字形", hkna: "横書き用のかな", hlig: "歴史的な合字", hwid: "半角",
  ital: "イタリック", jp04: "JIS2004 の字形", jp78: "JIS78 の字形", jp83: "JIS83 の字形", jp90: "JIS90 の字形",
  kern: "カーニング", liga: "標準の合字", lnum: "ライニング数字", locl: "地域の字形", mark: "マークの配置",
  mkmk: "マークどうしの配置", nlck: "印刷標準字体", onum: "オールドスタイル数字", ordn: "序数", palt: "プロポーショナル幅",
  pnum: "プロポーショナル数字", ruby: "ルビ用の字形", salt: "様式の代替字", sinf: "科学用の下付き", smcp: "スモールキャップ",
  subs: "下付き", sups: "上付き", swsh: "スワッシュ", titl: "タイトル用の字形", tnum: "等幅数字", trad: "繁体字",
  vert: "縦書きの字形", vhal: "縦書きの半角幅", vkna: "縦書き用のかな", vpal: "縦書きのプロポーショナル幅",
  vrt2: "縦書きの字形と回転", zero: "スラッシュ付きのゼロ",
};

export function featureName(tag: string): string | undefined {
  const numbered = /^(ss|cv)(\d\d)$/.exec(tag);
  if (numbered) {
    const n = Number(numbered[2]);
    if (numbered[1] === "ss" && n >= 1 && n <= 20) return `スタイルセット ${n}`;
    if (numbered[1] === "cv" && n >= 1 && n <= 99) return `字形の変種 ${n}`;
    return undefined;
  }
  return Object.hasOwn(featureNames, tag) ? featureNames[tag] : undefined;
}

export const featureLabel = (tag: string) => {
  const name = featureName(tag);
  return name ? `${tag} ${name}` : tag;
};

const axisNames: Record<string, string> = {wght: "太さ", wdth: "幅", ital: "イタリック", slnt: "傾き", opsz: "光学サイズ"};
/** The name of an axis in a sentence: 太さ, or the tag when it has no registered name. */
export const axisName = (tag: string) => Object.hasOwn(axisNames, tag) ? axisNames[tag]! : tag;
export const axisLabel = (tag: string) => Object.hasOwn(axisNames, tag) ? `${tag} ${axisNames[tag]}` : tag;

// I2: the features that are not 既定, in list order; undefined when there are none.
export function featuresArgument(tags: string[], choices: ReadonlyMap<string, FeatureChoice>): string | undefined {
  const items = tags.flatMap(tag => {
    const choice = choices.get(tag);
    return choice === "on" ? [tag] : choice === "off" ? [`-${tag}`] : [];
  });
  return items.length ? items.join(",") : undefined;
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const clamp = (axis: InspectAxis, value: number) => Math.min(axis.max, Math.max(axis.min, round2(value)));

// I3: input rounded to two decimal places and kept within the range; a non-number keeps
// the previous value.
export function axisValue(axis: InspectAxis, input: string, previous: number): number {
  if (input.trim() === "") return previous;
  const value = Number(input);
  return Number.isFinite(value) ? clamp(axis, value) : previous;
}

// The shortest decimal of a value rounded to two places ("700", "12.5").
export const formatAxisValue = (value: number) => String(round2(value));

// I3: the axes whose value differs from the default, in the order of `axes`.
export function variationsArgument(axes: InspectAxis[], values: ReadonlyMap<string, number>): string | undefined {
  const items = axes.flatMap(axis => {
    const value = clamp(axis, values.get(axis.tag) ?? axis.default);
    return value === clamp(axis, axis.default) ? [] : [`${axis.tag}=${formatAxisValue(value)}`];
  });
  return items.length ? items.join(",") : undefined;
}

export type TypeState =
  | {kind: "idle" | "busy"}
  | {kind: "failed"; message: string}
  | {kind: "ready"; face: InspectFace; features: string[]; reasons: string[]};
export type ShapingRequest = {features?: string; variations?: string};

// The fold's state for the shown face: the list (I6), the choices, the axis values and
// the style chosen through axes.
export function createTypeControls(inspect: (path: string, face: number) => Promise<unknown>, changed: () => void) {
  let sequence = 0;
  let state: TypeState = {kind: "idle"};
  let choices = new Map<string, FeatureChoice>();
  let values = new Map<string, number>();
  let style: number | undefined;
  const axes = () => state.kind === "ready" ? state.face.axes : [];
  const valueOf = (tag: string) => values.get(tag) ?? axes().find(item => item.tag === tag)?.default ?? 0;
  const clear = () => {
    choices = new Map();
    values = new Map();
    style = undefined;
  };
  const publish = (next: TypeState) => {
    state = next;
    changed();
  };
  return {
    state: () => state,
    reset() {
      sequence++;
      clear();
      publish({kind: "idle"});
    },
    async load(path: string, face: number) {
      const request = ++sequence;
      clear();
      publish({kind: "busy"});
      try {
        const read = readInspectFace(await inspect(path, face));
        if (request === sequence) publish({kind: "ready", face: read, features: featureTags(read), reasons: inspectReasons(read)});
      } catch (error) {
        if (request === sequence) publish({kind: "failed", message: error instanceof Error ? error.message : String(error)});
      }
    },
    choice: (tag: string): FeatureChoice => choices.get(tag) ?? "default",
    choose(tag: string, choice: FeatureChoice) {
      choices.set(tag, choice);
    },
    value: valueOf,
    // Sets an axis from input and returns the value it keeps.
    setValue(tag: string, input: string) {
      const axis = axes().find(item => item.tag === tag);
      if (!axis) return 0;
      const value = axisValue(axis, input, valueOf(tag));
      values.set(tag, value);
      return value;
    },
    // A style made with axes: its values go to the sliders; other axes and features stay.
    applyStyle(index: number, styleAxes: Record<string, number>) {
      style = index;
      for (const [tag, value] of Object.entries(styleAxes)) {
        const axis = axes().find(item => item.tag === tag);
        if (axis) values.set(tag, clamp(axis, value));
      }
    },
    style: () => style,
    // 機能と可変軸を既定に戻す (I9).
    restore() {
      clear();
    },
    request(): ShapingRequest {
      if (state.kind !== "ready") return {};
      const features = featuresArgument(state.features, choices);
      const variations = variationsArgument(state.face.axes, values);
      return {...features ? {features} : {}, ...variations ? {variations} : {}};
    },
  };
}
export type TypeControls = ReturnType<typeof createTypeControls>;

const choiceLabels: [FeatureChoice, string][] = [["default", "既定"], ["on", "オン"], ["off", "オフ"]];

// The body of the folded 機能と可変軸 (I8).
export function typeControlsMarkup(specimenReady: boolean, controls: TypeControls): string {
  const state = controls.state();
  if (!specimenReady || state.kind === "idle") return "<p>見本を取得すると、機能と可変軸を指定できます</p>";
  if (state.kind === "busy") return '<p role="status">機能と可変軸を読んでいます…</p>';
  if (state.kind === "failed") return `<p>${esc(withCause("error[A07193]: このフェイスの機能と可変軸を読めませんでした。フォントを選びなおしてください", state.message))}</p>`;
  if (state.kind !== "ready") return "<p>見本を取得すると、機能と可変軸を指定できます</p>";
  const reasons = state.reasons.map(reason => `<p>${esc(reason)}</p>`).join("");
  const features = state.features.length ? `<fieldset class="ktav-features"><legend>機能</legend>${state.features.map(tag => {
    const label = esc(featureLabel(tag));
    return `<label class="ktav-feature"><span>${label}</span>${selectMenuHtml({
      attrs: `data-ktav-feature="${esc(tag)}"`,
      ariaLabel: featureLabel(tag),
      value: controls.choice(tag),
      options: choiceLabels.map(([value, text]) => ({ value, label: text, selected: controls.choice(tag) === value })),
    })}</label>`;
  }).join("")}</fieldset>` : "";
  const axes = state.face.axes.length ? `<fieldset class="ktav-axes"><legend>可変軸</legend>${state.face.axes.map(axis => {
    const label = esc(axisLabel(axis.tag));
    const value = formatAxisValue(controls.value(axis.tag));
    const range = `最小 ${formatAxisValue(axis.min)} · 既定 ${formatAxisValue(axis.default)} · 最大 ${formatAxisValue(axis.max)}`;
    return `<div class="ktav-axis"><span>${label}</span>
      <input type="range" min="${axis.min}" max="${axis.max}" step="1" value="${value}" data-ktav-axis-range="${esc(axis.tag)}" aria-label="${label}">
      <input type="number" min="${axis.min}" max="${axis.max}" step="0.01" value="${value}" data-ktav-axis-number="${esc(axis.tag)}" aria-label="${label} の値">
      <small>${range}</small></div>`;
  }).join("")}</fieldset>` : "";
  return `${reasons}${features}${axes}<button type="button" data-ktav-types-reset>機能と可変軸を既定に戻す</button>`;
}

// The wait before redrawing after a feature or axis change: 1,000 ms after the last
// change, as for the sample text (ADR 0166).
export function debounceRedraw(draw: () => void, delayMs = 1000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    schedule() {
      clearTimeout(timer);
      timer = setTimeout(draw, delayMs);
    },
    cancel() {
      clearTimeout(timer);
    },
  };
}
