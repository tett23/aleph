// The problems tab of the bottom panel (docs/adr/0055): the editors' diagnostics and golem's
// check, lint and preflight, grouped by file under the editor.
import type { Diagnostic } from "./diag/parse.ts";
import type { Overflow } from "./frame-overflow.ts";
import { rel } from "./path.ts";
import type { State } from "./store.ts";

/** One diagnostic, from any source; the line and column are 1-based, null when it has no place. */
export type Problem = {
  file: string | null;
  line: number | null;
  col: number | null;
  columnUnits?: "codePoint";
  severity: "error" | "warning" | "info";
  message: string;
  source: string;
  code: string;
  /** From a result that a later change made old (docs/adr/0350). */
  stale?: boolean;
  /** G07139's frames, for the row's frame buttons (docs/adr/0239). */
  overflow?: Overflow;
  /** The language whose colouring grammar is wanted, for the row's button (docs/adr/0373). */
  language?: string;
};

export type Group = { file: string | null; label: string; items: Problem[] };

export const NOWHERE = "（位置のない診断）";

export const MISSING_FONT_CODES: ReadonlySet<string> = new Set(["G08002", "G03010"]);
export const GOLEM_PROBLEM_SOURCES: ReadonlySet<string> = new Set([
  "check",
  "lint",
  "preflight",
  "build",
  "migrate",
  "試し組み",
]);

/** Whether a problem is Golem's missing-font diagnostic (docs/adr/0315 I1). */
export const isMissingFontProblem = (p: Problem): boolean =>
  MISSING_FONT_CODES.has(p.code) && GOLEM_PROBLEM_SOURCES.has(p.source);

/** An editor diagnostic for a sheet, with its display source and optional code. */
export type EditorDiagnostic = { line: number; col: number; severity: "error" | "warning" | "info" | "hint"; message: string; source?: string; code?: string; language?: string };

/** A sheet's editor diagnostics as problems: hint and info become "info". */
export const fromEditor = (file: string, items: readonly EditorDiagnostic[]): Problem[] =>
  items.map((x) => ({
    file,
    line: x.line,
    col: x.col,
    severity: x.severity === "error" ? "error" : x.severity === "warning" ? "warning" : "info",
    message: x.message,
    source: x.source ?? "",
    code: x.code ?? "",
    ...(x.language === undefined ? {} : { language: x.language }),
  }));

/** golem's results for a project: notices and infos are "info". */
export const fromGolem = (project: string, source: string, items: Diagnostic[], stale = false): Problem[] =>
  items.map(d => {
    const location = d.span ?? d.fileLocation;
    return {
      file: location?.file ? `${project}/${location.file}` : null,
      line: location?.line || null,
      col: d.span?.column || null,
      ...(d.span?.column ? { columnUnits: "codePoint" as const } : {}),
      severity: d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "info",
      message: d.message,
      source,
      code: d.code,
      ...(d.overflow ? { overflow: d.overflow } : {}),
      ...(d.language === undefined ? {} : { language: d.language }),
      ...(stale ? { stale } : {}),
    };
  });

/** The source as shown and copied; `source` itself stays what the missing-font button looks at (docs/adr/0350). */
export const problemSourceText = (x: Problem): string => (x.stale ? `${x.source}（古い）` : x.source);

const place = (x: Problem) => `${x.file}\n${x.line}\n${x.col}\n${x.message}`;

/** By file (the focused sheet first, then by path relative to `root`, the placeless last); in a file, by line and column; one per place and message, a stale one only without a fresh one. */
export const groupProblems = (list: Problem[], focused: string | null, root: string | null): Group[] => {
  const seen = new Set<string>();
  const fresh = new Set(list.filter((x) => !x.stale).map(place));
  const once = list.filter((x) => !(x.stale && fresh.has(place(x))) && !seen.has(place(x)) && (seen.add(place(x)), true));
  const files = [...new Set(once.map((x) => x.file))];
  const label = (f: string | null) => (f === null ? NOWHERE : root && f.startsWith(root + "/") ? rel(root, f) : f);
  const rank = (f: string | null) => (f === null ? 2 : f === focused ? 0 : 1);
  return files
    .sort((a, b) => rank(a) - rank(b) || label(a).localeCompare(label(b)))
    .map((f) => ({
      file: f,
      label: label(f),
      items: once.filter((x) => x.file === f).sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.col ?? 0) - (b.col ?? 0)),
    }));
};

export const countProblems = (list: Problem[]) => ({
  errors: list.filter((x) => x.severity === "error").length,
  warnings: list.filter((x) => x.severity === "warning").length,
  others: list.filter((x) => x.severity === "info").length,
});

export const DEFAULT_HEIGHT = 220;
const MIN_HEIGHT = 80;

/** The kept height, between 80 px and 70% of the centre column; the default for a malformed value. */
export const panelHeight = (v: unknown, column: number): number => {
  const h = typeof v === "number" && Number.isFinite(v) ? v : DEFAULT_HEIGHT;
  return Math.max(MIN_HEIGHT, Math.min(h, Math.floor(column * 0.7)));
};

/** The severity the list is narrowed to (docs/adr/0110); null shows every diagnostic. */
export type Filter = Problem["severity"] | null;

/** The groups with only the filter's severity, in the same order; a file left with none is dropped (I1–I3). */
export const filterGroups = (groups: Group[], filter: Filter): Group[] =>
  filter === null
    ? groups
    : groups.flatMap((g) => {
        const items = g.items.filter((x) => x.severity === filter);
        return items.length ? [{ ...g, items }] : [];
      });

/** Pressing a count: its own severity clears the filter, any other sets it (I5). */
export const nextFilter = (now: Filter, pressed: Problem["severity"]): Filter => (now === pressed ? null : pressed);

/** What the list says when nothing is shown. */
export const emptyText = (filter: Filter): string =>
  filter === "error" ? "エラーはありません" : filter === "warning" ? "警告はありません" : filter === "info" ? "そのほかの問題はありません" : "問題はありません";

export const problemSeverityLabel: Record<Problem["severity"], string> = { error: "エラー", warning: "警告", info: "情報" };

export const problemsCopyText = (groups: readonly Group[]): string =>
  groups.map(({ label, items }) => [
    label,
    ...items.map((x) => [
      problemSeverityLabel[x.severity], problemSourceText(x), x.code, x.line === null ? "" : `[${x.line}, ${x.col ?? 1}]`, x.message,
    ].filter(Boolean).join(" ")),
  ].join("\n")).join("\n\n");

/** Whether the bottom panel is drawn again after a change of the state (the followed tab included, docs/adr/0363), or because `what` asks for it. */
export const redrawsBottomPanel = (prev: State | null, s: State, what: readonly string[]): boolean =>
  !prev || what.includes("bottomPanel") || prev.focus !== s.focus || prev.open !== s.open || prev.followed !== s.followed;
