// The writing checks as a sheet check (docs/adr/0228): which sheets they run on,
// when they run (once right after the editor is made, then 700 ms after the text
// last changed), and when the status bar says a sheet is too long to check.
// The clock and the check itself are passed in, so that node --test can run it.
import type { CheckPort, SheetCheckRegistration } from "./sheet-checks.ts";
import type { Doc } from "./store.ts";

export const PROOFREAD_KINDS = ["gm", "md", "txt"];
/** Sheets longer than this are not checked. */
export const PROOFREAD_LIMIT = 300_000;
const WAIT = 700;

/** What the timing needs of the clock. */
export type Clock = {
  setTimeout: (f: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  queueMicrotask: (f: () => void) => void;
};

/** A sheet being checked, for checking it again (a setting or the writing direction changed). */
export type ProofreadSheet = { project: string | null; run: () => void };

export type ProofreadDeps = {
  clock: Clock;
  /** Checks the sheet once; `isCurrent` turns false once a later run started or the check stopped. */
  run: (doc: Doc, port: CheckPort, isCurrent: () => boolean) => void;
  /** The sheets being checked: added when a check starts, removed at its cleanup. */
  sheets: Set<ProofreadSheet>;
};

/** The registration of the writing checks for ctx.sheetChecks. */
export const proofreadRegistration =
  ({ clock, run, sheets }: ProofreadDeps): SheetCheckRegistration =>
  (doc) =>
    PROOFREAD_KINDS.includes(doc.kind)
      ? (port) => {
          let timer = 0;
          let generation = 0;
          let stopped = false;
          const once = () => {
            if (stopped) return;
            const current = ++generation;
            run(doc, port, () => !stopped && generation === current);
          };
          const sheet: ProofreadSheet = { project: doc.project, run: once };
          sheets.add(sheet);
          const off = port.listen(() => {
            clock.clearTimeout(timer);
            timer = clock.setTimeout(once, WAIT);
          });
          clock.queueMicrotask(once);
          return () => {
            stopped = true;
            generation++;
            clock.clearTimeout(timer);
            off();
            sheets.delete(sheet);
          };
        }
      : null;

/** Whether the status bar says 「長いため文章の検査をしていません」 for the shown sheet's text now. */
export const showsTooLong = (text: string, enabled: boolean): boolean => enabled && text.length > PROOFREAD_LIMIT;
