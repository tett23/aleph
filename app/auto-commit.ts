// The daily automatic commit, workspace by workspace (docs/adr/0011, docs/adr/0328).
// The Git calls and the saving are passed in, so that it is tested with node --test.
import { autoCommitChoice, autoCommits, autoCommitExcludes, type Config } from "./config.ts";
import { shouldAutoCommit } from "./git.ts";
import { gitFailure, type GitCommitOutcome, type GitRepository, type GitStatus } from "./git-ipc.ts";

type Switches = Pick<Config, "autoCommit" | "workspaces" | "workspaceAutoCommit" | "lastAutoCommit">;

export type AutoCommitDeps = {
  /** The settings now; they are read again during the check. */
  config: () => Switches;
  today: string;
  sheets: () => readonly { path: string; workspace: string | null }[];
  repository: (ws: string) => Promise<GitRepository | null>;
  /** The changes on the disk, without the folders of `exclude`. */
  status: (ws: string, exclude: string[]) => Promise<GitStatus[]>;
  /** Throws when a commit cannot be made: no author, or a conflict. */
  identity: (ws: string) => Promise<void>;
  save: (paths: string[]) => Promise<unknown>;
  commit: (ws: string, exclude: string[]) => Promise<GitCommitOutcome>;
  committed: (ws: string, outcome: GitCommitOutcome) => Promise<void>;
  failed: (ws: string, error: unknown) => void;
};

/** The refusals told once per workspace while Aleph runs (I11). */
const TOLD_ONCE = ["stagedOutside", "excludeUnresolved"];

/** What the automatic commit of a workspace leaves out now; null when it is off or the workspace was removed. */
const excludeNow = (deps: AutoCommitDeps, ws: string) => {
  const config = deps.config();
  return autoCommits(config, ws) ? autoCommitExcludes(config) : null;
};

const checkWorkspace = async (deps: AutoCommitDeps, ws: string, once: (kind: string, error: unknown) => void) => {
  let exclude = excludeNow(deps, ws);
  if (!exclude) return;
  let repo: GitRepository | null;
  try {
    repo = await deps.repository(ws);
  } catch (error) {
    return once("repository", error);
  }
  if (!repo || repo.conflicted) return;
  let changes = await deps.status(ws, exclude);
  // the writer may turn a folder off while the changes are read: they are read again without it
  for (;;) {
    const now = excludeNow(deps, ws);
    if (!now) return;
    if (now.join("\0") === exclude.join("\0")) break;
    exclude = now;
    changes = await deps.status(ws, exclude);
  }
  if (!shouldAutoCommit({ today: deps.today, last: deps.config().lastAutoCommit[ws], changed: changes.length > 0, enabled: true })) return;
  await deps.identity(ws);
  await deps.save(deps.sheets().filter((sheet) => sheet.workspace === ws).map((sheet) => sheet.path));
  exclude = excludeNow(deps, ws);
  if (!exclude) return;
  await deps.committed(ws, await deps.commit(ws, exclude));
};

/** One check of every workspace. `told` keeps what was already told while Aleph runs. */
export const checkAutoCommits = async (deps: AutoCommitDeps, told: Set<string>) => {
  for (const ws of [...deps.config().workspaces]) {
    const once = (kind: string, error: unknown) => {
      const key = JSON.stringify([kind, ws]);
      if (told.has(key)) return;
      told.add(key);
      deps.failed(ws, error);
    };
    try {
      await checkWorkspace(deps, ws, once);
    } catch (error) {
      const { kind } = gitFailure(error);
      if (TOLD_ONCE.includes(kind)) once(kind, error);
      else deps.failed(ws, error);
    }
  }
};

/** The text under a workspace in the settings, and its switch: null when there is none. */
export const autoCommitRow = (
  config: Switches, ws: string, read: { failure: string } | { repository: GitRepository | null },
): { text: string; on: boolean | null } => {
  if ("failure" in read) return { text: read.failure, on: null };
  if (!read.repository) return { text: "Git のリポジトリではないため、自動コミットはしません", on: null }; // ADR 0189: not an error text
  const on = autoCommitChoice(config, ws);
  if (!config.autoCommit) return { text: "「保存と Git」で自動コミットを切っているため、コミットしません", on }; // ADR 0189: not an error text
  if (!on) return { text: "自動コミットを切っています", on };
  const last = Object.hasOwn(config.lastAutoCommit, ws) ? config.lastAutoCommit[ws] : null;
  return { text: last ? `最後の自動コミット：${last}` : "まだ自動でコミットしていません", on }; // ADR 0189: not an error text
};
