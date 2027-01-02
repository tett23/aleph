// Thin wrappers over the Rust commands (docs/adr/0003).
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { ApprovedFont, PlannedFont } from "./preview/sheet-preview.ts";
import type { Outcome } from "./dropin.ts";
import type { AssistantModelsSnapshot } from "./assistant/models.ts";
import type { Block, Inline } from "./md.ts";
import type { ColumnFirst, LayoutIndex, Run } from "./preview/layout-map.ts";
import type { Diag } from "./ed/diag.ts";
import type { DepsFound, DepsTree } from "./panini-deps.ts";
import type { PlotNumber, PlotTimeline, TargetRow, TimelineRow } from "./plot/data.ts";
import type { PluginApprovalDecision, PluginApprovalPrompt } from "./plugins/approval-dialog.ts";
import type { KtavCatalogStatus } from "./library-ktav.ts";
import type { ExportRow } from "./exportstates.ts";

export type EpubContents = { label: string; index: number | null; children: EpubContents[] };
export type EpubSnapshot = {
  session: string;
  sha256: string;
  chapterIndex: number;
  chapterCount: number;
  canBack: boolean;
  vertical: boolean;
  fontSize: number;
  chapterHtml: string;
  elementId: string | null;
  contents: EpubContents[];
  diagnostics: string[];
};
export type EpubAction =
  | { kind: "follow"; href: string }
  | { kind: "contents"; index: number }
  | { kind: "step"; direction: -1 | 1 }
  | { kind: "back" }
  | { kind: "settings"; vertical: boolean; fontSize: number };

export type Entry = { path: string; name: string; dir: boolean; children: Entry[] };
/** An app the writer set to open a plugin's files of one extension (docs/adr/0119). */
export type PluginOpenApp = { plugin: string; extension: string; app: string };
export type TreeMoveInventory = { entries: Entry[]; projects: string[] };
export type TreeMoveDiskPlan = {
  workspace: string; from: string; to: string;
  /** A rename in the same folder (docs/adr/0071) rather than a move into another folder. */
  rename?: boolean;
  documents: { path: string; text: string }[];
  directories: { path: string; entries: { path: string; kind: "file" | "directory" | "symlink" }[] }[];
  writes: { path: string; before: string | null; after: string | null }[];
};
/** The reference edits of a move made outside Aleph (docs/adr/0108): writes only. */
export type TreeMoveWritePlan = { workspace: string; documents: { path: string; text: string }[]; writes: { path: string; before: string | null; after: string | null }[] };
export type TreeMoveOutcome = { moved: boolean; error: string | null; remainingWrites: string[] };
export type Out = { code: number; stdout: string; stderr: string };
/** A stretch of a three-way merge by lines (docs/adr/0063): lines both sides agree on, or a conflict. */
export type MergeChunk = { t: "ok"; lines: string[] } | { t: "conflict"; base: string[]; ours: string[]; theirs: string[] };
/** How a conflict is settled: the disk's lines, the editor's, or both (the editor's first). */
export type MergeChoice = "ours" | "theirs" | "both";
/** `text`: every conflict taken as ours, the merged text when there is no conflict. */
export type Merge = { chunks: MergeChunk[]; conflicts: number; text: string };
export type ImportFormat = "gfm" | "zenn" | "latex" | "tikz";
export type ImportDiagnostic = {
  /** The file that the source reads, when the line is not of the source itself (docs/adr/0369). */
  file?: string | null;
  line: number;
  column: number;
  severity: string;
  code: string;
  message: string;
  snippet: string | null;
  isPreamble: boolean;
  isUnsupported: boolean;
  outputLine: number | null;
};
/** Where a Markdown goes (docs/adr/0368), before anything is converted. */
/** `example` is the head at chapter 1, number 1; `shares` is the head whose numbers it continues (docs/adr/0369). */
export type AddedStyle = { environment: string; style: string; example: string; numbered: boolean; shares: string | null };
/** What style.toml lacks for the theorems of a LaTeX source, as Golem answers it (docs/adr/0369). */
export type StyleAddition =
  | { status: "none" }
  | { status: "append"; toml: string; added: AddedStyle[] }
  | { status: "blocked"; reason: string; toml: string; added: AddedStyle[] };
/** The unsaved texts by their paths, and the text last saved of style.toml's sheet; null when it is not open. */
export type ImportSheets = { drafts: Record<string, string>; styleSaved: string | null };
const NO_SHEETS: ImportSheets = { drafts: {}, styleSaved: null };
/** The number that stops a run of golem for an import, and whether it goes without its limits (docs/adr/0374). */
export type ImportRun = { stop: number; noLimits: boolean };
/** `cancelled`: stopped before golem ended. `limited`: G10110, over the limits. `broken`: G10111, Golem's own check failed. */
export type Conversion<T> = { kind: "done"; value: T } | { kind: "cancelled" | "limited" | "broken" };
export type ImportRoute =
  | { kind: "fresh" }
  | { kind: "again"; destination: string; dialect: "gfm" | "zenn"; other: string | null }
  | { kind: "noBase"; destination: string; reason: string | null }
  | { kind: "missing"; manuscript: string }
  | { kind: "choose"; manuscripts: string[] }
  | { kind: "renamed"; manuscripts: string[]; sources: string[] };
