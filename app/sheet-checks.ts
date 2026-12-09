// The checks of a sheet that both the regular editor and the Canvas editor run
// (docs/adr/0227): each registration in ctx.sheetChecks gets the sheet and gives a
// check or null; a check gets the editor's port and gives back its cleanup.
// Apart from the editors so that it can be tested with node --test.
import type { Diag } from "./ed/diag.ts";
import type { Doc } from "./store.ts";

/** What a check gets of an editor: the path, the text, its changes, and its own diagnostics. */
export type CheckPort = {
  /** The sheet's path now: the new one after a rename (docs/adr/0231). */
  path: () => string;
  /** The text now. */
  text: () => string;
  /** Calls `f` after each change of the text; returns what stops it. */
  listen: (f: () => void) => () => void;
  /** Replaces the diagnostics of `source` with `list`; other sources' stay. */
  setDiagnostics: (list: Diag[], source: string) => void;
};

/** A check: started with the editor's port, it returns its cleanup. */
export type SheetCheck = (port: CheckPort) => () => void;

/** A registration: the check to run on a sheet, or null to run nothing. */
export type SheetCheckRegistration = (doc: Doc) => SheetCheck | null;

/** Starts each registration's check on the sheet once; the returned function calls their cleanups once. */
export const startSheetChecks = (registrations: readonly SheetCheckRegistration[], doc: Doc, port: CheckPort): (() => void) => {
  const cleanups = registrations.flatMap((register) => {
    const check = register(doc);
    return check ? [check(port)] : [];
  });
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    cleanups.forEach((f) => f());
  };
};

/** The key of `editors` that holds `self` (an editor keeps its place under the new path after a rename); `fallback` before it is put there (docs/adr/0231). */
export const editorPath = <E>(editors: ReadonlyMap<string, E>, self: E | null, fallback: string): string =>
  [...editors.entries()].find(([, e]) => e === self)?.[0] ?? fallback;
