import { withCause } from "./messages.ts";
import { esc } from "./esc.ts";
import { mountFontBatchInspector, type AxisValues, type FontBatchView, type GlyphsAt } from "./font-batch-inspect.ts";
import type { Batch, BatchApplyResult } from "./font-batch-session.ts";
import { decodeSpecimenLine, lineCanvas, mountSofelSpecimen } from "./font-specimen-canvas.ts";
import { defaultSample } from "./font-specimens.ts";
import { createTypeControls, debounceRedraw, formatAxisValue, typeControlsMarkup, type FeatureChoice, type InspectAxis } from "./library-ktav-type-controls.ts";
import { mountSelectMenus, selectMenuHtml, setSelectOptions, type SelectOption, type SelectTriggerElement } from "./ui/select-menu.ts";

const originLabels = {
  catalog: "カタログ",
  local: "手元のフォント",
  import: "取り込み済み",
  system: "システムフォント",
};

export type KtavSource = "all" | keyof typeof originLabels;
export const ktavSearchSources: [KtavSource, string][] = [
  ["all", "すべて"], ["catalog", originLabels.catalog], ["local", "手元のフォント（登録・取り込み）"],
  ["import", originLabels.import], ["system", originLabels.system],
];
const searchSources = ktavSearchSources;
export type KtavFontEntry = {
  id: string;
  family: string;
  style: string;
  version?: string | null;
  origin?: keyof typeof originLabels;
  source?: string | null;
  license_kind?: string | null;
  license_unconfirmed?: boolean;
  // ADR 0167: whether ktav can read the file, where the edition already lies, and
  // whether Aleph found a file of the same edition and face to draw the family with.
  available?: boolean;
  acquired?: Acquired[];
  drawable?: boolean;
};
type Catalog = { fonts: KtavFontEntry[]; catalog_available: boolean };
type Acquired = "installed" | "added" | "specimen";

