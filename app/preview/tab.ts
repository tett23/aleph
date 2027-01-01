// What the preview tab shows and when the pages are built again after a save (docs/adr/0087).
// Pure: no DOM and no Tauri here, so that node --test can run it.
import type { PreviewMode, State } from "../store.ts";

/** What the preview tab shows: the text, the pages, a figure, or a line saying why there is nothing. */
export type PreviewShows = "plain" | "pages" | "figure" | "none" | "empty";

export const NO_PREVIEW = "このシートにはプレビューがありません"; // ADR 0189: not an error text
export const PICK_SHEET = "シートを選ぶと、ここにプレビューが出ます"; // ADR 0189: not an error text

/** I9: decided by the followed sheet's kind and previewMode alone. */
export const previewShows = (doc: { kind: string } | null, mode: PreviewMode): PreviewShows => {
  if (!doc) return "empty";
  if (doc.kind === "gm") return mode;
  if (doc.kind === "md") return "plain";
  if (doc.kind === "svg" || doc.kind === "mmd") return "figure";
  return "none";
};

/** The line shown in place of a preview. */
export const previewMessage = (x: "none" | "empty") => (x === "none" ? NO_PREVIEW : PICK_SHEET);

/**
 * I10: after a save the pages are built again when the setting is on, the saved sheet is a .gm, and
 * the project has pages built before or the preview tab is open with "pages".
 */
export const rebuildPagesOnSave = (o: {
  setting: boolean; kind: string; hasPages: boolean; previewTab: boolean; mode: PreviewMode;
  input?: boolean; followsProject?: boolean; initialBuild?: boolean;
}): boolean =>
  o.setting && (o.input
    ? o.hasPages || !!o.initialBuild || (o.previewTab && o.mode === "pages" && !!o.followsProject)
    : o.kind === "gm" && (o.hasPages || (o.previewTab && o.mode === "pages")));

/**
 * Whether a change of the state draws the preview tab shown in its pane again. The selected pane alone does not
 * (docs/adr/0371): the sheets shown follow from the panes and the followed tab, and a head written again between
 * a press and its release loses the click on the button pressed.
 */
export const redrawsPreviewTab = (prev: State | null, s: State, what: readonly string[]): boolean =>
  !prev || what.includes("previewTab") || prev.previewMode !== s.previewMode || prev.panes !== s.panes ||
  prev.followed !== s.followed || prev.vertical !== s.vertical;
