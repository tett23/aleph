import { test } from "node:test";
import assert from "node:assert/strict";
import { autoCommitRow, checkAutoCommits, type AutoCommitDeps } from "./auto-commit.ts";
import { normalize, setWorkspaceAutoCommit, type Config } from "./config.ts";
import type { GitRepository } from "./git-ipc.ts";

const repository: GitRepository = { root: "/r", gitDir: "/r/.git", linked: false, branch: "main", hasHead: true, conflicted: false };
const today = "2026-12-22";

/** The daily check over fake Git calls; `on` runs inside a call, as when the writer turns a switch meanwhile. */
const setup = (raw: Partial<Config>, on: { [call: string]: (config: Config) => unknown } = {}) => {
  const config = normalize(raw);
  const calls: string[] = [];
  const notices: string[] = [];
  const warned = new Set<string>();
  const sheets = [
    { path: "/r/a.gm", workspace: "/r" }, { path: "/r/b.gm", workspace: "/r" },
    { path: "/r/book/a.gm", workspace: "/r/book" }, { path: "/x/a.gm", workspace: "/x" }, { path: "/loose.gm", workspace: null },
  ];
  const called = async <T>(name: string, ws: string, detail: readonly string[], result: T): Promise<T> => {
    calls.push([name, ws, ...detail].join(" "));
    const answer = await on[`${name} ${ws}`]?.(config);
    return answer === undefined ? result : answer as T;
  };
  const deps: AutoCommitDeps = {
    config: () => config,
    today,
    sheets: () => sheets,
    repository: (ws) => called("repository", ws, [], repository),
    status: (ws, exclude) => called("status", ws, exclude, [{ xy: " M", path: "a.gm" }]),
    identity: (ws) => called("identity", ws, [], undefined),
    save: (paths) => called("save", "", paths, undefined),
    commit: (ws, exclude) => called("commit", ws, exclude, { commit: { id: "1", summary: "Autosave" }, skipped: [] }),
    committed: async (ws, outcome) => { if (outcome.commit) config.lastAutoCommit[ws] = today; },
    failed: (_ws, error) => { notices.push((error as { message: string }).message); },
  };
  return { config, calls, notices, check: () => checkAutoCommits(deps, warned) };
};
const whole = (ws: string, ...saved: string[]) => [`repository ${ws}`, `status ${ws}`, `identity ${ws}`, ["save ", ...saved].join(" "), `commit ${ws}`];
const refuse = (kind: string, message = kind) => () => { throw { kind, message }; };

test("ADR 0328 I1, I4: workspaces without a choice are all committed, at the root or below it", async () => {
  const s = setup({ workspaces: ["/r", "/r/book"] });
  await s.check();
  assert.deepEqual(s.calls, [...whole("/r", "/r/a.gm", "/r/b.gm"), ...whole("/r/book", "/r/book/a.gm")]);
  assert.deepEqual(s.config.lastAutoCommit, { "/r": today, "/r/book": today });
});

test("ADR 0328 I1, I7: a workspace turned off, a subfolder or a root, has nothing read, saved or committed", async () => {
  for (const off of ["/r", "/r/book"]) {
    const s = setup({ workspaces: [off], workspaceAutoCommit: { [off]: false } });
    await s.check();
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.notices, []);
  }
});

test("ADR 0328 I1, I2: the whole switch turned off stops workspaces turned on, and the choices stay", async () => {
  const s = setup({ autoCommit: false, workspaces: ["/r"], workspaceAutoCommit: { "/r": true } });
  await s.check();
  assert.deepEqual(s.calls, []);
  s.config.autoCommit = true;
  await s.check();
  assert.deepEqual(s.calls, whole("/r", "/r/a.gm", "/r/b.gm"));
  assert.deepEqual(s.config.workspaceAutoCommit, { "/r": true });
});

test("ADR 0328 I1, I4: a root turned off leaves the folder inside it on", async () => {
  const s = setup({ workspaces: ["/r", "/r/book"], workspaceAutoCommit: { "/r": false } });
  await s.check();
  assert.deepEqual(s.calls.map((c) => c.split(" ").slice(0, 2).join(" ")), ["repository /r/book", "status /r/book", "identity /r/book", "save ", "commit /r/book"]);
});

test("ADR 0328 I5: the range leaves out the registered workspaces turned off, not those removed", async () => {
  const s = setup({ workspaces: ["/r", "/r/book"], workspaceAutoCommit: { "/r/book": false, "/r/removed": false } });
  await s.check();
  assert.deepEqual(s.calls, ["repository /r", "status /r /r/book", "identity /r", "save  /r/a.gm /r/b.gm", "commit /r /r/book"]);
});

test("ADR 0328 I7: turned off while the repository is read, nothing follows but the status", async () => {
  const off = (config: Config) => { config.workspaceAutoCommit = { "/r": false }; };
  const s = setup({ workspaces: ["/r"] }, { "repository /r": off });
  await s.check();
  assert.deepEqual(s.calls, ["repository /r", "status /r"]);
});