// Lucide icons (ISC; docs/adr/0003), inlined so this module also loads outside Vite.
const svg = (body: string) => `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const acquiredIcons: [Acquired, string, string][] = [
  ["installed", "インストール済み", svg('<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>')],
  ["added", "追加済み", svg('<rect width="8" height="18" x="3" y="3" rx="1"/><path d="M7 3v18"/><path d="M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z"/>')],
  ["specimen", "見本取得済み", svg('<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>')],
];

const acquiredMarkup = (font: KtavFontEntry) => acquiredIcons.filter(([state]) => font.acquired?.includes(state))
  .map(([, label, image]) => `<span class="ktav-acquired" role="img" aria-label="${label}" title="${label}">${image}</span>`).join("");

export function fontRowMarkup(font: KtavFontEntry, index: number, selected: boolean, searchView: boolean) {
  const unavailable = font.available === false;
  const icons = acquiredMarkup(font);
  const origin = searchView ? `<span>${font.origin ? esc(originLabels[font.origin] ?? "不明") : "不明"}</span>` : "";
  return `<button type="button" class="ktav-font-row${unavailable ? " ktav-font-row-unavailable" : ""}" data-ktav-font="${index}"${unavailable ? " disabled" : ""} aria-pressed="${selected}">
        <strong class="ktav-family"${font.drawable && !unavailable ? " data-ktav-drawable" : ""}><span data-ktav-family-text>${esc(font.family)}</span>${icons ? `<span class="ktav-acquired-icons">${icons}</span>` : ""}</strong><span>${esc(font.style)}${unavailable ? '<small class="ktav-unavailable-reason">フォントのファイルを読めません</small>' : ""}</span><span>${esc(ktavLicenseText(font))}</span>${origin}</button>`;
}

// Draw family names one row after another, stopping when a newer search replaces the rows.
export async function drawFamilyNames(fonts: KtavFontEntry[], request: (id: string) => Promise<string | null>,
  paint: (index: number, image: string) => void, current: () => boolean) {
  for (const [index, font] of fonts.entries()) {
    if (!current()) return;
    if (!font.drawable || font.available === false) continue;
    const image = await request(font.id).catch(() => null);
    if (!current()) return;
    if (image) paint(index, image);
  }
}

export const isKtavFontDrop = (path: string): boolean => /\.(ttf|otf|ttc|otc)$/i.test(path);

export const ktavLicenseText = (font: Pick<KtavFontEntry, "license_unconfirmed" | "license_kind">): string =>
  font.license_unconfirmed ? "未確認" : font.license_kind ?? "未確認";

type OnWaiting = (waiting: boolean) => void;

// `channel` makes the Tauri channel through which Rust tells that the search waits for another font operation (ADR 0327).
export const ktavSearch = (
  invoke: (command: string, args: {query: string; source: KtavSource; waiting?: unknown}) => Promise<Catalog>,
  channel?: (onWaiting: OnWaiting) => unknown,
) => (query: string, source: KtavSource, onWaiting?: OnWaiting) => invoke("library_ktav_search", {
  query: query.trim(), source, ...channel && onWaiting ? {waiting: channel(onWaiting)} : {},
});

/** How long a search may take, its wait for other font operations included (docs/budgets.md, ADR 0327).
 * src-tauri/src/ktav_library.rs has the same limit. */
export const ktavSearchLimitSeconds = 10;

const searchFailed = (error: unknown) => withCause("error[A07188]: フォントを検索できませんでした。「もう一度検索」を押してください", error);

/** Runs one search and shows its state until it answers, fails or reaches the limit (ADR 0327).
 * Gives the answer, or undefined when there is none to list; what comes after the limit, or after
 * `current` turned false, is dropped. */
export async function searchWithin(
  search: (onWaiting: OnWaiting) => Promise<Catalog>,
  show: (text: string, retry: boolean) => void,
  current: () => boolean,
  limitMs = ktavSearchLimitSeconds * 1000,
): Promise<Catalog | undefined> {
  let open = true;
  let waited = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const live = () => open && current();
  const searching = () => show("検索しています…", false);
  searching();
  const late = new Promise<"late">(resolve => { timer = setTimeout(() => resolve("late"), limitMs); });
  try {
    const result = await Promise.race([late, search(waiting => {
      waited = waiting;
      if (!live()) return;
      if (waiting) show("ほかのフォントの操作が終わるのを待っています…", false);
      else searching();
    })]);
    if (!live()) return undefined;
    if (result !== "late") return result;
    show(`error[A07189]: 検索が ${limitMs / 1000} 秒で終わりませんでした。${waited ? "ほかのフォントの操作が終わるのを待っていました。" : ""}「もう一度検索」を押してください`, true);
  } catch (error) {
    if (live()) show(searchFailed(error), true);
  } finally {
    open = false;
    clearTimeout(timer);
  }
  return undefined;
}

type Specimen = {path: string; face: number};
type SpecimenState =
  | {kind: "idle" | "busy"}
  | {kind: "ready"} & Specimen
  | {kind: "failed"; message: string};

export function createCatalogSpecimenLoader(fetch: (id: string) => Promise<Specimen>, show: (state: SpecimenState) => void) {
  let sequence = 0;
  let state: SpecimenState = {kind:"idle"};
  const publish = (next: SpecimenState) => {
    state = next;
    show(next);
  };
  return {
    state: () => state,
    reset() {
      sequence++;
      publish({kind:"idle"});
    },
    async load(id: string) {
      const request = ++sequence;
      publish({kind:"busy"});
      try {
        const result = await fetch(id);
        if (sequence === request) publish({kind:"ready", ...result});
      } catch (error) {
        if (sequence === request) publish({kind:"failed", message:String(error)});
      }
    },
  };
}

// Whether selecting a row reads its specimen without the 見本をダウンロード button: an
// imported font, or a catalog edition already fetched or added (ADR 0220 I2).
export const opensSpecimen = (font: KtavFontEntry): boolean => font.origin === "import"
  || (font.origin === "catalog" && !!font.acquired?.some(state => state === "specimen" || state === "added"));

// What selecting a row does with the specimen: `load` comes from a style switch on a
// shown specimen, `changed` from another row, and `failed` from the last attempt.
export function selectionStep(font: KtavFontEntry | undefined, {changed, load, failed}: {changed: boolean; load: boolean; failed: boolean}): "load" | "reset" | "render" {
  if (font && (opensSpecimen(font) || load) && (changed || failed)) return "load";
  return changed ? "reset" : "render";
}

// The acquisition states of a catalog row after a fetched specimen or an addition,
// without searching again (ADR 0220). A fetch of an added edition uses the added copy,
// so it does not make the row 見本取得済み.
export function acquiredAfter(acquired: Acquired[] | undefined, event: "specimen" | "added"): Acquired[] {
  const states = new Set(acquired ?? []);
  if (event === "added" || !states.has("added")) states.add(event);
  return acquiredIcons.map(([state]) => state).filter(state => states.has(state));
}

// ADR 0169: styles from the real faces of the selected family. ADR 0198: a style
// without a real face comes from the axes of the selected face, once they are read.
type StyleSlot = "Regular" | "Bold" | "Italic" | "Bold Italic";
const styleSlots: StyleSlot[] = ["Regular", "Bold", "Italic", "Bold Italic"];
const slotOf = (style: string): StyleSlot | undefined => {
  const name = style.trim().toLowerCase();
  const italic = /\b(italic|oblique)\b/.test(name);
  const rest = name.replace(/\b(italic|oblique)\b/g, "").trim();
  const bold = rest === "bold";
  if (rest !== "" && !bold && !/^(regular|normal|book|roman|plain)$/.test(rest)) return undefined;
  return bold ? (italic ? "Bold Italic" : "Bold") : italic ? "Italic" : "Regular";
};
// `axes` are the axis values a style made with axes sets on the selected face.
export type FamilyStyle = {label: string; font: KtavFontEntry | undefined; current: boolean; axes?: Record<string, number>};

// The axis values of a style on the selected face, by the table of ADR 0198, or
// undefined when its axes cannot make it.
function axisStyle(slot: StyleSlot, own: StyleSlot, axes: InspectAxis[]): Record<string, number> | undefined {
  const italic = own === "Italic" || own === "Bold Italic";
  const holds = (tag: string, value: number) => axes.some(axis => axis.tag === tag && axis.min <= value && value <= axis.max);
  const wght = axes.find(axis => axis.tag === "wght");
  const slanted: Record<string, number> | undefined = italic ? {} : holds("ital", 1) ? {ital: 1} : undefined;
  switch (slot) {
    case "Regular": return !italic && wght ? {wght: wght.default} : undefined;
    case "Bold": return !italic && holds("wght", 700) ? {wght: 700} : undefined;
    case "Italic": return slanted;
    case "Bold Italic": return slanted && holds("wght", 700) ? {wght: 700, ...slanted} : undefined;
  }
}

export function familyStyles(fonts: KtavFontEntry[], selected: KtavFontEntry, axes?: InspectAxis[]): FamilyStyle[] {
  const faces = fonts.filter(font => font.family === selected.family && font.origin === selected.origin
    && (font.version ?? null) === (selected.version ?? null) && font.available !== false);
  const own = slotOf(selected.style);
  const slots = styleSlots.map(slot => {
    const face = slot === own ? selected : faces.find(face => slotOf(face.style) === slot);
    const made = own && axes && (slot === own || !face) ? axisStyle(slot, own, axes) : undefined;
    const style: FamilyStyle = {label: slot, font: face ?? (made ? selected : undefined), current: slot === own};
    return made ? {...style, axes: made} : style;
  });
  return own ? slots : [{label: selected.style, font: selected, current: true}, ...slots];
}

// `chosen` is the style chosen through axes, which replaces the face's own style.
export const styleOptionsMarkup = (styles: FamilyStyle[], chosen?: number) => styles.map((style, i) =>
  `<option value="${i}"${(chosen === undefined ? style.current : i === chosen) ? " selected" : ""}${style.font ? "" : " disabled"}>${esc(style.label)}</option>`).join("");

const styleSelectOptions = (styles: FamilyStyle[], chosen?: number): SelectOption[] => styles.map((style, i) => ({
  value: String(i),
  label: style.label,
  selected: chosen === undefined ? style.current : i === chosen,
  disabled: !style.font,
}));

export type KtavCatalogStatus = {
  path: string;
  is_default: boolean;
  catalog_available: boolean;
  catalog_bytes: number | null;
};

export function formatKtavCatalogStatus(status: KtavCatalogStatus): string {
  const kind = status.is_default ? "OS 既定" : "明示設定";
  const file = status.catalog_available && status.catalog_bytes !== null
    ? `current.zip あり（${formatCacheSize(status.catalog_bytes)}、${status.catalog_bytes.toLocaleString("en-US")} バイト）`
    : "current.zip なし";
  return `${esc(status.path)}（${kind}）<br>${file}`;
}

export const emptyCatalogMarkup = (source: KtavSource, available: boolean): string =>
  source === "catalog" && !available ? "<p>カタログを取得するとフォントを検索できます。</p>" : "<p>一致するフォントはありません。</p>";

// ADR 0171: the size of the shared library's specimen cache, in the 共有アセット header.
export function formatCacheSize(bytes: number) {
  if (bytes < 1024) return `${bytes.toLocaleString("en-US")} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

