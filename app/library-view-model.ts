import { defaultSample, type SpecimenSample } from "./font-specimens.ts";
import type { GlyphDisplay } from "./font-glyph-model.ts";
import type { NotifyOpts } from "./notify.ts";

export type LibraryEntry = {
  kind: "emet" | "font" | "golem" | "aleph" | "image";
  name: string;
  path: string;
  relative: string;
  workspace: string | null;
  project: string | null;
  shared: boolean;
  declaration: { manifest: string; name: string; reference: string; local: boolean; placed: boolean } | null;
  copyable: boolean;
  disabled: boolean;
};

export type LibraryCatalog = {
  items: LibraryEntry[];
  templates: { name: string; path: string }[];
  errors: string[];
  projects: { path: string; workspace: string; language: string | null }[];
  workspaces: string[];
  shared: string | null;
};

export type LibraryViewState = {
  scope: string;
  query: string;
  kind: "emet" | "font" | "plugin" | "template" | "image" | "purpose";
  fontMode?: "assets" | "catalog" | "local" | "compose";
  pluginKind: "all" | "golem" | "aleph";
  selected: string | null;
  targets: string[];
  samples: Record<string, SpecimenSample>;
  /** What the glyph view shows, handed on when the library moves to another window (ADR 0364). */
  glyphDisplay?: GlyphDisplay;
};

export const initialLibraryViewState = (scope = "all"): LibraryViewState => ({
  scope, query: "", kind: "emet", pluginKind: "all", selected: null, targets: [], samples: {},
});

/**
 * The state after the scope select changed: only the scope. The library's state holds nothing of
 * the main window, so the workspace being edited and the open sheets stay (docs/adr/0136 I2).
 */
export const withScope = (state: LibraryViewState, scope: string): LibraryViewState => ({ ...state, scope });

/**
 * Requests of which only the latest may use its result: a list or a comparison that arrives
 * after a newer request began is dropped (docs/adr/0136 I5).
 */
export const latestOnly = () => {
  let latest = 0;
  return {
    /** Begins a request and gives its token. */
    begin: () => ++latest,
    /** The token of the latest request. */
    latest: () => latest,
    /** Whether the request of `token` is still the latest. */
    current: (token: number) => token === latest,
  };
};

/**
 * The state after the specimen text of the scope `origin` was typed: the text as it is, with its
 * line breaks and blanks, for that scope only (docs/adr/0136 I7).
 */
export const withSample = (state: LibraryViewState, origin: string, sample: SpecimenSample): LibraryViewState =>
  ({ ...state, samples: { ...state.samples, [origin]: { ...sample } } });

/** The specimen text of the scope `origin`: what was typed there, or the language's default. */
export const sampleFor = (state: LibraryViewState, origin: string, language: SpecimenSample["language"]): SpecimenSample =>
  state.samples[origin] ?? { language, text: defaultSample(language) };

export const libraryEntryKey =(entry: LibraryEntry) => JSON.stringify([entry.kind, entry.path, entry.declaration?.name ?? ""]);

export const matchesLibraryEntry = (entry: LibraryEntry, state: LibraryViewState): boolean => {
  if (state.kind === "plugin") {
    if (entry.kind !== "aleph" && entry.kind !== "golem") return false;
    if (state.pluginKind !== "all" && entry.kind !== state.pluginKind) return false;
  } else if (state.kind !== entry.kind) return false;
  const scope = state.kind === "font" ? "common" : state.scope;
  if (scope === "common" && !entry.shared && entry.kind !== "aleph") return false;
  if (scope.startsWith("workspace:") && "workspace:" + entry.workspace !== scope) return false;
  if (scope.startsWith("project:") && "project:" + entry.project !== scope) return false;
  const query = state.query.trim().toLocaleLowerCase();
  return !query || [entry.name, entry.relative, entry.workspace, entry.project].some(value => value?.toLocaleLowerCase().includes(query));
};

/** Texts as lines that follow a heading: each after a line break. */
const lines = (texts: readonly string[]) => texts.map((text) => `\n${text}`).join("");

export function libraryImportFeedback(
  { imported, errors }: { imported: number; errors: readonly string[] },
  copied = 0,
): { footer: string; toast: NotifyOpts | null } {
  const footer = [
    copied ? `${copied} 件を共有アセットに追加しました。` : "",
    imported ? `${imported} 件のフォントを取り込みました。` : "",
    ...errors,
  ].filter(Boolean).join("\n");
  const level = imported || copied ? "warning" : "error";
  const toast: NotifyOpts | null = errors.length ? {
    message: `${level}[A07151]: 取り込めなかったファイルがあります。各行の理由を確かめてから、そのファイルをもう一度取り込んでください${lines(errors)}`,
    level,
    sticky: true,
  } : null;
  return { footer, toast };
}

