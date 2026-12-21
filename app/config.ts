// The app's settings, kept in config.json in the app's config directory (docs/adr/0004).
// The pure part (defaults and clamping) is tested with node --test.
import { clampTimeout, DEFAULT_LEADER, DEFAULT_TIMEOUT, leaderOf, isBinding, type Binding } from "./keymap.ts";
import { defaultProofread, readProofread, type ProofreadConfig } from "./proofread.ts";
import { readExperimentalPanini } from "./panini.ts";
import type { ProjectOrder } from "./project-order.ts";
import { readKeyBindings, readUi } from "./legacy-names.ts";
import { readContextMenus, readToolbar, type ContextMenus } from "./toolbar-menus.ts";

export type Theme = "auto" | "light" | "dark";
/** ワークスペースのパスをキーとし、平滑化表示が有効なワークスペースで true を保持する。 */
export type FlatProjects = Record<string, boolean>;
export const assistantContextLimits = [8192, 16384, 32768, 65536, 131072, 262144] as const;
type AssistantContextLimit = (typeof assistantContextLimits)[number];
export const assistantContextLimitOf = (value: unknown): AssistantContextLimit | null => assistantContextLimits.find((choice) => choice === value) ?? null;

export type Config = {
  workspaces: string[];
  projectOrder: ProjectOrder;
  /** Workspaces where the file tree flattens projects to depth 0 (docs/adr/0309). */
  flatProjects: FlatProjects;
  golemPath: string;
  shemPath: string;
  ktavPath: string;
  ktavCatalogDir: string;
  sofelPath: string;
  /** panini's path, kept by Rust alone (docs/adr/0223). */
  paniniPath: string;
  libraryDir: string;
  charsOverride: number | null;
  manuscript: { cols: number; rows: number };
  theme: Theme;
  fontSize: number;
  codeFontSize: number;
  lineHeight: number;
  showInvisibles: boolean;
  /** Emet's inferred types between the characters of the Canvas editor (docs/adr/0277). */
  emetInlayHints: boolean;
  /** The formatting toolbar above the panes of Golem sheets (docs/adr/0191). */
  formatToolbar: boolean;
  /** Whether the Canvas editor mirrors the lines around the caret and describes its marks for a screen reader (docs/adr/0197). */
  screenReader: boolean;
  showHiddenFiles: boolean;
  showGitignoredFiles: boolean;
  formatOnSave: boolean;
  autosaveSeconds: number;
  rebuildOnSave: boolean;
  dpi: number; // 0: automatic
  /** The daily automatic commit of every workspace; off stops them all. */
  autoCommit: boolean;
  lastAutoCommit: Record<string, string>;
  /** The workspaces whose automatic commit the writer switched, by path; the others are on (docs/adr/0328). */
  workspaceAutoCommit: Record<string, boolean>;
  disabledPlugins: string[];
  assistantContextLimit: AssistantContextLimit | null;
  /** Whether the assistant is enabled; downloading the default model on enable (docs/adr/0298). */
  assistantEnabled: boolean;
  /** The user's key bindings by command id, only those that differ from the defaults (docs/adr/0034). */
  keyBindings: Record<string, Binding[]>;
  leaderKey: string;
  /** How long to wait for the next stroke of a sequence, in milliseconds. */
  keySequenceTimeout: number;
  /** The toolbar's items by id; absent for the default toolbar (docs/adr/0199). */
  toolbar?: string[];
  /** The commands of each place's section of the context menus (docs/adr/0199). */
  contextMenus: ContextMenus;
  /** The writing checks (docs/adr/0030). */
  proofread: ProofreadConfig;
  /** The experiment of checking with panini (docs/adr/0223). */
  experimentalPanini: boolean;
  /** How the Markdown preview draws a paragraph's newlines (docs/adr/0035). */
  markdownBreaks: "newline" | "blank-line";
  /** The screen's state kept between launches (panels, preview, zooms), written by the main window. */
  ui: Record<string, unknown>;
};

