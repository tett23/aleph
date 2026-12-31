// golem check, lint and preflight with --format json (docs/adr/0015): the
// diagnostics array they write to standard error, its order, and the status
// bar's colour.
import { overflowOf, type Overflow } from "../frame-overflow.ts";
import { fromTool } from "../path.ts";

export type Severity = "error" | "warning" | "notice" | "info";
export type Diagnostic = {
  code: string;
  severity: Severity;
  message: string;
  span?: { file: string; line: number; column: number; start?: number; end?: number };
  fileLocation?: { file: string; line?: number };
  related?: { message?: string; span?: { file: string; line: number; column: number } }[];
  facts?: Record<string, string>;
  /** G07139's frames, read from its facts apart from the strings above (docs/adr/0239). */
  overflow?: Overflow;
  /** The language whose grammar the row can add, read from the source (docs/adr/0373). */
  language?: string;
};

/** The items, or the output itself (raw) when it is not a JSON array. */
export type Result = { items: Diagnostic[]; raw: string | null };

const SEVERITIES: readonly Severity[] = ["error", "warning", "notice", "info"];
type Span = NonNullable<Diagnostic["span"]>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** A span with a string file and non-negative integer line and column, or nothing (docs/adr/0208). */
const spanOf = (v: unknown, root: string): Span | undefined => {
  if (!isObject(v) || typeof v.file !== "string" || !count(v.line) || !count(v.column)) return undefined;
  return {
    file: fromTool(root, v.file), line: v.line, column: v.column,
    ...(count(v.start) ? { start: v.start } : {}),
    ...(count(v.end) ? { end: v.end } : {}),
  };
};

/** A source file with incomplete coordinates, separate from a fully specified span. */
const fileLocationOf = (v: unknown, root: string): Diagnostic["fileLocation"] => {
  if (!isObject(v) || typeof v.file !== "string" || !v.file
    || (v.line != null && !count(v.line)) || (v.column != null && !count(v.column))) return undefined;
  return { file: fromTool(root, v.file), ...(count(v.line) ? { line: v.line } : {}) };
};

/** A diagnostic in the shape of its type, from whatever golem wrote; null when it is not an object (docs/adr/0208). */
const diagnosticOf = (v: unknown, root: string): Diagnostic | null => {
  if (!isObject(v)) return null;
  const span = spanOf(v.span, root);
  const fileLocation = span ? undefined : fileLocationOf(v.span, root);
  const related = Array.isArray(v.related)
    ? v.related.filter(isObject).map((r) => {
        const s = spanOf(r.span, root);
        return { ...(typeof r.message === "string" ? { message: r.message } : {}), ...(s ? { span: s } : {}) };
      })
    : undefined;
  const facts = isObject(v.facts)
    ? Object.fromEntries(Object.entries(v.facts).filter((e): e is [string, string] => typeof e[1] === "string"))
    : undefined;
  const overflow = overflowOf(String(v.code), v.facts);
  return {
    code: typeof v.code === "string" ? v.code : String(v.code),
    severity: SEVERITIES.includes(v.severity as Severity) ? (v.severity as Severity) : "info",
    message: typeof v.message === "string" ? v.message : String(v.message),
    ...(span ? { span } : {}),
    ...(fileLocation ? { fileLocation } : {}),
    ...(related ? { related } : {}),
    ...(facts ? { facts } : {}),
    ...(overflow ? { overflow } : {}),
  };
};

/** The diagnostics golem wrote; their files are read as paths of `root`, the folder it ran in (docs/adr/0334). */
export const parseDiagnostics = (stderr: string, root = ""): Result => {
  const t = stderr.trim();
  try {
    const v = JSON.parse(t);
    if (Array.isArray(v)) return { items: v.map((d) => diagnosticOf(d, root)).filter((d): d is Diagnostic => d !== null), raw: null };
  } catch {
    /* not JSON: shown as it is */
  }
  return { items: [], raw: t };
};

/** The weight of a severity, heaviest first (also the order of the problems, docs/adr/0197). */
export const ORDER: Record<Severity, number> = { error: 0, warning: 1, notice: 2, info: 3 };

export const sortDiagnostics = (xs: Diagnostic[]): Diagnostic[] =>
  [...xs].sort(
    (a, b) =>
      (ORDER[a.severity] ?? 9) - (ORDER[b.severity] ?? 9) ||
      (a.span?.file ?? "").localeCompare(b.span?.file ?? "") ||
      (a.span?.line ?? 0) - (b.span?.line ?? 0) ||
      (a.span?.column ?? 0) - (b.span?.column ?? 0),
  );

/** The class of the status item: red for errors (and a run that failed), yellow warnings, blue notices, green otherwise; "" when not run. */
export const statusOf = (r: Result | null): { cls: "" | "ok" | "ng" | "warn" | "notice"; count: number } => {
  if (!r) return { cls: "", count: 0 };
  if (r.raw !== null) return { cls: "ng", count: 0 };
  const n = (s: Severity) => r.items.filter((x) => x.severity === s).length;
  const count = n("error") + n("warning") + n("notice");
  return { cls: n("error") ? "ng" : n("warning") ? "warn" : n("notice") ? "notice" : "ok", count };
};

/** Preflight's status item: its text also tells not run, failed and stale apart, and a stale result has no colour (docs/adr/0350 I5). */
export const preflightStatus = (r: Result | null, stale: boolean, running: boolean): { text: string; cls: string } => {
  if (running) return { text: "● preflight…", cls: "running" };
  if (!r) return { text: "○ preflight 未実行", cls: "" };
  if (r.raw !== null) return { text: "● preflight 実行できません", cls: "ng" };
  const { cls, count } = statusOf(r);
  const text = `● preflight${count ? ` ${count}` : ""}`;
  return stale ? { text: `${text}（古い）`, cls: "" } : { text, cls };
};