test("ADR 0328 I7: turned off, all or one, or removed after the identity was checked, no commit", async () => {
  const stops: ((config: Config) => void)[] = [
    (config) => { config.workspaceAutoCommit = setWorkspaceAutoCommit(config.workspaceAutoCommit, "/r", false); },
    (config) => { config.autoCommit = false; },
    (config) => { config.workspaces.splice(0, 1); },
  ];
  for (const stop of stops) {
    const s = setup({ workspaces: ["/r"] }, { "identity /r": stop });
    await s.check();
    assert.deepEqual(s.calls, ["repository /r", "status /r", "identity /r", "save  /r/a.gm /r/b.gm"]);
  }
});

test("ADR 0328 I1: removing a workspace during the check does not pass over the next one", async () => {
  const s = setup({ workspaces: ["/r", "/x", "/y"] }, { "commit /r": (config) => { config.workspaces.splice(0, 1); } });
  await s.check();
  assert.deepEqual(s.calls.filter((c) => c.startsWith("commit")), ["commit /r", "commit /x", "commit /y"]);
});

test("ADR 0328 I5, I10: a folder turned off during the check is left out of what follows", async () => {
  const off = (config: Config) => { config.workspaceAutoCommit = { "/r/book": false }; };
  const late = setup({ workspaces: ["/r", "/r/book"] }, { "identity /r": off });
  await late.check();
  assert.deepEqual(late.calls.slice(0, 5), ["repository /r", "status /r", "identity /r", "save  /r/a.gm /r/b.gm", "commit /r /r/book"]);
  // the changes are read again in the new range before the identity
  let reads = 0;
  const early = setup({ workspaces: ["/r", "/r/book"] }, { "status /r": (config) => { off(config); return reads++ ? [] : undefined; } });
  await early.check();
  assert.deepEqual(early.calls, ["repository /r", "status /r", "status /r /r/book"]);
});

test("ADR 0328 I9: only the sheets of the workspace are saved", async () => {
  const s = setup({ workspaces: ["/x"] });
  await s.check();
  assert.deepEqual(s.calls.filter((c) => c.startsWith("save")), ["save  /x/a.gm"]);
});

test("ADR 0328 I10: without a change on the disk in the range, no identity, save or commit", async () => {
  const s = setup({ workspaces: ["/r", "/r/book"], workspaceAutoCommit: { "/r/book": false } }, { "status /r": () => [] });
  await s.check();
  assert.deepEqual(s.calls, ["repository /r", "status /r /r/book"]);
});

test("ADR 0328 I11: each refusal is told once per workspace and kind", async () => {
  for (const [call, kind] of [["repository", "read"], ["status", "excludeUnresolved"], ["commit", "excludeUnresolved"], ["commit", "stagedOutside"]]) {
    const s = setup({ workspaces: ["/r", "/x"] }, { [`${call} /r`]: refuse(kind, "r"), [`${call} /x`]: refuse(kind, "x") });
    await s.check();
    await s.check();
    assert.deepEqual(s.notices, ["r", "x"], `${call} ${kind}`);
    assert.deepEqual(s.config.lastAutoCommit, {});
  }
  const both = setup({ workspaces: ["/r"] }, { "repository /r": refuse("read", "repository") });
  await both.check();
  both.config.lastAutoCommit = {};
  const other = setup({ workspaces: ["/r"] }, { "commit /r": refuse("stagedOutside", "staged"), "status /r": () => undefined });
  await other.check();
  assert.deepEqual([both.notices, other.notices], [["repository"], ["staged"]]);
});

// ADR 0011
test("the check passes over a folder without a repository, one in conflict, and one committed today", async () => {
  const none = setup({ workspaces: ["/r"] }, { "repository /r": () => null });
  await none.check();
  assert.deepEqual(none.calls, ["repository /r"]);
  const conflicted = setup({ workspaces: ["/r"] }, { "repository /r": () => ({ ...repository, conflicted: true }) });
  await conflicted.check();
  assert.deepEqual(conflicted.calls, ["repository /r"]);
  const done = setup({ workspaces: ["/r"], lastAutoCommit: { "/r": today } });
  await done.check();
  assert.deepEqual(done.calls, ["repository /r", "status /r"]);
});

// ADR 0328, the table of the row's texts, from the top
test("the row of a workspace tells the first state that applies, with or without the switch", () => {
  const row = (repo: Parameters<typeof autoCommitRow>[2], raw: Partial<Config> = {}) => autoCommitRow(normalize({ workspaces: ["/r"], ...raw }), "/r", repo);
  const off = { workspaceAutoCommit: { "/r": false } };
  assert.deepEqual(row({ failure: "読めません" }, { autoCommit: false, ...off }), { text: "読めません", on: null });
  assert.deepEqual(row({ repository: null }, { autoCommit: false, ...off }), { text: "Git のリポジトリではないため、自動コミットはしません", on: null });
  const stopped = "「保存と Git」で自動コミットを切っているため、コミットしません";
  assert.deepEqual(row({ repository }, { autoCommit: false }), { text: stopped, on: true });
  assert.deepEqual(row({ repository }, { autoCommit: false, ...off }), { text: stopped, on: false });
  assert.deepEqual(row({ repository }, { ...off, lastAutoCommit: { "/r": today } }), { text: "自動コミットを切っています", on: false });
  assert.deepEqual(row({ repository }, { lastAutoCommit: { "/r": today } }), { text: "最後の自動コミット：2026-12-22", on: true });
  assert.deepEqual(row({ repository }, { lastAutoCommit: { "/x": today } }), { text: "まだ自動でコミットしていません", on: true });
});
