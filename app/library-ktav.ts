import { mountCatalogSpecimenInfo } from "./catalog-specimen-info.ts";
import { esc } from "./esc.ts";
import { decodeSpecimenLine, mountSofelSpecimen, type SpecimenControls } from "./font-specimen-canvas.ts";
import { defaultSample } from "./font-specimens.ts";
import type { KtavFont } from "./library-ktav-compose.ts";

export type KtavSource = "catalog" | "local" | "all" | "system";
type FontSelection = "enabled" | "disabled";
export type KtavFontEntry = {
  id: string;
  family: string;
  style: string;
  version?: string | null;
  source?: string | null;
  license_kind?: string | null;
  license_unconfirmed?: boolean;
  origin?: KtavFont["origin"] | "system";
  available?: boolean;
  selection?: FontSelection | {status: FontSelection; reason?: string};
  selection_reason?: string;
};
type Catalog = { fonts: KtavFontEntry[]; catalog_available: boolean; system_error?: string };
type FontRowStatus = "system" | "shared" | "cached";
type FontRow = {state?: FontRowStatus; image?: string};

export const ktavFontSelectable = (font: KtavFontEntry): boolean =>
  font.available !== false && (typeof font.selection === "object" ? font.selection?.status : font.selection) !== "disabled";

export function ktavFontDisabledReason(font: KtavFontEntry): string {
  const reason = typeof font.selection === "object" ? font.selection?.reason : undefined;
  switch (reason) {
    case "font_unavailable": return "フォントファイルを読み込めません。";
    case "license_unconfirmed": return "ライセンスを確認できません。";
    case "embedded_license_unreadable": return "埋め込みライセンスを読み込めません。";
    case "embedded_license_missing": return "埋め込みライセンスがありません。";
    case "embedded_license_unverified": return "埋め込みライセンスを確認できません。";
    case "embedded_license_incomplete": return "埋め込みライセンスの情報が不足しています。";
    default: return reason ?? font.selection_reason ?? "このフォントは選択できません。";
  }
}

export const ktavFontStatus = (state: FontRowStatus): string => ({
  system: "OS にインストール済み", shared: "共有ライブラリに追加済み", cached: "見本取得済み",
})[state];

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
  row?: (id: string, ppem: number) => Promise<FontRow>;
  renderSystem?: (id: string, text: string, ppem: number, controls?: SpecimenControls) => Promise<(string | null)[]>;
  renderGm?: (font: {system: string} | Specimen, text: string, controls?: SpecimenControls) => Promise<string[]>;
  reveal?: (path: string) => void;
};

