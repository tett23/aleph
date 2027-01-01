// ADR 0364: the axis values of the glyph view, and the glyphs read again at them, without the DOM.
import { step, type BrowserAction, type BrowserState, type FontBatchView } from "./font-glyph-model.ts";
import { axisName, axisValue, formatAxisValue, type InspectAxis } from "./library-ktav-type-controls.ts";

export type AxisValues = Record<string, number>;
/** The glyphs of one request and the metrics, at the axis values of the request (ktav ADR 0091). */
export type GlyphsAt = Pick<FontBatchView, "glyphs" | "metrics">;
export type ReadGlyphs = (values: AxisValues, glyphs: number[]) => Promise<GlyphsAt>;
export type FaceName = {family: string; style: string};

export const defaultsOf = (axes: InspectAxis[]): AxisValues => Object.fromEntries(axes.map(axis => [axis.tag, axis.default]));
const sameValues = (axes: InspectAxis[], a: AxisValues, b: AxisValues) => axes.every(({tag}) => a[tag] === b[tag]);

/** One axis set from input; what rounds to the default is the default itself, so that it needs no reading. */
export function withAxis(axes: InspectAxis[], values: AxisValues, tag: string, input: string): AxisValues {
  const axis = axes.find(item => item.tag === tag);
  if (!axis) return values;
  const value = axisValue(axis, input, values[tag] ?? axis.default);
  return {...values, [tag]: formatAxisValue(value) === formatAxisValue(axis.default) ? axis.default : value};
}

/** The style name stands for the default values only, so at other values only the slant stays. */
export function glyphTitle({family, style}: FaceName, axes: InspectAxis[], values: AxisValues): string {
  const at = {...defaultsOf(axes), ...values};
  const atDefault = sameValues(axes, at, defaultsOf(axes));
  const name = [family, atDefault ? style : /Italic|Oblique/.exec(style)?.[0]].filter(Boolean).join(" ");
  const shown = axes.filter(axis => axis.tag === "wght" || at[axis.tag] !== axis.default);
  return `${name}${shown.length ? `（${axisValuesText(shown, at)}）` : " "}の字形`;
}

export const axisValuesText = (axes: InspectAxis[], values: AxisValues): string =>
  axes.map(axis => `${axisName(axis.tag)} ${formatAxisValue(values[axis.tag] ?? axis.default)}`).join("、");

/** The line in the place of the editor at other axis values. */
export const viewOnlyNote = (edits: number): string => "既定以外の軸の値では、閲覧だけできます。"
  + (edits ? `保存していない変更 ${edits} 件はこの表示に含めていません。既定に戻すと続けられます。` : "「既定に戻す」を押すと編集できます。");

/** The glyph, and the x and H whose tops stand for heights that the font does not state. */
export function glyphsToRead(view: FontBatchView, glyph: number): number[] {
  const letters = [
    ...(view.metrics?.x_height === null ? ["x"] : []), ...(view.metrics?.cap_height === null ? ["H"] : []),
  ].flatMap(letter => view.characters[String(letter.codePointAt(0))] ?? []);
  return [...new Set([glyph, ...letters])];
}

/** The font with the read glyphs in the place of those at the default values. */
export function viewAt(view: FontBatchView, values: AxisValues, at: GlyphsAt): FontBatchView {
  const read = new Map(at.glyphs.map(glyph => [glyph.id, glyph]));
  return {...view, glyphs: view.glyphs.map(glyph => read.get(glyph.id) ?? glyph), metrics: at.metrics, axis_values: values};
}

/** `glyph` is an index into the glyphs of the font. */
type Choice = {values: AxisValues; glyph: number};

/**
 * What the glyph view shows and what the user last chose. The two differ only while glyphs are read
 * at other axis values: the state, with its glyph and values, changes when they arrive.
 * One read runs at a time, and choices made meanwhile are skipped but for the last.
 */
export function createGlyphScreen(initial: BrowserState, axes: InspectAxis[], read: ReadGlyphs, host: {
  changed: () => void;
  /** `read` turns true at the start of each read and false when none is left. */
  reading: (reading: boolean) => void;
  failed: (values: AxisValues, error: unknown) => void;
}) {
  const source = initial.view;
  const defaults = defaultsOf(axes);
  // The font at the default values, with the edits of the editor.
  let edited = source;
  let state = initial;
  let shown: Choice = {values: defaults, glyph: initial.glyph};
  let wanted = shown;
  let running = false;
  let closed = false;
  const same = (a: Choice, b: Choice) => a.glyph === b.glyph && sameValues(axes, a.values, b.values);
  const isDefault = ({values}: Choice) => sameValues(axes, values, defaults);

  function show(choice: Choice, view: FontBatchView) {
    shown = choice;
    state = {...state, view};
    if (state.glyph !== choice.glyph) state = step(state, {type: "glyph", index: choice.glyph});
    host.changed();
  }
  async function readAt({values, glyph}: Choice): Promise<GlyphsAt> {
    const id = source.glyphs[glyph]!.id;
    const at = await read(values, glyphsToRead(source, id));
    if (!at.glyphs.some(item => item.id === id)) {
      throw new Error(`error[A07046]: ktav の結果にグリフ ${id} がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください`);
    }
    return at;
  }
  async function pump() {
    if (running) return;
    running = true;
    while (!closed && !same(wanted, shown)) {
      const target = wanted;
      host.reading(true);
      const result = await readAt(target).then(at => ({at}), (error: unknown) => ({error}));
      if (closed) return;
      // The user went back to what is shown, such as the default values.
      if (same(wanted, shown)) break;
      if ("at" in result) {
        if (target.glyph === wanted.glyph) show(target, viewAt(source, target.values, result.at));
      } else if (target === wanted) {
        wanted = shown;
        host.failed(target.values, result.error);
      }
    }
    running = false;
    host.reading(false);
  }
  function want(next: Choice) {
    if (same(next, wanted)) return;
    wanted = next;
    // The font was read whole at the default values.
    if (isDefault(next)) show(next, edited);
    else void pump();
  }

  return {
    state: () => state,
    /** The axis values of the picture. */
    values: () => shown.values,
    /** The axis values last chosen, which the sliders show. */
    wanted: () => wanted.values,
    atDefault: () => isDefault(shown),
    choose: (values: AxisValues) => want({...wanted, values}),
    dispatch(action: BrowserAction) {
      const moves = action.type === "glyph" || action.type === "glyphBy" || action.type === "character";
      if (moves && !isDefault(wanted)) {
        // The next glyph counts from the one last chosen, which may not have arrived.
        const next = step({...state, glyph: wanted.glyph}, action);
        if (next.glyph !== wanted.glyph) {
          state = {...state, menu: null, notice: null};
          want({...wanted, glyph: next.glyph});
        } else state = next.glyph === state.glyph ? next : {...state, notice: next.notice};
      } else {
        state = step(state, action);
        shown = {...shown, glyph: state.glyph};
        if (moves) wanted = shown;
      }
      host.changed();
    },
    /** The font at the default values after an edit. */
    edit(view: FontBatchView) {
      edited = view;
      if (isDefault(shown)) state = {...state, view};
      host.changed();
    },
    close() {
      closed = true;
      state = step(state, {type: "cancel"});
    },
  };
}
