import { esc } from "./esc.ts";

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

type CatalogActions = {
  search: ReturnType<typeof ktavSearch>;
  update: () => Promise<string>;
  add: (id: string) => Promise<{font: string}>;
  reveal?: (path: string) => void;
};

export function mountKtavCatalog(root: HTMLElement, source: KtavSource, actions: CatalogActions) {
  const catalog = source === "catalog";
  root.innerHTML = `<div class="ktav-font-layout">
    <section class="ktav-font-results" aria-label="${catalog ? "カタログ" : "取り込み"}">
      <form class="ktav-search"><input type="search" aria-label="フォントを検索" placeholder="ファミリー名・スタイルで検索">
        <button type="submit">検索</button>${catalog ? '<button type="button" data-ktav-update>カタログを取得</button>' : ""}</form>
      <div data-ktav-rows></div>
      ${catalog ? "" : '<div class="resource-library-drop" data-ktav-drop>手元のフォントをドロップして取り込む</div>'}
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

  function renderDetail() {
    detail.innerHTML = selected ? `<h3>${esc(selected.family)}</h3>
      <p>${esc(selected.style)}${selected.version ? " · " + esc(selected.version) : ""}</p>
      ${selected.source && catalog ? `<p>${esc(selected.source)}</p>` : ""}
      <p>ライセンス ${esc(ktavLicenseText(selected))}</p>
      ${catalog ? '<button type="button" class="ktav-primary" data-ktav-add>共有アセットに追加</button>' : ""}
      ${installed?.id === selected.id && actions.reveal ? '<button type="button" data-ktav-reveal>Finder で表示</button>' : ""}`
      : "<p>フォントを選択してください。</p>";
  }

  function render(available: boolean) {
    rows.innerHTML = fonts.length ? `<div class="ktav-font-heading"><span>ファミリー</span><span>スタイル</span><span>ライセンス</span></div>` +
      fonts.map((font, i) => `<button type="button" class="ktav-font-row" data-ktav-font="${i}" aria-pressed="${selected?.id === font.id}">
        <strong>${esc(font.family)}</strong><span>${esc(font.style)}</span><span>${esc(ktavLicenseText(font))}</span></button>`).join("")
      : catalog && !available ? "<p>カタログを取得するとフォントを検索できます。</p>" : "<p>一致するフォントはありません。</p>";
    renderDetail();
  }

  const lookup = async () => {
    const result = await actions.search(query.value, source);
    if (!active) return;
    fonts = result.fonts;
    selected = fonts.find(font => font.id === selected?.id);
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
      selected = fonts[Number(button.dataset.ktavFont)];
      rows.querySelectorAll("[data-ktav-font]").forEach(el => el.setAttribute("aria-pressed", String(el === button)));
      renderDetail();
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
  return { refresh: () => void run(lookup), destroy: () => { active = false; root.onclick = null; root.replaceChildren(); } };
}
