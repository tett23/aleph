// Aleph's side of the Canvas gutter (docs/adr/0195): Git change marks and
// Golem diagnostics become plain gutter marks, and their keys lead back.
import type { Diagnostic } from "../../diag/parse.ts";
import { markAtLine, type LineComparison, type LineMark } from "../../diff.ts";
import type { GutterSnapshot } from "../../difftab/snapshot.ts";
import type { GutterMark } from "../canvas-gutter/gutter.ts";

/** `line` is the 1-based line number, as the gutter shows it. */
export const changeKey = (line: number) => "change:" + line;
export const diagnosticKey = (line: number) => "diagnostic:" + line;

export const readKey = (key: string) => {
  const match = /^(change|diagnostic):(\d+)$/.exec(key);
  return match ? { kind: match[1] as "change" | "diagnostic", line: Number(match[2]) } : null;
};

export const severityOf = (diags: readonly Diagnostic[]) =>
  diags.some(diag => diag.severity === "error") ? "error" :
    diags.some(diag => diag.severity === "warning") ? "warning" : "info";

const severityColor = { error: "--del", warning: "--mod", info: "--faint" } as const;

export const gutterMarks = (line: number, change: LineMark | undefined, diags: readonly Diagnostic[], color: (name: string) => string): GutterMark[] => [
  ...change ? [{ line, column: "before" as const, shape: change === "del" ? "triangle" as const : "bar" as const,
    color: color("--" + change), key: changeKey(line) }] : [],
  ...diags.length ? [{ line, column: "after" as const, shape: "dot" as const,
    color: color(severityColor[severityOf(diags)]), key: diagnosticKey(line) }] : [],
];

/** The hover's comparison for a 0-based line, the same for the DOM gutter and the Canvas gutter. */
export const changeSnapshot = (comparison: { base: string | null; text: string; result: LineComparison } | undefined, line: number): GutterSnapshot | null => {
  if (!comparison) return null;
  const { base, text, result } = comparison;
  const selected = markAtLine(result, line);
  return selected.length ? { base, text, runs: result.runs, selected, line } : null;
};
