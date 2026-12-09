// The Canvas editor's diagnostics from the sheet checks (docs/adr/0227): kept by
// source, dropped when the text changes, and put on the lines together with
// Golem's lint results, heaviest first and lint first among equals. Without the
// DOM so that it can be tested with node --test.
import type { Diagnostic } from "../../diag/parse.ts";
import type { Diag, Severity } from "../../ed/diag.ts";
import type { Text } from "../../ed/text.ts";

export type CanvasSeverity = Diagnostic["severity"] | "hint";
/** The order of the hovers: error, warning, notice, info, hint. */
export const CANVAS_ORDER: Record<CanvasSeverity, number> = { error: 0, warning: 1, notice: 2, info: 3, hint: 4 };

/** A diagnostic on a line: a lint result as it is, or a check's with its source and an empty code. */
export type LineDiagnostic = Omit<Diagnostic, "severity"> & { severity: CanvasSeverity; source?: string };

export type CheckDiagnostics = ReadonlyMap<string, readonly Diag[]>;

/** The checks' diagnostics by source; `changed` follows each change of them. */
export const createCheckDiagnostics = (changed: () => void) => {
  let by: CheckDiagnostics = new Map();
  return {
    /** Replaces one source's diagnostics; the other sources' stay (I2). */
    set: (list: readonly Diag[], source: string) => {
      by = new Map(by).set(source, [...list]);
      changed();
    },
    /** The text changed: every source's diagnostics are dropped (I3). */
    textChanged: () => {
      const had = [...by.values()].some((list) => list.length > 0);
      by = new Map();
      if (had) changed();
    },
    all: (): CheckDiagnostics => by,
  };
};

const clamp = (doc: Text, offset: number) => Math.min(Math.max(0, offset), doc.length);

/** Where a check's diagnostic starts: its 1-based line, its UTF-16 column and its character column. */
const placeOf = (doc: Text, d: Diag) => {
  const from = clamp(doc, d.from);
  const line = doc.lineAt(from);
  const before = line.text.slice(0, from - line.from);
  return { line: line.number, col: from - line.from + 1, column: [...before].length + 1 };
};

const order = (a: LineDiagnostic, b: LineDiagnostic) => (CANVAS_ORDER[a.severity] ?? 9) - (CANVAS_ORDER[b.severity] ?? 9);

/** Each line's diagnostics, lint's first then the checks' in the order received, sorted by severity alone (I4). */
export const lineDiagnostics = (
  doc: Text,
  lint: ReadonlyMap<number, readonly Diagnostic[]>,
  checks: CheckDiagnostics,
): Map<number, LineDiagnostic[]> => {
  const lines = new Map<number, LineDiagnostic[]>();
  const add = (line: number, d: LineDiagnostic) => lines.set(line, [...(lines.get(line) ?? []), d]);
  lint.forEach((list, line) => list.forEach((d) => add(line, d)));
  checks.forEach((list, source) =>
    list.forEach((d) => {
      const at = placeOf(doc, d);
      add(at.line, { code: "", severity: d.severity, message: d.message, source, span: { file: "", line: at.line, column: at.column } });
    }),
  );
  return new Map([...lines].map(([line, list]) => [line, [...list].sort(order)]));
};

/** The checks' diagnostics for the bottom panel and the status bar, with 1-based lines and columns. */
export const editorDiagnostics = (
  doc: Text,
  checks: CheckDiagnostics,
): { line: number; col: number; severity: Severity; message: string; source?: string }[] =>
  [...checks].flatMap(([source, list]) =>
    list.map((d) => {
      const at = placeOf(doc, d);
      return { line: at.line, col: at.col, severity: d.severity, message: d.message, source };
    }),
  );
