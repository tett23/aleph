// Legacy manuscript migration via `golem migrate` (docs/adr/0289):
// pure parsers, unsaved-edit guard (I3), check/apply flows, and problem reporting.
import type { Out } from "./api.ts";
import type { Diagnostic, Severity } from "./diag/parse.ts";
import { fromTool, isAbsolute } from "./path.ts";
import { dirty, type Doc } from "./store.ts";

export type MigrateRule = {
  name: string;
  byDefault: boolean;
  description: string;
  adr: string;
};

export type MigrateCheckResult =
  | { kind: "clean" }
  | { kind: "changes"; files: string[] }
  | { kind: "error"; diagnostics: Diagnostic[] };

export type MigrateApplyDeps = {
  docs: () => readonly Doc[];
  promptSave: (unsaved: readonly Doc[]) => Promise<boolean>;
  runGolem: (args: string[]) => Promise<Out>;
  readText: (path: string) => Promise<string>;
  reloadDoc: (path: string, text: string) => void;
  setProblems: (project: string, items: Diagnostic[]) => void;
  openProblems: () => void;
  notify: (message: string, level?: "info" | "warning" | "error") => void;
  reloadTree: () => Promise<void>;
};

const LOCATED_DIAG = /^(.+?):(\d+):(\d+):\s*(error|warning|notice|info)\[([A-Za-z0-9]+(?:\/[A-Za-z0-9_.-]+)?)\]:\s*(.+)$/;
const UNLOCATED_DIAG = /^(error|warning|notice|info)\[([A-Za-z0-9]+(?:\/[A-Za-z0-9_.-]+)?)\]:\s*(.+)$/;

/** Parses tab-separated rows from `golem migrate --list`. */
export const parseMigrateList = (stdout: string): MigrateRule[] =>
  stdout
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .flatMap((line) => {
      const cols = line.split("\t");
      if (cols.length < 4) return [];
      const [name, defaultCol, description, adr] = cols;
      return [{
        name: name.trim(),
        byDefault: defaultCol.trim() === "既定で当てる",
        description: description.trim(),
        adr: adr.trim(),
      }];
    });

/** Parses Golem's text diagnostics written to stderr by `golem migrate`. */
export const parseMigrateDiagnostics = (stderr: string, root = ""): Diagnostic[] => {
  const items: Diagnostic[] = [];
  for (const rawLine of stderr.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const located = LOCATED_DIAG.exec(line);
    if (located) {
      const [, file, ln, col, sev, code, message] = located;
      items.push({
        code,
        severity: sev as Severity,
        message,
        span: { file: fromTool(root, file), line: Number(ln), column: Number(col) },
      });
      continue;
    }
    const unlocated = UNLOCATED_DIAG.exec(line);
    if (unlocated) {
      const [, sev, code, message] = unlocated;
      items.push({ code, severity: sev as Severity, message });
    }
  }
  const trimmed = stderr.trim();
  if (items.length === 0 && trimmed) {
    items.push({ code: "", severity: "error", message: trimmed });
  }
  return items;
};

/** Builds CLI arguments for `golem migrate`. */
export const migrateArgs = (
  rules: readonly string[],
  check: boolean,
  files: readonly string[] = [],
): string[] => [
  "migrate",
  ...rules.flatMap((r) => ["--rule", r]),
  ...(check ? ["--check"] : []),
  ...files,
];

/** Parses changed file paths (one per line) from `golem migrate` stdout. */
export const parseMigrateChangedFiles = (stdout: string, root = ""): string[] =>
  stdout
    .split(/\r?\n/)
    .map((line) => fromTool(root, line.trim()))
    .filter((line) => line.length > 0);

/** Returns open documents in `project` that have unsaved changes. */
export const unsavedProjectDocs = (docs: readonly Doc[], project: string): Doc[] =>
  docs.filter((d) => d.project === project && dirty(d));

/** Ensures no unsaved changes remain in `project` before modifying files on disk (ADR 0289 I3). */
export const ensureProjectSaved = async (
  deps: Pick<MigrateApplyDeps, "docs" | "promptSave">,
  project: string,
): Promise<boolean> => {
  const unsaved = unsavedProjectDocs(deps.docs(), project);
  if (unsaved.length === 0) return true;
  if (!(await deps.promptSave(unsaved))) return false;
  return unsavedProjectDocs(deps.docs(), project).length === 0;
};

/** Runs `golem migrate --check` and classifies clean, migratable changes, or errors. */
export const checkMigration = async (
  runGolem: (args: string[]) => Promise<Out>,
  rules: readonly string[],
  files: readonly string[] = [],
  root = "",
): Promise<MigrateCheckResult> => {
  const out = await runGolem(migrateArgs(rules, true, files));
  const changed = parseMigrateChangedFiles(out.stdout, root);
  if (out.stderr.trim()) {
    return { kind: "error", diagnostics: parseMigrateDiagnostics(out.stderr, root) };
  }
  if (changed.length > 0) {
    return { kind: "changes", files: changed };
  }
  if (out.code !== 0) {
    return {
      kind: "error",
      diagnostics: [{ code: "", severity: "error", message: "error[A03217]: Golem が理由を出さずに終わったため、旧記法を検査できませんでした。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてから、もう一度「旧記法を移行…」を選んでください" }],
    };
  }
  return { kind: "clean" };
};

/** Applies `golem migrate` after verifying no unsaved edits exist, then reloads open sheets. */
export const applyMigration = async (
  deps: MigrateApplyDeps,
  project: string,
  rules: readonly string[],
  files: readonly string[] = [],
): Promise<boolean> => {
  if (!(await ensureProjectSaved(deps, project))) return false;
  const out = await deps.runGolem(migrateArgs(rules, false, files));
  if (out.code !== 0) {
    const diagnostics = parseMigrateDiagnostics(out.stderr || out.stdout, project);
    deps.setProblems(project, diagnostics);
    deps.openProblems();
    return false;
  }
  deps.setProblems(project, []);
  const changed = parseMigrateChangedFiles(out.stdout, project);
  const changedAbs = new Set(changed.map((p) => (isAbsolute(project, p) ? p : `${project}/${p}`)));
  const openInProject = deps.docs().filter((d) => d.project === project && changedAbs.has(d.path));
  await Promise.all(
    openInProject.map(async (d) => {
      const text = await deps.readText(d.path);
      deps.reloadDoc(d.path, text);
    }),
  );
  await deps.reloadTree();
  deps.notify(
    changed.length > 0
      ? `${changed.length} 件のファイルを移行しました。空白を整えるには保存または整形（golem fmt）を実行してください`
      : "変更されたファイルはありませんでした",
    "info",
  );
  return true;
};
