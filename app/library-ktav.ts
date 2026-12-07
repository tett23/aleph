import { esc } from "./esc.ts";
import { mountSofelSpecimen } from "./font-specimen-canvas.ts";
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
};
type Catalog = { fonts: KtavFontEntry[]; catalog_available: boolean };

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

type CatalogActions = {
  search: ReturnType<typeof ktavSearch>;
  update: () => Promise<string>;
  add: (id: string) => Promise<{font: string}>;
  specimen: (id: string) => Promise<Specimen>;
  reveal?: (path: string) => void;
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

  let sampleText = defaultSample("en");
  let sampleWidth = 0;
  let sampleResizeFrame = 0;
  const sampleResize = new ResizeObserver(([entry]) => {
    const input = entry.target as HTMLTextAreaElement;
    if (input.getBoundingClientRect().width === sampleWidth || sampleResizeFrame) return;
    sampleResizeFrame = requestAnimationFrame(() => {
      sampleResizeFrame = 0;
      fitSample(input);
    });
  });
  let renderer: ReturnType<typeof mountSofelSpecimen> | undefined;
  const specimen = createCatalogSpecimenLoader(actions.specimen, () => {
    if (active) renderDetail();
  });

  function select(font: KtavFontEntry | undefined) {
    const changed = selected?.id !== font?.id || selected?.origin !== font?.origin;
    selected = font;
    if (font?.origin === "import" && (changed || specimen.state().kind === "failed")) {
      void specimen.load(font.id);
    } else if (changed) specimen.reset();
    else renderDetail();
  }

  function specimenMarkup(frame: SpecimenState, catalogFont: boolean) {
    if (frame.kind === "ready") return `<div class="ktav-catalog-specimen">
      <label class="ktav-catalog-specimen-label">見本文字列
        <textarea spellcheck="false" rows="2" data-ktav-sample></textarea>
      </label>
      <p role="status" data-ktav-render-status hidden></p>
      <div class="resource-library-sample" data-ktav-preview tabindex="0"></div>
    </div>`;
    if (frame.kind === "busy") return `<p class="ktav-specimen-status" role="status">${catalogFont ? "見本を取得しています…" : "見本を読み込んでいます…"}</p>`;
    if (frame.kind === "failed") return `<p class="ktav-specimen-status" role="status">${esc(frame.message)}</p>`;
    return "";
  }

  function fitSample(input: HTMLTextAreaElement) {
    sampleWidth = input.getBoundingClientRect().width;
    // Reset to the native two-row height before measuring so the field can also shrink.
    input.style.height = "";
    const border = input.offsetHeight - input.clientHeight;
    input.style.height = `${input.scrollHeight + border}px`;
  }

  function stopSampleResize() {
    sampleResize.disconnect();
    cancelAnimationFrame(sampleResizeFrame);
    sampleResizeFrame = 0;
  }

  function renderDetail() {
    stopSampleResize();
    renderer?.destroy();
    renderer = undefined;
    const frame = specimen.state();
    if (!selected) {
      detail.innerHTML = "<p>フォントを選択してください。</p>";
      return;
    }
    const catalogFont = selected.origin === "catalog";
    const reveal = installed?.id === selected.id && actions.reveal;
    const metadata = [selected.style, selected.version, catalogFont ? selected.source : null, "ライセンス " + ktavLicenseText(selected)];
    detail.innerHTML = `<header class="ktav-font-detail-header">
      <div class="ktav-font-detail-top">
        <h3>${esc(selected.family)}</h3>
        ${catalogFont || reveal ? `<div class="ktav-font-detail-actions">
          ${catalogFont ? '<button type="button" class="ktav-primary" data-ktav-add>共有アセットに追加</button>' : ""}
          ${catalogFont && frame.kind !== "ready" ? `<button type="button" data-ktav-specimen ${frame.kind === "busy" ? "disabled" : ""}>見本をダウンロード</button>` : ""}
          ${reveal ? '<button type="button" data-ktav-reveal>Finder で表示</button>' : ""}
        </div>` : ""}
      </div>
      <ul class="ktav-font-detail-metadata">${metadata.map(value => value ? `<li>${esc(value)}</li>` : "").join("")}</ul>
    </header>${catalogFont || selected.origin === "import" ? specimenMarkup(frame, catalogFont) : ""}`;
    if ((selected.origin !== "catalog" && selected.origin !== "import") || frame.kind !== "ready") return;
    const input = detail.querySelector<HTMLTextAreaElement>("[data-ktav-sample]")!;
    const preview = detail.querySelector<HTMLElement>("[data-ktav-preview]")!;
    const status = detail.querySelector<HTMLElement>("[data-ktav-render-status]")!;
    input.value = sampleText;
    fitSample(input);
    sampleResize.observe(input);
    const mounted = mountSofelSpecimen(preview, status, frame.path, 24, frame.face);
    renderer = mounted;
    input.oninput = () => {
      sampleText = input.value;
      fitSample(input);
      mounted.draw(sampleText, "en");
    };
    mounted.draw(sampleText, "en");
  }

  function render(source: KtavSource, available: boolean) {
    rows.innerHTML = fonts.length ? `<div class="ktav-font-heading"><span>ファミリー</span><span>スタイル</span><span>ライセンス</span>${searchView ? "<span>入手元</span>" : ""}</div>` +
      fonts.map((font, i) => `<button type="button" class="ktav-font-row" data-ktav-font="${i}" aria-pressed="${selected?.id === font.id && selected.origin === font.origin}">
        <strong>${esc(font.family)}</strong><span>${esc(font.style)}</span><span>${esc(ktavLicenseText(font))}</span>${searchView ? `<span>${font.origin ? esc(originLabels[font.origin] ?? "不明") : "不明"}</span>` : ""}</button>`).join("")
      : source === "catalog" && !available ? "<p>カタログを取得するとフォントを検索できます。</p>" : "<p>一致するフォントはありません。</p>";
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
      select(fonts.find(font => font.id === previous?.id && font.origin === previous?.origin));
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
      select(fonts[Number(button.dataset.ktavFont)]);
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
      stopSampleResize();
      renderer?.destroy();
      root.onclick = null;
      root.replaceChildren();
    },
  };
}
