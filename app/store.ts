import type { SheetSnapshot } from "./difftab/snapshot.ts";
import { projectOf } from "./workspace.ts";
// The app's state as one value, changed only through the reducer (docs/adr/0003).
// No DOM and no Tauri here, so that node --test can run it.

export type Grid = { chars: number; lines: number; vertical: boolean };

/** A sheet opened in the editor. `text` is the editor's text, `saved` what is on disk. */
export type Doc = {
  path: string;
  kind: string;
  text: string;
  saved: string;
  project: string | null;
  workspace: string | null;
  grid: Grid;
};

export type SidebarPanelId = "files" | "bookmarks" | "keywords" | "search" | "git" | "diagnostics" | "redlines" | "library" | "fonts" | "trash";
export type RightSidebarPanelId = "attach" | "outline" | "links" | "library" | "style" | "regex";
export type PreviewMode = "plain" | "pages";
export type ComposeMode = "final" | "galley";

/**
 * A tab: one sheet, chapters opened together (and the one the right sidebar follows), or a project's plot (docs/adr/0024),
 * the preview tab, which holds no sheet and shows the followed tab's (docs/adr/0087), or the diff tab,
 * which holds no sheet and shows the workspace's diff against HEAD (docs/adr/0088).
 */
/** A font specimen tab: one font by its path in the project (docs/adr/0127), or with a null path every font of the project (docs/adr/0130). */
export type FontSpecimen = { project: string; path: string | null };
/**
 * `window`: the token of the sheet window a sheet tab was moved to (docs/adr/0196). Such a tab stays in its pane,
 * so its sheets are edited, saved, renamed and synced with the LSP as before, but it is not shown in the tab row
 * nor in the editor area, and it is never the selected tab.
 */
export type Tab = { id: number; open: Doc[]; focus: number; plot: string | null; preview: boolean; diff: boolean; snapshot?: SheetSnapshot; fontSpecimen?: FontSpecimen; library?: true; window?: string };
/** A pane of the editor area: its tabs and the selected one. */
export type Pane = { tabs: Tab[]; active: number };

/** A diff frame's source and its chosen destination, captured before file I/O. */
export type DiffDestination = { sourceId: number; sourcePane: number; targetId: number | null; targetPane: number };

export type State = {
  workspaces: string[];
  templateWorkspace: string | null;
  workspace: string | null;
  sidebarPanel: SidebarPanelId;
  showSidebar: boolean;
  rightSidebarPanel: RightSidebarPanelId;
  showRightSidebar: boolean;
  previewMode: PreviewMode;
  composeMode: ComposeMode;
  vertical: boolean;
  /** The editor area's panes (one, or two side by side), and the selected one. */
  panes: Pane[];
  pane: number;
  /** The next tab's id (a tab keeps its id while its sheets are edited or renamed). */
  seq: number;
  /** The selected tab's sheets, in order (a copy kept by the reducer). One sheet is an array of one. */
  open: Doc[];
  /** The index in `open` of the sheet the right sidebar and the status bar follow. */
  focus: number;
  /** The rows selected in the tree, and where a shift-click range starts. */
  selected: string[];
  anchor: string | null;
  expanded: string[];
  /** The selected tab's plot (a copy kept by the reducer). */
  plot: string | null;
  /** The id of the followed tab: the sheet tab the preview tab shows (docs/adr/0087). Not kept. */
  followed: number | null;
  /** Up while a modal dialog is shown: the keys run no command and the palette does not open (docs/adr/0088). Not kept. */
  modal: boolean;
};

export type Action =
  | { type: "workspaces"; workspaces: string[]; templateWorkspace?: string | null }
  | { type: "openTemplateWorkspace"; path: string }
  | { type: "workspace"; path: string | null }
  | { type: "open"; docs: Doc[]; newTab?: boolean; otherPane?: boolean }
  | { type: "openFromDiff"; docs: Doc[]; newTab?: boolean; destination: DiffDestination }
  | { type: "plotFromDiff"; project: string; newTab?: boolean; destination: DiffDestination }
  | { type: "close" }
  | { type: "closeTab"; pane: number; index: number }
  | { type: "selectTab"; pane: number; index: number }
  | { type: "selectPane"; pane: number }
  | { type: "cycleTab"; dir: 1 | -1 }
  | { type: "moveTab"; from: { pane: number; index: number }; to: { pane: number; index: number } }
  | { type: "split" }
  | { type: "focusDoc"; path: string }
  | { type: "restoreTabs"; panes: { tabs: (Omit<Tab, "id" | "preview" | "diff" | "snapshot"> & { preview?: boolean; diff?: boolean })[]; active: number }[]; pane: number }
  | { type: "focus"; index: number }
  | { type: "edit"; path: string; text: string }
  | { type: "saved"; path: string; text: string; pageSave?: "explicit" | "automatic" | "intermediate"; beforeFormat?: string }
  | { type: "projectInitialized"; root: string; grid: Grid }
  | { type: "rename"; from: string; to: string }
  | { type: "move"; from: string; to: string; projects: string[]; grids: Record<string, Grid>; keep?: string[] }
  | { type: "moveGrids"; grids: Record<string, Grid> }
  | { type: "select"; paths: string[]; anchor?: string | null }
  | { type: "sidebarPanel"; panel: SidebarPanelId }
  | { type: "rightSidebarPanel"; panel: RightSidebarPanelId }
  | { type: "toggleRightSidebar" }
  | { type: "previewMode"; mode: PreviewMode }
  | { type: "composeMode"; mode: ComposeMode }
  | { type: "vertical"; on: boolean }
  | { type: "expand"; path: string; on: boolean }
  | { type: "collapseAll" }
  | { type: "plot"; project: string | null; newTab?: boolean }
  /** preview.plain and preview.pages (with their mode) and the toolbar's button (without): shows the preview tab (docs/adr/0087). */
  | { type: "showPreview"; mode?: PreviewMode }
  /** view.diff and the ribbon's button: shows the diff tab (docs/adr/0088). */
  | { type: "showDiff"; snapshot?: SheetSnapshot }
  | { type: "showFontSpecimen"; font: FontSpecimen }
  | { type: "showLibrary"; location?: { pane: number; index: number } }
  | { type: "hideLibrary" }
  /** A tab moved to a window of its own, once the window is ready (docs/adr/0175); its pane stays even when emptied. */
  | { type: "detachTab"; id: number }
  /** A tab back from its window: at its place, or in the current pane when that pane is gone (docs/adr/0175). */
  | { type: "attachTab"; tab: Omit<Tab, "id">; at: { pane: number; index: number } }
  /** A sheet tab moved to a sheet window, once the window is ready: it stays, marked and not shown (docs/adr/0196). */
  | { type: "markWindow"; id: number; token: string }
  /** The sheet tab back from its window: the mark taken off, and the tab selected (docs/adr/0196). */
  | { type: "unmarkWindow"; token: string }
  /** The sheet the window shows in front (docs/adr/0196). */
  | { type: "windowFocus"; token: string; path: string }
  /**
   * A sheet window registered again with a reloaded main window (docs/adr/0196): its text put in as unsaved
   * content of the tab with the same sheets, or of a new tab, marked with the window.
   */
  | { type: "adoptWindow"; token: string; docs: Doc[]; focus: number }
  | { type: "replaceDiffSnapshot"; previous: SheetSnapshot; snapshot: SheetSnapshot }
  /** After the assistant's edit is applied and saved: the diff tab where it does not hide the sheet (docs/adr/0088). */
  | { type: "showDiffAfterApply" }
  /** A modal dialog shown or closed (docs/adr/0088). */
  | { type: "modal"; on: boolean };

