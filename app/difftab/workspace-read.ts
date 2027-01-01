// Reading a workspace's diff against HEAD from Git (docs/adr/0088). Only the main window runs it: a diff tab
// moved to a window of its own asks the main window for the reading (docs/adr/0276).
import { basename } from "../path.ts";
import { gitFailure, gitOperation, type GitDiff } from "../git-ipc.ts";
import { MAX_FILES, diffFiles, folderEntry } from "./read.ts";
import type { WorkspaceDiffRead } from "./workspace-view.ts";

/** The diffs read at the same time, at most. */
const PARALLEL = 4;

/** Runs `f` on each item, at most `n` at a time, keeping the order of the results. */
const pool = async <T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await f(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
};

/** Reads `ws`'s status and each file's diff; once `stale`, the files left are not read. */
export const readWorkspaceDiff = async (ws: string, stale: () => boolean = () => false): Promise<WorkspaceDiffRead> => {
  try {
    const repo = await gitOperation(ws, "repository", {});
    if (!repo) return { issue: `${basename(ws)} は Git のリポジトリではありません。` }; // ADR 0189: not an error text
    const entries = await gitOperation(ws, "status", {});
    const diffs = new Map<string, GitDiff>();
    await pool(entries.slice(0, MAX_FILES), PARALLEL, async (entry) => {
      if (!folderEntry(entry) && !stale()) {
        diffs.set(entry.path, await gitOperation(ws, "diff", { path: entry.path, from: entry.from ?? undefined }));
      }
    });
    const { files, moreFiles } = diffFiles(entries, diffs);
    return { files, moreFiles, count: entries.length, noHead: !repo.hasHead };
  } catch (e) {
    return { issue: gitFailure(e).message };
  }
};