export function mountKtavCatalog(root: HTMLElement, source: KtavSource, actions: CatalogActions) {
  const catalog = source === "catalog";
  root.innerHTML = `<div class="ktav-font-layout">
    <section class="ktav-font-results" aria-label="${catalog ? "カタログ" : "取り込み"}">
      <form class="ktav-search"><input type="search" aria-label="フォントを検索" placeholder="ファミリー名・スタイルで検索">
        ${catalog ? '<select aria-label="フォントの検索元"><option value="all">すべて</option><option value="catalog">公開カタログ</option><option value="system">OS</option></select>' : ""}
        <button type="submit">検索</button>${catalog ? '<button type="button" data-ktav-update>カタログを取得</button>' : ""}</form>
      <div data-ktav-rows></div>
      <p role="status" data-ktav-status></p>
      <p role="status" data-ktav-system-status hidden></p>
    </section>
    <section class="ktav-font-detail" aria-label="フォントの詳細" data-ktav-detail></section>
  </div>`;
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const form = q<HTMLFormElement>("form");
  const query = q<HTMLInputElement>("input");
  const rows = q<HTMLElement>("[data-ktav-rows]");
  const origin = root.querySelector<HTMLSelectElement>("select");
  const systemStatus = q<HTMLElement>("[data-ktav-system-status]");
  const detail = q<HTMLElement>("[data-ktav-detail]");
  const status = q<HTMLElement>("[data-ktav-status]");
  let fonts: KtavFontEntry[] = [];
  let selected: KtavFontEntry | undefined;
  let installed: {id: string; path: string} | undefined;
  let active = true;
  let working = false;
  let observer: IntersectionObserver | undefined;
  let rowGeneration = 0;
  let runningRows = 0;
  const queuedRows: (() => Promise<void>)[] = [];

  function startRows() {
    while (queuedRows.length && runningRows < 2) {
      runningRows++;
      void queuedRows.shift()!().finally(() => { runningRows--; startRows(); });
    }
  }

  let sampleText = defaultSample("en");
  let textMode: "plain" | "gm" = "plain";
  let cancelGm = () => {};
  let renderer: ReturnType<typeof mountSofelSpecimen> | undefined;
  const specimen = createCatalogSpecimenLoader(id => selected?.id === id && selected.origin === "system"
    ? Promise.resolve({path: "", face: 0}) : actions.specimen(id), frame => {
    if (!active) return;
    renderDetail();
    if (frame.kind === "ready" && frame.path) render(true);
  });

  function select(font: KtavFontEntry | undefined) {
    const changed = selected?.id !== font?.id;
    selected = font;
    if (changed) {
      specimen.reset();
      if (font?.origin === "system" && actions.renderSystem) void specimen.load(font.id);
    }
    else renderDetail();
  }

  function styleSelector() {
    if (!selected) return "";
    const current = selected;
    const siblings = fonts.filter(font => font.family === current.family && ktavFontSelectable(font));
    if (siblings.length < 2) return "";
    return '<label class="ktav-catalog-styles">スタイル <select data-ktav-style>' +
      siblings.map(font => `<option value="${esc(font.id)}" ${font.id === current.id ? "selected" : ""}>${esc(font.style)}</option>`).join("") +
      "</select></label>";
  }

  function specimenMarkup(frame: SpecimenState) {
    if (frame.kind === "ready") return `<div class="ktav-catalog-specimen">
      ${actions.renderGm ? '<label>入力形式 <select data-ktav-text-mode><option value="plain">プレーンテキスト</option><option value="gm">Golem 原稿</option></select></label>' : ""}
      <label class="ktav-catalog-specimen-label">見本文字列
        <textarea spellcheck="false" rows="3" data-ktav-sample></textarea>
      </label>
      ${styleSelector()}
      <label hidden>可変スタイル <select data-ktav-axis-style><option value="regular">Regular</option><option value="bold">Bold</option><option value="italic">Italic</option><option value="both">Bold Italic</option></select></label>
      <p role="status" data-ktav-render-status hidden></p>
      <div class="resource-library-sample" data-ktav-preview tabindex="0"></div>
      <details class="ktav-font-controls"><summary>フォント情報</summary>
        <p>バージョン <span data-ktav-version>—</span></p>
        <details><summary>OpenType 機能</summary><div class="ktav-feature-options" data-ktav-features></div></details>
        <details><summary>可変軸</summary><div data-ktav-axes></div></details>
        <button type="button" data-ktav-reset disabled>既定に戻す</button>
      </details>
    </div>`;
    const busy = frame.kind === "busy";
    return `<div class="ktav-catalog-specimen">
      <button type="button" data-ktav-specimen ${busy ? "disabled" : ""}>見本をダウンロード</button>
      ${busy ? '<p role="status">見本を取得しています…</p>' : ""}
      ${frame.kind === "failed" ? `<p role="status">${esc(frame.message)}</p>` : ""}
    </div>`;
  }

  function renderDetail() {
    cancelGm();
    cancelGm = () => {};
    renderer?.destroy();
    renderer = undefined;
    const frame = specimen.state();
    detail.innerHTML = selected ? `<h3>${esc(selected.family)}</h3>
      <p>${esc(selected.style)}${selected.version ? " · " + esc(selected.version) : ""}</p>
      ${selected.source && catalog ? `<p>${esc(selected.source)}</p>` : ""}
      <p>ライセンス ${esc(ktavLicenseText(selected))}</p>
      ${catalog && selected.origin !== "system" && installed?.id !== selected.id ? '<button type="button" class="ktav-primary" data-ktav-add>共有アセットに追加</button>' : ""}
      ${installed?.id === selected.id && actions.reveal ? '<button type="button" data-ktav-reveal>Finder で表示</button>' : ""}
      ${catalog ? specimenMarkup(frame) : ""}`
      : "<p>フォントを選択してください。</p>";
    if (!catalog || !selected || frame.kind !== "ready") return;
    const input = detail.querySelector<HTMLTextAreaElement>("[data-ktav-sample]")!;
    const preview = detail.querySelector<HTMLElement>("[data-ktav-preview]")!;
    const status = detail.querySelector<HTMLElement>("[data-ktav-render-status]")!;
    input.value = sampleText;
    const style = detail.querySelector<HTMLSelectElement>("[data-ktav-style]");
    if (style) style.onchange = () => {
      const next = fonts.find(font => font.id === style.value && ktavFontSelectable(font));
      if (!next) return;
      select(next);
      if (next.origin !== "system") void specimen.load(next.id);
    };

    const {id} = selected;
    const renderSystem = actions.renderSystem;
    const request = selected.origin === "system" && renderSystem
      ? (text: string, ppem: number, controls?: SpecimenControls) => renderSystem(id, text, ppem, controls) : undefined;
    const mounted = mountSofelSpecimen(preview, status, frame.path, 24, frame.face, {request});
    renderer = mounted;
    let composing = false;
    let controls: SpecimenControls | undefined;
    let gmGeneration = 0;
    let gmTimer: ReturnType<typeof setTimeout> | undefined;
    const mode = detail.querySelector<HTMLSelectElement>("[data-ktav-text-mode]");
    const gm = actions.renderGm;
    const font = selected.origin === "system" ? {system: id} : {path: frame.path, face: frame.face};
    cancelGm = () => {
      gmGeneration++;
      clearTimeout(gmTimer);
    };
    const draw = (wait = 0) => {
      if (textMode !== "gm" || !gm) {
        preview.setAttribute("role", "img");
        mounted.draw(sampleText, "en", wait);
        return;
      }
      const generation = ++gmGeneration;
      const text = sampleText;
      const flags = controls;
      clearTimeout(gmTimer);
      preview.setAttribute("role", "group");
      preview.setAttribute("aria-label", "Golem 原稿の見本");
      if (!text) {
        preview.replaceChildren();
        status.hidden = true;
        return;
      }
      gmTimer = setTimeout(() => {
        status.hidden = false;
        status.textContent = "Golem 原稿を組版しています…";
        void gm(font, text, flags).then(pages => {
          if (!active || generation !== gmGeneration) return;
          preview.replaceChildren(...pages.map((src, i) => {
            const image = root.ownerDocument.createElement("img");
            image.src = src;
            image.alt = `Golem 原稿の見本 ${i + 1} ページ`;
            image.style.maxWidth = "100%";
            image.style.display = "block";
            return image;
          }));
          status.hidden = true;
        }).catch(error => {
          if (!active || generation !== gmGeneration) return;
          status.textContent = String(error);
        });
      }, wait);
    };
    if (mode) {
      mode.value = textMode;
      mode.onchange = () => {
        cancelGm();
        mounted.cancel();
        textMode = mode.value === "gm" ? "gm" : "plain";
        preview.replaceChildren();
        status.hidden = true;
        if (!composing) draw();
      };
    }
    const redraw = () => {
      sampleText = input.value;
      draw(1000);
    };
    input.addEventListener("compositionstart", () => {
      composing = true;
      cancelGm();
      mounted.cancel();
    });
    input.addEventListener("compositionend", () => {
      composing = false;
      redraw();
    });
    input.oninput = event => {
      if (!composing && !(event as InputEvent).isComposing && input.value !== sampleText) redraw();
    };
    detail.querySelector<HTMLElement>("[data-ktav-version]")!.textContent = selected.version ?? "—";
    mountCatalogSpecimenInfo(detail.querySelector<HTMLElement>(".ktav-catalog-specimen")!, font, next => {
      controls = next;
      mounted.setControls(next);
      if (!composing) draw();
    });
    draw();
  }

  function render(available: boolean) {
    observer?.disconnect();
    queuedRows.length = 0;
    const generation = ++rowGeneration;
    rows.innerHTML = fonts.length ? `<div class="ktav-font-heading"><span>ファミリー</span><span>スタイル</span><span>ライセンス</span></div>` +
      fonts.map((font, i) => {
        const disabled = !ktavFontSelectable(font);
        const reason = disabled ? ktavFontDisabledReason(font) : "";
        const installed = font.origin === "system" ? ktavFontStatus("system") : "";
        return `<button type="button" class="ktav-font-row" data-ktav-font="${i}" aria-pressed="${selected?.id === font.id}" ${disabled ? "disabled" : ""}>
          <strong class="ktav-family"><span data-ktav-family>${esc(font.family)}</span><span data-ktav-row-status title="${installed}"${installed ? ` role="img" aria-label="${installed}"` : ""}>${installed ? "✓" : ""}</span></strong>
          <span>${esc(font.style)}</span><span>${esc(ktavLicenseText(font))}${reason ? `<small title="${esc(reason)}">${esc(reason)}</small>` : ""}</span></button>`;
      }).join("")
      : catalog && !available && origin?.value !== "system" ? "<p>カタログを取得するとフォントを検索できます。</p>" : "<p>一致するフォントはありません。</p>";
    const renderRow = actions.row;
    if (!catalog || !renderRow) return;
    const ratio = root.ownerDocument.defaultView?.devicePixelRatio ?? 1;
    const ppem = Math.min(128, Math.max(1, Math.round(14 * ratio)));
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || generation !== rowGeneration) continue;
        observer?.unobserve(entry.target);
        const row = entry.target as HTMLButtonElement;
        const font = fonts[Number(row.dataset.ktavFont)];
        queuedRows.push(async () => {
          try {
            const result = await renderRow(font.id, ppem);
            if (generation !== rowGeneration || !active) return;
            if (result.state) {
              const icon = row.querySelector<HTMLElement>("[data-ktav-row-status]")!;
              const label = ktavFontStatus(result.state);
              icon.title = label;
              icon.setAttribute("role", "img");
              icon.setAttribute("aria-label", label);
              icon.textContent = result.state === "cached" ? "↓" : "✓";
            }
            if (!result.image || row.disabled) return;
            const line = decodeSpecimenLine(result.image);
            const canvas = root.ownerDocument.createElement("canvas");
            canvas.width = line.width;
            canvas.height = line.height;
            canvas.style.width = `${line.width * 14 / ppem}px`;
            canvas.style.height = `${line.height * 14 / ppem}px`;
            canvas.setAttribute("role", "img");
            canvas.setAttribute("aria-label", font.family);
            const context = canvas.getContext("2d");
            if (!context) return;
            const pixels = context.createImageData(line.width, line.height);
            for (let i = 0; i < line.gray.length; i++) pixels.data[i * 4 + 3] = 255 - line.gray[i];
            context.putImageData(pixels, 0, 0);
            row.querySelector("[data-ktav-family]")?.replaceChildren(canvas);
          } catch { /* The row already displays the name in the UI font. */ }
        });
      }
      startRows();
    });
    rows.querySelectorAll("[data-ktav-font]").forEach(row => observer!.observe(row));
  }

  const lookup = async () => {
    const result = await actions.search(query.value, (origin?.value ?? source) as KtavSource);
    if (!active) return;
    fonts = result.fonts;
    systemStatus.textContent = result.system_error ?? "";
    systemStatus.hidden = !result.system_error;
    select(fonts.find(font => font.id === selected?.id && ktavFontSelectable(font)));
    render(result.catalog_available);
  };

  async function run(operation: () => Promise<void>, initial = "読み込んでいます…") {
    if (working || !active) return;
    working = true;
    status.textContent = initial;
    form.querySelectorAll("button, select").forEach(element => { (element as HTMLButtonElement | HTMLSelectElement).disabled = true; });
    try { await operation(); if (status.textContent === initial) status.textContent = ""; }
    catch (error) { status.textContent = String(error); }
    finally {
      working = false;
      form.querySelectorAll("button, select").forEach(element => { (element as HTMLButtonElement | HTMLSelectElement).disabled = false; });
    }
  }

  form.onsubmit = event => { event.preventDefault(); void run(lookup); };
  if (origin) origin.onchange = () => void run(lookup);
  root.onclick = (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!button || working || button.disabled) return;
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
        render(true);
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
      cancelGm();
      observer?.disconnect();
      queuedRows.length = 0;
      specimen.reset();
      renderer?.destroy();
      root.onclick = null;
      root.replaceChildren();
    },
  };
}