/** A place that the author and the editor changed differently (docs/adr/0368). */
export type ReimportPlace = { base: string[]; author: string[]; current: string[]; combined: string[] | null; before: string[] };
export type ReimportPick = "combined" | "author" | "current" | "both";
export type ReimportMark = { kind: "index" | "label" | "caption" | "codeCaption"; source: string; on: string; refs: number };
export type ReimportReport = {
  checks: { line: number; text: string; doubt: "twice" | "leftOver" }[];
  lost: ReimportMark[];
  moved: { mark: ReimportMark; to: string | null; line: number | null }[];
  quotes: string[];
  taken: { line: number; before: string[]; after: string[] }[];
};
/** The manuscript as the picks settle it; `open`: how many places have no pick. */
export type Settled = { text: string; open: number; report: ReimportReport };
export type ReimportPreview = {
  source: string;
  destination: string;
  project: string | null;
  format: ImportFormat;
  revision: string;
  unchanged: boolean;
  base: string;
  current: string;
  author: string;
  places: ReimportPlace[];
  settled: Settled;
  diagnostics: ImportDiagnostic[];
  orphans: string[];
};
export type Reimport = ({ kind: "ready" } & ReimportPreview) | { kind: "noBase"; reason: string };
export type ReimportOutcome = {
  destination: string;
  project: string | null;
  chapterRegistered: boolean;
  settled: Settled;
  workspace: string;
  /** The writes that put the manuscript and its record back. */
  undo: { path: string; before: string | null; after: string | null }[];
};
/** How paragraphs of a file are separated (Golem's paragraph-separator). */
export type Separator = "blank-line" | "line";
/**
 * A manifest's chapter files in order, the separators their items in `chapters` name, and the
 * separator of every other file (`[source]`, else blank-line) (docs/adr/0004, docs/adr/0116).
 */
export type ManifestSettings = { chapters: string[]; separators: { file: string; separator: Separator }[]; fallback: Separator; pdfOutputs?: string[];
  /** Why some or all of the chapters could not be read. */
  chaptersProblem?: string | null };
/** A chapter taken out of `chapters` for the trash: its place (`[k]`, or `[k, j]` in a nested array) and its text (docs/adr/0033). */
export type RemovedChapter = { index: number[]; text: string };

export type Hit = { path: string; line: number; column: number; text: string; start: number; end: number };
export type Found = { hits: Hit[]; truncated: boolean };
export type Spot = { line: number; column: number; matched: string };
export type SearchArgs = { roots: string[]; pattern: string; regex: boolean; case_sensitive: boolean; kinds: string[]; limit: number };

/** An output preview's build (docs/adr/0330): `files` are from `dir`, and empty when `code` is not 0. */
export type OutputPreviewBuild = Out & { dir: string; files: string[] };
/** What a preview of the pages or of the text builds (docs/adr/0377). */
export type PagePreviewOutput =
  | { kind: "html" }
  | { kind: "galley" }
  | { kind: "pdf"; sourceMap: boolean }
  | { kind: "named-pdf"; name: string; sourceMap: boolean };
export type OutputFontChoice = { path: string; face: number; sha256: string; id: string };
export type OutputFontCandidate = {
  id: string; family: string; style: string; source: string | null; version: string | null;
  license_kind: string | null; licenses: { path: string; sha256: string }[];
};
export type OutputFontPermission = {
  id: string; path: string; face: number; sha256: string; purpose: string; basis: string;
  documents: { path: string; sha256: string }[];
};
/** Whether a font can be used in the output, as the build will judge it (docs/adr/0365). */
export type OutputFontState = "terms-changed" | "eligible" | "denied" | "ktav-too-old" | "edition-missing" | "usable";
/** What ktav asks the writer to read before a permission; the digest is ktav's own. */
export type FontTermsItem =
  | { source: "embedded"; name_id: number; language_id: number; text: string }
  | { source: "document"; path: string; sha256: string; applied: boolean; text: string | null }
  | { source: "standard"; kind: string; sha256: string; text: string };
export type FontTerms = { digest: string; items: FontTermsItem[] };
export type OutputFontUse = {
  purpose: string; family: string | null; version: string | null;
  state: OutputFontState; why: string; next: string; detail: string;
  terms: FontTerms | null; nearby_documents: string[];
  permissions: OutputFontPermission[]; documents: string[];
};
export type OutputFontReview = Omit<OutputFontChoice, "id"> & {
  documents: string[]; candidates: OutputFontCandidate[]; selected: string | null; uses: OutputFontUse[];
  texts: { path: string; sha256: string; bytes: number[] }[];
};
export type OutputFontPermissionInput = Omit<OutputFontChoice, "id"> & {
  purpose: string; basis: string; documents: string[]; reviewed_terms: string | null;
};
/** How far a save of several permissions went: the first `saved` of them are kept. */
export type OutputFontAdded =
  | { kind: "saved" }
  | { kind: "stopped"; saved: number; reason: { kind: "terms-changed" } | { kind: "refused"; text: string } };

