// Shared library assets moved to Aleph's trash from the library's context menu
// (Aleph ADR 0173). Pure, so that node --test can run it; Rust resolves, moves
// and restores the asset.
import type { LibraryEntry } from "./library-view-model.ts";
import type { MenuItem } from "./ui/dom.ts";

export type TrashTarget = { path: string; name: string; library: string };
export type TrashPlan = { name: string; relative: string; files: number; revision: string };
export type TrashRow = { entry?: LibraryEntry; template?: { name: string; path: string } } | null;

/** The right-clicked row's shared asset; null for any other row, or without a shared library. */
export const libraryTrashTarget = (row: TrashRow, library: string | null): TrashTarget | null => {
  if (!row || !library) return null;
  if (row.template) return { path: row.template.path, name: row.template.name, library };
  const entry = row.entry;
  if (!entry || !entry.shared || entry.kind === "aleph" || entry.declaration) return null;
  return { path: entry.path, name: entry.name, library };
};

export const libraryTrashMenu = (target: TrashTarget | null, run: (target: TrashTarget) => void): MenuItem[] =>
  target ? [{ label: "ゴミ箱に移す", run: () => run(target) }] : [];

export const libraryTrashPrompt = (name: string) =>
  `「${name}」をゴミ箱に移しますか。共有ライブラリから外れ、このアセットを参照するプロジェクトでは使えなくなることがあります。`;

export type TrashDeps = {
  openSheets: () => Promise<string[]>;
  plan: (args: { library: string; asset: string; open: string[] }) => Promise<TrashPlan>;
  confirm: (message: string) => Promise<boolean>;
  trash: (args: { library: string; asset: string; revision: string; open: string[] }) => Promise<{ id: string }>;
};

/** Checks, asks, and moves the one target; a refusal from Rust is thrown. */
export async function trashLibraryAsset(target: TrashTarget, deps: TrashDeps): Promise<{ status: "cancelled" } | { status: "moved"; id: string }> {
  const open = await deps.openSheets();
  const plan = await deps.plan({ library: target.library, asset: target.path, open });
  if (!(await deps.confirm(libraryTrashPrompt(plan.name)))) return { status: "cancelled" };
  const entry = await deps.trash({ library: target.library, asset: target.path, revision: plan.revision, open: await deps.openSheets() });
  return { status: "moved", id: entry.id };
}