export function createSpecimenCacheControl(
  actions: {size: () => Promise<number>; clear: () => Promise<number>},
  view: {text: (value: string) => void; busy: (value: boolean) => void},
) {
  let sequence = 0;
  const show = (request: number, bytes: number) => {
    if (request === sequence) view.text(`見本のキャッシュ ${formatCacheSize(bytes)}`);
  };
  const fail = (request: number, error: unknown) => {
    if (request === sequence) view.text(withCause("error[A07190]: 見本のキャッシュの容量を読めませんでした。ライブラリを開きなおしてください", error));
  };
  return {
    async refresh() {
      const request = ++sequence;
      try { show(request, await actions.size()); } catch (error) { fail(request, error); }
    },
    async clear() {
      const request = ++sequence;
      view.busy(true);
      view.text("見本のキャッシュを削除しています…");
      try { show(request, await actions.clear()); } catch (error) { fail(request, error); }
      finally { view.busy(false); }
    },
  };
}

// The detail specimen waits for typing and IME conversion to settle (ADR 0166).
export const catalogSampleDelayMs = 1000;

type SampleView = { draw(text: string): unknown; cancel(): void };

// ADR 0234: the sample field is as tall as its wrapped lines, never under two, and
// follows every edit and every change of its width. `scroller` keeps its scroll
// position while the field is briefly collapsed to measure. Returns the stop.
export function fitSampleField(input: HTMLTextAreaElement, scroller: HTMLElement): () => void {
  const px = (value: string) => Number.parseFloat(value) || 0;
  let width = -1;
  const fit = () => {
    const style = getComputedStyle(input);
    const lineHeight = px(style.lineHeight);
    if (!lineHeight) return;
    const padding = px(style.paddingTop) + px(style.paddingBottom);
    const border = px(style.borderTopWidth) + px(style.borderBottomWidth);
    const top = scroller.scrollTop;
    input.style.height = "0px";
    const lines = Math.max(2, Math.round((input.scrollHeight - padding) / lineHeight));
    input.style.height = `${lines * lineHeight + padding + border}px`;
    scroller.scrollTop = top;
    width = input.clientWidth;
  };
  input.addEventListener("input", fit);
  // Fitting inside the observer would change the observed box again in the same
  // frame, so a new width is fitted in the next frame.
  let frame = 0;
  const observer = typeof ResizeObserver === "function"
    ? new ResizeObserver(() => {
      if (input.clientWidth === width || frame) return;
      frame = requestAnimationFrame(() => { frame = 0; fit(); });
    })
    : undefined;
  observer?.observe(input);
  fit();
  return () => {
    input.removeEventListener("input", fit);
    observer?.disconnect();
    cancelAnimationFrame(frame);
  };
}

