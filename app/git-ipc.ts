import { invoke } from "@tauri-apps/api/core";
import { withCause } from "./messages.ts";

export type GitRepository = {
  root: string; gitDir: string; linked: boolean; branch: string | null; hasHead: boolean; conflicted: boolean;
};
export type GitStatus = { xy: string; path: string; from?: string | null };
export type GitHead = { kind: "notRepository" | "unborn" | "missing" } | { kind: "text"; text: string };
export type GitCommit = { id: string; summary: string };
/** A commit, if one was made, and the nested repositories left out of it (docs/adr/0185). */
export type GitCommitOutcome = { commit: GitCommit | null; skipped: string[] };
export type ChoiceReason = "binary" | "oneSide" | "notMerged";
/** A conflicted file the writer has not settled (docs/adr/0366): its path from the root of the repository, and 1-based lines. */
export type GitUnsettled =
  | { kind: "marks"; path: string; places: { start: number; end: number }[] }
  | { kind: "choice"; path: string; reason: ChoiceReason };
export type GitDiffSpan = { kind: "same" | "removed" | "added"; text: string };
export type GitDiff = {
  body: "lines" | "binary" | "folder" | "empty";
  hunks: readonly { heading: string; lines: readonly GitDiffSpan[] }[];
  added: number;
  removed: number;
};
export type GitLogin = { username: string; password: string };
export type GitCredentials = GitLogin & { target: string };
export type IdentityKey = "name" | "email";
export type IdentityValue = { value: string; source: string };
export type GitIdentity = {
  target: string; exists: boolean; repository?: GitRepository | null;
  local: Record<IdentityKey, string | null>;
  inherited: Record<IdentityKey, IdentityValue | null>;
  effective: Record<IdentityKey, IdentityValue | null>;
  missing: IdentityKey[];
};
type IdentityInput = { target: string; name: string; email: string };
type NoInput = Record<string, never>;
export type GitRedlineHistory = {
  status: "ok" | "uncommitted" | "no_history";
  branch: string | null;
  commitId: string | null;
  author: string | null;
  authorDate: string | null;
  commitDate: string | null;
  diff: GitDiff | null;
  blame: string | null;
};

/** What a commit stages; the automatic one leaves out the folders turned off (docs/adr/0328). */
export type CommitScope =
  | { kind: "workspace" }
  | { kind: "repository" }
  | { kind: "automatic"; exclude: string[] };

type Operations = {
  repository: [NoInput, GitRepository | null];
  status: [{ exclude?: string[] }, GitStatus[]];
  head: [{ path: string }, GitHead];
  history: [NoInput, GitCommit[]];
  diff: [{ path: string; from?: string }, GitDiff];
  redlineHistory: [{ path: string }, GitRedlineHistory];
  initialize: [NoInput, GitRepository];
  identity: [NoInput, GitIdentity | null];
  saveIdentity: [IdentityInput, GitIdentity];
  conflicts: [NoInput, GitUnsettled[]];
  /** `decided`: the files without a mark that the writer keeps as they are (docs/adr/0366). */
  commit: [{ message: string; scope: CommitScope; decided?: string[] }, GitCommitOutcome];
  push: [{ credentials?: GitCredentials }, null];
  pull: [{ credentials?: GitCredentials }, null];
};
export const gitOperation = <K extends keyof Operations>(cwd: string, kind: K, input: Operations[NoInfer<K>][0]) =>
  invoke<Operations[K][1]>("git_operation", { cwd, operation: { kind, ...input } });

export const globalIdentity = () => invoke<GitIdentity>("git_global_identity");
// null when the writer stopped the native confirmation (docs/adr/0204).
export const saveGlobalIdentity = (input: IdentityInput) => invoke<GitIdentity | null>("git_save_global_identity", input);

export type GitFailure = { kind: string; message: string; repository?: string; identityTarget?: string; missing?: IdentityKey[]; authTarget?: string; unsettled?: GitUnsettled[] };
export const gitFailure = (failure: unknown): GitFailure =>
  failure !== null && typeof failure === "object" && "kind" in failure && "message" in failure
    ? failure as GitFailure
    : { kind: "read", message: withCause("error[A02001]: Git の操作に失敗しました。Git のパネルの「読みなおす」を押してから、もう一度操作してください", failure) };
