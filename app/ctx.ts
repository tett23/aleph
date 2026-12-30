// The app's context: the store, the settings and the registries through which
// each part (panels, views, status items, settings sections, commands) plugs in.
import type { SheetServer } from "./preview/sheet-preview.ts";
import type { Config } from "./config.ts";
import type { Handle, NotifyOpts } from "./notify.ts";
import type { Diag, Editor, EditorPlugin } from "./editor/types.ts";
import type { SheetCheckRegistration } from "./sheet-checks.ts";
import type { SpecimenSample } from "./font-specimens.ts";
import type { LspAnswer, LspQuery } from "./sheet-messages.ts";
import type { Doc, FontSpecimen, SidebarPanelId, RightSidebarPanelId, State, Store } from "./store.ts";
import type { PlotGate } from "./plot/availability.ts";
import type { NamedPdfTarget } from "./projectbuild.ts";

export type SaveOptions = { explicit?: boolean; pageSave?: "automatic" | "intermediate"; beforeFormat?: string };

export type Panel = { icon: string; title: string; render: (el: HTMLElement, ctx: Ctx) => void | Promise<void> };

export type StatusItem = (s: State, ctx: Ctx) => string;

export type SettingsSection = {
  id: string;
  label: string;
  group: string;
  /** The HTML of the section's items. */
  render: (ctx: Ctx) => string | Promise<string>;
  mount?: (el: HTMLElement, ctx: Ctx) => void;
  /** Clicks and changes inside the section; return true to draw it again. */
  onClick?: (el: HTMLElement, ctx: Ctx) => boolean | Promise<boolean>;
  onChange?: (el: HTMLInputElement, ctx: Ctx) => boolean | Promise<boolean>;
};

export type { Command } from "./commands.ts";
import type { Command } from "./commands.ts";
import type { PaletteItem } from "./palette.ts";

/** The views of the editor area, of the preview tab in it and of the bottom panel under it. */
export type View = {
  /** Draws the open sheets into the editor area; returns a cleanup. */
  editorArea?: (el: HTMLElement, ctx: Ctx) => (() => void) | void;
  /** Draws the preview tab's head and body; called only while the preview tab is shown in its pane (docs/adr/0087). */
  previewTab?: (head: HTMLElement, body: HTMLElement, ctx: Ctx) => void;
  pausePreviewTab?: (body: HTMLElement) => void;
  closePreviewTab?: (body: HTMLElement) => void;
  /** the project whose pages the preview tab shows, which 「表示するもの」 may have changed (docs/adr/0355) */
  previewedProject?: () => string | null;
  /** why the galley cannot be chosen now: the preview tab shows one sheet alone (docs/adr/0361) */
  galleyRefused?: () => string | null;
  /** Draws the switch of the galley again in every pane, once the preview tab was drawn. */
  drawComposeModes?: () => void;
  /** the tree was read again: 「表示するもの」 follows the projects (docs/adr/0355) */
  previewProjectsRead?: () => void;
  /** Reads and draws the diff tab's head and body; called only while the diff tab is shown in its pane (docs/adr/0088). */
  diffTab?: (head: HTMLElement, body: HTMLElement, ctx: Ctx) => void;
  pauseDiffTab?: (body: HTMLElement) => void;
  closeDiffTab?: (body: HTMLElement) => void;
  /** Mounts a font specimen tab and releases its resources when it closes. */
  fontSpecimenTab?: (body: HTMLElement, font: FontSpecimen) => () => void;
  /** The single Aleph-wide library tab, and its detached-window entry point. */
  openTemplateWorkspace?: () => void;
  libraryTab?: (body: HTMLElement) => () => void;
  openLibrary?: (scope?: string, kind?: "emet" | "font" | "plugin") => void;
  canCloseLibrary?: () => boolean;
  /** Moves the library tab to its window (docs/adr/0137); the tab menu's item (docs/adr/0175). */
  detachLibrary?: () => void;
  /** Moves the tab of `id` to a window of its own (docs/adr/0175); nothing when it was closed. */
  moveTabToWindow?: (id: number) => void;
  /** Moves the sheet tab of `id` to a sheet window (docs/adr/0196). */
  moveSheetToWindow?: (id: number) => void;
  /** Brings forward the sheet window that shows `path` and that sheet in it; false when no window shows it (docs/adr/0196). */
  showSheetWindow?: (path: string, at?: At) => boolean;
  /** A moved sheet's text read by a step that waits for an answer; the answer shifted past what its window typed meanwhile (docs/adr/0196). */
  readSheet?: (path: string) => { text: string; finish: (answer: string) => string } | null;
  /** Collects the sheet windows' texts into the store before the main window closes or Aleph quits (docs/adr/0196). */
  collectSheets?: () => Promise<void>;
  /** Closing or quitting was called off: the sheet windows take input again. */
  cancelCollect?: () => void;
  /** After saving before closing or quitting: the sheet windows go. */
  closeSheetWindows?: () => Promise<void>;
  /** A PDF or an image shown in a sheet window is drawn again after its file changed. */
  redrawSheet?: (path: string) => void;
  /** The main window's LSP client, asked on behalf of the sheet windows (docs/adr/0196 LSP). */
  sheetLsp?: {
    answer: (q: LspQuery) => Promise<LspAnswer>;
    /** The diagnostics the client has for a sheet, placed for `text`; null when they are for another text. */
    diagnostics: (path: string, text: string) => Diag[] | null;
  };
  /** The LSP client has new diagnostics for a sheet (docs/adr/0196 LSP). */
  diagnosticsChanged?: (path: string) => void;
  /** A project's font sample text, each time it changes; returns the stop (docs/adr/0196). */
  watchFontSample?: (project: string, f: (sample: SpecimenSample) => void) => () => void;
  reloadPlugins?: () => void;
  openLibraryFont?: (font: LibraryFontRequest) => void;
  updateLibraryFont?: (font: LibraryFontRequest) => void;
  /** Draws the bottom panel under the editor area (docs/adr/0055, docs/adr/0082). */
  bottomPanel?: (el: HTMLElement, ctx: Ctx) => void;
};

