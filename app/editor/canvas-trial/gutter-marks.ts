// Aleph's side of the Canvas gutter (docs/adr/0195): Git change marks and
// Golem diagnostics and the sheet checks' (docs/adr/0227) become plain gutter marks, and their keys lead back.
import type { LineDiagnostic } from "./check-diagnostics.ts";
import { markAtLine, type LineComparison, type LineMark } from "../../diff.ts";
import type { GutterSnapshot } from "../../difftab/snapshot.ts";
import type { GutterMark, GutterRow } from "../canvas-gutter/gutter.ts";

/** `line` is the 1-based line number, as the gutter shows it. */
export const changeKey = (line: number) => "change:" + line;
export const diagnosticKey = (line: number) => "diagnostic:" + line;

export const readKey = (key: string) => {
  const match = /^(change|diagnostic):(\d+)$/.exec(key);
  return match ? { kind: match[1] as "change" | "diagnostic", line: Number(match[2]) } : null;
};

export const severityOf = (diags: readonly Pick<LineDiagnostic, "severity">[]) =>
  diags.some(diag => diag.severity === "error") ? "error" :
    diags.some(diag => diag.severity === "warning") ? "warning" : "info";

const severityColor = { error: "--del", warning: "--mod", info: "--faint" } as const;

export const gutterMarks = (line: number, change: LineMark | undefined, diags: readonly Pick<LineDiagnostic, "severity">[], color: (name: string) => string): GutterMark[] => [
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

/** A visual line of the frame: where it starts in the text, and its place in the view. */
export type VisualStart = { offset: number; x: number; y: number };

/**
 * The gutter rows and marks of the visual lines `visuals`. A wrapped line shows its line number
 * and its marks once, on the visual line that holds its first character (docs/adr/0126 I3).
 * `marks` is keyed by the 0-based line, `lint` by the 1-based line.
 */
export const gutterOf = (
  visuals: readonly VisualStart[],
  lineAt: (offset: number) => { number: number; from: number },
  step: number,
  marks: ReadonlyMap<number, LineMark>,
  lint: ReadonlyMap<number, readonly Pick<LineDiagnostic, "severity">[]>,
  color: (name: string) => string,
): { rows: GutterRow[]; marks: GutterMark[] } => {
  const firsts = visuals.flatMap(visual => {
    const logical = lineAt(visual.offset);
    return visual.offset === logical.from ? [{ visual, line: logical.number }] : [];
  });
  return {
    rows: firsts.map(({ visual, line }) => ({ line, x: visual.x, y: visual.y, step })),
    marks: firsts.flatMap(({ line }) => gutterMarks(line, marks.get(line - 1), lint.get(line) ?? [], color)),
  };
};
