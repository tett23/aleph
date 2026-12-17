import assert from "node:assert/strict";
import test from "node:test";
import {
  applyMigration,
  migrateArgs,
  parseMigrateChangedFiles,
  parseMigrateDiagnostics,
  parseMigrateList,
  unsavedProjectDocs,
  type MigrateApplyDeps,
} from "./migrate.ts";
import type { Doc } from "./store.ts";

const doc = (path: string, project: string | null, saved: string, text = saved): Doc => ({
  path,
  kind: "gm",
  project,
  workspace: "/ws",
  grid: { chars: 40, lines: 20, vertical: false },
  text,
  saved,
});

test("ADR 0289 I1, I2: parseMigrateList parses tab-separated rules from golem migrate --list", () => {
  const stdout = [
    "index-levels-0511\t既定で当てない\t旧記法の索引の段を、名前付きの段に書き換える\troot ADR 0511",
    "import-star-0451\t既定で当てる\t* の無い「@import パス as 名前空間」を「@import パス * as 名前空間」に書き換える\troot ADR 0451",
    "",
  ].join("\n");
  assert.deepEqual(parseMigrateList(stdout), [
    {
      name: "index-levels-0511",
      byDefault: false,
      description: "旧記法の索引の段を、名前付きの段に書き換える",
      adr: "root ADR 0511",
    },
    {
      name: "import-star-0451",
      byDefault: true,
      description: "* の無い「@import パス as 名前空間」を「@import パス * as 名前空間」に書き換える",
      adr: "root ADR 0451",
    },
  ]);
});

test("ADR 0289 I1, A1: parseMigrateDiagnostics extracts located and unlocated diagnostics and ignores helper lines", () => {
  const stderr = [
    "chapters/01.gm:12:5: error[G03333]: 同じ表に @style もあるので、@table-style を @style に書き換えません",
    "  | @table-style \"a\"",
    "コードの説明は golem explain G03333 で表示できます（例: golem explain G03333）",
    "error[G03337]: 旧記法の移行先を決められません",
  ].join("\n");
  assert.deepEqual(parseMigrateDiagnostics(stderr), [
    {
      code: "G03333",
      severity: "error",
      message: "同じ表に @style もあるので、@table-style を @style に書き換えません",
      span: { file: "chapters/01.gm", line: 12, column: 5 },
    },
    {
      code: "G03337",
      severity: "error",
      message: "旧記法の移行先を決められません",
    },
  ]);
});

test("ADR 0289 I1: migrateArgs and parseMigrateChangedFiles format CLI arguments and outputs", () => {
  assert.deepEqual(migrateArgs(["ruby-0511", "import-star-0451"], true, ["ch1.gm"]), [
    "migrate",
    "--rule",
    "ruby-0511",
    "--rule",
    "import-star-0451",
    "--check",
    "ch1.gm",
  ]);
  assert.deepEqual(migrateArgs([], false), ["migrate"]);
  assert.deepEqual(parseMigrateChangedFiles("chapters/01.gm\n\nchapters/02.gm\n"), [
    "chapters/01.gm",
    "chapters/02.gm",
  ]);
});

test("ADR 0289 I3: applyMigration refuses to run golem migrate when project has unsaved edits", async () => {
  const project = "/ws/book";
  let ran = false;
  let prompted = false;
  const deps: MigrateApplyDeps = {
    docs: () => [doc(`${project}/chapters/01.gm`, project, "old", "unsaved")],
    promptSave: async () => {
      prompted = true;
      return false;
    },
    runGolem: async () => {
      ran = true;
      return { code: 0, stdout: "", stderr: "" };
    },
    readText: async () => "",
    reloadDoc: () => {},
    setProblems: () => {},
    openProblems: () => {},
    notify: () => {},
    reloadTree: async () => {},
  };
  assert.equal(unsavedProjectDocs(deps.docs(), project).length, 1);
  const ok = await applyMigration(deps, project, ["ruby-0511"]);
  assert.equal(ok, false);
  assert.equal(prompted, true);
  assert.equal(ran, false);
});