export const initialState = (): State => ({
  workspaces: [],
  templateWorkspace: null,
  workspace: null,
  sidebarPanel: "files",
  showSidebar: true,
  rightSidebarPanel: "attach",
  showRightSidebar: true,
  previewMode: "plain",
  composeMode: "final",
  vertical: false,
  panes: [{ tabs: [], active: 0 }],
  pane: 0,
  seq: 1,
  open: [],
  focus: 0,
  selected: [],
  anchor: null,
  expanded: [],
  plot: null,
  followed: null,
  modal: false,
});

/** The selected tab of the selected pane; none when that is a tab moved to a sheet window (docs/adr/0196). */
const activeTab = (s: State): Tab | null => {
  const p = s.panes[s.pane];
  const t = p?.tabs[p.active] ?? null;
  return t && !t.window ? t : null;
};

/** The tab nearest `at` in a pane that is shown (not moved to a sheet window); -1 when none is. */
const nearestShown = (tabs: Tab[], at: number): number => {
  for (let d = 0; d < tabs.length; d++) {
    if (tabs[at + d] && !tabs[at + d].window) return at + d;
    if (tabs[at - d] && !tabs[at - d].window) return at - d;
  }
  return -1;
};

/** The state with `open`, `focus` and `plot` copied from the selected tab. */
const settle = (s: State): State => {
  const t = activeTab(s);
  return { ...s, open: t?.open ?? [], focus: t?.focus ?? 0, plot: t?.plot ?? null };
};

const withPanes = (s: State, panes: Pane[], pane = s.pane): State => settle({ ...s, panes, pane: Math.max(0, Math.min(pane, panes.length - 1)) });

const setPane = (panes: Pane[], i: number, p: Pane) => panes.map((x, k) => (k === i ? p : x));

type Content = Omit<Tab, "id">;

/** The selected tab replaced by a new one (or made, in an empty pane). */
const replaceActive = (s0: State, c: Content): State => {
  // a tab moved to a sheet window is never replaced (docs/adr/0196)
  if (s0.panes[s0.pane]?.tabs[s0.panes[s0.pane].active]?.window) return addTab(s0, c);
  const s = { ...s0, seq: s0.seq + 1 };
  const t: Tab = { ...c, id: s0.seq };
  const p = s.panes[s.pane];
  const tabs = p.tabs.length ? p.tabs.map((x, k) => (k === p.active ? t : x)) : [t];
  return withPanes(s, setPane(s.panes, s.pane, { tabs, active: p.tabs.length ? p.active : 0 }));
};

const addTab = (s0: State, c: Content): State => {
  const s = { ...s0, seq: s0.seq + 1 };
  const t: Tab = { ...c, id: s0.seq };
  const p = s.panes[s.pane];
  const at = p.tabs.length ? p.active + 1 : 0;
  return withPanes(s, setPane(s.panes, s.pane, { tabs: [...p.tabs.slice(0, at), t, ...p.tabs.slice(at)], active: at }));
};

/** Where a sheet is open: its pane, tab, and index in the tab. */
const findDoc = (s: State, path: string) => {
  for (let pi = 0; pi < s.panes.length; pi++)
    for (let ti = 0; ti < s.panes[pi].tabs.length; ti++) {
      const di = s.panes[pi].tabs[ti].open.findIndex((d) => d.path === path);
      if (di >= 0) return { pane: pi, tab: ti, doc: di };
    }
  return null;
};

/** Whether a tab holds sheets: neither the preview tab, the diff tab nor a plot, and not empty (docs/adr/0087, docs/adr/0088). */
const isSheetTab = (t: Tab | null | undefined): t is Tab => !!t && !t.preview && !t.diff && !t.plot && !t.window && t.open.length > 0;

/** The token of the sheet window that shows a sheet, or null when no window does (docs/adr/0196). */
export const windowOfPath = (s: State, path: string): string | null => {
  const at = findDoc(s, path);
  return at ? (s.panes[at.pane].tabs[at.tab].window ?? null) : null;
};

/** The tabs that stay when a sheet is opened while they are selected: preview, diff, font specimen and library tabs. */
const stays = (t: Tab | null | undefined) => !!t && (t.preview || t.diff || !!t.fontSpecimen || !!t.library);

/** Where a tab is, by its id. */
const locate = (s: State, id: number): { pane: number; tab: number } | null => {
  for (let pi = 0; pi < s.panes.length; pi++) {
    const ti = s.panes[pi].tabs.findIndex((t) => t.id === id);
    if (ti >= 0) return { pane: pi, tab: ti };
  }
  return null;
};

