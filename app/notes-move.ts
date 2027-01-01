// Move the metadata keys alongside a move of sheets (ADR 0100).
import { rel } from "./path.ts";
import { movedPath, withinMove } from "./tree-move.ts";
import { projectOf, projectsAround } from "./workspace.ts";

export type MoveMetadata = { path: string; before: string | null; after: string };

/**
 * The roots whose files a move may change, none outside the workspace. `done`: the files are at `to` already, so
 * a project that went out of another is asked at its new place too (docs/adr/0355).
 */
export const moveMetadataRoots = (workspace: string, from: string, to: string, projects: string[], done = false) => {
  const gone = projects.filter((p) => done && withinMove(p, from) && projectsAround(from, projects).some((outer) => outer !== from));
  return [...new Set([workspace, ...projectsAround(from, projects), ...projectsAround(to, projects), ...gone.map((p) => movedPath(p, from, to))])]
    .filter((root) => root === workspace || root.startsWith(`${workspace}/`));
};

const decode = (raw: string | null, path: string): Map<string, unknown> => {
  if (raw === null) return new Map();
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return new Map(Object.entries(value));
  } catch {
    // A store that cannot be read must not be replaced by an empty one.
  }
  throw new Error(`error[A03104]: メタデータを読めません：${path}`);
};

export const planMoveMetadata = (workspace: string, from: string, to: string, projects: string[], documents: ReadonlyMap<string, string | null>): MoveMetadata[] => {
  const pathOf = (root: string) => root + "/.aleph/notes.json";
  const stores = new Map([...documents].map(([root, raw]) => [root, decode(raw, pathOf(root))] as const));
  const newProjects = projects.map((p) => movedPath(p, from, to));
  const changed = new Set<string>();
  // the innermost first, so that a sheet's own record comes before one in an outer project's file
  for (const [root, store] of [...stores].sort(([a], [b]) => b.length - a.length)) {
    // A whole project's metadata file travels with the project and keeps its keys.
    if (projects.includes(root) && withinMove(root, from)) continue;
    for (const [key, meta] of [...store]) {
      const old = root + "/" + key;
      if (!withinMove(old, from)) continue;
      const next = movedPath(old, from, to);
      if ((projectOf(old, projects) ?? workspace) !== root) {
        if (!projects.includes(root)) continue;
        if (!next.startsWith(`${root}/`)) {
          // out of `root`: the sheet takes a copy of what it showed, and the record of `root` stays (docs/adr/0355)
          const copyRoot = projectOf(next, newProjects) ?? workspace;
          const target = stores.get(copyRoot);
          if (!target) throw new Error(`error[A03105]: メタデータを確認できません：${pathOf(copyRoot)}`);
          if (target.has(rel(copyRoot, next))) continue;
          target.set(rel(copyRoot, next), meta);
          changed.add(copyRoot);
          continue;
        }
        // a record of a project inside `root` stays in the file of `root` under the sheet's new path
        if (store.has(rel(root, next))) continue;
        store.delete(key);
        store.set(rel(root, next), meta);
        changed.add(root);
        continue;
      }
      const newRoot = projectOf(next, newProjects) ?? workspace;
      const target = stores.get(newRoot);
      if (!target) throw new Error(`error[A03105]: メタデータを確認できません：${pathOf(newRoot)}`);
      const newKey = rel(newRoot, next);
      if (target.has(newKey)) throw new Error(`error[A03106]: 移動先にメタデータがあります：${next}`);
      target.set(newKey, meta);
      store.delete(key);
      changed.add(root);
      changed.add(newRoot);
    }
  }
  return [...documents.keys()].filter((root) => changed.has(root)).map((root) => ({
    path: pathOf(root), before: documents.get(root)!, after: JSON.stringify(Object.fromEntries(stores.get(root)!), null, 2) + "\n",
  }));
};