export function bindSampleInput(input: HTMLTextAreaElement, view: SampleView, edited: (text: string) => void) {
  let composing = false;
  const changed = () => {
    edited(input.value);
    view.draw(input.value);
  };
  // WebKit has no oncomposition* handler properties, so listen for the events.
  input.addEventListener("compositionstart", () => {
    composing = true;
    view.cancel();
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    changed();
  });
  input.addEventListener("input", event => {
    if (!composing && !(event as InputEvent).isComposing) changed();
  });
}

export const canAddSearchedFont = (font: Pick<KtavFontEntry, "origin" | "available">): boolean =>
  font.available !== false && (font.origin === "catalog" || font.origin === "system" || font.origin === "local");

export function addSearchedFont(
  font: Pick<KtavFontEntry, "id" | "origin">,
  actions: { copy: (id: string) => Promise<{font: string}>; copySearched: (id: string) => Promise<{font: string}> },
): Promise<{font: string}> {
  return font.origin === "catalog" ? actions.copy(font.id) : actions.copySearched(font.id);
}

type CatalogActions = {
  search: ReturnType<typeof ktavSearch>;
  // The limit of a search; the check pages shorten it (ADR 0327).
  searchLimitMs?: number;
  update: () => Promise<string>;
  add: (id: string) => Promise<{font: string}>;
  addSearched?: (id: string) => Promise<{font: string}>;
  specimen: (id: string) => Promise<Specimen>;
  // The `ktav font inspect` face of a specimen file (ADR 0198).
  inspect: (path: string, face: number) => Promise<unknown>;
  inspectBatch?: (id: string) => Promise<FontBatchView>;
  // A few glyphs at chosen axis values (ADR 0364, ktav ADR 0091).
  readGlyphs?: (id: string, values: AxisValues, glyphs: number[]) => Promise<GlyphsAt>;
  applyBatch?: (id: string, batch: Batch, to: string) => Promise<BatchApplyResult>;
  reveal?: (path: string) => void;
  // A P5 line of the row's family name drawn with its own file, or null (ADR 0167).
  familyName?: (id: string, ppem: number) => Promise<string | null>;
  fontMemo?: (id: string) => Promise<string>;
  saveFontMemo?: (id: string, memo: string) => Promise<void>;
  toolbar?: {
    query?: string;
    source?: KtavSource;
    onBusyChange?: (busy: boolean) => void;
  };
};

export function ktavDetailHeaderMetadata(font: KtavFontEntry): string {
  return [
    font.style,
    font.version ?? null,
    font.origin ? originLabels[font.origin] : null,
    ktavLicenseText(font),
  ].filter(Boolean).join(" · ");
}

export function ktavDetailPathsMarkup(
  font: KtavFontEntry,
  paths: { specimenPath?: string | null; installedPath?: string | null; open?: boolean } = {},
): string {
  const rows: [string, string][] = [["フォント ID", font.id]];
  if (font.origin) rows.push(["入手元", originLabels[font.origin] ?? font.origin]);
  if (font.source) rows.push(["出所", font.source]);
  if (paths.specimenPath) rows.push(["見本ファイル", paths.specimenPath]);
  if (paths.installedPath) rows.push(["共有ライブラリ", paths.installedPath]);
  return `<details class="ktav-detail-paths"${paths.open ? " open" : ""}>
        <summary>詳細・パス</summary>
        <dl>${rows.map(([label, value]) => `<dt>${esc(label)}</dt><dd><code>${esc(value)}</code></dd>`).join("")}</dl>
      </details>`;
}

export function fontInfoSectionMarkup(font: KtavFontEntry, catalogFont: boolean) {
  return `<section class="ktav-detail-section" aria-labelledby="ktav-info-heading">
        <h4 id="ktav-info-heading">フォント情報</h4>
        ${font.source && catalogFont ? `<p>出所 ${esc(font.source)}</p>` : ""}
        <p>ライセンス ${esc(ktavLicenseText(font))}</p>
        <label class="ktav-font-memo">メモ
          <textarea rows="3" data-ktav-memo placeholder="用途、選定理由、注意点などを記入"></textarea>
        </label>
        <p role="status" data-ktav-memo-status hidden></p>
      </section>`;
}