/** The sheet tab of a pane nearest an index; of two at the same distance, the one further right. */
const nearest = (p: Pane | undefined, at: number): Tab | null => {
  let best: { t: Tab; d: number } | null = null;
  for (const [k, t] of (p?.tabs ?? []).entries()) {
    if (!isSheetTab(t)) continue;
    const d = Math.abs(k - at);
    if (!best || d <= best.d) best = { t, d };
  }
  return best?.t ?? null;
};

/** The first sheet tab found: in each pane in turn, the one nearest that pane's selected tab. */
const nearestIn = (s: State, panes: number[]): Tab | null =>
  panes.reduce<Tab | null>((found, pi) => found ?? nearest(s.panes[pi], s.panes[pi]?.active ?? 0), null);

/**
 * The followed tab after an action (docs/adr/0087): the selected tab when it holds sheets; else the one
 * followed before while it is still there; else the nearest sheet tab, first in its pane, then in the other.
 */
const follow = (prev: State, s: State, a: Action): number | null => {
  const sel = activeTab(s);
  if (isSheetTab(sel)) return sel.id;
  const was = prev.followed;
  if (a.type !== "restoreTabs" && was !== null && s.panes.some((p) => p.tabs.some((t) => t.id === was && isSheetTab(t)))) return was;
  const others = (pi: number) => s.panes.map((_, k) => k).filter((k) => k !== pi);
  const at = a.type === "restoreTabs" || was === null ? null : locate(prev, was);
  if (!at) return nearestIn(s, [s.pane, ...others(s.pane)])?.id ?? null;
  // the followed tab's pane after the action: the same, unless a pane went away and it was that one
  const kept = new Set(prev.panes[at.pane].tabs.map((t) => t.id));
  const pi = s.panes.length === prev.panes.length ? at.pane : s.panes.findIndex((p) => p.tabs.some((t) => kept.has(t.id)));
  return (pi >= 0 ? nearest(s.panes[pi], at.tab) : null)?.id ?? nearestIn(s, others(pi))?.id ?? null;
};

/**
 * Opens a tab's content in place of the selected tab or in a new tab. While the preview tab or the diff tab
 * is selected, the content goes to the followed tab (or after it), and that tab stays (docs/adr/0087, docs/adr/0088).
 */
const place = (s: State, c: Content, newTab: boolean | undefined): State => {
  if (!stays(activeTab(s))) return newTab ? addTab(s, c) : replaceActive(s, c);
  const at = s.followed === null ? null : locate(s, s.followed);
  if (at) {
    const there = select(s, at.pane, at.tab);
    return newTab ? addTab(there, c) : replaceActive(there, c);
  }
  // nothing followed: a new tab, at the end of the other pane (the one without the selected preview or diff tab), or after that tab
  const pi = s.panes.length > 1 ? 1 - s.pane : -1;
  if (pi < 0) return addTab(s, c);
  const p = s.panes[pi];
  const t: Tab = { ...c, id: s.seq };
  return withPanes({ ...s, seq: s.seq + 1 }, setPane(s.panes, pi, { tabs: [...p.tabs, t], active: p.tabs.length }), pi);
};

const validDiffDestination = (s: State, d: DiffDestination): boolean => {
  const source = s.panes[d.sourcePane]?.tabs.find((t) => t.id === d.sourceId);
  if (!source?.diff || !s.panes[d.targetPane]) return false;
  if (d.targetId === null) return true;
  return locate(s, d.targetId)?.pane === d.targetPane;
};

export const canOpenFromDiff = (s: State, d: DiffDestination, path: string): boolean => {
  if (!validDiffDestination(s, d) || (d.targetId !== null && !isSheetTab(s.panes[d.targetPane].tabs.find((t) => t.id === d.targetId)))) return false;
  const existing = findDoc(s, path);
  return !existing || (existing.pane === d.targetPane && s.panes[existing.pane].tabs[existing.tab].id === d.targetId);
};

/** Place content in the destination captured by a diff request, independent of later selection. */
const placeDiff = (s: State, c: Content, newTab: boolean | undefined, d: DiffDestination): State => {
  if (d.targetId !== null) {
    const at = locate(s, d.targetId)!;
    const there = select(s, at.pane, at.tab);
    return newTab ? addTab(there, c) : replaceActive(there, c);
  }
  const p = s.panes[d.targetPane];
  const source = d.targetPane === d.sourcePane ? p.tabs.findIndex((t) => t.id === d.sourceId) : -1;
  const index = source >= 0 ? source + 1 : p.tabs.length;
  const tab: Tab = { ...c, id: s.seq };
  return withPanes({ ...s, seq: s.seq + 1 }, setPane(s.panes, d.targetPane, {
    ...p, tabs: [...p.tabs.slice(0, index), tab, ...p.tabs.slice(index)], active: index,
  }), d.targetPane);
};

const select = (s: State, pane: number, tab: number, focus?: number): State => {
  const panes = s.panes.map((p, k) =>
    k === pane ? { ...p, active: tab, tabs: focus === undefined ? p.tabs : p.tabs.map((t, j) => (j === tab ? { ...t, focus } : t)) } : p,
  );
  return withPanes(s, panes, pane);
};

/** Removes a tab; an emptied pane beside another goes away (the split ends). */
const removeTab = (s: State, pane: number, index: number): State => {
  const p = s.panes[pane];
  if (!p || index < 0 || index >= p.tabs.length) return s;
  const tabs = p.tabs.filter((_, k) => k !== index);
  const active = index < p.active ? p.active - 1 : index === p.active ? Math.min(index, tabs.length - 1) : p.active;
  if (!tabs.length && s.panes.length > 1) {
    const panes = s.panes.filter((_, k) => k !== pane);
    return withPanes(s, panes, s.pane > pane ? s.pane - 1 : s.pane === pane ? 0 : s.pane);
  }
  return withPanes(s, setPane(s.panes, pane, { tabs, active: Math.max(0, active) }));
};

const mapTabs = (s: State, f: (d: Doc) => Doc): State =>
  settle({ ...s, panes: s.panes.map((p) => ({ ...p, tabs: p.tabs.map((t) => ({ ...t, open: t.open.map(f) })) })) });