export const defaults = (): Config => ({
  workspaces: [],
  projectOrder: {},
  flatProjects: {},
  golemPath: "",
  shemPath: "",
  ktavPath: "",
  ktavCatalogDir: "",
  sofelPath: "",
  paniniPath: "",
  libraryDir: "",
  charsOverride: null,
  manuscript: { cols: 20, rows: 20 },
  theme: "auto",
  fontSize: 16,
  codeFontSize: 13,
  lineHeight: 1.75,
  showInvisibles: false,
  emetInlayHints: true,
  formatToolbar: true,
  screenReader: false,
  showHiddenFiles: false,
  showGitignoredFiles: true,
  formatOnSave: true,
  autosaveSeconds: 10,
  rebuildOnSave: true,
  dpi: 0,
  autoCommit: true,
  lastAutoCommit: {},
  workspaceAutoCommit: {},
  disabledPlugins: [],
  assistantContextLimit: null,
  assistantEnabled: false,
  keyBindings: {},
  leaderKey: DEFAULT_LEADER,
  keySequenceTimeout: DEFAULT_TIMEOUT,
  contextMenus: {},
  proofread: defaultProofread(),
  experimentalPanini: false,
  markdownBreaks: "newline",
  ui: {},
});

const clamp = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;

const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

const projectOrderOf = (raw: unknown): ProjectOrder => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([workspace, parents]) => {
    if (!parents || typeof parents !== "object" || Array.isArray(parents)) return [];
    const validParents = Object.entries(parents).flatMap(([parent, paths]) =>
      Array.isArray(paths)
        ? [[parent, [...new Set(paths.filter((path): path is string => typeof path === "string"))]]]
        : []);
    return [[workspace, Object.fromEntries(validParents)]];
  }));
};

export const flatProjectsOf = (raw: unknown): FlatProjects => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean" && entry[1] === true),
  );
};

export const isFlatProjects = (config: { flatProjects: FlatProjects }, workspace: string | null): boolean =>
  workspace !== null && Object.hasOwn(config.flatProjects, workspace) && config.flatProjects[workspace] === true;

export const setFlatProjects = (flatProjects: FlatProjects, workspace: string, on: boolean): FlatProjects => {
  if (on) return { ...flatProjects, [workspace]: true };
  if (!Object.hasOwn(flatProjects, workspace)) return flatProjects;
  const next = { ...flatProjects };
  delete next[workspace];
  return next;
};

const workspaceAutoCommitOf = (raw: unknown): Record<string, boolean> =>
  raw && typeof raw === "object" && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"))
    : {};

/** The writer's choice for a workspace's automatic commit: on unless it was turned off (docs/adr/0328). */
export const autoCommitChoice = (config: Pick<Config, "workspaceAutoCommit">, workspace: string): boolean =>
  !Object.hasOwn(config.workspaceAutoCommit, workspace) || config.workspaceAutoCommit[workspace];

/** Whether a workspace is committed automatically: registered, with both switches on. */
export const autoCommits = (config: Pick<Config, "autoCommit" | "workspaces" | "workspaceAutoCommit">, workspace: string): boolean =>
  config.autoCommit && config.workspaces.includes(workspace) && autoCommitChoice(config, workspace);

/** The registered workspaces turned off, whose folders stay out of the others' automatic commits. */
export const autoCommitExcludes = (config: Pick<Config, "workspaces" | "workspaceAutoCommit">): string[] =>
  config.workspaces.filter((workspace) => !autoCommitChoice(config, workspace));

export const setWorkspaceAutoCommit = (choices: Record<string, boolean>, workspace: string, on: boolean): Record<string, boolean> =>
  ({ ...choices, [workspace]: on });

