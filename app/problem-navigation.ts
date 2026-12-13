// The diagnostics panel and its Open button use one source destination (docs/adr/0239).
import type { At, Ctx } from "./ctx.ts";
import type { Problem } from "./problems.ts";
import { shownDoc } from "./store.ts";

export const problemLocation = (problem: Problem): { file: string; at?: At } | null => {
  if (!problem.file) return null;
  const at: At | undefined = problem.line !== null && problem.line > 0
    ? { line: problem.line, col: Math.max(0, (problem.col ?? 1) - 1),
      ...(problem.columnUnits ? { columnUnits: problem.columnUnits } : {}) } : undefined;
  return { file: problem.file, at };
};

export async function openProblem(ctx: Ctx, location: NonNullable<ReturnType<typeof problemLocation>>) {
  const { file, at } = location;
  await ctx.open([file], at);
  // The store can draw the status before the panes consume the destination.
  if (at) ctx.refresh(["status"]);
  // Reopening an already active file without coordinates does not move its caret.
  else if (shownDoc(ctx.store.get())?.path === file) ctx.editors.get(file)?.focus();
}

/** An emulated browser has no native mouse setting. */
export const problemClickDelay = () => {
  const ms = (window as Window & { __alephDoubleClickMs?: number }).__alephDoubleClickMs;
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? Math.ceil(ms) : 500;
};
