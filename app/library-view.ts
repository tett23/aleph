// The app-wide library and copy inspection (ADR 0136).
import { Channel, invoke } from "@tauri-apps/api/core";
import { withCause } from "./messages.ts";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "./api.ts";
import { isCompositeFont, renderCompositeRecipe } from "./library-composite-recipe.ts";
import { chooseSharedLibrary } from "./library-first-open.ts";
import { dropClientPoint, dropZoneContains } from "./dropin.ts";
import { esc } from "./esc.ts";
import { icon } from "./icons.ts";
import { glyphDisplay, setGlyphDisplay, type FontBatchView, type GlyphsAt } from "./font-batch-inspect.ts";
import { createFontBatchApplier } from "./font-batch-session.ts";
import { mountSofelSpecimen } from "./font-specimen-canvas.ts";
import "./font-specimen-canvas.css";
import { defaultSample, specimenLanguage, specimenLanguages, type SpecimenLanguage, type SpecimenSample } from "./font-specimens.ts";
import { libSubdir, freeName, imagePreviewMime } from "./library.ts";
import {
  canAcceptLibraryDrop, initialLibraryViewState, latestOnly, libraryDropOverlayInfo, libraryEntryKey,
  libraryImportFeedback, libraryMissingSharedGuidance, LIBRARY_NOT_SET, libraryToolbarConfig, matchesLibraryEntry,
  requiresSharedLibrary, sampleFor, withSample, withScope,
  type LibraryCatalog, type LibraryEntry, type LibraryViewState,
} from "./library-view-model.ts";
import type { PluginApprovalDecision } from "./plugins/approval-dialog.ts";
import type { LoadResult } from "./plugins/host.ts";
import { basename } from "./path.ts";
import { filterLibraryTemplates, templateCreationForm, templateRegistrationForm } from "./library-templates.ts";
import {
  PURPOSES,
  filterBundlesByPurpose,
  parsePubDiagFile,
  renderPublicationPurposePanel,
  toggleBundleFeature,
  type BundleSummary,
  type CiExportPlan,
  type EmetRecipeSummary,
  type PurposeName,
  type SampleOpenResult,
  type TrialResult,
} from "./publication-library.ts";
import { createSpecimenCacheControl, isKtavFontDrop, ktavSearch, ktavSearchSources, mountKtavCatalog, type KtavSource } from "./library-ktav.ts";
import { mountKtavCompose, type ComposeOutcome, type Recipe } from "./library-ktav-compose.ts";
import { dismissOnOutside } from "./ui/dismiss.ts";
import { mountSelectMenus, selectMenuHtml, setSelectOptions, type SelectTriggerElement } from "./ui/select-menu.ts";
import { notify } from "./ui/notices.ts";
import { showContextMenu } from "./ui/context-menu.ts";
import { confirmDialog } from "./ui/dom.ts";
import { libraryTrashMenu, libraryTrashTarget, trashLibraryAsset, type TrashPlan, type TrashTarget } from "./library-trash.ts";
import { announceLibraryAssetsChanged, LIBRARY_ASSETS_CHANGED, restoreLibraryAsset } from "./library-trash-restore.ts";
import "./library-view.css";
import "./library-ktav-compose.css";

export { initialLibraryViewState, type LibraryViewState } from "./library-view-model.ts";
export type LibraryFont = { origin: string; path: string; language: string; text: string };
type FontImportReport = { imported: number; errors: string[] };
const isFontImport = (path: string) => isKtavFontDrop(path) || /\.zip$/i.test(path);
export type LibraryViewOptions = {
  promptOnFirstOpen?: () => Promise<boolean>;
  onOpenTemplateWorkspace?: () => void;
  initial?: LibraryViewState;
  onDetach?: () => void;
  onAttach?: () => void;
  onOpenFile?: (path: string) => void;
  onFontSpecimen?: (font: LibraryFont) => void;
  onSampleChange?: (font: LibraryFont) => void;
  onPluginReload?: () => void;
  onAssetsChanged?: () => void;
  onBusy?: (busy: boolean) => void;
  onChange?: () => void;
  /** The paths of the sheets open in the main window's tabs (ADR 0173). */
  openSheets?: () => Promise<string[]>;
};

type Plan = {
  target: string;
  revision: string;
  changes: {path: string; state: "same" | "changed" | "absent" | "manifest"; manifest: string | null}[];
  license_missing: boolean;
  overwrite: boolean;
};

type Inspection = { target: string; plan?: Plan; error?: string };

const states = { same: "同じ内容", changed: "中身が違う", absent: "未配置", manifest: "宣言を追加" };
const displayPath = (path: string | null, fallback: string) => path ? basename(path) : fallback;
const origin = (item: LibraryEntry, catalog: LibraryCatalog) => item.project ?? item.workspace ?? catalog.shared ?? "";
const owner = (item: LibraryEntry) => item.kind === "aleph" ? "Aleph 本体" : item.shared ? "共有ライブラリ"
  : item.project && item.workspace ? `${basename(item.workspace)} / ${basename(item.project)}` : displayPath(item.workspace, "ワークスペース");
let nextManagePopoverId = 0;

const libraryContainsPoint = (zone: HTMLElement, position: { x: number; y: number }): boolean => {
  if (zone.hidden || zone.getClientRects().length === 0) return false;
  return dropZoneContains(zone, dropClientPoint(position));
};

