// Path and ownership rules for a drop from a tree row (ADR 0100).
import { basename, dirname } from "./path.ts";
import { canRenameTreeItem } from "./tree-rename.ts";
import { projectOf, workspaceOf } from "./workspace.ts";

export const withinMove = (path: string, from: string) => path === from || path.startsWith(from + "/");
export const movedPath = (path: string, from: string, to: string) => withinMove(path, from) ? to + path.slice(from.length) : path;

export type TreeDrop = { kind: "move"; to: string } | { kind: "noop" } | { kind: "invalid"; reason: string };

export const treeDrop = (from: string, dir: string, workspace: string, workspaces: string[], projects: string[]): TreeDrop => {
  if (workspaceOf(from, workspaces) !== workspace || workspaceOf(dir, workspaces) !== workspace)
    return { kind: "invalid", reason: "warning[A03026]: ほかのワークスペースへは移せません。同じワークスペースの中のフォルダに落としてください" };
  if (!canRenameTreeItem(from, workspaces, projects))
    return { kind: "invalid", reason: "warning[A03027]: ワークスペースそのものと、プロジェクト直下の設定ファイルは移せません。ほかの項目をドラッグしてください" };
  if (withinMove(dir, from)) return { kind: "invalid", reason: "warning[A03028]: 項目を、それ自身かその中へは移せません。ほかのフォルダに落としてください" };
  if (dirname(from) === dir) return { kind: "noop" };
  if ((projects.includes(dir) || projectOf(dir, projects)) && projects.some((p) => withinMove(p, from)))
    return { kind: "invalid", reason: "warning[A03029]: プロジェクトを含む項目は、ほかのプロジェクトの中へ移せません。プロジェクトの外のフォルダに落としてください" };
  return { kind: "move", to: dir + "/" + basename(from) };
};