export function createFontMemoController(options: {
  load: (id: string) => Promise<string>;
  save: (id: string, memo: string) => Promise<void>;
  onError?: (message: string) => void;
  delayMs?: number;
}) {
  const delayMs = options.delayMs ?? 500;
  let currentId: string | undefined;
  let draft = "";
  let dirty = false;
  let sequence = 0;
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let textarea: HTMLTextAreaElement | undefined;
  let statusEl: HTMLElement | undefined;
  let errorText = "";

  const cancelTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const renderStatus = () => {
    if (!statusEl) return;
    statusEl.textContent = errorText;
    statusEl.hidden = !errorText;
  };
  async function saveNow() {
    cancelTimer();
    if (!currentId || !dirty) return;
    const id = currentId;
    const text = draft;
    dirty = false;
    try {
      await options.save(id, text);
    } catch (err) {
      if (currentId === id && draft === text) dirty = true;
      const message = withCause("error[A07191]: メモを保存できませんでした。メモを書き足すと、もう一度保存します", err);
      if (currentId === id) {
        errorText = message;
        renderStatus();
      }
      options.onError?.(message);
    }
  }
  const onInput = () => {
    if (!textarea || !currentId) return;
    draft = textarea.value;
    dirty = true;
    errorText = "";
    renderStatus();
    cancelTimer();
    timer = setTimeout(() => { void saveNow(); }, delayMs);
  };
  const onBlur = () => { void saveNow(); };
  function unbind() {
    if (textarea) {
      textarea.removeEventListener("input", onInput);
      textarea.removeEventListener("blur", onBlur);
    }
    textarea = undefined;
    statusEl = undefined;
  }
  return {
    bind(nextTextarea: HTMLTextAreaElement | null, nextStatus: HTMLElement | null) {
      unbind();
      if (!nextTextarea) return;
      textarea = nextTextarea;
      statusEl = nextStatus ?? undefined;
      textarea.value = draft;
      renderStatus();
      textarea.addEventListener("input", onInput);
      textarea.addEventListener("blur", onBlur);
    },
    async select(id: string | undefined) {
      if (id === currentId) return;
      const pending = saveNow();
      currentId = id;
      draft = "";
      dirty = false;
      errorText = "";
      const request = ++sequence;
      if (textarea) textarea.value = "";
      renderStatus();
      await pending;
      if (!id || !active || request !== sequence) return;
      try {
        const loaded = await options.load(id);
        if (!active || request !== sequence || dirty) return;
        draft = loaded;
        if (textarea) textarea.value = loaded;
      } catch (err) {
        if (!active || request !== sequence) return;
        const message = withCause("error[A07192]: メモを読み込めませんでした。フォントを選びなおしてください", err);
        errorText = message;
        renderStatus();
        options.onError?.(message);
      }
    },
    destroy() {
      const pending = saveNow();
      active = false;
      sequence++;
      unbind();
      return pending;
    },
  };
}