export type ToolInfo = { path: string; version: string; bundled: string };

/** Progress of a local model download emitted as `aleph:model-download-progress` (docs/adr/0298, docs/adr/0312). */
export type ModelDownloadState = "downloading" | "verifying" | "completed" | "cancelled" | "failed";

export type ModelDownloadProgress = {
  id: string;
  state: ModelDownloadState;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  shardIndex?: number | null;
  shardCount?: number | null;
  error?: string | null;
};

/** A message of the local connector's chat (app/assistant/prompt.ts). */
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
/** The local model's answer: its JSON as written, the model's name, and the time it took. */
export type LocalAnswer = { content: string; model: string; ms: number };
export type LocalContextStatus = { active: number | null; limit: number | null; reason: string | null };
/** The assistant's connectors (docs/adr/0081, docs/adr/0310, docs/adr/0311). */
export type ConnectorId = "local" | "claude" | "codex" | "gemini" | "grok";
/** Whether a connector is found and approved; the local connector always is. */
export type ConnectorInfo = { id: ConnectorId; name: string; found: boolean; approved: boolean };
/** Why Claude Code or Codex failed and the local connector answered instead (I8). */
export type FallbackReason = { from: ConnectorId; kind: "start" | "exit" | "schema" | "timeout"; message: string };
/** An answer's JSON, the connector that gave it, the local model's name, the time it took, and why it fell back. */
export type Answered = { answer: string; connector: ConnectorId; model: string | null; ms: number; fallbackReason: FallbackReason | null; references?: string[]; referenceNotes?: string[]; manualFull?: boolean | null; manualNote?: string | null };
export type AssistantSnapshot = { path: string; text: string };
export type AssistantReference = { target: string; snapshots: AssistantSnapshot[] };
export type PptxSlide = {
  index: number;
  path: string;
  texts: string[];
  imageCount: number;
  shapeCount: number;
  tableCount: number;
  approximate: boolean;
  reasons: string[];
};
export type PptxDocument = {
  sha256: string;
  widthEmu: number;
  heightEmu: number;
  slides: PptxSlide[];
  hasMacros: boolean;
};
export type PdfInspection = {
  sha256: string;
  pdfVersion: string | null;
  declaredStandards: string[];
  hasOutputIntent: boolean;
  hasStructTree: boolean;
  isMarked: boolean;
  bookmarks: string[];
  structureError: string | null;
};
export type ArtifactDigest = {
  sha256: string;
  resources: { path: string; sha256: string }[];
};
export type Tool = "golem" | "shem";
export type ConfigurableTool = Tool | "ktav" | "sofel";

