import { esc } from "./esc.ts";
import { decodeSpecimenLine, lineCanvas, mountSofelSpecimen } from "./font-specimen-canvas.ts";
import { defaultSample } from "./font-specimens.ts";

const originLabels = {
  catalog: "カタログ",
  local: "手元のフォント",
  import: "取り込み済み",
  system: "システムフォント",
};

export type KtavSource = "all" | keyof typeof originLabels;
const searchSources: [KtavSource, string][] = [
  ["all", "すべて"], ["catalog", originLabels.catalog], ["local", "手元のフォント（登録・取り込み）"],
  ["import", originLabels.import], ["system", originLabels.system],
];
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

export function fontRowMarkup(font: KtavFontEntry, index: number, selected: boolean, searchView: boolean) {
  const unavailable = font.available === false;
  const icons = acquiredIcons.filter(([state]) => font.acquired?.includes(state))
    .map(([, label, image]) => `<span class="ktav-acquired" role="img" aria-label="${label}" title="${label}">${image}</span>`).join("");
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

export const ktavSearch = (invoke: (command: string, args: {query: string; source: KtavSource}) => Promise<Catalog>) =>
  (query: string, source: KtavSource) => invoke("library_ktav_search", {query: query.trim(), source});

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

// ADR 0169: styles from the real faces of the selected family. Named instances and
// axes wait for a Sofel subcommand that lists them.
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
export type FamilyStyle = {label: string; font: KtavFontEntry | undefined; current: boolean};

export function familyStyles(fonts: KtavFontEntry[], selected: KtavFontEntry): FamilyStyle[] {
  const faces = fonts.filter(font => font.family === selected.family && font.origin === selected.origin
    && (font.version ?? null) === (selected.version ?? null) && font.available !== false);
  const own = slotOf(selected.style);
  const slots = styleSlots.map(slot => {
    const font = slot === own ? selected : faces.find(face => slotOf(face.style) === slot);
    return {label: slot, font, current: slot === own};
  });
  return own ? slots : [{label: selected.style, font: selected, current: true}, ...slots];
}

export const styleOptionsMarkup = (styles: FamilyStyle[]) => styles.map((style, i) =>
  `<option value="${i}"${style.current ? " selected" : ""}${style.font ? "" : " disabled"}>${esc(style.label)}</option>`).join("");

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
    if (request === sequence) view.text(`見本のキャッシュの容量を読めません。 ${String(error)}`);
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

type CatalogActions = {
  search: ReturnType<typeof ktavSearch>;
  update: () => Promise<string>;
  add: (id: string) => Promise<{font: string}>;
  specimen: (id: string) => Promise<Specimen>;
  reveal?: (path: string) => void;
  // A P5 line of the row's family name drawn with its own file, or null (ADR 0167).
  familyName?: (id: string, ppem: number) => Promise<string | null>;
};

export function mountKtavCatalog(root: HTMLElement, mode: "catalog" | "local", actions: CatalogActions) {
  const searchView = mode === "catalog";
  root.innerHTML = `<div class="ktav-font-layout" ${searchView ? "data-ktav-search" : ""}>
    <section class="ktav-font-results" aria-label="${searchView ? "フォント検索" : "取り込み"}">
      <form class="ktav-search">
      ${searchView ? `<select aria-label="検索対象" data-ktav-source>
        ${searchSources.map(([value, label]) => `<option value="${value}" ${value === "catalog" ? "selected" : ""}>${label}</option>`).join("")}
      </select>` : ""}
      <input type="search" aria-label="フォントを検索" placeholder="ファミリー名・スタイルで検索">
        <button type="submit">検索</button>${searchView ? '<button type="button" data-ktav-update>カタログを取得</button>' : ""}</form>
      <div data-ktav-rows></div>
      <p role="status" data-ktav-status></p>
    </section>
    <section class="ktav-font-detail" aria-label="フォントの詳細" data-ktav-detail></section>
  </div>`;
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const form = q<HTMLFormElement>("form");
  const query = q<HTMLInputElement>("input");
  const sourceSelect = root.querySelector<HTMLSelectElement>("[data-ktav-source]");
  const updateButton = root.querySelector<HTMLButtonElement>("[data-ktav-update]");
  const searchSource = (): KtavSource => sourceSelect ? sourceSelect.value as KtavSource : "import";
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
  const specimen = createCatalogSpecimenLoader(actions.specimen, () => {
    if (active) renderDetail();
  });

  // `load` fetches a catalog face at once, when a style switch replaces a shown specimen.
  function select(font: KtavFontEntry | undefined, load = false) {
    const changed = selected?.id !== font?.id || selected?.origin !== font?.origin;
    selected = font;
    if (font && (font.origin === "import" || load) && (changed || specimen.state().kind === "failed")) {
      void specimen.load(font.id);
    } else if (changed) specimen.reset();
    else renderDetail();
  }

  // ADR 0169: the style choice sits in the 見本 section, between the text and the drawing.
  const styleMarkup = (font: KtavFontEntry) => `<label class="ktav-style-label">スタイル
        <select data-ktav-style>${styleOptionsMarkup(familyStyles(fonts, font))}</select>
      </label>`;

  function specimenMarkup(frame: SpecimenState, catalogFont: boolean, font: KtavFontEntry) {
    if (frame.kind === "ready") return `<div class="ktav-catalog-specimen">
      <label class="ktav-catalog-specimen-label">見本文字列
        <textarea spellcheck="false" rows="3" data-ktav-sample></textarea>
      </label>
      ${styleMarkup(font)}
      <p role="status" data-ktav-render-status hidden></p>
      <div class="resource-library-sample" data-ktav-preview tabindex="0"></div>
    </div>`;
    const busy = frame.kind === "busy";
    return `<div class="ktav-catalog-specimen">
      ${catalogFont ? `<button type="button" data-ktav-specimen ${busy ? "disabled" : ""}>見本をダウンロード</button>` : ""}
      ${styleMarkup(font)}
      ${busy ? `<p role="status">${catalogFont ? "見本を取得しています…" : "見本を読み込んでいます…"}</p>` : ""}
      ${frame.kind === "failed" ? `<p role="status">${esc(frame.message)}</p>` : ""}
    </div>`;
  }

  // ADR 0169: the head (family, face, edition, actions), then 見本, then the folded type
  // controls, then フォント情報 with the source and the license.
  function detailMarkup(font: KtavFontEntry, frame: SpecimenState) {
    const catalogFont = font.origin === "catalog";
    const specimenFont = catalogFont || font.origin === "import";
    return `<header class="ktav-detail-head">
        <h3>${esc(font.family)}</h3>
        <p>${esc(font.style)}${font.version ? " · " + esc(font.version) : ""}</p>
        ${catalogFont || (installed?.id === font.id && actions.reveal) ? `<div class="ktav-detail-actions">
          ${catalogFont ? '<button type="button" class="ktav-primary" data-ktav-add>共有アセットに追加</button>' : ""}
          ${installed?.id === font.id && actions.reveal ? '<button type="button" data-ktav-reveal>Finder で表示</button>' : ""}
        </div>` : ""}
      </header>
      ${specimenFont ? `<section class="ktav-detail-section" aria-labelledby="ktav-specimen-heading">
        <h4 id="ktav-specimen-heading">見本</h4>
        ${specimenMarkup(frame, catalogFont, font)}
      </section>
      <details class="ktav-type-controls">
        <summary>機能と可変軸</summary>
        <p>同梱の Sofel には、フェイスの機能と可変軸を一覧する手段がないため、まだ指定できません。見本文とスタイルは使えます。</p>
      </details>` : ""}
      <section class="ktav-detail-section" aria-labelledby="ktav-info-heading">
        <h4 id="ktav-info-heading">フォント情報</h4>
        ${font.source && catalogFont ? `<p>出所 ${esc(font.source)}</p>` : ""}
        <p>ライセンス ${esc(ktavLicenseText(font))}</p>
      </section>`;
  }

  function renderDetail() {
    renderer?.destroy();
    renderer = undefined;
    const frame = specimen.state();
    detail.innerHTML = selected ? detailMarkup(selected, frame) : "<p>フォントを選択してください。</p>";
    const style = detail.querySelector<HTMLSelectElement>("[data-ktav-style]");
    if (style && selected) {
      const choices = familyStyles(fonts, selected);
      style.onchange = () => {
        const font = choices[Number(style.value)]?.font;
        if (!font || font === selected) return;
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
    // ADR 0166 changes only the 検索 detail; 取り込み keeps the shared 120 ms wait.
    const mounted = mountSofelSpecimen(preview, status, frame.path, 24, frame.face,
      searchView ? {delayMs: catalogSampleDelayMs, keepPrevious: true} : {});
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
      : source === "catalog" && !available ? "<p>カタログを取得するとフォントを検索できます。</p>" : "<p>一致するフォントはありません。</p>";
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

  async function lookup(keepSelection = false) {
    const request = ++lookupSequence;
    const source = searchSource();
    const previous = keepSelection ? selected : undefined;
    fonts = [];
    rows.replaceChildren();
    select(undefined);
    detail.replaceChildren();
    status.textContent = "検索しています…";
    try {
      const result = await actions.search(query.value, source);
      if (!active || request !== lookupSequence) return false;
      fonts = result.fonts;
      // A selected row that became unavailable closes the detail (ADR 0167 I2).
      select(fonts.find(font => font.id === previous?.id && font.origin === previous?.origin && font.available !== false));
      render(source, result.catalog_available);
      status.textContent = "";
      return true;
    } catch (error) {
      if (active && request === lookupSequence) status.textContent = "フォントを検索できませんでした。 " + String(error);
      return false;
    }
  }

  async function run(operation: (request: number) => Promise<void>, initial: string) {
    if (working || !active) return;
    working = true;
    const request = lookupSequence;
    status.textContent = initial;
    if (updateButton) updateButton.disabled = true;
    try { await operation(request); }
    catch (error) { if (active && request === lookupSequence) status.textContent = String(error); }
    finally {
      working = false;
      if (updateButton) updateButton.disabled = false;
    }
  }

  form.onsubmit = event => { event.preventDefault(); void lookup(); };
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
    } else if (button.hasAttribute("data-ktav-specimen") && selected?.origin === "catalog") {
      void specimen.load(selected.id);
    } else if (button === updateButton && !updateButton.hidden) {
      void run(async request => {
        const version = await actions.update();
        if (active && request === lookupSequence && await lookup(true)) {
          status.textContent = `カタログ ${version} を取得しました。`;
        }
      }, "カタログを取得しています…");
    } else if (button.hasAttribute("data-ktav-add") && selected?.origin === "catalog") {
      const {id, family} = selected;
      void run(async request => {
        const result = await actions.add(id);
        if (!active) return;
        installed = {id, path: result.font};
        if (selected?.id === id) renderDetail();
        if (request === lookupSequence) {
          status.textContent = `${family} をライセンス文書と一緒に共有アセットへ追加しました。`;
        }
      }, "フォントを追加しています…");
    } else if (button.hasAttribute("data-ktav-reveal") && installed) {
      actions.reveal?.(installed.path);
    }
  };
  void lookup();
  return {
    refresh: () => void lookup(true),
    destroy: () => {
      active = false;
      specimen.reset();
      renderer?.destroy();
      root.onclick = null;
      root.replaceChildren();
    },
  };
}