export function mountKtavCatalog(root: HTMLElement, mode: "catalog" | "local", actions: CatalogActions) {
  const searchView = mode === "catalog";
  const externalToolbar = Boolean(actions.toolbar);
  root.innerHTML = `<div class="ktav-font-layout" ${searchView ? "data-ktav-search" : ""}>
    <section class="ktav-font-results" aria-label="${searchView ? "フォント検索" : "取り込み"}">
      ${externalToolbar ? "" : `<form class="ktav-search">
      ${searchView ? selectMenuHtml({
        ariaLabel: "検索対象",
        attrs: "data-ktav-source",
        value: "catalog",
        options: searchSources.map(([value, label]) => ({ value, label, selected: value === "catalog" })),
      }) : ""}
      <input type="search" aria-label="フォントを検索" placeholder="ファミリー名・スタイルで検索">
        <button type="submit">検索</button>${searchView ? '<button type="button" data-ktav-update>カタログを取得</button>' : ""}</form>`}
      <div data-ktav-rows></div>
      <p role="status" data-ktav-status></p>
    </section>
    <section class="ktav-font-detail" aria-label="フォントの詳細" data-ktav-detail></section>
  </div>`;
  mountSelectMenus(root);
  const glyphs = actions.inspectBatch && mountFontBatchInspector(root, actions.inspectBatch, {apply: actions.applyBatch});
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const form = root.querySelector<HTMLFormElement>("form");
  const queryInput = root.querySelector<HTMLInputElement>("form input");
  const sourceSelect = root.querySelector<SelectTriggerElement>("[data-ktav-source]");
  const updateButton = root.querySelector<HTMLButtonElement>("[data-ktav-update]");
  let currentQuery = actions.toolbar?.query ?? "";
  let currentSource: KtavSource = searchView ? (actions.toolbar?.source ?? "catalog") : "import";
  const searchValue = () => (queryInput ? queryInput.value : currentQuery);
  const searchSource = (): KtavSource => (sourceSelect ? sourceSelect.value as KtavSource : currentSource);
  const rows = q<HTMLElement>("[data-ktav-rows]");
  const detail = q<HTMLElement>("[data-ktav-detail]");
  const status = q<HTMLElement>("[data-ktav-status]");
  let fonts: KtavFontEntry[] = [];
  let selected: KtavFontEntry | undefined;
  let installed: {id: string; path: string} | undefined;
  let active = true;
  let lookupSequence = 0;
  let working = false;

  const familySize = 15;
  const familyPpem = Math.min(128, Math.max(1, Math.round(familySize * (root.ownerDocument.defaultView?.devicePixelRatio || 1))));
  let sampleText = defaultSample("en");
  let renderer: ReturnType<typeof mountSofelSpecimen> | undefined;
  let stopSampleFit = () => {};
  // ADR 0198: the features and axes of the shown specimen, read when its file arrives.
  const types = createTypeControls(actions.inspect, () => {
    if (active) renderTypes();
  });
  let typesOpen = false;
  let pathsOpen = false;
  const redraw = debounceRedraw(() => renderer?.draw(sampleText, "en", true), catalogSampleDelayMs);
  const memo = actions.fontMemo && actions.saveFontMemo
    ? createFontMemoController({
        load: actions.fontMemo,
        save: actions.saveFontMemo,
        onError: message => { if (active) status.textContent = message; },
      })
    : undefined;
  // ADR 0220: a fetched specimen or an added edition marks its rows and redraws their
  // icons, without searching again; the drawn family name stays as it is.
  function markAcquired(id: string, event: "specimen" | "added") {
    for (const [index, font] of fonts.entries()) {
      if (font.id !== id || (font.origin !== "catalog" && font.origin !== "system" && font.origin !== "local")) continue;
      font.acquired = acquiredAfter(font.acquired, event);
      const name = rows.querySelector<HTMLElement>(`[data-ktav-font="${index}"] .ktav-family`);
      if (!name) continue;
      name.querySelector(".ktav-acquired-icons")?.remove();
      name.insertAdjacentHTML("beforeend", `<span class="ktav-acquired-icons">${acquiredMarkup(font)}</span>`);
    }
  }
  const specimen = createCatalogSpecimenLoader(async id => {
    const result = await actions.specimen(id);
    if (active) markAcquired(id, "specimen");
    return result;
  }, next => {
    if (!active) return;
    if (next.kind === "ready") void types.load(next.path, next.face);
    else types.reset();
    renderDetail();
  });
  const readAxes = () => {
    const state = types.state();
    return state.kind === "ready" ? state.face.axes : undefined;
  };

  // `load` fetches a catalog face at once, when a style switch replaces a shown specimen.
  function select(font: KtavFontEntry | undefined, load = false) {
    const changed = selected?.id !== font?.id || selected?.origin !== font?.origin;
    if (changed) {
      glyphs?.close();
      void memo?.select(font?.id);
    }
    selected = font;
    const step = selectionStep(font, {changed, load, failed: specimen.state().kind === "failed"});
    if (step === "load" && font) void specimen.load(font.id);
    else if (step === "reset") specimen.reset();
    else renderDetail();
  }

  // ADR 0169: the style choice sits in the 見本 section, between the text and the drawing.
  const styleMarkup = (font: KtavFontEntry) => `<label class="ktav-style-label">スタイル
        ${selectMenuHtml({
          attrs: "data-ktav-style",
          options: styleSelectOptions(familyStyles(fonts, font, readAxes()), types.style()),
        })}
      </label>`;

  function specimenMarkup(frame: SpecimenState, catalogFont: boolean, font: KtavFontEntry) {
    if (frame.kind === "ready") return `<div class="ktav-catalog-specimen">
      <label class="ktav-catalog-specimen-label">見本文字列
        <textarea spellcheck="false" rows="2" data-ktav-sample></textarea>
      </label>
      ${styleMarkup(font)}
      <p role="status" data-ktav-render-status hidden></p>
      <div class="resource-library-sample" data-ktav-preview tabindex="0"></div>
    </div>`;
    const busy = frame.kind === "busy";
    // ADR 0220: the button only for an edition neither fetched nor added, or after a failure.
    const fetching = catalogFont && !opensSpecimen(font);
    return `<div class="ktav-catalog-specimen">
      ${catalogFont && (fetching || frame.kind === "failed") ? `<button type="button" data-ktav-specimen ${busy ? "disabled" : ""}>見本をダウンロード</button>` : ""}
      ${styleMarkup(font)}
      ${busy ? `<p role="status">${fetching ? "見本を取得しています…" : "見本を読み込んでいます…"}</p>` : ""}
      ${frame.kind === "failed" ? `<p role="status">${esc(frame.message)}</p>` : ""}
    </div>`;
  }

  // ADR 0169: the head, then 見本, then the folded type controls, then フォント情報 with
  // the source and the license. ADR 0234: the head puts the actions beside the family
  // name and the face and edition below them. ADR 0318 I6: concise metadata line,
  // specimen, folded controls & paths, and memo under フォント情報.
  function detailMarkup(font: KtavFontEntry, frame: SpecimenState) {
    const catalogFont = font.origin === "catalog";
    const canAdd = canAddSearchedFont(font);
    const specimenFont = catalogFont || font.origin === "import";
    const canInspectGlyphs = glyphs && font.available !== false;
    return `<header class="ktav-detail-head">
        <h3>${esc(font.family)}</h3>
        ${canAdd || canInspectGlyphs || (installed?.id === font.id && actions.reveal) ? `<div class="ktav-detail-actions">
          ${canAdd ? '<button type="button" class="ktav-primary" data-ktav-add>共有アセットに追加</button>' : ""}
          ${canInspectGlyphs ? '<button type="button" data-ktav-glyphs>字形</button>' : ""}
          ${installed?.id === font.id && actions.reveal ? '<button type="button" data-ktav-reveal>Finder で表示</button>' : ""}
        </div>` : ""}
        <p class="ktav-detail-meta">${esc(ktavDetailHeaderMetadata(font))}</p>
      </header>
      ${specimenFont ? `<section class="ktav-detail-section" aria-labelledby="ktav-specimen-heading">
        <h4 id="ktav-specimen-heading">見本</h4>
        ${specimenMarkup(frame, catalogFont, font)}
      </section>
      <details class="ktav-type-controls"${typesOpen ? " open" : ""}>
        <summary>機能と可変軸</summary>
        <div data-ktav-types>${typeControlsMarkup(frame.kind === "ready", types)}</div>
      </details>` : ""}
      ${ktavDetailPathsMarkup(font, {
        specimenPath: frame.kind === "ready" ? frame.path : null,
        installedPath: installed?.id === font.id ? installed.path : null,
        open: pathsOpen,
      })}
      ${fontInfoSectionMarkup(font, catalogFont)}`;
  }

  // Only the fold and the style choice change when the list of the face arrives.
  function renderTypes() {
    const body = detail.querySelector<HTMLElement>("[data-ktav-types]");
    if (body) {
      body.innerHTML = typeControlsMarkup(specimen.state().kind === "ready", types);
      mountSelectMenus(body);
    }
    const style = detail.querySelector<SelectTriggerElement>("[data-ktav-style]");
    if (style && selected) {
      const chosen = types.style();
      setSelectOptions(style, styleSelectOptions(familyStyles(fonts, selected, readAxes()), chosen), chosen !== undefined ? String(chosen) : undefined);
    }
  }

  function bindTypeControls() {
    const folded = detail.querySelector<HTMLDetailsElement>("details.ktav-type-controls");
    if (!folded) return;
    folded.ontoggle = () => { typesOpen = folded.open; };
    const axisInputs = (tag: string) => [...folded.querySelectorAll<HTMLInputElement>("input")]
      .filter(input => input.dataset.ktavAxisRange === tag || input.dataset.ktavAxisNumber === tag);
    const setAxis = (tag: string, input: string, except?: HTMLInputElement) => {
      const value = formatAxisValue(types.setValue(tag, input));
      for (const field of axisInputs(tag)) if (field !== except) field.value = value;
      redraw.schedule();
    };
    folded.oninput = event => {
      const target = event.target as HTMLInputElement;
      if (target.dataset.ktavAxisRange) setAxis(target.dataset.ktavAxisRange, target.value, target);
    };
    folded.onchange = event => {
      const target = event.target as HTMLInputElement | SelectTriggerElement;
      if (target.dataset.ktavFeature) {
        types.choose(target.dataset.ktavFeature, target.value as FeatureChoice);
        redraw.schedule();
      } else if (target.dataset.ktavAxisNumber) setAxis(target.dataset.ktavAxisNumber, target.value);
    };
  }

  function renderDetail() {
    renderer?.destroy();
    renderer = undefined;
    stopSampleFit();
    stopSampleFit = () => {};
    redraw.cancel();
    const frame = specimen.state();
    detail.innerHTML = selected ? detailMarkup(selected, frame) : "<p>フォントを選択してください。</p>";
    mountSelectMenus(detail);
    bindTypeControls();
    const pathsFold = detail.querySelector<HTMLDetailsElement>("details.ktav-detail-paths");
    if (pathsFold) pathsFold.ontoggle = () => { pathsOpen = pathsFold.open; };
    memo?.bind(detail.querySelector<HTMLTextAreaElement>("[data-ktav-memo]"), detail.querySelector<HTMLElement>("[data-ktav-memo-status]"));
    const style = detail.querySelector<SelectTriggerElement>("[data-ktav-style]");
    if (style && selected) {
      style.onchange = () => {
        if (!selected) return;
        const index = Number(style.value);
        const choice = familyStyles(fonts, selected, readAxes())[index];
        const font = choice?.font;
        if (!font) return;
        if (font === selected) {
          // A style made with axes sets its axes on this face (ADR 0198).
          if (types.state().kind !== "ready") return;
          types.applyStyle(index, choice.axes ?? {});
          renderTypes();
          redraw.schedule();
          return;
        }
        select(font, specimen.state().kind === "ready");
        rows.querySelectorAll<HTMLElement>("[data-ktav-font]").forEach(el =>
          el.setAttribute("aria-pressed", String(fonts[Number(el.dataset.ktavFont)] === font)));
      };
    }
    if (!selected || (selected.origin !== "catalog" && selected.origin !== "import") || frame.kind !== "ready") return;
    const input = detail.querySelector<HTMLTextAreaElement>("[data-ktav-sample]")!;
    const preview = detail.querySelector<HTMLElement>("[data-ktav-preview]")!;
    const status = detail.querySelector<HTMLElement>("[data-ktav-render-status]")!;
    input.value = sampleText;
    stopSampleFit = fitSampleField(input, detail);
    // ADR 0166 changes only the 検索 detail; 取り込み keeps the shared 120 ms wait.
    const mounted = mountSofelSpecimen(preview, status, frame.path, 24, frame.face,
      {...searchView ? {delayMs: catalogSampleDelayMs, keepPrevious: true} : {}, request: types.request});
    renderer = mounted;
    if (searchView) {
      bindSampleInput(input, {draw: text => mounted.draw(text, "en"), cancel: mounted.cancel}, text => { sampleText = text; });
    } else {
      input.oninput = () => {
        sampleText = input.value;
        mounted.draw(sampleText, "en");
      };
    }
    mounted.draw(sampleText, "en", searchView);
  }

  function render(source: KtavSource, available: boolean) {
    rows.innerHTML = fonts.length ? `<div class="ktav-font-heading"><span>ファミリー</span><span>スタイル</span><span>ライセンス</span>${searchView ? "<span>入手元</span>" : ""}</div>` +
      fonts.map((font, i) => fontRowMarkup(font, i, selected?.id === font.id && selected.origin === font.origin, searchView)).join("")
      : emptyCatalogMarkup(source, available);
    const request = lookupSequence;
    const familyName = actions.familyName;
    if (familyName) void drawFamilyNames(fonts, id => familyName(id, familyPpem), (index, image) => {
      const name = rows.querySelector<HTMLElement>(`[data-ktav-font="${index}"] [data-ktav-drawable]`);
      if (!name) return;
      try {
        const line = decodeSpecimenLine(image);
        name.prepend(lineCanvas(name.ownerDocument, line, familyPpem / familySize));
        name.classList.add("ktav-family-drawn");
      } catch { /* A malformed image keeps the UI font. */ }
    }, () => active && request === lookupSequence);
  }

  function showSearch(text: string, retry: boolean) {
    status.textContent = text;
    if (!retry) return;
    const button = status.ownerDocument.createElement("button");
    button.type = "button";
    button.dataset.ktavRetry = "";
    button.textContent = "もう一度検索";
    status.append(" ", button);
  }

  async function lookup(keepSelection = false) {
    const request = ++lookupSequence;
    const source = searchSource();
    const previous = keepSelection ? selected : undefined;
    fonts = [];
    rows.replaceChildren();
    select(undefined);
    detail.replaceChildren();
    const result = await searchWithin(onWaiting => actions.search(searchValue(), source, onWaiting), showSearch,
      () => active && request === lookupSequence, actions.searchLimitMs);
    if (!result) return false;
    try {
      fonts = result.fonts;
      // A selected row that became unavailable closes the detail (ADR 0167 I2).
      select(fonts.find(font => font.id === previous?.id && font.origin === previous?.origin && font.available !== false));
      render(source, result.catalog_available);
      status.textContent = "";
      return true;
    } catch (error) {
      showSearch(searchFailed(error), true);
      return false;
    }
  }

  async function run(operation: (request: number) => Promise<void>, initial: string) {
    if (working || !active) return;
    working = true;
    actions.toolbar?.onBusyChange?.(true);
    const request = lookupSequence;
    status.textContent = initial;
    if (updateButton) updateButton.disabled = true;
    try { await operation(request); }
    catch (error) { if (active && request === lookupSequence) status.textContent = String(error); }
    finally {
      working = false;
      actions.toolbar?.onBusyChange?.(false);
      if (updateButton) updateButton.disabled = false;
    }
  }

  const updateCatalog = () => {
    void run(async request => {
      const version = await actions.update();
      if (active && request === lookupSequence && await lookup(true)) {
        status.textContent = `カタログ ${version} を取得しました。`;
      }
    }, "カタログを取得しています…");
  };

  if (form) form.onsubmit = event => { event.preventDefault(); void lookup(); };
  if (sourceSelect && updateButton) sourceSelect.onchange = () => {
    updateButton.hidden = searchSource() !== "catalog" && searchSource() !== "all";
    void lookup();
  };
  root.onclick = (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!button) return;
    if (button.dataset.ktavFont !== undefined) {
      const font = fonts[Number(button.dataset.ktavFont)];
      if (button.disabled || font?.available === false) return;
      select(font);
      rows.querySelectorAll("[data-ktav-font]").forEach(el => el.setAttribute("aria-pressed", String(el === button)));
    } else if (button.hasAttribute("data-ktav-glyphs") && selected && selected.available !== false) {
      const id = selected.id, list = readAxes() ?? [], read = actions.readGlyphs;
      glyphs?.open(id, {family: selected.family, style: selected.style}, read && {
        axes: list, values: Object.fromEntries(list.map(axis => [axis.tag, types.value(axis.tag)])),
        read: (values, wanted) => read(id, values, wanted),
      });
    } else if (button.hasAttribute("data-ktav-specimen") && selected?.origin === "catalog") {
      void specimen.load(selected.id);
    } else if (button.hasAttribute("data-ktav-retry")) {
      void lookup();
    } else if (button === updateButton && !updateButton.hidden) {
      updateCatalog();
    } else if (button.hasAttribute("data-ktav-add") && selected && canAddSearchedFont(selected)) {
      if (selected.acquired?.includes("added")) {
        status.textContent = `${selected.family} はすでに共有アセットに追加されています。「共有アセット」の一覧から使ってください。`;
        return;
      }
      const {id, family, origin} = selected;
      const target = selected;
      void run(async request => {
        const result = await addSearchedFont(target, {
          copy: actions.add,
          copySearched: actions.addSearched ?? actions.add,
        });
        if (!active) return;
        installed = {id, path: result.font};
        markAcquired(id, "added");
        // The added row shows no download button, so it reads its specimen (ADR 0220).
        if (origin === "catalog" && selected?.id === id && specimen.state().kind === "idle") void specimen.load(id);
        else if (selected?.id === id) renderDetail();
        if (request === lookupSequence) {
          status.textContent = origin === "catalog"
            ? `${family} をライセンス文書と一緒に共有アセットへ追加しました。`
            : `${family} を共有アセットへ追加しました。`;
        }
      }, "フォントを追加しています…");
    } else if (button.hasAttribute("data-ktav-types-reset")) {
      // Features to 既定, axes to their defaults, and the style back to the face's own.
      types.restore();
      renderTypes();
      redraw.schedule();
    } else if (button.hasAttribute("data-ktav-reveal") && installed) {
      actions.reveal?.(installed.path);
    }
  };
  void lookup();
  return {
    refresh: () => void lookup(true),
    setQuery: (nextQuery: string, search = true) => {
      currentQuery = nextQuery;
      if (queryInput) queryInput.value = nextQuery;
      if (search) void lookup();
    },
    setSource: (nextSource: KtavSource) => {
      currentSource = nextSource;
      if (sourceSelect) sourceSelect.value = nextSource;
      void lookup();
    },
    updateCatalog,
    destroy: () => {
      active = false;
      void memo?.destroy();
      glyphs?.close();
      redraw.cancel();
      specimen.reset();
      renderer?.destroy();
      stopSampleFit();
      root.onclick = null;
      root.replaceChildren();
    },
  };
}