export const api = {
  exportChapters: (parts: { path: string; live: string | null }[]) => invoke<boolean>("export_chapters", { parts }),
  configLoad: () => invoke<string>("config_load"),
  configSave: (json: string) => invoke<void>("config_save", { json }),
  listTree: (root: string, options?: { showHidden: boolean; showIgnored: boolean }) => invoke<Entry[]>("list_tree", { root, showHidden: options?.showHidden ?? false, showIgnored: options?.showIgnored ?? true }),
  readText: (path: string) => invoke<string>("read_text", { path }),
  /** The heading a row of the tree shows, read from the head of a gm or md sheet (docs/adr/0186). */
  treeTitle: (path: string) => invoke<string | null>("tree_title", { path }),
  /** `output`: the text is Golem's Markdown output, which also has HTML tags and notes (docs/adr/0347). */
  parseMarkdown: (text: string, output = false) => invoke<Block[]>("parse_markdown", { text, output }),
  plotTargets: (rows: TargetRow[]) => invoke<Record<string, PlotNumber>>("plot_targets", { rows }),
  plotTimeline: (rows: TimelineRow[], calendar: string[], visible: number[], subplots: string[]) =>
    invoke<PlotTimeline>("plot_timeline", { rows, calendar, visible, subplots }),
  parseMarkdownTable: (rows: string[], output = false) => invoke<{ head: Inline[][]; body: Inline[][][]; aligns: ("left" | "center" | "right" | null)[] }>("parse_markdown_table", { rows, output }),
  countMarkdown: (text: string) => invoke<string[]>("count_markdown", { text }),
  /** The three-way merge by lines, by Rust (docs/adr/0063, docs/adr/0116): base last read or written, ours the editor's, theirs the disk's. */
  mergeThreeWay: (base: string, ours: string, theirs: string) => invoke<Merge>("merge_three_way", { base, ours, theirs }),
  /** The text with each conflict settled by its choice (ours when none is given). */
  resolveMerge: (chunks: MergeChunk[], choices: MergeChoice[]) => invoke<string>("resolve_merge", { chunks, choices }),
  /** The chapters of a manifest's text and the paragraph separators it gives, by Rust (docs/adr/0116). */
  manifestSettings: (manifest: string) => invoke<ManifestSettings>("manifest_settings", { manifest }),
  /** The manifest with the chapters `rels` taken out (nested arrays too), and what was taken (docs/adr/0033). */
  removeManifestChapters: (manifest: string, rels: string[]) => invoke<{ src: string; removed: RemovedChapter[] }>("remove_manifest_chapters", { manifest, rels }),
  /** The manifest with removed chapters put back at their places; `moved`: every quoted path starting with `from` starts with `to`. */
  restoreManifestChapters: (manifest: string, removed: RemovedChapter[], moved?: { from: string; to: string }) =>
    invoke<string>("restore_manifest_chapters", { manifest, removed, moved: moved ?? null }),
  previewManuscriptConversion: (source: string, project: string | null, format: ImportFormat, text: string | null, destination: string | undefined, sheets: ImportSheets | undefined, run: ImportRun) =>
    invoke<Conversion<{
      source: string;
      destination: string;
      project: string | null;
      format: ImportFormat;
      overwrite: boolean;
      revision: string;
      sourceText: string;
      existingGm: string | null;
      gm: string;
      diagnostics: ImportDiagnostic[];
      rawStderr: string;
      orphans?: string[];
      style?: StyleAddition;
    }>>("preview_manuscript_conversion", { source, project, format, text, destination: destination ?? null, ...(sheets ?? NO_SHEETS), ...run }),
  /** `done` or `cancelled` alone. */
  saveManuscriptConversion: (
    source: string,
    project: string | null,
    format: ImportFormat,
    revision: string,
    overwrite: boolean,
    registerChapter: boolean,
    text: string | null,
    destination: string | undefined,
    sheets: ImportSheets | undefined,
    appendStyle: boolean,
    run: ImportRun,
  ) =>
    invoke<Conversion<{ destination: string; project: string | null; chapterRegistered: boolean; styleAppended?: boolean }>>(
      "save_manuscript_conversion",
      { source, project, format, revision, overwrite, registerChapter, text, destination: destination ?? null, ...(sheets ?? NO_SHEETS), appendStyle, ...run },
    ),
  /** The manuscript a Markdown goes to and what can be done there; `destination`: the one the writer chose (docs/adr/0368). */
  locateImport: (source: string, project: string | null, destination?: string) =>
    invoke<ImportRoute>("locate_import", { source, project, destination: destination ?? null }),
  previewReimport: (source: string, project: string | null, destination: string, format: ImportFormat, text: string | null) =>
    invoke<Reimport>("preview_reimport", { source, project, destination, format, text }),
  settleReimport: (base: string, current: string, author: string, picks: (ReimportPick | null)[]) =>
    invoke<Settled>("settle_reimport", { base, current, author, picks }),
  saveReimport: (source: string, project: string | null, destination: string, format: ImportFormat, revision: string, picks: (ReimportPick | null)[], registerChapter: boolean, text: string | null) =>
    invoke<ReimportOutcome>("save_reimport", { source, project, destination, format, revision, picks, registerChapter, text }),
  /** Records the Markdown as the one the manuscript already has; the manuscript stays as it is. */
  recordImport: (source: string, project: string | null, destination: string, format: ImportFormat, text: string | null) =>
    invoke<void>("record_import", { source, project, destination, format, text }),
  /** The writes that keep the import records with their files in a move or a rename. */
  planImportRecordMoves: (workspace: string, from: string, to: string, projects: string[]) =>
    invoke<TreeMoveDiskPlan["writes"]>("plan_import_record_moves", { workspace, from, to, projects }),
  updateManifestChapter: (project: string, chapter: string, mode: "add" | "toggle") => invoke<{ text: string; registered: boolean }>("update_manifest_chapter", { project, chapter, mode }),
  planEmetWasm: (source: string, project: string | null, destination?: string | null) =>
    invoke<{ input: string; project: string | null; destination: string | null; overwrite: boolean; revision: string; needsDestination: boolean }>(
      "plan_emet_wasm",
      { source, project, destination: destination ?? null },
    ),
  pickEmetWasmDestination: (source: string) => invoke<string | null>("pick_emet_wasm_destination", { source }),
  runEmetWasm: (source: string, project: string | null, destination: string | null, revision: string, overwrite: boolean) =>
    invoke<
      | { status: "succeeded"; input: string; destination: string; sha256: string }
      | { status: "failed"; input: string; diagnostics: { file: string | null; line: number | null; col: number | null; severity: string; message: string; code: string }[]; rawOutput: string }
    >("run_emet_wasm", { source, project, destination, revision, overwrite }),
  /** The English words spelled wrong, by macOS (docs/adr/0030). */
  spellCheck: (words: string[]) => invoke<string[]>("spell_check", { words }),
  libraryNeedsSharedFolder: () => invoke<boolean>("library_needs_shared_folder"),
  prepareTemplateWorkspace: () => invoke<string>("library_prepare_template_workspace"),
  proofreadNumberRanges: (text: string) => invoke<{ from: number; to: number }[]>("proofread_number_ranges", { text }),
  /** panini's diagnostics of a gm, md or txt sheet (docs/adr/0223). */
  paniniLint: (text: string, kind: string) => invoke<Diag[]>("panini_lint", { text, kind }),
  /** The path of panini found now, or panini_lint's text when it is not found (docs/adr/0227). */
  paniniFind: () => invoke<string>("panini_find"),
  /** The dependency structure of a P02005 diagnostic's sentence, or null when not found (docs/adr/0235). */
  paniniDepsLine: (text: string, kind: string, line: number) => invoke<DepsTree[]>("panini_deps_line", { text, kind, line }),
  paniniDeps: (text: string, kind: string, from: number, to: number) => invoke<DepsFound | null>("panini_deps", { text, kind, from, to }),
  projectFontSpecimens: (project: string) => invoke<{ language: string | null; files: string[] }>("project_font_specimens", { project }),
  readBytes: (path: string) => invoke<ArrayBuffer>("read_bytes", { path }),
  /** The width and height in each PNG's header, read without its pixels (docs/adr/0349); null for a file that is not one. */
  pngSizes: (paths: string[]) => invoke<([number, number] | null)[]>("png_sizes", { paths }),
  /**
   * Golem's layout-map.json next to a PDF, read and kept by Rust (docs/adr/0352): null when there is none for this
   * PDF. The runs are asked by its number, and null is the answer for a table that is closed.
   */
  layoutMapOpen: (pdf: string) => invoke<LayoutIndex | null>("layout_map_open", { pdf }),
  layoutMapPage: (id: number, page: number) => invoke<Run[] | null>("layout_map_page", { id, page }),
  /** The runs with a source that has, or meets at an end, the bytes `start` to `end` of the file. */
  layoutMapTouching: (id: number, file: string, start: number, end: number) => invoke<Run[] | null>("layout_map_touching", { id, file, start, end }),
  layoutMapColumns: (id: number, file: string) => invoke<ColumnFirst[] | null>("layout_map_columns", { id, file }),
  /** Closes a table; null closes every table of the window. */
  layoutMapClose: (id: number | null) => invoke<void>("layout_map_close", { id }),
  /** The soft proof (docs/adr/0243): shem.wasm, a CMYK profile the writer picks (empty when stopped), saving a PNG. */
  proofWasm: () => invoke<ArrayBuffer>("proof_wasm"),
  /** Asks the computation of 「分版」 with this key to stop (docs/adr/0379). */
  proofStop: (key: string) => invoke<void>("proof_stop", { key }),
  /** The URL that reads `1` once `proofStop` was called with the key. */
  proofStopUrl: (key: string) => convertFileSrc("", "proof-stop") + key,
  proofPickProfile: () => invoke<ArrayBuffer>("proof_pick_profile"),
  proofSavePng: (bytes: Uint8Array, name: string) => invoke<string | null>("proof_save_png", bytes, { headers: { name: encodeURIComponent(name) } }),
  writeText: (path: string, content: string, createNew = false) => invoke<void>("write_text", { path, content, createNew }),
  exists: (path: string) => invoke<boolean>("exists", { path }),
  initializeWorkspaceProject: (root: string) => invoke<void>("initialize_workspace_project", { root }),
  createEntry: (path: string, dir: boolean) => invoke<void>("create_entry", { path, dir }),
  makeDir: (path: string) => invoke<void>("make_dir", { path }),
  treeMoveInventory: (workspace: string) => invoke<TreeMoveInventory>("tree_move_inventory", { workspace }),
  treeMoveRead: (workspace: string, path: string) => invoke<string | null>("tree_move_read", { workspace, path }),
  treeMoveApply: (plan: TreeMoveDiskPlan) => invoke<TreeMoveOutcome>("tree_move_apply", { plan }),
  treeMoveWrite: (plan: TreeMoveWritePlan) => invoke<TreeMoveOutcome>("tree_move_write", { plan }),
  /** Puts back a move or rename that a terminated process left unfinished; true when one was put back (docs/adr/0265). */
  treeMoveRecover: (workspace: string) => invoke<boolean>("tree_move_recover", { workspace }),
  copyFile: (from: string, to: string, newIn?: string) => invoke<void>("copy_file", { from, to, newIn }),
  /** Copies what was dropped on the tree into `target` (docs/adr/0078); progress comes as `aleph:copy-progress` with `id`. */
  copyDropped: (id: number, target: string, paths: string[]) => invoke<Outcome[]>("copy_dropped", { id, target, paths }),
  /** The trash (docs/adr/0033): its folder, and moving or removing a file or folder. */
  trashDir: () => invoke<string>("trash_dir"),
  movePath: (from: string, to: string) => invoke<void>("move_path", { from, to }),
  removePath: (path: string) => invoke<void>("remove_path", { path }),
  /** Puts a shared library asset back from the trash (ADR 0173). */
  libraryTrashRestore: (id: string) => invoke<unknown>("library_trash_restore", { id }),
  libraryKtavCopy: (id: string) => invoke<{font: string}>("library_ktav_copy", { id }),
  libraryKtavCopySearched: (id: string) => invoke<{font: string}>("library_ktav_copy_searched", { id }),
  libraryKtavFontMemo: (id: string) => invoke<string>("library_ktav_font_memo", { id }),
  libraryKtavSaveFontMemo: (id: string, memo: string) => invoke<void>("library_ktav_save_font_memo", { id, memo }),
  /** Writes bytes as they are (a pasted image, docs/adr/0031); the path goes in a header. */
  writeBytes: (path: string, bytes: Uint8Array) => invoke<void>("write_bytes", bytes, { headers: { path: encodeURIComponent(path) } }),
  listDir: (path: string) => invoke<string[]>("list_dir", { path }),
  tempDir: (name: string) => invoke<string>("temp_dir", { name }),
  /** Whether this window's webview was reloaded after its content process ended; asked once at start (docs/adr/0187). */
  webviewCrashed: () => invoke<boolean>("webview_crashed"),
  /** The page's heartbeat; a watchdog finds a visible webview whose heartbeat stopped (docs/adr/0226). */
  webviewHeartbeat: () => invoke<void>("webview_heartbeat"),
  // the programs come from the settings Rust keeps (docs/adr/0042)
  tool: (name: Tool, cwd: string, args: string[]) => invoke<Out>("tool", { name, cwd, args }),
  /** The golem build that the writer asks for, into build/; `tool` builds only a galley and the list of the targets (docs/adr/0377). */
  exportBuild: (cwd: string, args: string[]) => invoke<Out>("tool", { name: "golem", cwd, args, export: true }),
  /** A number for one run that can be stopped; `page` names this load of the webview (docs/adr/0353). */
  newStop: (page: string) => invoke<number>("new_stop", { page }),
  /** `tool`, but for golem build, and null when `stopTool` got the number first or during the run. */
  toolStoppable: (stop: number, name: Tool, cwd: string, args: string[]) => invoke<Out | null>("tool_stoppable", { stop, name, cwd, args }),
  /** Builds a preview into the folder that `pagePreviewDir` gives; null when `stopTool` got the number of `stop` (docs/adr/0377). */
  buildPagePreview: (project: string, output: PagePreviewOutput, stop: number | null) =>
    invoke<OutputPreviewBuild | null>("build_page_preview", { project, output, stop }),
  /** The folder in the app's cache with the last preview; there may be none yet. */
  pagePreviewDir: (project: string, output: PagePreviewOutput) => invoke<string>("page_preview_dir", { project, output }),
  /** What changed since each output in build/ was exported; `unsaved` has the files with edits, from the project (docs/adr/0378). */
  exportStates: (project: string, unsaved: string[]) => invoke<ExportRow[]>("export_states", { project, unsaved }),
  stopTool: (stop: number) => invoke<void>("stop_tool", { stop }),
  /** golem with a text on its standard input: the style panel's unsaved files (docs/adr/0254). */
  toolInput: (cwd: string, args: string[], input: string) => invoke<Out>("tool_input", { cwd, args, input }),
  buildOutputPreview: (project: string, target: string, profile: "dev" | "prod") =>
    invoke<OutputPreviewBuild>("build_output_preview", { project, target, profile }),
  /** The fonts approved for a project's sheets since the app started; none once a file they came from changed (docs/adr/0361). */
  approvedSheetFonts: (project: string) => invoke<ApprovedFont[]>("approved_sheet_fonts", { project }),
  /** Checks the fonts Golem asks for as a whole build does, and gives every one approved; the reason of a refusal is thrown (docs/adr/0361). */
  approveSheetFonts: (project: string, fonts: PlannedFont[]) => invoke<ApprovedFont[]>("approve_sheet_fonts", { project, fonts }),
  reviewOutputFonts: (cwd: string, args: string[], includeEditions = false) =>
    invoke<OutputFontReview[]>("review_output_fonts", { cwd, args, includeEditions }),
  rememberOutputFonts: (cwd: string, args: string[], selections: OutputFontChoice[]) =>
    invoke<void>("remember_output_fonts", { cwd, args, selections }),
  addOutputFontPermissions: (cwd: string, args: string[], inputs: OutputFontPermissionInput[]) =>
    invoke<OutputFontAdded>("add_output_font_permission", { cwd, args, inputs }),
  revokeOutputFontPermission: (cwd: string, id: string) =>
    invoke<void>("revoke_output_font_permission", { cwd, id }),
  toolInfo: (name: ConfigurableTool) => invoke<ToolInfo>("tool_info", { name }),
  /** Watches the workspaces and the shared library with FSEvents again (docs/adr/0063); false when it could not. */
  watchRoots: () => invoke<boolean>("watch_roots"),
  lspStart: (id: string, cwd: string, temporary: boolean) => invoke<void>("lsp_start", { id, cwd, temporary }),
  lspSend: (id: string, message: string) => invoke<void>("lsp_send", { id, message }),
  lspStop: (id: string) => invoke<void>("lsp_stop", { id }),
  /** Opens an http(s) link in the default browser (docs/adr/0044). */
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  pluginsDir: () => invoke<string>("plugins_dir"),
  /** Plugins added and removed through native dialogs (docs/adr/0042); null or false when the writer stopped. */
  installPlugin: () => invoke<string | null>("install_plugin"),
  removePlugin: (name: string) => invoke<boolean>("remove_plugin", { name }),
  openPluginsFolder: () => invoke<void>("open_plugins_folder"),
  pluginSessionOpen: (name: string) => invoke<{ channel: string; source: string }>("plugin_session_open", { name }),
  pluginSessionClose: (channel: string) => invoke<void>("plugin_session_close", { channel }),
  /** A grant for one permission ID on one sheet; Rust issues it only for sheet.read (docs/adr/0222). */
  pluginSheetAccess: (channel: string, path: string, permission: string) => invoke<string | null>("plugin_sheet_access", { channel, path, permission }),
  pluginSheetUse: (channel: string, path: string, grant: string, permission: string) => invoke<boolean>("plugin_sheet_use", { channel, path, grant, permission }),
  pluginApprovalPrompt: () => invoke<PluginApprovalPrompt | null>("plugin_approval_prompt"),
  pluginApprovalReply: (id: string, allow: boolean) => invoke<void>("plugin_approval_reply", { id, allow }),
  pluginApprovalList: () => invoke<PluginApprovalDecision[]>("plugin_approval_list"),
  pluginApprovalForget: (id: string) => invoke<void>("plugin_approval_forget", { id }),
  /** file.open-external (docs/adr/0119): a reference to the one file the writer chose, and opening it with the app set for it. */
  pluginOpenTarget: (channel: string, path: string) => invoke<string>("plugin_open_target", { channel, path }),
  pluginOpenExternal: (channel: string, reference: string) => invoke<void>("plugin_open_external", { channel, reference }),
  /** The apps the writer set per plugin and extension, chosen in a native dialog; null when the writer stopped. */
  pluginOpenApps: () => invoke<PluginOpenApp[]>("plugin_open_apps"),
  pluginOpenAppChoose: (plugin: string, extension: string) => invoke<PluginOpenApp | null>("plugin_open_app_choose", { plugin, extension }),
  pluginOpenAppForget: (plugin: string, extension: string) => invoke<void>("plugin_open_app_forget", { plugin, extension }),
  /** Shows a file or folder in Finder, selected (docs/adr/0053). */
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  /** Handing the tree's files outside (docs/adr/0077): a folder's zip entries as on disk, the zip written where the writer picks (null when stopped), the pasteboard, a drag out of the window. */
  zipEntries: (dir: string) => invoke<string[]>("zip_entries", { dir }),
  zipFolder: (dir: string, names: [string, string][]) => invoke<string | null>("zip_folder", { dir, names }),
  copyFiles: (paths: string[]) => invoke<void>("copy_files", { paths }),
  pasteText: () => invoke<string | null>("paste_text"),
  openPdf: (path: string) => invoke<void>("open_pdf", { path }),
  /** One bounded page of direct PDF text (root ADR 0358); null means stopped. */
  newPdfTextStop: () => invoke<number>("new_pdf_text_stop"),
  stopPdfText: (stop: number) => invoke<void>("stop_pdf_text", { stop }),
  pdfText: (path: string, page: number, maxPage: number, stop: number) => invoke<{ text?: string; reason?: "empty" | "failed" | "limit" } | null>("pdf_text", { path, page, maxPage, stop }),
  epubOpen: (path: string) => invoke<EpubSnapshot>("epub_open", { path }),
  epubUpdate: (session: string, action: EpubAction) => invoke<EpubSnapshot>("epub_update", { session, action }),
  epubClose: (session: string) => invoke<void>("epub_close", { session }),
  pptxOpen: (path: string) => invoke<PptxDocument>("pptx_open", { path }),
  pdfInspect: (path: string) => invoke<PdfInspection>("pdf_inspect", { path }),
  outputArtifactDigest: (mainPath: string, resourcePaths: string[]) => invoke<ArtifactDigest>("output_artifact_digest", { mainPath, resourcePaths }),
  copyText: (text: string) => invoke<void>("copy_text", { text }),
  /** The tree's paste (docs/adr/0109): the pasteboard's changeCount and file count, and a copy of its files into a folder. */
  pasteboardState: () => invoke<{ count: number; files: number }>("pasteboard_state"),
  pasteFiles: (id: number, target: string) => invoke<Outcome[]>("paste_files", { id, target }),
  dragOut: (paths: string[]) => invoke<void>("drag_out", { paths }),
  /** Paths the writer picks in native dialogs (docs/adr/0050): the settings written, or null. */
  addWorkspace: () => invoke<string | null>("add_workspace"),
  chooseLibrary: (make: boolean) => invoke<string | null>("choose_library", { make }),
  chooseKtavCatalogDir: () => invoke<string | null>("choose_ktav_catalog_dir"),
  ktavCatalogStatus: () => invoke<KtavCatalogStatus>("ktav_catalog_status"),
  chooseBinary: (name: ConfigurableTool | "panini") => invoke<string | null>("choose_binary", { name }),
  setBinary: (name: ConfigurableTool | "panini", path: string) => invoke<string | null>("set_binary", { name, path }),
  search: (args: SearchArgs) => invoke<Found>("search_files", { args }),
  /** Replacing across files (docs/adr/0032); the open sheets in `leave` are replaced in their editors. */
  replaceFiles: (args: Omit<SearchArgs, "limit"> & { with: string; only: Record<string, Spot[]> | null; leave: string[] }) =>
    invoke<{ path: string; replaced: number; skipped: number }[]>("replace_files", { args }),
  replaceText: (a: { text: string; pattern: string; regex: boolean; caseSensitive: boolean; with: string; only: Spot[] | null }) =>
    invoke<{ text: string; replaced: number; skipped: number }>("replace_text", a),
  replacePreview: (a: { matched: string[]; pattern: string; regex: boolean; caseSensitive: boolean; with: string }) => invoke<string[]>("replace_preview", a),
  // the assistant's local models and inference (docs/adr/0081, docs/adr/0312); Rust keeps the list, the files and the choice
  assistantModels: () => invoke<AssistantModelsSnapshot>("assistant_models"),
  assistantDownloadModel: (id: string) => invoke<void>("assistant_download_model", { id }),
  assistantCancelModelDownload: () => invoke<boolean>("assistant_cancel_model_download"),
  assistantDeleteModel: (id: string) => invoke<boolean>("assistant_delete_model", { id }),
  /** Returns the settings written. */
  assistantChooseModel: (id: string) => invoke<string>("assistant_choose_model", { id }),
  assistantLocalAsk: (messages: ChatMessage[]) => invoke<LocalAnswer>("assistant_local_ask", { messages }),
  assistantLocalCount: (texts: string[]) => invoke<number[]>("assistant_local_count", { texts }),
  assistantLocalTemplateCount: (messages: ChatMessage[]) => invoke<number>("assistant_local_template_count", { messages }),
  /** The length the local server runs at, and the limit shorter than the setting with its reason (docs/adr/0117). */
  assistantLocalContext: () => invoke<LocalContextStatus>("assistant_local_context"),
  /** The connectors, found and approved; Rust finds the CLIs and keeps the approvals. */
  assistantConnectors: () => invoke<ConnectorInfo[]>("assistant_connectors"),
  /** Revokes the approval of Claude Code or Codex (docs/adr/0089); the next request asks again. */
  assistantRevoke: (connector: ConnectorId) => invoke<void>("assistant_revoke", { connector }),
  /** Asks a connector; Rust asks for the approval in a native dialog the first time (I6) and falls back to the local connector once (I8). */
  assistantAsk: (connector: ConnectorId, messages: ChatMessage[], material: string[], manuscript = false, sourceFile?: string, reference?: AssistantReference, onPreparation?: (preparing: boolean) => void) => invoke<Answered>("assistant_ask", {
    request: { connector, messages, material, manuscript, sourceFile, reference },
    preparation: new Channel(onPreparation),
  }),
  assistantProjectSource: (target: string, name: string, snapshots: AssistantSnapshot[]) => invoke<string>("assistant_project_source", { target, name, snapshots }),
  /** A bundled chapter of the Golem manual for the material: "03-markup", "04-manifest" or "05-style". */
  assistantManual: (chapter: string) => invoke<string>("assistant_manual", { chapter }),
  /** golem check --format json of each text in place of `file`, in a copy of `project` in the cache. */
  assistantGolemCheck: (project: string, file: string, texts: string[]) => invoke<Out[]>("assistant_golem_check", { project, file, texts }),
  // Emet REPL in the bottom panel (docs/adr/0068, docs/adr/0316)
  emetReplStart: (session: string) => invoke<EmetReplStartStatus>("emet_repl_start", { session }),
  emetReplReset: (session: string) => invoke<EmetReplStartStatus>("emet_repl_reset", { session }),
  emetReplEval: (request: EmetReplRequest) => invoke<EmetReplResponse>("emet_repl_eval", { request }),
  emetReplClose: (session: string) => invoke<void>("emet_repl_close", { session }),
  emetReplLspStart: (sessionId: string) => invoke<EmetReplLspStartInfo>("emet_repl_lsp_start", { sessionId }),
};

export type EmetReplRequest = {
  session: string;
  sequence: number;
  input: string;
};

export type EmetReplResponse =
  | { kind: "Continue"; declarations_changed?: boolean; declarations?: string[] }
  | { kind: "Value"; text: string; declarations_changed?: boolean; declarations?: string[] }
  | { kind: "Diagnostic"; text: string; declarations_changed?: boolean; declarations?: string[] }
  | { kind: "Unavailable"; text: string; declarations_changed?: boolean; declarations?: string[] };

export type EmetReplLspStartInfo = {
  ok: boolean;
  server_id: string;
  root_uri: string;
  doc_uri: string;
  error: string | null;
};

export type EmetReplStartStatus = {
  ok: boolean;
  golem_version: string;
  prelude_version: string;
  error: string | null;
  history?: string[];
};
