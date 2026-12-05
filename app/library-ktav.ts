import { esc } from "./esc.ts";
import { mountSofelSpecimen } from "./font-specimen-canvas.ts";
import { defaultSample } from "./font-specimens.ts";

export type KtavSource = "catalog" | "local";
export type KtavFontEntry = {
  id: string;
  family: string;
  style: string;
  version?: string | null;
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

export function mountKtavCatalog(root: HTMLElement, source: KtavSource, actions: CatalogActions) {
  const catalog = source === "catalog";
  root.innerHTML = `<div class="ktav-font-layout">
    <section class="ktav-font-results" aria-label="${catalog ? "カタログ" : "取り込み"}">
      <form class="ktav-search"><input type="search" aria-label="フォントを検索" placeholder="ファミリー名・スタイルで検索">
        <button type="submit">検索</button>${catalog ? '<button type="button" data-ktav-update>カタログを取得</button>' : ""}</form>
      <div data-ktav-rows></div>
      <p role="status" data-ktav-status></p>
    </section>
    <section class="ktav-font-detail" aria-label="フォントの詳細" data-ktav-detail></section>
  </div>`;
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const form = q<HTMLFormElement>("form");
  const query = q<HTMLInputElement>("input");
  const rows = q<HTMLElement>("[data-ktav-rows]");
  const detail = q<HTMLElement>("[data-ktav-detail]");
  const status = q<HTMLElement>("[data-ktav-status]");
  let fonts: KtavFontEntry[] = [];
  let selected: KtavFontEntry | undefined;
  let installed: {id: string; path: string} | undefined;
  let active = true;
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
    const changed = selected?.id !== font?.id;
    selected = font;
    if (changed) specimen.reset();
    else renderDetail();
  }

  function specimenMarkup(frame: SpecimenState) {
    if (frame.kind === "ready") return `<div class="ktav-catalog-specimen">
      <label class="ktav-catalog-specimen-label">見本文字列
        <textarea spellcheck="false" rows="2" data-ktav-sample></textarea>
      </label>
      <p role="status" data-ktav-render-status hidden></p>
      <div class="resource-library-sample" data-ktav-preview tabindex="0"></div>
    </div>`;
    if (frame.kind === "busy") return '<p class="ktav-specimen-status" role="status">見本を取得しています…</p>';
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
    const metadata = [selected.style, selected.version, catalog ? selected.source : null, "ライセンス " + ktavLicenseText(selected)];
    detail.innerHTML = `<header class="ktav-font-detail-header">
      <div class="ktav-font-detail-top">
        <h3>${esc(selected.family)}</h3>
        ${catalog ? `<div class="ktav-font-detail-actions">
          <button type="button" class="ktav-primary" data-ktav-add>共有アセットに追加</button>
          ${frame.kind !== "ready" ? `<button type="button" data-ktav-specimen ${frame.kind === "busy" ? "disabled" : ""}>見本をダウンロード</button>` : ""}
          ${installed?.id === selected.id && actions.reveal ? '<button type="button" data-ktav-reveal>Finder で表示</button>' : ""}
        </div>` : ""}
      </div>
      <ul class="ktav-font-detail-metadata">${metadata.map(value => value ? `<li>${esc(value)}</li>` : "").join("")}</ul>
    </header>${catalog ? specimenMarkup(frame) : ""}`;
    if (!catalog || frame.kind !== "ready") return;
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

  function render(available: boolean) {
    rows.innerHTML = fonts.length ? `<div class="ktav-font-heading"><span>ファミリー</span><span>スタイル</span><span>ライセンス</span></div>` +
      fonts.map((font, i) => `<button type="button" class="ktav-font-row" data-ktav-font="${i}" aria-pressed="${selected?.id === font.id}">
        <strong>${esc(font.family)}</strong><span>${esc(font.style)}</span><span>${esc(ktavLicenseText(font))}</span></button>`).join("")
      : catalog && !available ? "<p>カタログを取得するとフォントを検索できます。</p>" : "<p>一致するフォントはありません。</p>";
  }

  const lookup = async () => {
    const result = await actions.search(query.value, source);
    if (!active) return;
    fonts = result.fonts;
    select(fonts.find(font => font.id === selected?.id));
    render(result.catalog_available);
  };

  async function run(operation: () => Promise<void>, initial = "読み込んでいます…") {
    if (working || !active) return;
    working = true;
    status.textContent = initial;
    form.querySelectorAll("button").forEach(button => { button.disabled = true; });
    try { await operation(); if (status.textContent === initial) status.textContent = ""; }
    catch (error) { status.textContent = String(error); }
    finally {
      working = false;
      form.querySelectorAll("button").forEach(button => { button.disabled = false; });
    }
  }

  form.onsubmit = event => { event.preventDefault(); void run(lookup); };
  root.onclick = (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!button || working) return;
    if (button.dataset.ktavFont !== undefined) {
      select(fonts[Number(button.dataset.ktavFont)]);
      rows.querySelectorAll("[data-ktav-font]").forEach(el => el.setAttribute("aria-pressed", String(el === button)));
    } else if (button.hasAttribute("data-ktav-specimen") && catalog && selected) {
      void specimen.load(selected.id);
    } else if (button.hasAttribute("data-ktav-update")) {
      void run(async () => {
        const version = await actions.update();
        await lookup();
        status.textContent = `カタログ ${version} を取得しました。`;
      }, "カタログを取得しています…");
    } else if (button.hasAttribute("data-ktav-add") && selected) {
      const {id, family} = selected;
      void run(async () => {
        const result = await actions.add(id);
        if (!active) return;
        installed = {id, path: result.font};
        renderDetail();
        status.textContent = `${family} をライセンス文書と一緒に共有アセットへ追加しました。`;
      }, "フォントを追加しています…");
    } else if (button.hasAttribute("data-ktav-reveal") && installed) {
      actions.reveal?.(installed.path);
    }
  };
  void run(lookup);
  return {
    refresh: () => void run(lookup),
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