export type LibraryFontRequest = { origin: string; path: string; language: string; text: string };

export type OpenOpts = { newTab?: boolean; otherPane?: boolean };

/** Where to put the caret after opening (1-based line, 0-based column); with select, the UTF-16 range to select there (docs/adr/0239). */
export type At = { line: number; col?: number; columnUnits?: "codePoint"; select?: { from: number; to: number } };

export type Ctx = {
  store: Store;
  config: Config;
  saveConfig: () => Promise<void>;
  toast: (msg: string) => void;
  /** A notification of docs/adr/0064: timed or sticky, with buttons. */
  notify: (o: NotifyOpts) => Handle;
  sidebar: Partial<Record<SidebarPanelId, Panel>>;
  rightSidebar: Partial<Record<RightSidebarPanelId, Panel>>;
  status: StatusItem[];
  /** What a click on a status item with `data-status="<key>"` does. */
  statusActions: Record<string, (ctx: Ctx) => void>;
  /** Run after a repository change. */
  gitChanged: (() => void)[];
  /** The preview also reads watched inputs that have no open editor. */
  previewInputsChanged?: (paths: string[], rescan: string[]) => void;
  /** Golem's language server, asked for the pages of the open sheet (docs/adr/0361). */
  sheetServer?: SheetServer;
  /** Tells the language server of a project that files of it changed on disk, by Aleph or outside it. */
  lspFilesChanged?: (project: string, files: { path: string; change: "created" | "changed" | "deleted" }[]) => void;
  /** A build of "pdf" or "pdf:<name>" succeeded: the page preview shows that PDF (docs/adr/0348). */
  pdfBuilt?: (project: string, target: "pdf" | NamedPdfTarget, outputs: string[]) => void;
  settings: SettingsSection[];
  commands: Command[];
  /** The sheets for the ⌘P box (docs/adr/0022); null until that finder is mounted. */
  findSheets: ((q: string) => PaletteItem[]) | null;
  view: View;
  /** Opens sheets: one, or several chapters together; a path may be taken by an opener (the plot). */
  /** With `newTab`, in a new tab after the selected one (docs/adr/0024); otherwise in place of the selected tab. */
  open: (paths: string[], at?: At, opts?: OpenOpts) => Promise<void>;
  /** Openers that take a path instead of the editor; return true when taken. */
  openers: ((path: string, ctx: Ctx, opts?: OpenOpts) => boolean | Promise<boolean>)[];
  /** Where to put the caret once the editor is ready. */
  pendingAt: At | null;
  /** Marks added to a file row of the tree (unsaved changes, goals). */
  decor: ((path: string, ctx: Ctx) => string)[];
  /** The first heading of each gm and md sheet, by path. */
  titles: Map<string, string>;
  /** Whether this is a debug build, marked on the screen (docs/adr/0052). */
  debug: boolean;
  /** The Golem projects of every workspace, refreshed with the tree. */
  projects: string[];
  /** Run after `golem new` made a project (to copy fonts from the library). */
  onNewProject: ((project: string, ctx: Ctx) => void | Promise<void>)[];
  /** Flushes writes that would otherwise target an old path after a rename. */
  beforeRename: ((from: string, to: string, ctx: Ctx) => void | Promise<void>)[];
  /** Whether the just-completed rename's references were handled by Golem LSP. */
  renameReferencesHandled?: boolean;
  moveMetadataHandled?: boolean;
  resetLspAfterMove?: (projects: string[]) => void;
  /** The Golem reload (docs/adr/0112): every project connection stopped, and the open LSP documents synced at once. */
  stopAllLsp?: () => void;
  syncLsp?: () => void;
  /** After the setting 「Emet の型のヒントを表示」 changed: the hints asked for again, or taken away (docs/adr/0277). */
  refreshInlayHints?: () => void;
  /** ⌘S of a project's gm or emet sheet: formatted first when the setting says so, then saved (docs/adr/0230). */
  formatAndSave?: (doc: Doc) => Promise<void>;
  /** After sheets were rebound to moves made outside (docs/adr/0108): each project's connection hears the moves once, or starts again. */
  renamedOutside?: (moves: { from: string; to: string }[], before: string[], after: string[]) => Promise<void>;
  moveLocked?: (path: string) => boolean;
  /** Run after a file is renamed in Aleph. */
  onRename: ((from: string, to: string, ctx: Ctx) => void | Promise<void>)[];
  /** The editors of the open sheets, by path. */
  editors: Map<string, Editor>;
  /** What each text editor gets for a sheet (the LSP adds its own). */
  editorPlugins: ((doc: Doc, ctx: Ctx) => EditorPlugin | null)[];
  /** The checks of a sheet that the regular editor and the Canvas editor both run (docs/adr/0227). */
  sheetChecks: SheetCheckRegistration[];
  /** The Canvas editor's ⌘-press of the left button, asked in order before the selection; the first that returns true takes it (docs/adr/0231). */
  canvasMetaPointer: ((at: { path: string; kind: string; text: string; pos: number }) => boolean)[];
  /** The Canvas editor's caret moves, with the selection in UTF-16 offsets (docs/adr/0238). */
  canvasCaret?: ((at: { path: string; from: number; to: number }) => void)[];
  /** Views that replace the editor for a kind (pdf, images, tables), drawing one sheet. */
  kindViews: Record<string, (el: HTMLElement, doc: Doc, ctx: Ctx) => Editor>;
  /** Saves the open sheets (those given, or all with changes). */
  save: (paths?: string[], opts?: SaveOptions) => Promise<Set<string>>;
  /** HEAD's text of a file, for the change marks; null when not in HEAD. */
  baseText: (doc: Doc) => Promise<string | null | false>;
  /** Whether the plot can be opened, shared by the ribbon, the palette and the keys (docs/adr/0098). */
  plotGate?: PlotGate;
  /** Draws the panels and the status bar again (after a change outside the store). */
  refresh: (what?: ("sidebar" | "rightSidebar" | "status" | "previewTab" | "editorArea" | "bottomPanel")[]) => void;
};