const moved = (path: string, from: string, to: string) => (path === from ? to : path.startsWith(from + "/") ? to + path.slice(from.length) : path);

const ancestors = (path: string, root: string): string[] => {
  const out: string[] = [];
  let d = path.slice(0, path.lastIndexOf("/"));
  while (d.length > root.length && d.startsWith(root + "/")) {
    out.push(d);
    d = d.slice(0, d.lastIndexOf("/"));
  }
  return out;
};

export const templateWorkspacePath = (libraryDir: string): string | null =>
  libraryDir ? libraryDir.replace(/\/+$/, "") + "/templates" : null;

export const workspaceSettings = (config: { workspaces: string[]; libraryDir: string }): Extract<Action, { type: "workspaces" }> =>
  ({ type: "workspaces", workspaces: config.workspaces, templateWorkspace: templateWorkspacePath(config.libraryDir) });

/** Roots for editor operations. The registered workspace list stays separate. */
export const editingWorkspaces = (s: State): string[] =>
  s.templateWorkspace && s.workspace === s.templateWorkspace ? [...s.workspaces, s.templateWorkspace] : s.workspaces;

export const reduce = (s: State, a: Action): State => {
  const next = step(s, a);
  if (next === s) return s;
  const followed = follow(s, next, a);
  return followed === next.followed ? next : { ...next, followed };
};