test("ADR 0289 A1: applyMigration reloads open docs and notifies format hint on success, and reports problems on failure", async () => {
  const project = "/ws/book";
  const reloaded: { path: string; text: string }[] = [];
  const notices: string[] = [];
  let problemsSet: { project: string; count: number } | null = null;
  let problemsOpened = false;

  const successDeps: MigrateApplyDeps = {
    docs: () => [doc(`${project}/chapters/01.gm`, project, "old")],
    promptSave: async () => true,
    runGolem: async () => ({ code: 0, stdout: "chapters/01.gm\n", stderr: "" }),
    readText: async () => "migrated",
    reloadDoc: (path, text) => reloaded.push({ path, text }),
    setProblems: (p, items) => {
      problemsSet = { project: p, count: items.length };
    },
    openProblems: () => {
      problemsOpened = true;
    },
    notify: (m) => notices.push(m),
    reloadTree: async () => {},
  };
  assert.equal(await applyMigration(successDeps, project, ["ruby-0511"]), true);
  assert.deepEqual(reloaded, [{ path: `${project}/chapters/01.gm`, text: "migrated" }]);
  assert.deepEqual(problemsSet, { project, count: 0 });
  assert.equal(problemsOpened, false);
  assert.ok(notices.some((m) => m.includes("golem fmt")));

  reloaded.length = 0;
  const failDeps: MigrateApplyDeps = {
    ...successDeps,
    runGolem: async () => ({
      code: 1,
      stdout: "",
      stderr: "chapters/01.gm:3:1: error[G03337]: 旧記法の移行先を決められません",
    }),
  };
  assert.equal(await applyMigration(failDeps, project, ["ruby-0511"]), false);
  assert.equal(reloaded.length, 0);
  assert.deepEqual(problemsSet, { project, count: 1 });
  assert.equal(problemsOpened, true);
});

test("ADR 0293 I1: parseMigrateDiagnostics extracts emet/E0xxxx codes from located and unlocated lines", () => {
  const stderr = [
    "src/main.emet:3:1: error[emet/E01001]: 自動移行できません",
    "error[emet/E03009]: 未対応の構文です",
  ].join("\n");
  assert.deepEqual(parseMigrateDiagnostics(stderr), [
    {
      code: "emet/E01001",
      severity: "error",
      message: "自動移行できません",
      span: { file: "src/main.emet", line: 3, column: 1 },
    },
    {
      code: "emet/E03009",
      severity: "error",
      message: "未対応の構文です",
    },
  ]);
});

test("ADR 0293 I2: applyMigration refuses to run golem migrate when an open .emet file has unsaved edits", async () => {
  const project = "/ws/book";
  let ran = false;
  let prompted = false;
  const deps: MigrateApplyDeps = {
    docs: () => [doc(`${project}/lib/helper.emet`, project, "old", "unsaved")],
    promptSave: async () => {
      prompted = true;
      return false;
    },
    runGolem: async () => {
      ran = true;
      return { code: 0, stdout: "", stderr: "" };
    },
    readText: async () => "",
    reloadDoc: () => {},
    setProblems: () => {},
    openProblems: () => {},
    notify: () => {},
    reloadTree: async () => {},
  };
  assert.equal(unsavedProjectDocs(deps.docs(), project).length, 1);
  assert.equal(await applyMigration(deps, project, ["emet-syntax"]), false);
  assert.equal(prompted, true);
  assert.equal(ran, false);
});

test("ADR 0293 I3: applyMigration reloads open .emet docs modified by golem migrate", async () => {
  const project = "/ws/book";
  const reloaded: { path: string; text: string }[] = [];
  const deps: MigrateApplyDeps = {
    docs: () => [doc(`${project}/lib/helper.emet`, project, "old")],
    promptSave: async () => true,
    runGolem: async () => ({ code: 0, stdout: "lib/helper.emet\n", stderr: "" }),
    readText: async () => "migrated emet",
    reloadDoc: (path, text) => reloaded.push({ path, text }),
    setProblems: () => {},
    openProblems: () => {},
    notify: () => {},
    reloadTree: async () => {},
  };
  assert.equal(await applyMigration(deps, project, ["emet-syntax"]), true);
  assert.deepEqual(reloaded, [{ path: `${project}/lib/helper.emet`, text: "migrated emet" }]);
});
