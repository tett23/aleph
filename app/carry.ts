// Keep the previous gutter marks, lint lines, and semantic tokens on the lines and
// characters an edit did not touch, until a new result replaces them (docs/adr/0183).
import { compareLines } from "./diff.ts";

/**
 * Moves line-keyed values from `before` to `after`.
 * A value on an unchanged line follows its line; one on a changed or removed line is dropped.
 * `first` is the number of the first line (0 for gutter marks, 1 for lint lines).
 */
export const carryLineKeys = <T>(values: ReadonlyMap<number, T>, before: string, after: string, first = 0): Map<number, T> => {
  if (before === after) return new Map(values);
  const runs = compareLines(before, after).runs;
  const moved = (line: number) => {
    let shift = 0;
    for (const run of runs) {
      if (line < run.beforeStart) break;
      if (line < run.beforeStart + run.before.length) return undefined;
      shift += run.after.length - run.before.length;
    }
    return line + shift;
  };
  return new Map([...values].flatMap(([key, value]) => {
    const line = moved(key - first);
    return line === undefined ? [] : [[line + first, value] as const];
  }));
};

/**
 * Moves offset ranges from `before` to `after`.
 * Ranges before the changed span stay, ranges after it shift by the change in length, a range that holds it
 * inside keeps its start and moves its end by the change in length (docs/adr/0218), and other ranges that touch it go.
 */
export const carryRanges = <R extends { from: number; to: number }>(ranges: readonly R[], before: string, after: string): R[] => {
  if (before === after) return [...ranges];
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < limit && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix
    && before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)) suffix++;
  const changedEnd = before.length - suffix;
  const delta = after.length - before.length;
  return ranges.flatMap(range => range.to <= prefix ? [range]
    : range.from >= changedEnd ? [{ ...range, from: range.from + delta, to: range.to + delta }]
    : range.from < prefix && changedEnd <= range.to ? [{ ...range, to: range.to + delta }] : []);
};