const step = (s: State, a: Action): State => {
  switch (a.type) {
    case "workspaces": {
      const templateWorkspace = a.templateWorkspace === undefined ? s.templateWorkspace : a.templateWorkspace;
      const workspace = s.workspace && (s.workspace === templateWorkspace || a.workspaces.includes(s.workspace))
        ? s.workspace
        : (a.workspaces[0] ?? null);
      const next = { ...s, workspaces: a.workspaces, templateWorkspace, workspace };
      return s.templateWorkspace !== null && s.workspace === s.templateWorkspace && s.workspace !== workspace
        ? step(next, { type: "workspace", path: workspace })
        : next;
    }
    case "openTemplateWorkspace":
      return a.path === s.templateWorkspace && a.path !== s.workspace ? step(s, { type: "workspace", path: a.path }) : s;
    case "workspace":
      return settle({ ...s, workspace: a.path, panes: [{ tabs: [], active: 0 }], pane: 0, selected: [], anchor: null });
    case "open":
    case "openFromDiff": {
      const destination = a.type === "openFromDiff" ? a.destination : null;
      if (destination && !canOpenFromDiff(s, destination, a.docs[0]?.path ?? "")) return s;
      // opening shows the files down to each sheet in the tree
      const expanded = new Set(s.expanded);
      for (const d of a.docs) if (d.workspace) ancestors(d.path, d.workspace).forEach((p) => expanded.add(p));
      const tree = {
        expanded: [...expanded],
        selected: a.docs.length > 1 ? a.docs.map((d) => d.path) : [],
        anchor: a.docs.length === 1 ? a.docs[0].path : s.anchor,
      };
      // a sheet shown in a sheet window is not opened here; its window is brought forward instead (docs/adr/0196)
      if (a.docs.some((d) => windowOfPath(s, d.path))) return s;
      // a sheet opens once: one already open (alone or among chapters) is selected where it is
      const other = a.type === "open" && a.otherPane && a.docs.length === 1;
      if (a.docs.length === 1) {
        const at = findDoc(s, a.docs[0].path);
        if (at) {
          if (destination && (at.pane !== destination.targetPane || s.panes[at.pane].tabs[at.tab].id !== destination.targetId)) return s;
          const existing = select(s, at.pane, at.tab, at.doc);
          return { ...(other && at.pane === s.pane ? step(existing, { type: "split" }) : existing), ...tree };
        }
      } else {
        const same = s.panes.flatMap((p, pi) => p.tabs.flatMap((t, ti) => (t.open.map((d) => d.path).join("\n") === a.docs.map((d) => d.path).join("\n") ? [{ pi, ti }] : [])))[0];
        if (same) return { ...select(s, same.pi, same.ti, 0), ...tree };
      }
      // chapters opened together leave the tabs they were in on their own
      let base = s;
      if (a.docs.length > 1)
        for (const d of a.docs) {
          const at = findDoc(base, d.path);
          if (!at) continue;
          const t = base.panes[at.pane].tabs[at.tab];
          const rest = t.open.filter((x) => x.path !== d.path);
          base = rest.length
            ? withPanes(base, setPane(base.panes, at.pane, { ...base.panes[at.pane], tabs: base.panes[at.pane].tabs.map((x, k) => (k === at.tab ? { ...x, open: rest, focus: 0 } : x)) }))
            : removeTab(base, at.pane, at.tab);
        }
      const tab: Content = { open: a.docs, focus: 0, plot: null, preview: false, diff: false };
      if (other) {
        const pane = 1 - s.pane;
        const there = s.panes[pane] ? select(s, pane, s.panes[pane].active)
          : withPanes(s, [...s.panes, { active: 0, tabs: [] }], pane);
        return { ...addTab(there, tab), ...tree };
      }
      return { ...(destination ? placeDiff(base, tab, a.newTab, destination) : place(base, tab, a.newTab)), ...tree };
    }
    case "close":
      if (!activeTab(s)) return s;
      return { ...removeTab(s, s.pane, s.panes[s.pane]?.active ?? 0), selected: [] };
    case "closeTab":
      return removeTab(s, a.pane, a.index);
    case "selectTab":
      return s.panes[a.pane] && a.index >= 0 && a.index < s.panes[a.pane].tabs.length && !s.panes[a.pane].tabs[a.index].window ? select(s, a.pane, a.index) : s;
    case "selectPane":
      return a.pane >= 0 && a.pane < s.panes.length && a.pane !== s.pane ? withPanes(s, s.panes, a.pane) : s;
    case "cycleTab": {
      const p = s.panes[s.pane];
      if (p.tabs.filter((t) => !t.window).length < 2) return s;
      let k = p.active;
      do k = (k + a.dir + p.tabs.length) % p.tabs.length;
      while (p.tabs[k].window);
      return select(s, s.pane, k);
    }
    case "moveTab": {
      const src = s.panes[a.from.pane];
      const t = src?.tabs[a.from.index];
      if (!t || !s.panes[a.to.pane]) return s;
      let panes = setPane(s.panes, a.from.pane, { tabs: src.tabs.filter((_, k) => k !== a.from.index), active: 0 });
      const dst = panes[a.to.pane];
      const at = Math.max(0, Math.min(a.to.index, dst.tabs.length));
      panes = setPane(panes, a.to.pane, { tabs: [...dst.tabs.slice(0, at), t, ...dst.tabs.slice(at)], active: at });
      // the source pane keeps its selection on the same tab where it can
      if (a.from.pane !== a.to.pane) {
        const left = panes[a.from.pane];
        const keep = src.active > a.from.index ? src.active - 1 : Math.min(src.active, left.tabs.length - 1);
        panes = setPane(panes, a.from.pane, { ...left, active: Math.max(0, keep) });
        if (!left.tabs.length && panes.length > 1) return withPanes(s, panes.filter((_, k) => k !== a.from.pane), a.to.pane > a.from.pane ? a.to.pane - 1 : a.to.pane);
      }
      return withPanes(s, panes, a.to.pane);
    }
    case "split": {
      const p = s.panes[s.pane];
      const t = activeTab(s);
      if (!t) return s;
      if (s.panes.length === 1) {
        if (p.tabs.length < 2) return s;
        const left = { tabs: p.tabs.filter((_, k) => k !== p.active), active: Math.min(p.active, p.tabs.length - 2) };
        return withPanes(s, [left, { tabs: [t], active: 0 }], 1);
      }
      const other = 1 - s.pane;
      return reduce(s, { type: "moveTab", from: { pane: s.pane, index: p.active }, to: { pane: other, index: s.panes[other].tabs.length } });
    }
    case "focusDoc": {
      const at = findDoc(s, a.path);
      if (!at || s.panes[at.pane].tabs[at.tab].window) return s;
      const p = s.panes[at.pane];
      return at.pane === s.pane && at.tab === p.active && p.tabs[at.tab].focus === at.doc ? s : select(s, at.pane, at.tab, at.doc);
    }
    case "restoreTabs": {
      if (!a.panes.length) return s;
      let seq = s.seq;
      const panes = a.panes.map((p) => {
        const tabs = p.tabs.map((t) => ({ ...t, preview: !!t.preview, diff: !!t.diff, id: seq++ }));
        // a tab kept with a sheet window's mark waits for the window, not shown (docs/adr/0196)
        const want = Math.max(0, Math.min(p.active, p.tabs.length - 1));
        return { active: Math.max(0, nearestShown(tabs, want)), tabs };
      });
      return withPanes({ ...s, seq }, panes, a.pane);
    }
    case "focus":
      return a.index >= 0 && a.index < s.open.length ? select(s, s.pane, s.panes[s.pane].active, a.index) : s;
    case "edit":
      return mapTabs(s, (d) => (d.path === a.path ? { ...d, text: a.text } : d));
    case "saved":
      return mapTabs(s, (d) => (d.path === a.path ? { ...d, saved: a.text } : d));
    case "projectInitialized":
      return mapTabs(s, (doc) => doc.path.startsWith(a.root + "/") ? { ...doc, project: a.root, grid: a.grid } : doc);
    case "moveGrids":
      return mapTabs(s, (d) => d.project && a.grids[d.project] ? { ...d, grid: a.grids[d.project] } : d);
    case "move":
    case "rename": {
      const panes = s.panes.map((p) => ({ ...p, tabs: p.tabs.map((t) => ({
        ...t,
        open: t.open.map((d) => {
          // a sheet whose moved file no longer matches stays where it was (docs/adr/0108)
          if (a.type === "move" && a.keep?.includes(d.path)) return d;
          const path = moved(d.path, a.from, a.to);
          const project = a.type === "move" && path !== d.path ? projectOf(path, a.projects) : d.project && moved(d.project, a.from, a.to);
          return {
            ...d, path, project,
            grid: a.type === "move" && project !== d.project
              ? (project && a.grids[project]) || { chars: 40, lines: 16, vertical: false }
              : d.grid,
          };
        }),
        plot: t.plot && moved(t.plot, a.from, a.to),
      })) }));
      return {
        ...withPanes(s, panes),
        selected: s.selected.map((p) => moved(p, a.from, a.to)),
        anchor: s.anchor && moved(s.anchor, a.from, a.to),
        expanded: s.expanded.map((p) => moved(p, a.from, a.to)),
      };
    }
    case "select":
      return { ...s, selected: a.paths, anchor: a.anchor === undefined ? s.anchor : a.anchor };
    case "sidebarPanel":
      // the same icon again folds the sidebar
      return s.sidebarPanel === a.panel && s.showSidebar ? { ...s, showSidebar: false } : { ...s, sidebarPanel: a.panel, showSidebar: true };
    case "rightSidebarPanel":
      return { ...s, rightSidebarPanel: a.panel, showRightSidebar: true };
    case "toggleRightSidebar":
      return { ...s, showRightSidebar: !s.showRightSidebar };
    case "previewMode":
      return { ...s, previewMode: a.mode };
    case "composeMode":
      return s.composeMode === a.mode ? s : { ...s, composeMode: a.mode };
    case "vertical":
      return { ...s, vertical: a.on };
    case "expand": {
      const has = s.expanded.includes(a.path);
      if (has === a.on) return s;
      return { ...s, expanded: a.on ? [...s.expanded, a.path] : s.expanded.filter((p) => p !== a.path) };
    }
    case "collapseAll":
      return { ...s, expanded: [] };
    case "plot": {
      if (!a.project) return s.plot ? replaceActive(s, { open: [], focus: 0, plot: null, preview: false, diff: false }) : s;
      const at = s.panes.flatMap((p, pi) => p.tabs.flatMap((t, ti) => (t.plot === a.project ? [{ pi, ti }] : [])))[0];
      if (at) return { ...select(s, at.pi, at.ti), selected: [] };
      const tab: Content = { open: [], focus: 0, plot: a.project, preview: false, diff: false };
      return { ...place(s, tab, a.newTab), selected: [] };
    }
    case "plotFromDiff": {
      const d = a.destination;
      if (!validDiffDestination(s, d)) return s;
      const existing = s.panes.flatMap((p, pi) => p.tabs.flatMap((t, ti) => (t.plot === a.project ? [{ pi, ti, id: t.id }] : [])))[0];
      if (existing) return existing.pi === d.targetPane && existing.id === d.targetId ? { ...select(s, existing.pi, existing.ti), selected: [] } : s;
      if (d.targetId !== null && !isSheetTab(s.panes[d.targetPane].tabs.find((t) => t.id === d.targetId))) return s;
      const tab: Content = { open: [], focus: 0, plot: a.project, preview: false, diff: false };
      return { ...placeDiff(s, tab, a.newTab, d), selected: [] };
    }
    case "showPreview": {
      // with no tab there is nothing to show (docs/adr/0087)
      if (!previewAvailable(s)) return s;
      const m = a.mode ? { ...s, previewMode: a.mode } : s;
      const at = m.panes.flatMap((p, pi) => p.tabs.flatMap((t, ti) => (t.preview ? [{ pi, ti }] : [])))[0];
      // the selected pane stays; the preview tab is selected in its own pane
      if (at) return withPanes(m, setPane(m.panes, at.pi, { ...m.panes[at.pi], active: at.ti }));
      const t: Tab = { open: [], focus: 0, plot: null, preview: true, diff: false, id: m.seq };
      const n = { ...m, seq: m.seq + 1 };
      if (n.panes.length === 1) return withPanes(n, [...n.panes, { tabs: [t], active: 0 }]);
      const other = 1 - n.pane;
      const p = n.panes[other];
      return withPanes(n, setPane(n.panes, other, { tabs: [...p.tabs, t], active: p.tabs.length }));
    }
    case "showLibrary": {
      const existing = findLibraryTab(s);
      if (existing) return select(s, existing.pane, existing.index);
      const tab: Content = { open: [], focus: 0, plot: null, preview: false, diff: false, library: true };
      if (!a.location || !s.panes[a.location.pane]) return addTab(s, tab);
      const { pane, index } = a.location;
      const current = s.panes[pane];
      const at = Math.min(index, current.tabs.length);
      const tabs = [...current.tabs.slice(0, at), { ...tab, id: s.seq }, ...current.tabs.slice(at)];
      return withPanes({ ...s, seq: s.seq + 1 }, setPane(s.panes, pane, { tabs, active: at }), pane);
    }
    case "hideLibrary": {
      const existing = findLibraryTab(s);
      if (!existing) return s;
      const { pane, index } = existing;
      // A temporary move out of the editor must preserve even an empty split pane.
      const prior = s.panes[pane];
      const tabs = prior.tabs.filter((_, i) => i !== index);
      const active = Math.max(0, Math.min(prior.active - Number(index < prior.active), tabs.length - 1));
      return withPanes(s, setPane(s.panes, pane, { tabs, active }));
    }
    case "detachTab": {
      for (const [pane, p] of s.panes.entries()) {
        const index = p.tabs.findIndex((t) => t.id === a.id);
        if (index < 0) continue;
        const tabs = p.tabs.filter((_, i) => i !== index);
        const active = Math.max(0, Math.min(p.active - Number(index < p.active), tabs.length - 1));
        return withPanes(s, setPane(s.panes, pane, { tabs, active }));
      }
      return s;
    }
    case "attachTab": {
      const pane = s.panes[a.at.pane] ? a.at.pane : s.pane;
      const current = s.panes[pane];
      const at = pane === a.at.pane ? Math.max(0, Math.min(a.at.index, current.tabs.length)) : current.tabs.length;
      const tabs = [...current.tabs.slice(0, at), { ...a.tab, id: s.seq }, ...current.tabs.slice(at)];
      return withPanes({ ...s, seq: s.seq + 1 }, setPane(s.panes, pane, { tabs, active: at }), pane);
    }
    case "markWindow": {
      const at = locate(s, a.id);
      if (!at) return s;
      const p = s.panes[at.pane];
      const tabs = p.tabs.map((t, k) => (k === at.tab ? { ...t, window: a.token } : t));
      // the selection goes to the nearest tab still shown; with none, the pane shows nothing
      const active = p.active === at.tab ? Math.max(0, nearestShown(tabs, at.tab)) : p.active;
      return withPanes(s, setPane(s.panes, at.pane, { tabs, active }));
    }
    case "unmarkWindow": {
      for (const [pi, p] of s.panes.entries()) {
        const k = p.tabs.findIndex((t) => t.window === a.token);
        if (k < 0) continue;
        const tabs = p.tabs.map((t, j) => (j === k ? (({ window: _, ...rest }) => rest)(t) : t));
        return withPanes(s, setPane(s.panes, pi, { tabs, active: k }), pi);
      }
      return s;
    }
    case "windowFocus": {
      for (const [pi, p] of s.panes.entries()) {
        const k = p.tabs.findIndex((t) => t.window === a.token);
        if (k < 0) continue;
        const focus = p.tabs[k].open.findIndex((d) => d.path === a.path);
        if (focus < 0 || focus === p.tabs[k].focus) return s;
        return withPanes(s, setPane(s.panes, pi, { ...p, tabs: p.tabs.map((t, j) => (j === k ? { ...t, focus } : t)) }));
      }
      return s;
    }
    case "adoptWindow": {
      const texts = new Map(a.docs.map((d) => [d.path, d.text]));
      const focus = Math.max(0, Math.min(a.focus, a.docs.length - 1));
      // the tab marked with the window, or the tab with the same sheets
      const same = (t: Tab) => t.window === a.token || (t.open.length > 0 && t.open.map((d) => d.path).join("\n") === a.docs.map((d) => d.path).join("\n"));
      for (const [pi, p] of s.panes.entries()) {
        const k = p.tabs.findIndex(same);
        if (k < 0) continue;
        const tabs = p.tabs.map((t, j) => (j === k ? { ...t, window: a.token, focus, open: t.open.map((d) => ({ ...d, text: texts.get(d.path) ?? d.text })) } : t));
        const active = p.active === k ? Math.max(0, nearestShown(tabs, k)) : p.active;
        return withPanes(s, setPane(s.panes, pi, { tabs, active }));
      }
      // a sheet open in another tab here leaves it: a sheet is shown in one window only (I2)
      let base = s;
      for (const d of a.docs) {
        const at = findDoc(base, d.path);
        if (!at) continue;
        const t = base.panes[at.pane].tabs[at.tab];
        const rest = t.open.filter((x) => x.path !== d.path);
        base = rest.length
          ? withPanes(base, setPane(base.panes, at.pane, { ...base.panes[at.pane], tabs: base.panes[at.pane].tabs.map((x, k) => (k === at.tab ? { ...x, open: rest, focus: 0 } : x)) }))
          : removeTab(base, at.pane, at.tab);
      }
      const p = base.panes[base.pane];
      const t: Tab = { id: base.seq, open: a.docs, focus, plot: null, preview: false, diff: false, window: a.token };
      return withPanes({ ...base, seq: base.seq + 1 }, setPane(base.panes, base.pane, { ...p, tabs: [...p.tabs, t] }));
    }
    case "showFontSpecimen": {
      for (const [pane, p] of s.panes.entries()) {
        const index = p.tabs.findIndex(t => t.fontSpecimen?.project === a.font.project && t.fontSpecimen.path === a.font.path);
        if (index >= 0) return select(s, pane, index);
      }
      return addTab(s, { open: [], focus: 0, plot: null, preview: false, diff: false, fontSpecimen: a.font });
    }
    case "showDiff": {
      const at = findDiff(s);
      if (!a.snapshot && !diffAvailable(s) && !at) return s;
      if (!at) return addTab(s, { ...DIFF, snapshot: a.snapshot });
      const p = s.panes[at.pi];
      const tabs = p.tabs.map((t, i) => i === at.ti ? { ...t, snapshot: a.snapshot } : t);
      return select(withPanes(s, setPane(s.panes, at.pi, { ...p, tabs })), at.pi, at.ti);
    }
    case "replaceDiffSnapshot": {
      const at = findDiff(s);
      if (!at) return s;
      const p = s.panes[at.pi];
      if (p.tabs[at.ti].snapshot !== a.previous) return s;
      const tabs = p.tabs.map((t, i) => i === at.ti ? { ...t, snapshot: a.snapshot } : t);
      return withPanes(s, setPane(s.panes, at.pi, { ...p, tabs }));
    }
    case "showDiffAfterApply": {
      if (!diffAvailable(s)) return s;
      const at = findDiff(s);
      if (at) {
        const p = s.panes[at.pi];
        const tabs = p.tabs.map((t, i) => i === at.ti ? { ...t, snapshot: undefined } : t);
        s = withPanes(s, setPane(s.panes, at.pi, { ...p, tabs }));
      }
      const other = 1 - s.pane;
      // in the pane not selected: selected there; the selected pane stays
      if (at && at.pi !== s.pane) return withPanes(s, setPane(s.panes, at.pi, { ...s.panes[at.pi], active: at.ti }));
      // the only tab of the selected pane: selected without moving
      if (at && s.panes[at.pi].tabs.length === 1) return select(s, at.pi, at.ti);
      // in the selected pane: moved to the end of the other pane (made on the right when there is one pane)
      const src = s.panes[s.pane];
      const keep = at ? (src.active > at.ti ? src.active - 1 : src.active === at.ti ? Math.min(at.ti, src.tabs.length - 2) : src.active) : src.active;
      const left: Pane = at ? { tabs: src.tabs.filter((_, k) => k !== at.ti), active: Math.max(0, keep) } : src;
      const t: Tab = at ? src.tabs[at.ti] : { ...DIFF, id: s.seq };
      const n = at ? s : { ...s, seq: s.seq + 1 };
      const panes = setPane(n.panes, n.pane, left);
      if (panes.length === 1) return withPanes(n, [...panes, { tabs: [t], active: 0 }]);
      const p = panes[other];
      return withPanes(n, setPane(panes, other, { tabs: [...p.tabs, t], active: p.tabs.length }));
    }
    case "modal":
      return s.modal === a.on ? s : { ...s, modal: a.on };
  }
};