export type LibraryToolbarPrimaryAction =
  | "none"
  | "ktav-update"
  | "pick-font-imports"
  | "plugin-menu"
  | "open-template-workspace";

export type LibraryToolbarConfig = {
  search: { visible: boolean; placeholder: string; ariaLabel: string };
  scope: boolean;
  pluginKind: boolean;
  ktavSource: boolean;
  purpose: boolean;
  refresh: boolean;
  primaryAction: LibraryToolbarPrimaryAction;
};

export function libraryToolbarConfig(
  state: Pick<LibraryViewState, "kind" | "fontMode">,
  options: { hasShared: boolean; hasTemplateWorkspace: boolean; ktavSource?: "all" | "catalog" | "local" | "import" | "system" },
): LibraryToolbarConfig {
  if (state.kind === "font") {
    const mode = state.fontMode ?? "assets";
    if (mode === "compose") {
      return {
        search: { visible: false, placeholder: "", ariaLabel: "" },
        scope: false,
        pluginKind: false,
        ktavSource: false,
        purpose: false,
        refresh: false,
        primaryAction: "none",
      };
    }
    if (mode === "catalog") {
      const source = options.ktavSource ?? "catalog";
      return {
        search: { visible: true, placeholder: "ファミリー名・スタイルで検索", ariaLabel: "フォントを検索" },
        scope: false,
        pluginKind: false,
        ktavSource: true,
        purpose: false,
        refresh: false,
        primaryAction: options.hasShared && (source === "catalog" || source === "all") ? "ktav-update" : "none",
      };
    }
    if (mode === "local") {
      return {
        search: { visible: true, placeholder: "ファミリー名・スタイルで検索", ariaLabel: "取り込み済みフォントを検索" },
        scope: false,
        pluginKind: false,
        ktavSource: false,
        purpose: false,
        refresh: false,
        primaryAction: options.hasShared ? "pick-font-imports" : "none",
      };
    }
    return {
      search: { visible: true, placeholder: "名前・パスで検索", ariaLabel: "共有フォントを検索" },
      scope: false,
      pluginKind: false,
      ktavSource: false,
      purpose: false,
      refresh: true,
      primaryAction: "none",
    };
  }
  if (state.kind === "plugin") {
    return {
      search: { visible: true, placeholder: "名前・パス・プロジェクトで検索", ariaLabel: "プラグインを検索" },
      scope: true,
      pluginKind: true,
      ktavSource: false,
      purpose: false,
      refresh: true,
      primaryAction: "plugin-menu",
    };
  }
  if (state.kind === "template") {
    return {
      search: { visible: true, placeholder: "テンプレート名・パスで検索", ariaLabel: "テンプレートを検索" },
      scope: false,
      pluginKind: false,
      ktavSource: false,
      purpose: false,
      refresh: true,
      primaryAction: options.hasShared && options.hasTemplateWorkspace ? "open-template-workspace" : "none",
    };
  }
  if (state.kind === "purpose") {
    return {
      search: { visible: true, placeholder: "見本の本を検索", ariaLabel: "見本の本を検索" },
      scope: false,
      pluginKind: false,
      ktavSource: false,
      purpose: true,
      refresh: false,
      primaryAction: "none",
    };
  }
  return {
    search: {
      visible: true,
      placeholder: "名前・パス・プロジェクトで検索",
      ariaLabel: state.kind === "emet" ? "Emet を検索" : "画像を検索",
    },
    scope: true,
    pluginKind: false,
    ktavSource: false,
    purpose: false,
    refresh: true,
    primaryAction: "none",
  };
}

export const requiresSharedLibrary = (state: Pick<LibraryViewState, "kind" | "fontMode">): boolean =>
  state.kind === "font" || state.kind === "template";

export const canAcceptLibraryDrop = (kind: LibraryViewState["kind"]): boolean =>
  kind !== "template" && kind !== "purpose";

export const libraryDropOverlayInfo = (kind: LibraryViewState["kind"]): { destination: string; extensions: string } =>
  kind === "font"
    ? {
        destination: "取り込み",
        extensions: ".ttf / .otf / .ttc / .otc / .zip / LICENSE",
      }
    : {
        destination: "共有ライブラリ",
        extensions: ".emet / .wasm / .ttf / .otf / .ttc / .png / .jpg / .svg / .pdf",
      };

/** The same guidance in place of the fonts, which are not asked for before there is a library: a state, not a failure. */
export const LIBRARY_NOT_SET =
  "共有ライブラリが設定されていません。左下の「管理」から「フォルダを選ぶ…」または「フォルダを作る…」で共有ライブラリを設定してください。"; // ADR 0189: not an error text

export const libraryMissingSharedGuidance = (): string =>
  "error[A07184]: 共有ライブラリが設定されていません。左下の「管理」から「フォルダを選ぶ…」または「フォルダを作る…」で共有ライブラリを設定してから、もう一度操作してください。";
