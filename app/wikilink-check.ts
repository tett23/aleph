// The check of a Markdown sheet's wikilinks (docs/adr/0231): run by both the
// regular editor and the Canvas editor as a sheet check (docs/adr/0227). It sets
// the diagnostics of source `wikilink` and, when the text settles, asks for the
// index to be built again. Apart from the app so that it can be tested with node --test.
import type { Diag } from "./ed/diag.ts";
import type { SheetCheckRegistration } from "./sheet-checks.ts";

export type WikilinkCheckDeps = {
  /** The diagnostics of the links of the sheet at `path` with `text`. */
  diagnose: (path: string, text: string) => Diag[];
  /** The text of `path` settled: the index is built again, and markAll() follows. */
  changed: (path: string, text: string) => void;
};

/** The registration for ctx.sheetChecks, and markAll() that sets every running check's diagnostics again. */
export const createWikilinkChecks = (deps: WikilinkCheckDeps, delay = 500) => {
  const marks = new Set<() => void>();
  const register: SheetCheckRegistration = (doc) =>
    doc.kind === "md"
      ? (port) => {
          const mark = () => port.setDiagnostics(deps.diagnose(port.path(), port.text()), "wikilink");
          marks.add(mark);
          let timer: ReturnType<typeof setTimeout> | undefined;
          const off = port.listen(() => {
            clearTimeout(timer);
            timer = setTimeout(() => deps.changed(port.path(), port.text()), delay);
          });
          queueMicrotask(() => marks.has(mark) && mark());
          return () => {
            clearTimeout(timer);
            off();
            marks.delete(mark);
          };
        }
      : null;
  return { register, markAll: () => marks.forEach((m) => m()) };
};