const DIFF: Content = { open: [], focus: 0, plot: null, preview: false, diff: true };

/** Where the diff tab is: at most one in the window (docs/adr/0088). */
const findDiff = (s: State) => s.panes.flatMap((p, pi) => p.tabs.flatMap((t, ti) => (t.diff ? [{ pi, ti }] : [])))[0] ?? null;

/** The sheets of every tab of every pane. */
export const allDocs = (s: State): Doc[] => s.panes.flatMap((p) => p.tabs.flatMap((t) => t.open));

/** The active library presentation when it is shown in the editor. */
export const findLibraryTab = (s: State): { pane: number; index: number } | null => {
  for (const [pane, p] of s.panes.entries()) {
    const index = p.tabs.findIndex((tab) => tab.library);
    if (index >= 0) return { pane, index };
  }
  return null;
};

/** The sheets with changes to save before a tab closes. */
export const closeTarget = (s: State, pane: number, index: number): Doc[] => (s.panes[pane]?.tabs[index]?.open ?? []).filter((d) => d.text !== d.saved);

/** The tabs as kept in config.json's ui: sheet paths, a plot's project (docs/adr/0024), the preview tab (docs/adr/0087), or the diff tab (docs/adr/0088). */
/** A sheet tab moved to a sheet window keeps the window's token (docs/adr/0196), except when Aleph quits. */
export type TabUi = { paths: string[]; focus: number; window?: string } | { plot: string } | { preview: true } | { diff: true };
export type TabsUi = { pane: number; panes: { active: number; tabs: TabUi[] }[] };

