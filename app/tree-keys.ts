// The file tree's keys (docs/adr/0184): the one row that holds the focus, where the arrows move
// it, which row's right-click menu item a key runs, and the gate that runs a clipboard key once
// when both its keydown and its ClipboardEvent arrive. Pure, so that node --test runs it.
import { dirname, rel } from "./path.ts";
import { FONT_KINDS, kindOf, projectOf } from "./workspace.ts";

/** A row as the keys see it. */
export type NavRow = { path: string; dir: boolean; open: boolean; depth: number };

/** The row that holds the tree's one tab stop (I1): the current one while shown, else the first; none without rows. */
export const rovingFocus = (paths: readonly string[], current: string | null): string | null =>
  current !== null && paths.includes(current) ? current : (paths[0] ?? null);

export type NavKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
export type NavStep = { focus: string } | { expand: string; on: boolean } | null;

/**
 * Where an arrow takes the focus: ↑↓ to the row before and after; → opens a closed folder and goes
 * to an open folder's first child; ← closes an open folder and goes from anything else to its parent.
 */
export const navigate = (rows: readonly NavRow[], current: string | null, key: NavKey): NavStep => {
  const i = rows.findIndex((r) => r.path === current);
  if (i < 0) return null;
  const r = rows[i];
  const next = rows[i + 1];
  switch (key) {
    case "ArrowUp":
      return i > 0 ? { focus: rows[i - 1].path } : null;
    case "ArrowDown":
      return next ? { focus: next.path } : null;
    case "ArrowRight":
      if (!r.dir) return null;
      if (!r.open) return { expand: r.path, on: true };
      return next && next.depth > r.depth ? { focus: next.path } : null;
    case "ArrowLeft": {
      if (r.dir && r.open) return { expand: r.path, on: false };
      const parent = rows.slice(0, i).reverse().find((p) => p.depth < r.depth);
      return parent ? { focus: parent.path } : null;
    }
  }
};

export type TreeOp = "copy" | "cut" | "paste" | "rename" | "trash";

/** The right-click menu's item that each key runs (I2). */
export const MENU_LABELS: Record<TreeOp, string> = {
  copy: "コピー",
  cut: "切り取り",
  paste: "貼り付け",
  rename: "名前を変える",
  trash: "ゴミ箱に移す",
};

export type MenuTarget = { path: string; dir: boolean; op: TreeOp };

/**
 * The row whose menu item a key runs: the focused row; for ⌘V on a file, its parent folder. A paste
 * into a workspace's root is not offered (docs/adr/0109), so it is null there, as without a focus (I3).
 */
export const menuTarget = (op: TreeOp, focus: { path: string; dir: boolean } | null, workspaces: readonly string[]): MenuTarget | null => {
  if (!focus) return null;
  if (op !== "paste") return { ...focus, op };
  const dir = focus.dir ? focus.path : dirname(focus.path);
  return workspaces.includes(dir) ? null : { path: dir, dir: true, op };
};

type Item = { label: string; disabled?: boolean; run: () => void };
/** A menu's item, or "-" for a separator. */
export type TreeMenuItem = Item | "-";

/** Runs the item the target's own right-click menu offers; false when the menu offers none. */
export const runMenuOp = <C>(menus: readonly ((path: string, dir: boolean, ctx: C) => TreeMenuItem[])[], target: MenuTarget | null, ctx?: C): boolean => {
  if (!target) return false;
  const item = menus.flatMap((f) => f(target.path, target.dir, ctx as C)).find((i): i is Item => i !== "-" && i.label === MENU_LABELS[target.op] && !i.disabled);
  item?.run();
  return !!item;
};

/** ⌘A: every row shown. */
export const selectAllPaths = (rows: readonly { path: string }[]): string[] => rows.map((r) => r.path);

export type ClipKind = "copy" | "cut" | "paste";

/** The clipboard operation of a stroke: ⌘C, ⌘X, ⌘V only. */
export const clipKindOf = (stroke: string | null): ClipKind | null =>
  stroke === "Mod-c" ? "copy" : stroke === "Mod-x" ? "cut" : stroke === "Mod-v" ? "paste" : null;

/**
 * A press of ⌘C, ⌘X or ⌘V may arrive as a keydown, as a ClipboardEvent, or as both (I4). The gate
 * runs the first of a press and drops the other kind of event of the same operation that follows
 * within `within` milliseconds; two events of the same kind are two presses.
 */
export const createClipboardGate = (within = 500) => {
  let last: { kind: ClipKind; source: "key" | "event"; at: number } | null = null;
  return (kind: ClipKind, source: "key" | "event", now: number): boolean => {
    if (last && last.kind === kind && last.source !== source && now - last.at <= within) {
      last = null;
      return false;
    }
    last = { kind, source, at: now };
    return true;
  };
};

/** A font row's specimen tab (docs/adr/0127) by its project and the path in it; null outside a project or for no font (I6). */
export const fontRowClick = (path: string, projects: readonly string[]): { project: string; path: string } | null => {
  if (!FONT_KINDS.includes(kindOf(path))) return null;
  const project = projectOf(path, [...projects]);
  return project ? { project, path: rel(project, path) } : null;
};