export function mountLibraryView(
  root: HTMLElement,
  options: LibraryViewOptions,
): { snapshot: () => LibraryViewState; restore: (state: LibraryViewState) => void; destroy: () => void } {
  const doc = root.ownerDocument;
  let state = structuredClone(options.initial ?? initialLibraryViewState());
  if (state.glyphDisplay) setGlyphDisplay(state.glyphDisplay);
  let catalog: LibraryCatalog = { projects: [], shared: null, items: [], templates: [], errors: [], workspaces: [] };
  let pluginStatuses: LoadResult[] = [];
  let approvals: PluginApprovalDecision[] = [];
  const inventoryRequests = latestOnly(), detailRequests = latestOnly();
  let note = "";
  let loading = true;
  let mounted = true;
  let busy = false;
  let inspectDialog: HTMLDialogElement | null = null;
  let detailSpecimen: ReturnType<typeof mountSofelSpecimen> | null = null;
  let expandedSpecimen: ReturnType<typeof mountSofelSpecimen> | null = null;
  let imageUrl: string | null = null;
  const cleanup: (() => void)[] = [];
  let watcher: ReturnType<typeof setTimeout> | undefined;
  let shown: LibraryEntry[] = [];
  let ktavPane: {
    mode: LibraryViewState["fontMode"];
    shared: string | null;
    destroy: () => void;
    refresh?: () => void;
    setQuery?: (query: string, search?: boolean) => void;
    setSource?: (source: KtavSource) => void;
    updateCatalog?: () => void;
  } | null = null;
  let ktavQuery = "";
  let ktavSource: KtavSource = "catalog";
  let ktavSearchTimer: ReturnType<typeof setTimeout> | undefined;
  let fontGroupExpanded = true;
  let pubCatalog: BundleSummary[] = [];
  let pubRecipes: EmetRecipeSummary[] = [];
  let pubPurpose: PurposeName | "all" = "all";
  let pubTrial: TrialResult | null = null;
  let pubCiPlan: CiExportPlan | null = null;
  let pubCiError: string | null = null;
  let pubSampleDir: string | null = null;
  let stopManageDismiss: (() => void) | null = null;
  let stopPluginMenuDismiss: (() => void) | null = null;
  let pluginMenuEl: HTMLElement | null = null;
  const managePopoverId = `library-manage-${++nextManagePopoverId}`;
  root.classList.add("resource-library");
  root.innerHTML = `<div class="resource-library-shell">
    <aside class="resource-library-sidebar" aria-label="ライブラリナビゲーション">
      <nav class="resource-library-tree" role="tree" aria-label="カテゴリ">
        <div class="resource-library-tree-section">
          <div class="resource-library-tree-heading" aria-hidden="true">アセット</div>
          <div class="resource-library-tree-group" data-font-group>
            <button type="button" class="resource-library-tree-parent" data-act="toggle-font-group" aria-expanded="true">
              <span class="resource-library-tree-caret" aria-hidden="true">${icon("chevron-down", 14)}</span><span>フォント</span>
            </button>
            <div class="resource-library-tree-children" role="group" data-font-children>
              <button type="button" class="resource-library-tree-child" data-kind="font" data-font-mode="assets">共有アセット</button>
              <button type="button" class="resource-library-tree-child" data-kind="font" data-font-mode="catalog">検索</button>
              <button type="button" class="resource-library-tree-child" data-kind="font" data-font-mode="local">取り込み</button>
              <button type="button" class="resource-library-tree-child" data-kind="font" data-font-mode="compose">合成フォント</button>
            </div>
          </div>
          <button type="button" class="resource-library-tree-item" data-kind="emet">Emet</button>
          <button type="button" class="resource-library-tree-item" data-kind="plugin">プラグイン</button>
          <button type="button" class="resource-library-tree-item" data-kind="image">画像</button>
        </div>
        <div class="resource-library-tree-section resource-library-tree-section-sep">
          <div class="resource-library-tree-heading" aria-hidden="true">作成・見本</div>
          <button type="button" class="resource-library-tree-item" data-kind="template">プロジェクトテンプレート</button>
          <button type="button" class="resource-library-tree-item" data-kind="purpose">見本の本</button>
        </div>
      </nav>
      <div class="resource-library-sidebar-foot">
        <button type="button" class="resource-library-manage-btn" data-act="toggle-manage"
          aria-expanded="false" aria-controls="${managePopoverId}" aria-haspopup="dialog"><span>管理</span><span class="resource-library-manage-caret" aria-hidden="true">${icon("chevron-down", 14)}</span></button>
      </div>
    </aside>
    <div class="resource-library-main">
      <form class="resource-library-toolbar" data-library-toolbar role="toolbar" aria-label="検索と操作">
        <div class="resource-library-toolbar-filters">
          <input type="search" data-library-query aria-label="アセットを検索" placeholder="名前・パス・プロジェクトで検索">
          ${selectMenuHtml({ attrs: "data-library-scope", ariaLabel: "検索範囲" })}
          ${selectMenuHtml({
            attrs: "data-library-plugin-kind",
            ariaLabel: "プラグインの種類",
            options: [
              { value: "all", label: "すべて" },
              { value: "aleph", label: "Aleph プラグイン" },
              { value: "golem", label: "Golem 用" },
            ],
          })}
          ${selectMenuHtml({
            attrs: "data-ktav-source",
            ariaLabel: "検索対象",
            value: "catalog",
            options: ktavSearchSources.map(([value, label]) => ({ value, label, selected: value === "catalog" })),
          })}
          ${selectMenuHtml({
            attrs: "data-library-purpose",
            ariaLabel: "用途",
            value: "all",
            options: [{ value: "all", label: "すべて" }, ...PURPOSES.map(purpose => ({ value: purpose, label: purpose }))],
          })}
          <button type="button" data-act="refresh">更新</button>
        </div>
        <div class="resource-library-toolbar-actions">
          <button type="button" class="ktav-primary" data-ktav-update hidden>カタログを取得</button>
          <button type="button" class="ktav-primary" data-act="pick-font-imports" hidden>フォントや ZIP を選ぶ…</button>
          <button type="button" class="ktav-primary" data-act="plugin-menu" aria-haspopup="menu" aria-expanded="false" hidden>プラグインを追加… ▾</button>
          <button type="button" class="ktav-primary" data-act="open-template-workspace" hidden>テンプレートワークスペースを開く</button>
        </div>
      </form>
      <div class="resource-library-body">
        <div class="resource-library-empty" data-library-empty hidden>
          <div class="resource-library-empty-card">
            <h3>共有ライブラリが設定されていません。</h3>
            <p>フォント、テンプレート、共通アセットを共有するには、共有ライブラリのフォルダを選ぶか新しく作ってください。</p>
            <div class="resource-library-actions">
              <button type="button" data-act="pick-library">フォルダを選ぶ…</button>
              <button type="button" data-act="make-library">フォルダを作る…</button>
            </div>
          </div>
        </div>
        <div class="resource-library-layout" data-library-split>
          <section class="resource-library-catalog" aria-label="一覧">
            <div class="resource-library-list-meta"><span data-library-count></span></div>
            <div data-library-rows></div>
          </section>
          <section data-library-detail class="resource-library-detail" aria-label="詳細"></section>
        </div>
        <section class="ktav-font-pane" data-ktav-pane hidden></section>
      </div>
      <p data-library-note role="status" aria-live="polite" hidden></p>
    </div>
  </div>
  <div class="resource-library-manage-popover" id="${managePopoverId}" data-library-manage-popover role="dialog" aria-label="ライブラリの管理" hidden>
    <section class="resource-library-manage-section">
      <h4>共有ライブラリ</h4>
      <span class="resource-library-manage-path" data-library-location></span>
      <div class="resource-library-actions">
        <button type="button" data-act="pick-library">フォルダを選ぶ…</button>
        <button type="button" data-act="make-library">フォルダを作る…</button>
      </div>
    </section>
    <section class="resource-library-manage-section" data-ktav-cache>
      <h4>見本のキャッシュ</h4>
      <span role="status" data-ktav-cache-size></span>
      <div class="resource-library-actions">
        <button type="button" data-act="clear-specimen-cache">キャッシュを削除</button>
      </div>
    </section>
    ${options.onDetach || options.onAttach ? `<section class="resource-library-manage-section">
      <h4>ウィンドウ</h4>
      <div class="resource-library-actions">
        ${options.onDetach ? '<button type="button" data-act="detach">別ウィンドウで開く</button>' : ""}
        ${options.onAttach ? '<button type="button" data-act="attach">タブに戻す</button>' : ""}
      </div>
    </section>` : ""}
  </div>
  <div class="resource-library-drop-overlay" data-library-drop-overlay hidden>
    <div class="resource-library-drop-card">
      <strong data-library-drop-destination></strong>
      <p data-library-drop-extensions></p>
    </div>
  </div>`;
  mountSelectMenus(root);
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const toolbar = q<HTMLFormElement>("[data-library-toolbar]");
  const scope = q<SelectTriggerElement>("[data-library-scope]");
  const query = q<HTMLInputElement>("[data-library-query]");
  const pluginKind = q<SelectTriggerElement>("[data-library-plugin-kind]");
  const ktavSourceSelect = q<SelectTriggerElement>("[data-ktav-source]");
  const purposeSelect = q<SelectTriggerElement>("[data-library-purpose]");
  const refreshBtn = q<HTMLButtonElement>("[data-act=refresh]");
  const ktavUpdateBtn = q<HTMLButtonElement>("[data-ktav-update]");
  const pickFontImportsBtn = q<HTMLButtonElement>("[data-act=pick-font-imports]");
  const pluginMenuBtn = q<HTMLButtonElement>("[data-act=plugin-menu]");
  const openTemplateWsBtn = q<HTMLButtonElement>("[data-act=open-template-workspace]");
  const splitEl = q<HTMLElement>("[data-library-split]");
  const emptyEl = q<HTMLElement>("[data-library-empty]");
  const detail = q<HTMLElement>("[data-library-detail]");
  const ktavRoot = q<HTMLElement>("[data-ktav-pane]");
  const manageBtn = q<HTMLButtonElement>("[data-act=toggle-manage]");
  const managePopover = q<HTMLElement>("[data-library-manage-popover]");
  const dropOverlay = q<HTMLElement>("[data-library-drop-overlay]");
  const searchKtav = ktavSearch(invoke, onWaiting => new Channel(onWaiting));
  const specimenCache = createSpecimenCacheControl({
    size: () => invoke<number>("library_ktav_specimen_cache_size"),
    clear: () => writeKtav(() => invoke<number>("library_ktav_clear_specimen_cache")),
  }, {
    text: value => { q("[data-ktav-cache-size]").textContent = value; },
    busy: value => { q<HTMLButtonElement>("[data-act=clear-specimen-cache]").disabled = value || !catalog.shared; },
  });

  function publish() { options.onChange?.(); }

  let noteLevel: "info" | "error" = "info";
  function message(text: string, level: "info" | "error" = "info") {
    note = text;
    noteLevel = level;
    const status = q("[data-library-note]");
    status.textContent = text;
    status.dataset.level = text ? level : "";
    status.hidden = !text;
  }

  function setBusy(value: boolean) {
    if (busy === value) return;
    busy = value;
    root.querySelectorAll<HTMLButtonElement>("[data-act=detach], [data-act=attach], [data-act=pick-library], [data-act=make-library], [data-act=pick-font-imports], [data-act=plugin-menu], [data-act=open-template-workspace]").forEach(el => {el.disabled = value;});
    q<HTMLButtonElement>("[data-act=clear-specimen-cache]").disabled = value || !catalog.shared;
    options.onBusy?.(value);
  }

  const placeFloating = (anchor: HTMLElement, panel: HTMLElement, preferAbove: boolean) => {
    const view = doc.defaultView;
    const vw = view?.innerWidth || 900;
    const vh = view?.innerHeight || 600;
    const pad = 8;
    const box = anchor.getBoundingClientRect();
    panel.style.maxWidth = `${Math.max(160, vw - pad * 2)}px`;
    panel.style.maxHeight = `${Math.max(120, vh - pad * 2)}px`;
    const pw = panel.offsetWidth || 260;
    const ph = panel.offsetHeight || 220;
    let left = box.left;
    let top = preferAbove ? box.top - ph - 6 : box.bottom + 6;
    if (preferAbove && top < pad) top = Math.min(vh - ph - pad, box.bottom + 6);
    if (!preferAbove && top + ph > vh - pad) top = Math.max(pad, box.top - ph - 6);
    if (left + pw > vw - pad) left = Math.max(pad, vw - pw - pad);
    if (left < pad) left = pad;
    top = Math.max(pad, Math.min(vh - ph - pad, top));
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  };

  const onResizeManage = () => {
    if (!managePopover.hidden) placeFloating(manageBtn, managePopover, true);
  };

  function closeManagePopover(restoreFocus = false) {
    stopManageDismiss?.();
    stopManageDismiss = null;
    doc.defaultView?.removeEventListener("resize", onResizeManage);
    managePopover.hidden = true;
    manageBtn.setAttribute("aria-expanded", "false");
    if (restoreFocus && manageBtn.isConnected) manageBtn.focus({ preventScroll: true });
  }

  function openManagePopover() {
    closePluginMenu(false);
    managePopover.hidden = false;
    manageBtn.setAttribute("aria-expanded", "true");
    const clearCacheBtn = q<HTMLButtonElement>("[data-act=clear-specimen-cache]");
    clearCacheBtn.disabled = busy || !catalog.shared;
    if (catalog.shared) {
      void specimenCache.refresh();
    } else {
      q("[data-ktav-cache-size]").textContent = "共有ライブラリを設定すると利用できます";
    }
    placeFloating(manageBtn, managePopover, true);
    doc.defaultView?.addEventListener("resize", onResizeManage);
    stopManageDismiss = dismissOnOutside({
      inside: managePopover,
      anchor: manageBtn,
      onDismiss: () => closeManagePopover(false),
      onEscape: () => closeManagePopover(true),
    });
  }

  function closePluginMenu(restoreFocus = false) {
    stopPluginMenuDismiss?.();
    stopPluginMenuDismiss = null;
    pluginMenuEl?.remove();
    pluginMenuEl = null;
    pluginMenuBtn.setAttribute("aria-expanded", "false");
    if (restoreFocus && pluginMenuBtn.isConnected) pluginMenuBtn.focus({ preventScroll: true });
  }

  function openPluginMenu() {
    if (pluginMenuEl) { closePluginMenu(false); return; }
    closeManagePopover(false);
    const menuEl = doc.createElement("div");
    menuEl.className = "menu resource-library-plugin-menu";
    menuEl.setAttribute("role", "menu");
    menuEl.setAttribute("aria-label", "プラグインを追加");
    menuEl.innerHTML = `<button type="button" role="menuitem" data-act="install-plugin">Aleph プラグインを追加…</button>
      <button type="button" role="menuitem" data-act="add-golem-wasm">Golem 用 Wasm を追加…</button>`;
    const items = [...menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    menuEl.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      event.stopPropagation();
      const idx = items.indexOf(doc.activeElement as HTMLButtonElement);
      const dir = event.key === "ArrowDown" ? 1 : -1;
      items[(idx + dir + items.length) % items.length]?.focus();
    });
    menuEl.addEventListener("click", event => {
      event.stopPropagation();
      const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-act]");
      if (!btn) return;
      const action = btn.dataset.act;
      closePluginMenu(false);
      if (action === "install-plugin") void runInstallPlugin();
      else if (action === "add-golem-wasm") void runAddGolemWasm();
    });
    root.append(menuEl);
    pluginMenuEl = menuEl;
    pluginMenuBtn.setAttribute("aria-expanded", "true");
    placeFloating(pluginMenuBtn, menuEl, false);
    items[0]?.focus({ preventScroll: true });
    stopPluginMenuDismiss = dismissOnOutside({
      inside: menuEl,
      anchor: pluginMenuBtn,
      onDismiss: () => closePluginMenu(false),
      onEscape: () => closePluginMenu(true),
    });
  }

  function setDragOverlay(visible: boolean) {
    const show = visible && canAcceptLibraryDrop(state.kind);
    if (show) {
      const info = libraryDropOverlayInfo(state.kind);
      q("[data-library-drop-destination]").textContent = `${info.destination}へドロップ`;
      q("[data-library-drop-extensions]").textContent = `受け入れ可能：${info.extensions}`;
    }
    dropOverlay.hidden = !show;
  }

  const isKtavSearchMode = () => state.kind === "font" && (state.fontMode === "catalog" || state.fontMode === "local");
  const scheduleKtavQuery = () => {
    ktavQuery = query.value;
    if (ktavSearchTimer !== undefined) clearTimeout(ktavSearchTimer);
    ktavSearchTimer = setTimeout(() => {
      ktavSearchTimer = undefined;
      if (mounted && isKtavSearchMode()) ktavPane?.setQuery?.(ktavQuery);
    }, 200);
  };

  function controls() {
    const scopeOptions = [
      { value: "all", label: "Aleph 全体" },
      { value: "common", label: "Aleph 共通" },
      ...catalog.workspaces.map(path => ({ value: "workspace:" + path, label: basename(path) })),
      ...catalog.projects.map(project => ({ value: "project:" + project.path, label: `${basename(project.workspace)} / ${basename(project.path)}` })),
    ];
    const nextScope = scopeOptions.some(o => o.value === state.scope) ? state.scope : "all";
    setSelectOptions(scope, scopeOptions, nextScope);
    const mode = state.kind === "font" ? state.fontMode ?? "assets" : "assets";
    const showEmptyState = !loading && !catalog.shared && requiresSharedLibrary(state);
    const cfg = libraryToolbarConfig(state, {
      hasShared: Boolean(catalog.shared),
      hasTemplateWorkspace: Boolean(options.onOpenTemplateWorkspace),
      ktavSource,
    });
    const showToolbar = !showEmptyState && (
      cfg.search.visible || cfg.scope || cfg.pluginKind || cfg.ktavSource || cfg.purpose || cfg.refresh || cfg.primaryAction !== "none"
    );
    toolbar.hidden = !showToolbar;
    query.hidden = !cfg.search.visible;
    query.placeholder = cfg.search.placeholder;
    query.setAttribute("aria-label", cfg.search.ariaLabel || "検索");
    query.value = isKtavSearchMode() ? ktavQuery : state.query;
    scope.hidden = !cfg.scope;
    pluginKind.value = state.pluginKind;
    pluginKind.hidden = !cfg.pluginKind;
    ktavSourceSelect.value = ktavSource;
    ktavSourceSelect.hidden = !cfg.ktavSource;
    purposeSelect.value = pubPurpose;
    purposeSelect.hidden = !cfg.purpose;
    refreshBtn.hidden = !cfg.refresh;
    ktavUpdateBtn.hidden = cfg.primaryAction !== "ktav-update" || showEmptyState;
    pickFontImportsBtn.hidden = cfg.primaryAction !== "pick-font-imports" || showEmptyState;
    pluginMenuBtn.hidden = cfg.primaryAction !== "plugin-menu";
    if (pluginMenuBtn.hidden) closePluginMenu(false);
    openTemplateWsBtn.hidden = cfg.primaryAction !== "open-template-workspace" || showEmptyState;

    const groupBtn = q<HTMLButtonElement>("[data-act=toggle-font-group]");
    const childrenBox = q<HTMLElement>("[data-font-children]");
    groupBtn.setAttribute("aria-expanded", String(fontGroupExpanded));
    q(".resource-library-tree-caret").innerHTML = icon(fontGroupExpanded ? "chevron-down" : "chevron-right", 14);
    childrenBox.hidden = !fontGroupExpanded;

    root.querySelectorAll<HTMLButtonElement>("[data-kind]").forEach(button => {
      const active = button.dataset.fontMode
        ? state.kind === "font" && mode === button.dataset.fontMode
        : state.kind === button.dataset.kind;
      button.setAttribute("aria-pressed", String(active));
    });
    const location = q("[data-library-location]");
    location.textContent = catalog.shared || "共有ライブラリは未設定";
    location.title = catalog.shared ?? "";
    q<HTMLButtonElement>("[data-act=clear-specimen-cache]").disabled = busy || !catalog.shared;
    if (!canAcceptLibraryDrop(state.kind)) setDragOverlay(false);
    showKtavPane(showEmptyState);
  }

  async function writeKtav<T>(write: () => Promise<T>): Promise<T> {
    if (busy) throw new Error("error[A07152]: ほかのフォントの操作の途中のため、始められません。今の操作が終わってから、もう一度押してください。");
    setBusy(true);
    try { return await write(); }
    finally { setBusy(false); }
  }

  function showKtavPane(showEmptyState = false) {
    const font = state.kind === "font";
    const mode = font ? state.fontMode ?? "assets" : "assets";
    emptyEl.hidden = !showEmptyState;
    if (showEmptyState) {
      splitEl.hidden = true;
      ktavRoot.hidden = true;
      ktavPane?.destroy();
      ktavPane = null;
      return;
    }
    splitEl.hidden = mode !== "assets";
    ktavRoot.hidden = mode === "assets";
    if (ktavPane?.mode === mode && ktavPane.shared === catalog.shared) return;
    ktavPane?.destroy();
    ktavPane = null;
    if (mode === "assets") return;
    const shared = catalog.shared;
    if (!shared) {
      ktavRoot.innerHTML = `<p class="ktav-setup">${esc(LIBRARY_NOT_SET)}</p>`;
      ktavPane = {mode, shared, destroy: () => ktavRoot.replaceChildren()};
      return;
    }
    if (mode === "compose") {
      const destroy = mountKtavCompose(ktavRoot, {
        search: async (query, source) => (await searchKtav(query, source === "local" ? "import" : source)).fonts,
        searchEmoji: (query, source) => invoke("library_ktav_emoji_search", {
          query, source: source === "local" ? "import" : source,
        }),
        searchEmojiPreview: () => invoke("library_ktav_emoji_search", {query: "", source: "local-preview"}),
        renderEmojiPreview: (id, text) => invoke<ArrayBuffer>("library_ktav_emoji_render", {id, text}),
        compose: (recipe, kind) => writeKtav(() => invoke<ComposeOutcome>("library_ktav_compose", {recipe, kind})),
        onCreated: (path) => {
          options.onAssetsChanged?.();
          state.fontMode = "assets";
          state.query = "";
          state.selected = JSON.stringify(["font", path, ""]);
          message("合成フォントを共有アセットに追加しました。");
          publish();
          void load();
        },
      });
      ktavPane = {mode, shared, destroy};
      return;
    }
    const view = mountKtavCatalog(ktavRoot, mode, {
      search: searchKtav,
      specimen: id => invoke<{path: string; face: number}>("library_ktav_specimen", {id}),
      inspect: (path, face) => invoke<unknown>("library_ktav_inspect", {path, face}),
      inspectBatch: id => invoke<FontBatchView>("library_ktav_batch_inspect", {id}),
      readGlyphs: (id, values, glyphs) => invoke<GlyphsAt>("library_ktav_batch_glyphs", {id, values, glyphs}),
      applyBatch: (id, batch, to) => writeKtav(() => createFontBatchApplier(id, invoke)(batch, to)),
      familyName: (id, ppem) => invoke<string | null>("library_ktav_family_name", {id, ppem}),
      update: () => writeKtav(() => invoke<string>("library_ktav_catalog_update")),
      add: (id) => writeKtav(async () => {
        const result = await api.libraryKtavCopy(id);
        options.onAssetsChanged?.();
        await load();
        return result;
      }),
      addSearched: (id) => writeKtav(async () => {
        const result = await api.libraryKtavCopySearched(id);
        options.onAssetsChanged?.();
        await load();
        return result;
      }),
      reveal: path => void act(() => api.revealPath(path)),
      fontMemo: id => api.libraryKtavFontMemo(id),
      saveFontMemo: (id, memo) => api.libraryKtavSaveFontMemo(id, memo),
      toolbar: {
        query: ktavQuery,
        source: ktavSource,
        onBusyChange: isBusy => { ktavUpdateBtn.disabled = isBusy; },
      },
    });
    ktavPane = {mode, shared, ...view};
  }

  function assetStatus(item: LibraryEntry) {
    if (item.kind === "aleph") {
      const host = pluginStatuses.find(status => status.name === item.name);
      return item.disabled ? "無効" : host?.state === "failed" ? "読めません" : host?.state === "ok" ? "読み込み済み" : "有効"; // ADR 0189: not an error text
    }
    if (item.kind === "golem") {
      const declaration = item.declaration;
      if (declaration) {
        if (!declaration.local) return "リモート宣言";
        return declaration.placed ? "配置済み・宣言済み" : "未配置・宣言済み";
      }
      return item.shared ? "共有用" : "配置済み・未宣言";
    }
    return "";
  }

  function inventoryErrors() {
    return catalog.errors.length ? `<details class="resource-library-error"><summary>読み込めない範囲が ${catalog.errors.length} 件あります</summary>
      <ul>${catalog.errors.map(error => "<li>" + esc(error) + "</li>").join("")}</ul></details>` : "";
  }

  function drawTemplateRows() {
    shown = [];
    drawDetail(undefined);
    const templates = filterLibraryTemplates(catalog.templates, state.query);
    const selected = templates.find(template => template.path === state.selected) ?? null;
    q("[data-library-count]").textContent = loading ? "読んでいます…" : templates.length + " 件";
    q("[data-library-rows]").innerHTML = inventoryErrors() + (templates.length ? templates.map(template =>
      `<button type="button" class="resource-library-row" data-template-path="${esc(template.path)}"
        aria-pressed="${template.path === state.selected}"><span><strong>${esc(template.name)}</strong></span><span>共有ライブラリ</span><small></small></button>`).join("")
      : loading ? "" : "<p>一致するテンプレートはありません。</p>");
    detail.innerHTML = templateCreationForm(selected, catalog.workspaces)
      + templateRegistrationForm(catalog.projects, catalog.shared);
    mountSelectMenus(detail);
  }

  function renderPurposePanel() {
    purposeSelect.value = pubPurpose;
    const filtered = filterBundlesByPurpose(pubCatalog, pubPurpose, state.query);
    const selected = filtered.some(b => b.id === state.selected) ? state.selected : (filtered[0]?.id ?? null);
    state.selected = selected;
    detail.innerHTML = renderPublicationPurposePanel(
      filtered,
      pubPurpose,
      selected,
      pubRecipes,
      pubTrial,
      { plan: pubCiPlan, error: pubCiError },
    );
  }

  function drawPurposeRows() {
    shown = [];
    drawDetail(undefined);
    q("[data-library-count]").textContent = "6 用途 / 11 冊";
    const rowsEl = q("[data-library-rows]");
    rowsEl.innerHTML = "<p>右の欄で見本の本を絞り込み、プレビューや書き出しができます。</p>";
    if (pubCatalog.length > 0) {
      renderPurposePanel();
      return;
    }
    void (async () => {
      try {
        const [bundles, recipes] = await Promise.all([
          invoke<BundleSummary[]>("library_publication_catalog"),
          invoke<EmetRecipeSummary[]>("library_publication_recipes"),
        ]);
        if (!mounted || state.kind !== "purpose") return;
        pubCatalog = bundles;
        pubRecipes = recipes;
        renderPurposePanel();
      } catch (error) {
        if (mounted && state.kind === "purpose") detail.innerHTML = `<p>${esc(String(error))}</p>`;
      }
    })();
  }

  function drawRows(reset = true) {
    if (state.kind === "template") { drawTemplateRows(); return; }
    if (state.kind === "purpose") { drawPurposeRows(); return; }
    shown = catalog.items.filter(item => matchesLibraryEntry(item, state));
    const active = shown.find(item => libraryEntryKey(item) === state.selected);
    if (!active && state.selected !== null && !loading) {
      state.selected = null;
      state.targets = [];
    }
    q("[data-library-count]").textContent = loading ? "読んでいます…" : shown.length + " 件";
    const rows = shown.map((item, i) => `<button type="button" class="resource-library-row" data-entry="${i}"
      aria-pressed="${libraryEntryKey(item) === state.selected}">
      <span><strong>${esc(item.name)}</strong><small>${esc(item.relative)}</small></span>
      <span>${esc(owner(item))}</span><small>${esc(assetStatus(item))}</small></button>`).join("");
    q("[data-library-rows]").innerHTML = inventoryErrors() + (rows ? `<div class="resource-library-row resource-library-columns"><span>名前・パス</span><span>所属</span><span>状態</span></div>${rows}` : loading ? "" : "<p>一致する項目はありません。</p>");
    if (reset) drawDetail(active);
  }

  function updateSample(item: LibraryEntry, lang: SpecimenLanguage, text: string) {
    const base = origin(item, catalog);
    state = withSample(state, base, { language: lang, text });
    detailSpecimen?.draw(text, lang);
    expandedSpecimen?.draw(text, lang);
    options.onSampleChange?.({ origin: base, path: item.relative, language: lang, text });
    publish();
  }

  function fontSample(item: LibraryEntry): SpecimenSample {
    const base = origin(item, catalog);
    const language = specimenLanguage(catalog.projects.find(p => p.path === item.project)?.language ?? null);
    return sampleFor(state, base, language);
  }

  function drawFont(item: LibraryEntry) {
    const sample = fontSample(item);
    const pane = detail.querySelector<HTMLElement>("[data-library-font]")!;
    pane.innerHTML = `<h4>フォント見本</h4>
      <label>言語 ${selectMenuHtml({
        ariaLabel: "見本の言語",
        attrs: "data-library-language",
        value: sample.language,
        options: Object.entries(specimenLanguages).map(([id, [label]]) => ({ value: id, label, selected: id === sample.language })),
      })}</label>
      <button type="button" data-act="reset-font">既定に戻す</button>
      <label class="resource-library-sample-label">見本文字列<textarea spellcheck="false" rows="3" data-library-sample></textarea></label>
      <p data-library-font-status role="status" hidden></p>
      <div class="resource-library-sample" data-library-specimen-text></div>
      <div><button type="button" data-act="expand-font">大きく表示</button></div>`;
    mountSelectMenus(pane);
    const input = pane.querySelector<HTMLTextAreaElement>("textarea")!;
    const language = pane.querySelector<SelectTriggerElement>("[data-library-language]")!;
    const preview = pane.querySelector<HTMLElement>("[data-library-specimen-text]")!;
    const status = pane.querySelector<HTMLElement>("[data-library-font-status]")!;
    input.value = sample.text;
    language.value = sample.language;
    input.oninput = () => updateSample(item, language.value as SpecimenLanguage, input.value);
    language.onchange = () => {
      input.value = defaultSample(language.value as SpecimenLanguage);
      updateSample(item, language.value as SpecimenLanguage, input.value);
    };
    detailSpecimen = mountSofelSpecimen(preview, status, item.path, 24);
    detailSpecimen.draw(sample.text, sample.language);
  }

  function drawDetail(item: LibraryEntry | undefined) {
    detailRequests.begin();
    detailSpecimen?.destroy();
    detailSpecimen = null;
    if (imageUrl) { URL.revokeObjectURL(imageUrl); imageUrl = null; }
    if (!item) { detail.innerHTML = "<p>項目を選択してください。</p>"; return; }
    const epoch = detailRequests.latest();
    const statusText = assetStatus(item);
    const metaText = [owner(item), statusText || null, item.relative].filter(Boolean).join(" · ");
    const pathList = `<dl class="resource-library-path-list">
      <dt>相対パス</dt><dd><code>${esc(item.relative)}</code></dd>
      <dt>絶対パス</dt><dd><code>${esc(item.path)}</code></dd>
    </dl>`;
    if (item.kind === "aleph") {
      const host = pluginStatuses.find(status => status.name === item.name);
      const entries = approvals.filter(a => a.name === item.name);
      detail.innerHTML = `<header class="ktav-detail-head">
          <h3>${esc(item.name)}</h3>
          <div class="ktav-detail-actions">
            <button type="button" data-act="toggle-plugin">${item.disabled ? "有効にする" : "無効にする"}</button>
            <button type="button" data-act="reload-plugin">読み直す</button>
          </div>
          <p class="resource-library-detail-meta">${esc(metaText)}${host?.error ? " — " + esc(host.error) : ""}</p>
        </header>
        <h4>権限</h4>${entries.length ? entries.map((a, i) => `<div class="resource-library-approval">
          <span>${esc(a.action)} — ${a.allowed ? "許可" : "拒否"}<small>${esc(a.path)}</small></span>
          <button type="button" data-revoke="${i}">取り消す</button></div>`).join("") : "<p>この起動中の承認はありません。</p>"}
        <details class="resource-library-details-fold"><summary>詳細・パス</summary>${pathList}</details>`;
      detail.querySelectorAll<HTMLButtonElement>("[data-revoke]").forEach(button => { button.onclick = () => {
        const entry = entries[Number(button.dataset.revoke)];
        if (entry) void act(async () => { await api.pluginApprovalForget(entry.id); await refreshApprovals(true); });
      }; });
      return;
    }
    const declaration = item.declaration ? `<div class="resource-library-declaration"><h4>プラグインの宣言</h4>
      <code>${esc(item.declaration.name)} — ${esc(item.declaration.reference)}</code><p>${esc(statusText)}</p>
      <button type="button" data-act="open-declaration">宣言を開く</button></div>` : "";
    const open = item.kind === "emet" ? '<button type="button" class="ktav-primary" data-act="open-file">エディタで開く</button>'
      : item.copyable ? '<button type="button" data-act="reveal-file">Finder で表示</button>' : "";
    const head = `<header class="ktav-detail-head">
        <h3>${esc(item.name)}</h3>
        ${open ? `<div class="ktav-detail-actions">${open}</div>` : ""}
        <p class="resource-library-detail-meta">${esc(metaText)}</p>
      </header>`;
    const composite = item.kind === "font" && item.shared && isCompositeFont(item.relative);
    const foldOpen = item.kind === "emet" || item.kind === "golem" ? " open" : "";
    const detailsFold = `<details class="resource-library-details-fold"${foldOpen}>
      <summary>詳細・パス</summary>
      ${pathList}
      ${declaration}
      ${item.copyable ? '<section data-library-copy></section>' : ""}
    </details>`;
    detail.innerHTML = head
      + (item.kind === "font" ? '<div data-library-font></div>' : "")
      + (composite ? '<details class="resource-library-recipe" data-library-recipe><summary>レシピ</summary><div aria-live="polite" data-recipe-content></div></details>' : "")
      + (item.kind === "image" ? imagePreviewMime(item.path) ? '<div data-library-image><p role="status">画像を読み込んでいます…</p><img hidden alt=""></div>' : '<p>PDF は Finder で表示できます。</p>' : "")
      + detailsFold
      + (item.kind === "font" ? '<section data-library-license><h4>ライセンス</h4><p>確認中…</p></section>' : "");
    if (item.kind === "font") {
      drawFont(item);
      if (composite) wireCompositeRecipe(item, epoch);
      void drawLicenses(item, epoch);
    }
    if (item.kind === "image") {
      const mime = imagePreviewMime(item.path);
      if (mime) {
        const pane = detail.querySelector<HTMLElement>("[data-library-image]")!;
        const image = pane.querySelector("img")!;
        const status = pane.querySelector("p")!;
        void api.readBytes(item.path).then(bytes => {
          if (!detailRequests.current(epoch) || !mounted) return;
          imageUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
          image.alt = item.name;
          image.onload = () => {
            if (!detailRequests.current(epoch) || !mounted) return;
            image.hidden = false;
            status.hidden = true;
          };
          image.onerror = () => {
            if (!detailRequests.current(epoch) || !mounted) return;
            status.textContent = "error[A07185]: 画像を表示できませんでした。ファイルが壊れていないかを確かめてください";
            image.hidden = true;
          };
          image.src = imageUrl;
        }).catch(() => { if (detailRequests.current(epoch) && mounted) status.textContent = "error[A07186]: 画像を読み込めませんでした。項目を選びなおしてください"; });
      }
    }
    if (item.copyable) void inspect(item, detailRequests.latest());
  }

  function wireCompositeRecipe(item: LibraryEntry, epoch: number) {
    const recipe = detail.querySelector<HTMLDetailsElement>("[data-library-recipe]")!;
    const content = recipe.querySelector<HTMLElement>("[data-recipe-content]")!;
    let requested = false;
    recipe.ontoggle = () => {
      if (!recipe.open || requested) return;
      requested = true;
      content.textContent = "レシピを読み込んでいます…";
      void invoke<Recipe>("library_ktav_recipe", { source: item.path }).then(saved => {
        if (mounted && detailRequests.current(epoch)) content.innerHTML = renderCompositeRecipe(saved);
      }).catch(error => {
        requested = false;
        if (mounted && detailRequests.current(epoch)) content.textContent = withCause("error[A07161]: レシピを読み込めませんでした。括弧の中の理由を確かめて、その文の次の一手に従ってください", error);
      });
    };
  }

  async function drawLicenses(item: LibraryEntry, epoch: number) {
    const section = detail.querySelector<HTMLElement>("[data-library-license]")!;
    try {
      const paths = await invoke<string[]>("library_font_licenses", { source: item.path });
      if (!detailRequests.current(epoch)) return;
      section.lastElementChild?.remove();
      if (!paths.length) {
        section.insertAdjacentHTML("beforeend", "<p>対応するファイルを確認できません。</p>");
        return;
      }
      for (const path of paths) {
        const button = doc.createElement("button");
        button.type = "button";
        button.textContent = basename(path);
        button.title = "Finder で表示";
        button.onclick = () => void act(() => api.revealPath(path));
        section.append(button);
      }
    } catch {
      if (detailRequests.current(epoch)) section.lastElementChild!.textContent = "error[A07187]: ライセンスを読み込めませんでした。項目を選びなおしてください";
    }
  }

  function targetName(path: string) {
    if (path === catalog.shared) return "共有ライブラリ";
    const project = catalog.projects.find(p => p.path === path);
    return project ? `${basename(project.workspace)} / ${basename(path)}` : path;
  }

  function drawTargets(container: HTMLElement, results: Inspection[], working: boolean) {
    container.innerHTML = `<h4>コピー先を選択</h4>${results.map(({ target, plan, error }, i) => {
      const change = plan?.changes[0];
      const enabled = plan?.changes.some(c => c.state !== "same") === true;
      const hasDeclaration = plan?.changes.some(c => c.manifest);
      const description = error ? "確認できません" : !change ? "確認中" : states[change.state];
      return `<label class="resource-library-target" title="${esc(error ?? target)}">
        <input type="checkbox" data-target="${i}" ${enabled ? "" : "disabled"} ${enabled && state.targets.includes(target) ? "checked" : ""}>
        <span>${esc(targetName(target))}<small>${esc(description)}${hasDeclaration ? "・宣言を追加" : ""}</small>
        ${error ? '<small class="resource-library-error">' + esc(error) + "</small>" : ""}</span></label>`;
    }).join("") || "<p>配置先にできるプロジェクトがありません。</p>"}
    <button type="button" data-copy-plan disabled>コピー内容を確認…</button>`;
    const submit = container.querySelector<HTMLButtonElement>("[data-copy-plan]")!;
    const ready = () => results.filter(x => x.plan && x.plan.changes.some(c => c.state !== "same") && state.targets.includes(x.target));
    submit.disabled = working || !ready().length;
    container.querySelectorAll<HTMLInputElement>("[data-target]").forEach(checkbox => { checkbox.onchange = () => {
      const target = results[Number(checkbox.dataset.target)].target;
      state.targets = state.targets.filter(value => value !== target);
      if (checkbox.checked) state.targets.push(target);
      submit.disabled = working || !ready().length;
      publish();
    }; });
    submit.onclick = () => {
      const item = shown.find(row => libraryEntryKey(row) === state.selected);
      if (item) confirmCopy(item, ready().map(x => x.plan!));
    };
  }

  async function inspect(item: LibraryEntry, epoch: number) {
    const container = detail.querySelector<HTMLElement>("[data-library-copy]");
    if (!container) return;
    const folder = { emet: "functions", font: "fonts", image: "images", golem: "plugins", aleph: "" }[item.kind];
    const targets = [...(catalog.shared ? [catalog.shared] : []), ...catalog.projects.map(p => p.path)]
      .filter(target => target + "/" + folder + "/" + item.name !== item.path);
    const results: Inspection[] = [...new Set(targets)].map(target => ({ target }));
    drawTargets(container, results, true);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(results.length, 4) }, async () => {
      while (detailRequests.current(epoch) && mounted && cursor < results.length) {
        const row = results[cursor++];
        try { row.plan = await invoke<Plan>("library_plan", { source: item.path, target: row.target }); }
        catch (error) { row.error = String(error); }
      }
    }));
    if (mounted && detailRequests.current(epoch)) drawTargets(container, results, false);
  }

  function showDialog(content: string) {
    inspectDialog?.close();
    const dialog = doc.createElement("dialog");
    dialog.className = "resource-library-dialog";
    dialog.innerHTML = content;
    root.append(dialog);
    inspectDialog = dialog;
    setBusy(true);
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (inspectDialog === dialog) { inspectDialog = null; setBusy(false); }
    });
    dialog.showModal();
    return dialog;
  }

  function confirmCopy(item: LibraryEntry, plans: Plan[]) {
    if (!plans.length) return;
    const dialog = showDialog(`<h3>コピー内容の確認</h3><p>コピー元　${esc(item.path)}</p>
      <div class="resource-library-plan">${plans.map(plan => `<section><h4>${esc(targetName(plan.target))}</h4>
        <ul>${plan.changes.map(c => `<li><code>${esc(c.path)}</code><span>${c.state === "manifest" ? "宣言を追加 " + esc(c.manifest ?? "")
          : c.state === "changed" ? "上書き" : c.state === "absent" ? "新規追加" : "変更なし"}</span></li>`).join("")}</ul>
        ${plan.license_missing ? '<p>対応するフォントのライセンスを確認できません。</p>' : ""}</section>`).join("")}</div>
      <p data-copy-results role="status"></p>
      <div class="resource-library-actions"><button type="button" data-close-dialog>キャンセル</button>
        <button type="button" data-apply-plan>適用する</button></div>`);
    const cancel = dialog.querySelector<HTMLButtonElement>("[data-close-dialog]")!;
    const apply = dialog.querySelector<HTMLButtonElement>("[data-apply-plan]")!;
    const results = dialog.querySelector<HTMLElement>("[data-copy-results]")!;
    cancel.onclick = () => dialog.close();
    apply.onclick = async () => {
      apply.disabled = cancel.disabled = true;
      const prevent = (event: Event) => event.preventDefault();
      dialog.addEventListener("cancel", prevent);
      const outcome: string[] = [];
      let changed = false;
      for (const plan of plans) {
        try {
          await invoke("library_apply", { source: item.path, target: plan.target, revision: plan.revision, overwrite: plan.overwrite });
          outcome.push(targetName(plan.target) + "：完了");
          changed = true;
        } catch (error) { outcome.push(targetName(plan.target) + "：" + String(error)); }
        results.textContent = outcome.join("\n");
      }
      cancel.textContent = "閉じる";
      cancel.disabled = false;
      dialog.removeEventListener("cancel", prevent);
      if (changed) options.onAssetsChanged?.();
      await load();
    };
  }

  function expandFont(item: LibraryEntry) {
    const sample = fontSample(item);
    if (options.onFontSpecimen) {
      options.onFontSpecimen({ origin: origin(item, catalog), path: item.relative, ...sample });
      return;
    }
    const dialog = showDialog(`<h3>${esc(item.name)}</h3><label>見本文字列<textarea rows="3"></textarea></label>
      <p data-library-font-status role="status" hidden></p>
      <div class="resource-library-sample resource-library-expanded" data-library-expanded-text></div>
      <button type="button" data-close-dialog>閉じる</button>`);
    const field = dialog.querySelector<HTMLTextAreaElement>("textarea")!;
    const preview = dialog.querySelector<HTMLElement>("[data-library-expanded-text]")!;
    const status = dialog.querySelector<HTMLElement>("[data-library-font-status]")!;
    field.value = sample.text;
    const specimen = mountSofelSpecimen(preview, status, item.path, 34);
    expandedSpecimen = specimen;
    specimen.draw(sample.text, sample.language);
    dialog.addEventListener("close", () => {
      specimen.destroy();
      if (expandedSpecimen === specimen) expandedSpecimen = null;
    }, { once: true });
    field.oninput = () => {
      const entry = detail.querySelector<HTMLTextAreaElement>("[data-library-sample]");
      if (entry) entry.value = field.value;
      updateSample(item, sample.language, field.value);
    };
    dialog.querySelector<HTMLButtonElement>("[data-close-dialog]")!.onclick = () => dialog.close();
  }

  async function refreshApprovals(draw: boolean) {
    approvals = await api.pluginApprovalList().catch(() => []);
    if (mounted && draw && state.kind === "plugin") drawRows();
  }

  async function load() {
    const epoch = inventoryRequests.begin();
    try {
      const next = await invoke<LibraryCatalog>("library_inventory");
      if (!mounted || !inventoryRequests.current(epoch)) return;
      catalog = next;
    } catch (error) {
      if (!mounted || !inventoryRequests.current(epoch)) return;
      catalog = { ...catalog, errors: [String(error)] };
    }
    if (!mounted || !inventoryRequests.current(epoch)) return;
    loading = false;
    if (!busy && state.kind === "template" && doc.activeElement?.closest("[data-template-action]")) return;
    controls();
    drawRows();
    if (note) message(note, noteLevel);
  }

  async function act(operation: () => Promise<void>, writes = false) {
    if (writes && busy) return;
    if (writes) setBusy(true);
    try { await operation(); }
    catch (error) { message(String(error), "error"); }
    finally { if (writes) setBusy(false); }
  }

  const chooseLibrary = (make: boolean) =>
    chooseSharedLibrary(() => api.chooseLibrary(make), async () => {
      options.onAssetsChanged?.();
      await load();
    });

  const runInstallPlugin = () => act(async () => {
    if (await api.installPlugin()) { options.onPluginReload?.(); options.onAssetsChanged?.(); await load(); }
  }, true);

  const runAddGolemWasm = () => {
    if (!catalog.shared) { message(libraryMissingSharedGuidance(), "error"); return Promise.resolve(); }
    return act(async () => {
      const name = await invoke<string | null>("library_add_golem_wasm");
      if (name === null) return;
      state.scope = "common";
      state.kind = "plugin";
      state.pluginKind = "golem";
      state.query = name;
      state.selected = null;
      state.targets = [];
      message(name + " を共有ライブラリに追加しました。");
      options.onAssetsChanged?.();
      await load();
      publish();
    }, true);
  };

  const onClick = (event: MouseEvent) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>("[data-entry],[data-act],[data-kind],[data-template-path],[data-font-mode]");
    if (!element) return;
    const fontMode = element.dataset.fontMode as LibraryViewState["fontMode"];
    if (fontMode) {
      if (busy) return;
      state.kind = "font";
      state.fontMode = fontMode;
      fontGroupExpanded = true;
      controls();
      drawRows();
      publish();
      return;
    }
    if (element.dataset.templatePath) {
      state.selected = element.dataset.templatePath;
      drawTemplateRows();
      root.querySelector<HTMLButtonElement>('[data-template-path][aria-pressed="true"]')?.focus();
      publish();
      return;
    }
    if (element.dataset.entry !== undefined) {
      const row = shown[Number(element.dataset.entry)];
      if (row && libraryEntryKey(row) !== state.selected) {
        state.selected = libraryEntryKey(row);
        state.targets = [];
        drawRows();
        root.querySelector<HTMLButtonElement>('[aria-pressed="true"][data-entry]')?.focus();
        publish();
      }
      return;
    }
    if (element.dataset.kind) {
      state.kind = element.dataset.kind as LibraryViewState["kind"];
      if (state.kind === "font") fontGroupExpanded = true;
      controls();
      drawRows();
      publish();
      return;
    }
    const item = shown.find(row => libraryEntryKey(row) === state.selected);
    switch (element.dataset.act) {
      case "toggle-font-group":
        fontGroupExpanded = !fontGroupExpanded;
        controls();
        break;
      case "toggle-manage":
        if (managePopover.hidden) openManagePopover();
        else closeManagePopover(false);
        break;
      case "plugin-menu":
        if (!busy) openPluginMenu();
        break;
      case "detach":
        if (!busy) { closeManagePopover(false); options.onDetach?.(); }
        break;
      case "attach":
        if (!busy) { closeManagePopover(false); options.onAttach?.(); }
        break;
      case "refresh": void load(); break;
      case "open-template-workspace": if (!busy) options.onOpenTemplateWorkspace?.(); break;
      case "open-file": if (item) options.onOpenFile?.(item.path); break;
      case "open-declaration": if (item?.declaration) options.onOpenFile?.(item.declaration.manifest); break;
      case "reveal-file": if (item) void act(() => api.revealPath(item.path)); break;
      case "reset-font": detail.querySelector("select")?.dispatchEvent(new Event("change")); break;
      case "expand-font": if (item?.kind === "font") expandFont(item); break;
      case "pick-library":
      case "make-library":
        closeManagePopover(false);
        void act(() => chooseLibrary(element.dataset.act === "make-library"), true);
        break;
      case "clear-specimen-cache":
        if (!busy && catalog.shared) void specimenCache.clear();
        break;
      case "pick-font-imports":
        if (!catalog.shared) { message(libraryMissingSharedGuidance(), "error"); break; }
        void act(async () => {
          const report = await invoke<FontImportReport | null>("library_ktav_pick_imports")
            .catch((error: unknown): FontImportReport => ({ imported: 0, errors: [String(error)] }));
          if (report) await showImportResults(report);
        }, true);
        break;
      case "install-plugin":
        void runInstallPlugin();
        break;
      case "add-golem-wasm":
        void runAddGolemWasm();
        break;
      case "reload-plugin": options.onPluginReload?.(); void load(); break;
      case "toggle-plugin":
        if (item?.kind === "aleph") void act(async () => {
          await invoke("library_set_plugin_enabled", { name: item.name, enabled: item.disabled });
          options.onPluginReload?.();
          await load();
        }, true);
        break;
    }
  };

  async function restoreTrashed(id: string) {
    try {
      await restoreLibraryAsset(id);
      options.onAssetsChanged?.();
      await load();
    } catch (error) {
      notify({ message: String(error), level: "error", sticky: true });
    }
  }

  function moveToTrash(target: TrashTarget) {
    void act(async () => {
      try {
        const result = await trashLibraryAsset(target, {
          openSheets: () => options.openSheets?.() ?? Promise.resolve([]),
          plan: args => invoke<TrashPlan>("library_trash_plan", args),
          confirm: text => confirmDialog(text, "ゴミ箱に移す"),
          trash: args => invoke<{ id: string }>("library_trash", args),
        });
        if (result.status !== "moved") return;
        notify({ message: "ゴミ箱に移しました", actions: [{ label: "戻す", run: () => void restoreTrashed(result.id) }] });
        options.onAssetsChanged?.();
        void announceLibraryAssetsChanged();
        await load();
      } catch (error) {
        notify({ message: String(error), level: "error", sticky: true });
      }
    }, true);
  }

  // ADR 0173: the right-clicked row alone is the target, whatever row was selected.
  const onContextMenu = (event: MouseEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-library-rows] [data-entry], [data-library-rows] [data-template-path]");
    if (!row || busy) return;
    const template = row.dataset.templatePath ? catalog.templates.find(t => t.path === row.dataset.templatePath) : undefined;
    const entry = row.dataset.entry !== undefined ? shown[Number(row.dataset.entry)] : undefined;
    const target = libraryTrashTarget(template ? { template } : entry ? { entry } : null, catalog.shared);
    // Other rows keep the app's ordinary text menu.
    if (target) showContextMenu(event, row, libraryTrashMenu(target, moveToTrash));
  };

  const filters = () => {
    if (isKtavSearchMode()) return scheduleKtavQuery();
    state.query = query.value;
    state.pluginKind = pluginKind.value as LibraryViewState["pluginKind"];
    drawRows();
    publish();
  };
  const onToolbarSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isKtavSearchMode()) {
      if (ktavSearchTimer !== undefined) { clearTimeout(ktavSearchTimer); ktavSearchTimer = undefined; }
      ktavQuery = query.value;
      ktavPane?.setQuery?.(ktavQuery, true);
    } else {
      filters();
    }
  };
  const onTreeKeyDown = (event: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".resource-library-tree button")]
      .filter(button => !button.hidden && !button.closest("[hidden]"));
    const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    if (index < 0 || !buttons.length) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0
      : event.key === "End" ? buttons.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
  const treeEl = q<HTMLElement>(".resource-library-tree");
  const hasFileDrag = (event: DragEvent) =>
    !event.dataTransfer || event.dataTransfer.types.length === 0 || Array.from(event.dataTransfer.types).includes("Files");
  const onDragEnter = (event: DragEvent) => {
    if (!canAcceptLibraryDrop(state.kind) || !hasFileDrag(event)) return;
    event.preventDefault();
    setDragOverlay(true);
  };
  const onDragOver = (event: DragEvent) => {
    if (!canAcceptLibraryDrop(state.kind) || !hasFileDrag(event)) return;
    event.preventDefault();
    setDragOverlay(true);
  };
  const onDragLeave = (event: DragEvent) => {
    if (event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return;
    setDragOverlay(false);
  };
  const onHtmlDrop = (event: DragEvent) => {
    if (hasFileDrag(event)) event.preventDefault();
    setDragOverlay(false);
  };
  const onWindowBlurResetDrag = () => setDragOverlay(false);
  const onTemplateSubmit = (event: SubmitEvent) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.dataset.templateAction) return;
    event.preventDefault();
    const fields = new FormData(form);
    const name = String(fields.get("name") ?? "").trim();
    if (!name) return;
    const register = form.dataset.templateAction === "register";
    const source = register ? String(fields.get("source") ?? "") : state.selected;
    const workspace = register ? "" : String(fields.get("workspace") ?? "");
    if (!source || (!register && !workspace)) return;
    void act(async () => {
      const path = await invoke<string>(register ? "library_register_template" : "library_create_from_template",
        register ? { source, name } : { source, workspace, name });
      if (register && state.kind === "template") {
        state.query = "";
        state.selected = path;
      }
      message(`${basename(path)} を${register ? "テンプレートとして登録" : "作成"}しました。`);
      options.onAssetsChanged?.();
      await load();
      publish();
    }, true);
  };
  const onDetailClick = (event: MouseEvent) => {
    if (state.kind !== "purpose") return;
    const target = event.target as HTMLElement;

    const purposeBtn = target.closest<HTMLElement>("[data-pub-purpose]");
    if (purposeBtn) {
      pubPurpose = (purposeBtn.dataset.pubPurpose as PurposeName | "all") ?? "all";
      renderPurposePanel();
      return;
    }

    const actionBtn = target.closest<HTMLElement>("[data-pub-action]");
    if (actionBtn) {
      const action = actionBtn.dataset.pubAction;
      const bundleId = actionBtn.dataset.pubId ?? state.selected;
      if (action === "open-sample" && bundleId) {
        state.selected = bundleId;
        void act(async () => {
          const res = await invoke<SampleOpenResult | null>("library_publication_pick_open_sample", { bundleId });
          if (!res || !mounted) return;
          pubSampleDir = res.dest_dir;
          options.onAssetsChanged?.();
          const chapter = res.files.find(f => f.endsWith("/chapters/01.gm") || f.endsWith("\\chapters\\01.gm"))
            ?? `${res.dest_dir}/chapters/01.gm`;
          options.onOpenFile?.(chapter);
          message(`見本を ${res.dest_dir} に開きました。`);
          await load();
        }, true);
      } else if (action === "try-trial" && bundleId) {
        state.selected = bundleId;
        pubCiPlan = null;
        pubCiError = null;
        void act(async () => {
          const result = await invoke<TrialResult>("library_publication_run_trial", { bundleId });
          if (!mounted) return;
          pubTrial = result;
          if (state.kind === "purpose") renderPurposePanel();
        }, true);
      } else if (action === "recheck" && pubTrial) {
        const previous = pubTrial;
        void act(async () => {
          const result = await invoke<TrialResult>("library_publication_recheck_trial", { previous });
          if (!mounted) return;
          pubTrial = result;
          if (state.kind === "purpose") renderPurposePanel();
        }, true);
      } else if (action === "ci-export" && bundleId) {
        state.selected = bundleId;
        void act(async () => {
          try {
            const plan = await invoke<CiExportPlan>("library_publication_preview_ci_plan", {
              bundleId,
              projectDir: pubTrial?.target_dir ?? pubSampleDir ?? null,
              selectedFiles: [],
            });
            if (!mounted) return;
            pubCiPlan = plan;
            pubCiError = null;
          } catch (error) {
            if (!mounted) return;
            pubCiPlan = null;
            pubCiError = String(error);
          }
          if (state.kind === "purpose") renderPurposePanel();
        }, true);
      }
      return;
    }

    const diagEl = target.closest<HTMLElement>("[data-pub-diag]");
    if (diagEl) {
      const file = parsePubDiagFile(diagEl.dataset.pubDiag ?? "");
      const baseDir = pubTrial?.target_dir ?? pubSampleDir;
      if (file && baseDir) {
        options.onOpenFile?.(`${baseDir}/${file}`);
      }
      return;
    }

    const card = target.closest<HTMLElement>("[data-pub-bundle]");
    if (card) {
      const bundleId = card.dataset.pubBundle;
      if (bundleId && bundleId !== state.selected) {
        state.selected = bundleId;
        pubTrial = null;
        pubCiPlan = null;
        pubCiError = null;
        renderPurposePanel();
        publish();
      }
    }
  };

  const onDetailChange = (event: Event) => {
    if (state.kind !== "purpose") return;
    const input = (event.target as HTMLElement).closest<HTMLInputElement>("input[data-pub-feature]");
    if (!input) return;
    const featureId = input.dataset.pubFeature;
    if (!featureId || !state.selected) return;
    pubCatalog = pubCatalog.map(b => (b.id === state.selected ? toggleBundleFeature(b, featureId, input.checked) : b));
    renderPurposePanel();
  };

  detail.addEventListener("click", onDetailClick);
  detail.addEventListener("change", onDetailChange);
  toolbar.addEventListener("submit", onToolbarSubmit);
  treeEl.addEventListener("keydown", onTreeKeyDown);
  root.addEventListener("dragenter", onDragEnter);
  root.addEventListener("dragover", onDragOver);
  root.addEventListener("dragleave", onDragLeave);
  root.addEventListener("drop", onHtmlDrop);
  doc.defaultView?.addEventListener("blur", onWindowBlurResetDrag);
  root.addEventListener("submit", onTemplateSubmit);
  root.addEventListener("click", onClick);
  root.addEventListener("contextmenu", onContextMenu);
  scope.onchange = () => { state = withScope(state, scope.value); filters(); };
  pluginKind.onchange = query.oninput = filters;
  ktavSourceSelect.onchange = () => {
    ktavSource = ktavSourceSelect.value as KtavSource;
    controls();
    ktavPane?.setSource?.(ktavSource);
  };
  purposeSelect.onchange = () => {
    pubPurpose = (purposeSelect.value as PurposeName | "all") ?? "all";
    if (state.kind === "purpose") renderPurposePanel();
  };
  ktavUpdateBtn.onclick = () => {
    if (!busy) ktavPane?.updateCatalog?.();
  };

  function waitFor(off: Promise<() => void>) {
    void off.then(stop => { if (mounted) cleanup.push(stop); else stop(); }).catch(() => { /* when previewing without Tauri */ });
  }

  waitFor(listen("aleph:fs", () => {
    if (watcher !== undefined) clearTimeout(watcher);
    watcher = setTimeout(() => { if (mounted) void load(); }, 220);
  }));
  waitFor(listen(LIBRARY_ASSETS_CHANGED, () => { if (mounted) void load(); }));
  waitFor(listen("plugin-approval-changed", () => void refreshApprovals(true)));
  waitFor(listen<LoadResult[]>("aleph:library-plugin-status", event => {
    pluginStatuses = event.payload;
    if (mounted && state.kind === "plugin") drawRows();
  }).then(off => {
    void emitTo("main", "aleph:library-plugin-status-request").catch(() => {});
    return off;
  }));

  async function showImportResults(report: FontImportReport, copied = 0) {
    const { imported } = report;
    if (copied || imported) options.onAssetsChanged?.();
    if (imported) {
      state.kind = "font";
      state.fontMode = "local";
      publish();
    }
    const feedback = libraryImportFeedback(report, copied);
    message(feedback.footer);
    if (feedback.toast) notify(feedback.toast);
    await load();
    if (imported) ktavPane?.refresh?.();
  }

  waitFor(getCurrentWebview().listen<{ state: "enter" | "over" | "leave" | "drop"; position?: { x: number; y: number } }>("aleph:library-native-drag", ({ payload }) => {
    if (payload.state === "enter" || payload.state === "over") {
      setDragOverlay(Boolean(payload.position && libraryContainsPoint(root, payload.position)));
    } else {
      setDragOverlay(false);
    }
  }));
  waitFor(getCurrentWebview().listen<{ paths: string[]; position: { x: number; y: number } }>("aleph:library-native-drop", ({ payload }) => {
    setDragOverlay(false);
    if (!canAcceptLibraryDrop(state.kind) || !libraryContainsPoint(root, payload.position)) return;
    void act(async () => {
      if (!catalog.shared) { message(libraryMissingSharedGuidance(), "error"); return; }
      let copied = 0;
      const fonts = payload.paths.filter(isFontImport);
      let report: FontImportReport = { imported: 0, errors: [] };
      if (fonts.length) {
        try {
          report = await invoke<FontImportReport>("library_ktav_import_batch", {paths: fonts});
        } catch (error) {
          report.errors.push(String(error));
        }
      }
      for (const path of payload.paths) {
        if (isFontImport(path)) continue;
        const kind = libSubdir(path);
        if (!kind) { report.errors.push("対象外：" + basename(path)); continue; }
        const directory = catalog.shared + "/" + kind;
        try {
          const name = await freeName({ exists: api.exists } as Parameters<typeof freeName>[0], directory, basename(path));
          await api.copyFile(path, directory + "/" + name, catalog.shared);
          copied++;
        } catch (error) { report.errors.push(basename(path) + "：" + String(error)); }
      }
      await showImportResults(report, copied);
    }, true);
  }));
  controls();
  drawRows();
  void load();
  void refreshApprovals(false);
  const firstOpen = options.promptOnFirstOpen;
  if (firstOpen) void act(async () => {
    if (await firstOpen() && mounted) await chooseLibrary(false);
  }, true);
  return {
    snapshot: () => structuredClone({...state, glyphDisplay: glyphDisplay()}),
    restore: next => {
      state = structuredClone(next);
      if (state.glyphDisplay) setGlyphDisplay(state.glyphDisplay);
      if (state.kind === "font") fontGroupExpanded = true;
      controls();
      drawRows();
    },
    destroy: () => {
      mounted = false;
      closeManagePopover(false);
      closePluginMenu(false);
      ktavPane?.destroy();
      detailRequests.begin();
      detailSpecimen?.destroy();
      expandedSpecimen?.destroy();
      if (watcher !== undefined) clearTimeout(watcher);
      if (ktavSearchTimer !== undefined) clearTimeout(ktavSearchTimer);
      for (const stop of cleanup) stop();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      if (inspectDialog?.open) inspectDialog.close();
      detail.removeEventListener("click", onDetailClick);
      detail.removeEventListener("change", onDetailChange);
      toolbar.removeEventListener("submit", onToolbarSubmit);
      treeEl.removeEventListener("keydown", onTreeKeyDown);
      root.removeEventListener("dragenter", onDragEnter);
      root.removeEventListener("dragover", onDragOver);
      root.removeEventListener("dragleave", onDragLeave);
      root.removeEventListener("drop", onHtmlDrop);
      doc.defaultView?.removeEventListener("blur", onWindowBlurResetDrag);
      root.removeEventListener("click", onClick);
      root.removeEventListener("contextmenu", onContextMenu);
      root.removeEventListener("submit", onTemplateSubmit);
      root.classList.remove("resource-library");
      root.replaceChildren();
    },
  };
}