/** With `quitting`, the tabs moved to sheet windows are written without their marks: the next launch shows them as tabs (docs/adr/0196). */
export const writeTabs = (s: State, quitting = false): TabsUi => ({
  pane: s.pane,
  panes: s.panes.map(p => {
    const tabs = p.tabs.filter(t => !t.fontSpecimen && !t.library).map((t): TabUi =>
      t.preview ? { preview: true } : t.diff ? { diff: true } : t.plot ? { plot: t.plot }
        : { paths: t.open.map(d => d.path), focus: t.focus, ...(t.window && !quitting ? { window: t.window } : {}) });
    const beforeActive = p.tabs.slice(0, p.active).filter(t => !t.fontSpecimen && !t.library).length;
    return { active: Math.min(beforeActive, Math.max(0, tabs.length - 1)), tabs };
  }),
});

const isStrs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

export const readTabs = (v: unknown): TabsUi | null => {
  const r = v as TabsUi | null | undefined;
  if (!r || typeof r !== "object" || !Array.isArray(r.panes) || typeof r.pane !== "number") return null;
  const read = r.panes.flatMap((p) => {
    if (!p || typeof p !== "object" || !Array.isArray(p.tabs)) return [];
    const tabs = p.tabs.flatMap((t): TabUi[] =>
      t && typeof t === "object" && "preview" in t && t.preview === true
        ? [{ preview: true }]
        : t && typeof t === "object" && "diff" in t && t.diff === true
          ? [{ diff: true }]
          : t && typeof t === "object" && "plot" in t && typeof t.plot === "string"
          ? [{ plot: t.plot }]
          : t && typeof t === "object" && "paths" in t && isStrs(t.paths) && t.paths.length
            ? [{ paths: t.paths, focus: typeof t.focus === "number" ? t.focus : 0, ...("window" in t && typeof t.window === "string" && /^[0-9a-f]{32}$/.test(t.window) ? { window: t.window } : {}) }]
            : [],
    );
    return [{ active: typeof p.active === "number" ? p.active : 0, tabs }];
  });
  // one preview tab and one diff tab at most: the first of each is kept (docs/adr/0087, docs/adr/0088)
  const firstOf = (key: "preview" | "diff") => read.flatMap((p, pi) => p.tabs.flatMap((t, ti) => (key in t ? [{ pi, ti }] : [])))[0];
  const first = { preview: firstOf("preview"), diff: firstOf("diff") };
  const panes = read.map((p, pi) => {
    const keep = (t: TabUi, ti: number) =>
      (["preview", "diff"] as const).every((key) => !(key in t) || (first[key].pi === pi && first[key].ti === ti));
    const before = p.tabs.filter((t, ti) => ti < p.active && !keep(t, ti)).length;
    return { active: p.active - before, tabs: p.tabs.filter(keep) };
  });
  return panes.length ? { pane: r.pane, panes } : null;
};