/** A config read from JSON, with unknown keys dropped, wrong types replaced and numbers clamped. */
export const normalize = (raw: unknown): Config => {
  const d = defaults();
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ms = (r.manuscript && typeof r.manuscript === "object" ? r.manuscript : {}) as Record<string, unknown>;
  return {
    workspaces: Array.isArray(r.workspaces) ? [...new Set(r.workspaces.filter((w): w is string => typeof w === "string" && w !== ""))] : d.workspaces,
    projectOrder: projectOrderOf(r.projectOrder),
    flatProjects: flatProjectsOf(r.flatProjects),
    golemPath: str(r.golemPath, d.golemPath),
    shemPath: str(r.shemPath, d.shemPath),
    ktavPath: str(r.ktavPath, d.ktavPath),
    ktavCatalogDir: str(r.ktavCatalogDir, d.ktavCatalogDir),
    sofelPath: str(r.sofelPath, d.sofelPath),
    paniniPath: str(r.paniniPath, d.paniniPath),
    libraryDir: str(r.libraryDir, d.libraryDir),
    charsOverride: r.charsOverride === null || r.charsOverride === undefined ? null : clamp(r.charsOverride, 5, 200, 40),
    manuscript: { cols: clamp(ms.cols, 5, 100, 20), rows: clamp(ms.rows, 5, 100, 20) },
    theme: r.theme === "light" || r.theme === "dark" || r.theme === "auto" ? r.theme : d.theme,
    fontSize: clamp(r.fontSize, 10, 32, d.fontSize),
    codeFontSize: clamp(r.codeFontSize, 9, 28, d.codeFontSize),
    lineHeight: clamp(r.lineHeight, 1, 3, d.lineHeight),
    showInvisibles: bool(r.showInvisibles, d.showInvisibles),
    emetInlayHints: bool(r.emetInlayHints, d.emetInlayHints),
    formatToolbar: bool(r.formatToolbar, d.formatToolbar),
    screenReader: bool(r.screenReader, d.screenReader),
    showHiddenFiles: bool(r.showHiddenFiles, d.showHiddenFiles),
    showGitignoredFiles: bool(r.showGitignoredFiles, d.showGitignoredFiles),
    formatOnSave: bool(r.formatOnSave, d.formatOnSave),
    autosaveSeconds: clamp(r.autosaveSeconds, 2, 600, d.autosaveSeconds),
    rebuildOnSave: bool(r.rebuildOnSave, d.rebuildOnSave),
    dpi: r.dpi === 0 ? 0 : clamp(r.dpi, 36, 1200, d.dpi),
    autoCommit: bool(r.autoCommit, d.autoCommit),
    lastAutoCommit:
      r.lastAutoCommit && typeof r.lastAutoCommit === "object"
        ? Object.fromEntries(Object.entries(r.lastAutoCommit).filter((e): e is [string, string] => typeof e[1] === "string"))
        : d.lastAutoCommit,
    workspaceAutoCommit: workspaceAutoCommitOf(r.workspaceAutoCommit),
    disabledPlugins: Array.isArray(r.disabledPlugins) ? r.disabledPlugins.filter((p): p is string => typeof p === "string") : d.disabledPlugins,
    assistantContextLimit: assistantContextLimitOf(r.assistantContextLimit),
    assistantEnabled: bool(r.assistantEnabled, d.assistantEnabled),
    // unknown ids and bindings that cannot be used are dropped once the commands are registered (keybind.ts)
    keyBindings:
      r.keyBindings && typeof r.keyBindings === "object" && !Array.isArray(r.keyBindings)
        ? Object.fromEntries(
            Object.entries(readKeyBindings(r.keyBindings as Record<string, unknown>)).flatMap(([id, v]) => (Array.isArray(v) ? [[id, v.filter(isBinding)]] : [])),
          )
        : d.keyBindings,
    leaderKey: leaderOf(r.leaderKey),
    keySequenceTimeout: clampTimeout(r.keySequenceTimeout),
    // ids of commands not registered now (a stopped plugin's) are kept (docs/adr/0199)
    ...(readToolbar(r.toolbar) ? { toolbar: readToolbar(r.toolbar) } : {}),
    contextMenus: readContextMenus(r.contextMenus),
    proofread: readProofread(r.proofread),
    experimentalPanini: readExperimentalPanini(r.experimentalPanini),
    markdownBreaks: r.markdownBreaks === "blank-line" ? "blank-line" : "newline",
    // the old names of the screen's state and of the command ids are read as the new ones (docs/adr/0082)
    ui: r.ui && typeof r.ui === "object" && !Array.isArray(r.ui) ? readUi(r.ui as Record<string, unknown>) : d.ui,
  };
};

/** Whether the dark colours apply. */
export const isDark = (theme: Theme, systemDark: boolean) => theme === "dark" || (theme === "auto" && systemDark);

/** The settings only Rust changes (docs/adr/0050): adding a workspace, the library, the programs. */
const OWNED = ["workspaces", "libraryDir", "golemPath", "shemPath", "ktavPath", "ktavCatalogDir", "sofelPath", "paniniPath"] as const;

/** Takes the paths Rust kept from the settings it wrote, leaving the rest as it is. */
export const adopt = (config: Config, written: string) => {
  const r = normalize(JSON.parse(written));
  for (const k of OWNED) (config as Record<string, unknown>)[k] = r[k];
};
