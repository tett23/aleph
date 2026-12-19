// The editor of a sheet as the modules outside it see it (docs/adr/0236): what they
// read and change of the open sheet's text goes through these members only.
import type { At } from "../ctx.ts";
import type { Change } from "../lsp/protocol.ts";
import type { Diag, Severity } from "../ed/diag.ts";
import type { Range } from "../ed/spans.ts";

export type { Diag };

export type CompletionItem = { label: string; detail?: string; apply: string; filterText?: string };

/** A definition listed in a symbol's hover (docs/adr/0277). */
export type HoverDefinition = {
  /** The file to open. */
  path: string;
  /** 0-based. */
  line: number;
  /** In UTF-16 units. */
  character: number;
  /** The path from the project and the 1-based line, as "fn/lib.emet:18". */
  label: string;
};

/** A text span with an optional lexical token class (docs/adr/0282). */
export type HighlightSpan = {
  text: string;
  className?: string;
};

/** The lines of a definition from its first line, at most eight (docs/adr/0277 I3). */
export type DefinitionExcerpt = {
  lines: string[];
  /** Lexical token spans per line when the target language is known (docs/adr/0282). */
  highlightedLines?: HighlightSpan[][];
  /** Whether the lines after the eighth were cut; shown as a last line "…". */
  truncated: boolean;
};

/** A hover with the LSP's text and the definitions of the name (docs/adr/0277). */
export type SymbolHover = {
  text: string | null;
  /** Lexical token spans per line for the hover text when highlighted (docs/adr/0282). */
  highlightedText?: HighlightSpan[][];
  definitions: HoverDefinition[];
  /** The first definition's excerpt; null when it cannot be read or there is no definition. */
  excerpt: DefinitionExcerpt | null;
};

/** What a plugin (the LSP, JSON, Wiki links) adds to an editor. */
export type EditorPlugin = {
  /** Keys tried before the editor's own. */
  keys?: { id?: string; key: string; run: () => boolean }[];
  /** A text, or the LSP's text with the definitions of the name (docs/adr/0277). */
  hover?: (pos: number) => Promise<string | SymbolHover | null>;
  /** Completion at a position; `explicit` when asked for with Ctrl-Space. */
  complete?: (pos: number, explicit: boolean) => Promise<{ from: number; items: CompletionItem[] } | null>;
  /** Called with the editor once made; returns a cleanup. */
  attach?: (editor: Editor) => (() => void) | void;
};

/** The editing commands of an editor, by id, that the palette and the keys run (docs/adr/0182). */
export type EditorCommands = {
  /** Runs one of the editor's commands by id (docs/adr/0023); false when it has none by that id. */
  command: (id: string) => boolean;
  /** Whether the editor has a command by that id. */
  hasCommand: (id: string) => boolean;
};

export type EditorSelection = { from: number; to: number; text: string; replace: (insert: string) => boolean };

/** What the formatting toolbar edits (docs/adr/0191): the text, the selection, one undoable replacement. */
export type FormatTarget = {
  text: () => string;
  selection: () => { from: number; to: number };
  /** Replaces a range as one undoable step and sets the selection; false when nothing changed. */
  replace: (edit: { from: number; to: number; insert: string }, select: { anchor: number; head: number }) => boolean;
  undo: () => void;
  focus: () => void;
};

/** A replacement of the text, in UTF-16 offsets; `to` defaults to `from`. */
export type TextChange = { from: number; to?: number; insert: string };

/** A rectangle in the window's coordinates. */
export type Bar = { left: number; top: number; width: number; height: number };

export type Editor = {
  /** The editing commands: none for views that are not text. */
  commands: EditorCommands;
  /** The text the formatting toolbar edits (docs/adr/0191). */
  format?: FormatTarget;
  text: () => string;
  setText: (text: string) => void;
  /** The selection, from its start to its end, in UTF-16 offsets (docs/adr/0236). */
  range: () => { from: number; to: number };
  /** The selection with direction (anchor and head) in UTF-16 offsets. */
  selectionOffsets?: () => { anchor: number; head: number };
  /** Subscribes to text changes of this editor; returns an unsubscribe function. */
  onTextChange?: (listener: () => void) => () => void;
  /** Root DOM element of this editor, when mounted in the DOM. */
  container?: HTMLElement;
  /** Applies the changes as one undoable step, never merged with the typing before it (docs/adr/0236 I2). */
  apply: (changes: TextChange[], kind: string) => void;
  /** Whether an IME is composing. */
  composing: () => boolean;
  /** Whether the completion list is shown (docs/adr/0073). */
  completionVisible: () => boolean;
  /** Whether a node of the DOM is inside this editor. */
  contains: (node: Node | null) => boolean;
  /** Replaces a named layer of decorations (the Wiki links' "link"). */
  setLayer: (name: string, ranges: Range[]) => void;
  /** Replaces the diagnostics of one source given from outside (the LSP's by default); other sources' stay. */
  setDiagnostics: (list: Diag[], source?: string) => void;
  /** The offset of the text at a point of the window, or null outside the text. */
  at: (x: number, y: number) => number | null;
  /** A thin bar after a line (1-based), where a dropped figure goes; null when the line is not drawn. */
  lineEndBar: (line: number) => Bar | null;
  /** The text's version: it changes whenever the text changes. */
  revision: () => number;
  applySymbolChanges?: (changes: Change[]) => boolean;
  /** The disk's text put in as one edit (⌘Z undoes it), the caret kept at its line and column (docs/adr/0063). */
  fromOutside?: (text: string) => void;
  /** Draws a view of a file again after it changed outside (PDF, images). */
  reload?: () => void;
  caret?: () => At;
  /** The selection, and a replacement of it that applies only while the text and the selection stay as they were (docs/adr/0192). */
  selection?: () => EditorSelection | null;
  goto: (line: number, col?: number, focus?: boolean) => void;
  /** Selects a range of UTF-16 offsets and shows it (docs/adr/0239). */
  select?: (from: number, to: number) => void;
  focus: () => void;
  setWidth: (chars: number) => void;
  setInvisibles: (on: boolean) => void;
  /** Refreshes the gutter comparison; forget it immediately when the sheet path changes. */
  refreshMarks: (reset?: boolean, forget?: boolean) => void;
  closeHovers?: () => void;
  /** After the screen reader setting changed (the Canvas editor's textarea, docs/adr/0197). */
  setScreenReader?: (on: boolean) => void;
  setVertical: (on: boolean) => void;
  /** Applies or clears galley typography and writing direction without changing the manuscript (docs/adr/0245). */
  setGalleyStyle?: (style: { vertical: boolean; fontSize: number; lineHeight: number; chars: number | null } | null) => void;
  /** Every source's diagnostics, with 1-based lines and columns, for the bottom panel and the status bar (docs/adr/0227). */
  diagnostics?: () => { line: number; col: number; severity: Severity; message: string; source?: string; code?: string }[];
  destroy: () => void;
};