/** The tabs with the sheets that no longer exist dropped, and the selections kept in range. */
export const dropMissing = (t: TabsUi, exists: (path: string) => boolean): TabsUi => {
  const panes = t.panes
    .map((p) => {
      const kept = p.tabs.flatMap((x, k): { x: TabUi; k: number }[] => {
        if (!("paths" in x)) return [{ x, k }];
        const paths = x.paths.filter(exists);
        return paths.length ? [{ x: { ...x, paths, focus: Math.min(x.focus, paths.length - 1) }, k }] : [];
      });
      // the selected tab, or the one that took its place (its right neighbour, as when a tab closes)
      const before = kept.filter((y) => y.k < p.active).length;
      return { active: Math.max(0, Math.min(before, kept.length - 1)), tabs: kept.map((y) => y.x) };
    })
    .filter((p, k, all) => p.tabs.length || all.length === 1);
  return { pane: Math.max(0, Math.min(t.pane, panes.length - 1)), panes: panes.length ? panes : [{ active: 0, tabs: [] }] };
};

/** The selected tab's focused sheet: what the editor's commands, saving and the like act on. */
export const focused = (s: State): Doc | null => s.open[s.focus] ?? null;

/**
 * The sheets shown by the toolbar, the right sidebar, the status bar and the preview tab (docs/adr/0087):
 * the selected tab's when it holds sheets, else the followed tab's, else none.
 */
export const shown = (s: State): { open: Doc[]; focus: number } => {
  const sel = activeTab(s);
  if (isSheetTab(sel)) return { open: sel.open, focus: sel.focus };
  const at = s.followed === null ? null : locate(s, s.followed);
  const t = at ? s.panes[at.pane].tabs[at.tab] : null;
  return t ? { open: t.open, focus: t.focus } : { open: [], focus: 0 };
};

/** The focused sheet of `shown(s)`: the followed sheet while the preview tab is selected. */
export const shownDoc = (s: State): Doc | null => {
  const x = shown(s);
  return x.open[x.focus] ?? null;
};

/** Whether view.diff and the ribbon's diff button can run: there is a workspace (docs/adr/0088). */
export const diffAvailable = (s: State): boolean => s.workspace !== null;

/** Whether the selected tab of the selected pane is the diff tab: the ribbon's button is on (docs/adr/0088). */
export const diffSelected = (s: State): boolean => !!activeTab(s)?.diff;

/** Whether preview.plain and the toolbar's preview button can run: some tab is open (docs/adr/0087). */
export const previewAvailable = (s: State): boolean => s.panes.some((p) => p.tabs.some(t => !t.fontSpecimen));

/** Whether preview.pages can run: some tab is open and the shown sheet is a chapter of Golem (docs/adr/0087). */
export const pagesAvailable = (s: State): boolean => previewAvailable(s) && shownDoc(s)?.kind === "gm";

/** previewMode as kept in config.json's ui: "plain" or "pages"; anything else ("none" included) is "plain" (docs/adr/0087). */
export const readPreviewMode = (v: unknown): PreviewMode => (v === "plain" || v === "pages" ? v : "plain");

export const dirty = (d: Doc) => d.text !== d.saved;

export type Store = {
  get: () => State;
  dispatch: (a: Action) => void;
  subscribe: (f: (s: State, prev: State, action: Action) => void) => () => void;
};

export const createStore = (init: State = initialState()): Store => {
  let state = init;
  const subs = new Set<(s: State, prev: State, action: Action) => void>();
  return {
    get: () => state,
    dispatch: (a) => {
      const prev = state;
      state = reduce(state, a);
      if (state !== prev) subs.forEach((f) => f(state, prev, a));
    },
    subscribe: (f) => (subs.add(f), () => subs.delete(f)),
  };
};
