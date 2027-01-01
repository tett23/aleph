// panini's writing checks, an experiment (docs/adr/0223): while the toggle is on,
// each gm, md and txt sheet is checked by Rust's panini_lint at the times of the
// writing checks, one run at a time per sheet, and the result drawn as the
// diagnostics of the source "panini" when the text is still the one checked.
// Apart from the app (api.ts, the settings) so that it can be tested with node --test.
import type { Diag } from "./ed/diag.ts";
import { withCause } from "./messages.ts";

/** The section's error when a check or a reload fails, with Rust's reason after it (docs/adr/0189). */
const checkFailed = (error: unknown) =>
  withCause("error[A04010]: panini で検査できませんでした。設定の「実験的な機能」の「panini」で、panini の場所と版を確かめてください", error);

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
  const sheets = new Set<{ kind: string; run: () => void; clear: () => void }>();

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
            deps.failed(checkFailed(error));
          }
          finish();
        },
      );
    };
    const entry = { kind, run, clear };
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

  /** The attached sheets with their kinds, for the reload (docs/adr/0227). */
  const attached = () => [...sheets].map(({ kind, run }) => ({ kind, run }));

  return { attach, toggled, sheets: attached };
};

/** What the reload of panini (docs/adr/0227) needs of the app. */
export type ReloadDeps = {
  /** Rust's panini_find: the path found, or the text of panini_lint's failure. */
  find: () => Promise<string>;
  /** The toggle. */
  enabled: () => boolean;
  /** The open sheets that are checked, with their kinds. */
  sheets: () => { kind: string; run: () => void }[];
  /** The section's error: a text, or null to clear it. */
  failed: (message: string | null) => void;
  notify: (note: { message: string; level: "info" | "error" }) => void;
};

/**
 * The reload of panini: found, the section's error is cleared and, with the toggle on, each open
 * gm, md and txt sheet is checked once (I5); not found, nothing is checked, the error is shown with
 * the toggle on, and an error notification says so (I6).
 */
export const reloadPanini = async (deps: ReloadDeps): Promise<void> => {
  const found = await deps.find().then(
    (path) => ({ path }),
    (error: unknown) => ({ error: String(error) }),
  );
  if ("error" in found) {
    deps.failed(deps.enabled() ? checkFailed(found.error) : null);
    deps.notify({
      message: `error[A04009]: panini を読み込みなおせませんでした。設定の「実験的な機能」の「panini」で、panini の場所を確かめてください（${found.error}）`,
      level: "error",
    });
    return;
  }
  deps.failed(null);
  if (deps.enabled()) deps.sheets().filter((s) => PANINI_KINDS.includes(s.kind)).forEach((s) => s.run());
  deps.notify({ message: `panini を読み込みなおしました：${found.path}`, level: "info" });
};

/** A change of panini's path: when Rust wrote it, it is saved and panini reloaded once; otherwise nothing (I7). */
export const changePaniniPath = async <T>(
  write: () => Promise<T | null>,
  save: (written: T) => Promise<void>,
  reload: () => Promise<void>,
): Promise<boolean> => {
  const written = await write();
  if (!written) return false;
  await save(written);
  await reload();
  return true;
};
