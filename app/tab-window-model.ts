// A tab in a window of its own (docs/adr/0175): the pure parts. No DOM and no Tauri here.
import type { State, Tab } from "./store.ts";
import { IMAGE_KINDS, TEXT_KINDS } from "./workspace.ts";

/**
 * The tabs that can move to a window of their own. A tab of sheets (text sheets, PDFs and images) moves to a
 * sheet window and stays in the store; the diff and the font specimens move as the preview does (docs/adr/0196).
 */
export type DetachKind = "library" | "preview" | "plot" | "sheet" | "diff" | "font";

const sheetKind = (kind: string) => TEXT_KINDS.includes(kind) || IMAGE_KINDS.includes(kind) || kind === "pdf";

export const detachKind = (tab: Tab): DetachKind | null =>
  tab.library ? "library" : tab.preview ? "preview" : tab.plot ? "plot" : tab.diff ? "diff" : tab.fontSpecimen ? "font"
    : !tab.window && tab.open.length && tab.open.every((d) => sheetKind(d.kind)) ? "sheet" : null;

/** Where the tab of `id` is now; null once it was closed (the menu's action is then dropped). */
export const tabWindowLocation = (s: State, id: number): { pane: number; index: number } | null => {
  for (const [pane, p] of s.panes.entries()) {
    const index = p.tabs.findIndex((t) => t.id === id);
    if (index >= 0) return { pane, index };
  }
  return null;
};

/**
 * The moves under way, one per tab (I2). A move begins with a token; the window takes the tab when it
 * says it is ready (`mounted`), and only then does the tab leave. A failure before that keeps the tab;
 * after it, the tab comes back when the window closes.
 */
export const createTabMoves = () => {
  const moves = new Map<string, { id: number; mounted: boolean }>();
  const byTab = (id: number) => [...moves.values()].some((m) => m.id === id);
  return {
    moving: byTab,
    begin(id: number, token: string) {
      if (byTab(id) || moves.has(token)) return false;
      moves.set(token, { id, mounted: false });
      return true;
    },
    /** The window is ready: the tab's id, once; null for a stale or repeated message. */
    mounted(token: string) {
      const m = moves.get(token);
      if (!m || m.mounted) return null;
      m.mounted = true;
      return m.id;
    },
    isMounted: (token: string) => moves.get(token)?.mounted ?? false,
    /** A failure before the window was ready: the tab's id, which stays where it is. */
    abort(token: string) {
      const m = moves.get(token);
      if (!m || m.mounted) return null;
      moves.delete(token);
      return m.id;
    },
    /** The window closed or gave the tab back: the tab's id. */
    closed(token: string) {
      const m = moves.get(token);
      if (!m) return null;
      moves.delete(token);
      return m.id;
    },
  };
};
