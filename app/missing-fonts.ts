// Shared helpers for copying missing fonts from diagnostics and the right sidebar (docs/adr/0315).
import { copyFonts, fontsWanted, type Fs } from "./library.ts";
import type { Action } from "./notify.ts";
import { basename } from "./path.ts";
import { isMissingFontProblem, type Problem } from "./problems.ts";

export type FontsForOpts = { recheck?: boolean; rerunSource?: string };

const RECHECK_SOURCES: ReadonlySet<string> = new Set(["lint", "preflight"]);
const DISABLED_TITLE = "設定の「共有ライブラリ」でフォルダを指定してください";
const DISABLED_ARIA = "共有ライブラリからコピー（共有ライブラリ未設定）";
const FONT_FILE = /\.(?:otf|ttf|ttc|woff2?)$/i;
const RERUN_GUIDANCE = "。再ビルドまたは再検査すると診断が更新されます";

export type CopyMissingFontsDeps = {
  libraryDir: string;
  fs: Fs;
  reloadTree: () => Promise<void>;
  refresh: (parts: string[]) => void;
  /** Notes that a font was copied into the project (docs/adr/0350 I3). */
  changed: (project: string) => void;
  recheck: (projects: string[]) => Promise<void>;
  /** Runs preflight again when its kept result has a missing font (docs/adr/0350 I7). */
  recheckPreflight: (project: string) => Promise<void>;
  reruns: ReadonlyMap<string, (project: string) => void | Promise<void>>;
  toast: (msg: string) => void;
  onCopyError: (error: unknown) => void;
  onMissing: (missing: string[], actions: Action[]) => void;
  openLibrary?: (scope?: string, kind?: "emet" | "font" | "plugin") => void;
};

/** Fonts named in `style.toml` that are not present in `project`; never rejects when `style.toml` is absent. */
export const missingFontNames = async (
  fs: Pick<Fs, "readText" | "exists">,
  project: string,
): Promise<string[]> => {
  const style = await fs.readText(`${project}/style.toml`).catch(() => "");
  const wanted = fontsWanted(style);
  const present = await Promise.all(wanted.map((font) => fs.exists(`${project}/${font}`)));
  return wanted.filter((_, i) => !present[i]);
};

/** Whether the right sidebar should offer the bulk copy button (docs/adr/0315 I8). */
export const shouldShowRightSidebarCopyButton = async (
  fs: Pick<Fs, "readText" | "exists">,
  libraryDir: string,
  project: string | null | undefined,
): Promise<boolean> => {
  if (!libraryDir || !project) return false;
  return (await missingFontNames(fs, project)).length > 0;
};

/** The button shown on missing-font diagnostic rows (docs/adr/0315 I1, I2, I7). */
export const missingFontButtonHtml = (hasProject: boolean, problem: Problem, libraryDir: string): string => {
  if (!hasProject || !isMissingFontProblem(problem)) return "";
  if (!libraryDir) {
    return `<button type="button" class="btn small" data-copy-missing-fonts disabled title="${DISABLED_TITLE}" aria-label="${DISABLED_ARIA}">共有ライブラリからコピー</button>`;
  }
  return `<button type="button" class="btn small" data-copy-missing-fonts>共有ライブラリからコピー</button>`;
};

/** Handles a click on a missing-font row button without triggering row navigation (docs/adr/0315 I3, I7). */
export const dispatchMissingFontRowClick = (args: {
  problem: Problem;
  project: string | null | undefined;
  libraryDir: string;
  disabled: boolean;
  cancelSingleClick?: () => void;
  copy: (project: string, rerunSource: string) => unknown;
}): boolean => {
  args.cancelSingleClick?.();
  if (!args.project || !args.libraryDir || args.disabled) return true;
  void args.copy(args.project, args.problem.source);
  return true;
};

/** Copies missing fonts non-destructively, refreshes tree/sidebars, and optionally rechecks diagnostics (docs/adr/0315 I4–I6). */
export const copyMissingFonts = async (
  deps: CopyMissingFontsDeps,
  project: string,
  quiet = false,
  reportMissing = false,
  opts?: FontsForOpts,
): Promise<void> => {
  if (!deps.libraryDir && !reportMissing) return;
  // each font is noted as it is copied, so one copied before a failure counts too
  const noting: Fs = {
    ...deps.fs,
    copyFile: async (from, to) => {
      await deps.fs.copyFile(from, to);
      if (FONT_FILE.test(to)) deps.changed(project);
    },
  };
  const copied = deps.libraryDir
    ? await copyFonts(noting, deps.libraryDir, project).catch((error) => {
        if (reportMissing) deps.onCopyError(error);
        return [];
      })
    : [];
  const rerun = opts?.recheck === true && opts.rerunSource ? deps.reruns.get(opts.rerunSource) : undefined;
  const needsRerunNote =
    opts?.recheck === true && !!opts.rerunSource && !RECHECK_SOURCES.has(opts.rerunSource) && !rerun;
  if (copied.length > 0) {
    deps.toast(`共有ライブラリからフォントをコピーしました：${copied.map(basename).join("、")}${needsRerunNote ? RERUN_GUIDANCE : ""}`);
    await deps.reloadTree();
    deps.refresh(["sidebar", "rightSidebar"]);
    if (opts?.recheck === true) {
      await deps.recheck([project]);
      await deps.recheckPreflight(project);
      if (rerun) await rerun(project);
    }
  }
  if (reportMissing) {
    const missing = await missingFontNames(deps.fs, project);
    if (missing.length > 0) {
      deps.onMissing(missing, [
        {
          label: "ライブラリで開く",
          primary: true,
          run: () => deps.openLibrary?.(undefined, "font"),
        },
      ]);
    }
  } else if (!copied.length && !quiet) {
    deps.toast("足りないフォントはありません");
  }
};
