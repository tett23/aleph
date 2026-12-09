// panini's writing checks, an experiment (docs/adr/0223): while the toggle is on,
// each gm, md and txt sheet is checked by Rust's panini_lint at the times of the
// writing checks, one run at a time per sheet, and the result drawn as the
// diagnostics of the source "panini" when the text is still the one checked.
// Apart from the app (api.ts, the settings) so that it can be tested with node --test.
import type { Diag } from "./ed/diag.ts";

export const PANINI_KINDS = ["gm", "md", "txt"];
/** Longer sheets are not checked, as the writing checks of docs/adr/0030. */
export const PANINI_LIMIT = 300_000;
export const PANINI_SOURCE = "panini";

/** config.json's experimentalPanini: on only when it is true. */
export const readExperimentalPanini = (v: unknown): boolean => v === true;

/** What panini needs of an editor. */
export type PaniniSheet = { text: () => string; setDiagnostics: (list: Diag[], source: string) => void };

export type PaniniDeps = {
  /** Rust's panini_lint. */
  lint: (text: string, kind: string) => Promise<Diag[]>;
  /** The toggle, read when a run starts and when its result returns. */
  enabled: () => boolean;
  /** A failure's text, or null after a success. */
  failed: (message: string | null) => void;
};

export const createPanini = (deps: PaniniDeps) => {
  const sheets = new Set<{ run: () => void; clear: () => void }>();

  const attach = (sheet: PaniniSheet, kind: string) => {
    let running = false;
    let again = false;
    let detached = false;
    const clear = () => sheet.setDiagnostics([], PANINI_SOURCE);
    const finish = () => {
      running = false;
      if (!again) return;
      again = false;
      run();
    };
    const run = (): void => {
      if (detached || !PANINI_KINDS.includes(kind)) return;
      if (!deps.enabled()) return clear();
      // one process per sheet: a call while one runs runs once after it
      if (running) {
        again = true;
        return;
      }
      const text = sheet.text();
      if (text.length > PANINI_LIMIT) return clear();
      running = true;
      deps.lint(text, kind).then(
        (diags) => {
          if (detached || !deps.enabled() || sheet.text() !== text) return finish();
          sheet.setDiagnostics(diags, PANINI_SOURCE);
          deps.failed(null);
          finish();
        },
        (error: unknown) => {
          if (!detached && deps.enabled()) {
            clear();
            deps.failed(String(error));
          }
          finish();
        },
      );
    };
    const entry = { run, clear };
    sheets.add(entry);
    return {
      run,
      detach: () => {
        detached = true;
        sheets.delete(entry);
      },
    };
  };

  /** The toggle changed: off clears every open sheet's panini diagnostics, on checks them at once. */
  const toggled = () => sheets.forEach((s) => (deps.enabled() ? s.run() : s.clear()));

  return { attach, toggled };
};
