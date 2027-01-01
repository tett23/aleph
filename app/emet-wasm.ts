// "Wasm に変換" for a single .emet file (docs/adr/0252).
import { api } from "./api.ts";
import { addCommands } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import { withCause } from "./messages.ts";
import { basename, dirname, fromTool } from "./path.ts";
import type { Problem } from "./problems.ts";
import { allDocs, dirty, focused } from "./store.ts";
import { choiceDialog, confirmDialog, type MenuItem } from "./ui/dom.ts";
import { projectOf } from "./workspace.ts";

let reloadTreeHook: ((ctx: Ctx) => Promise<void>) | null = null;
export const setEmetWasmTreeReloader = (fn: (ctx: Ctx) => Promise<void>) => {
  reloadTreeHook = fn;
};

export type EmetDiagnostic = {
  file: string | null;
  line: number | null;
  col: number | null;
  severity: string;
  message: string;
  code: string;
};

export type EmetWasmPlan = {
  input: string;
  project: string | null;
  destination: string | null;
  overwrite: boolean;
  revision: string;
  needsDestination: boolean;
};

export type EmetWasmOutcome =
  | { status: "succeeded"; input: string; destination: string; sha256: string }
  | { status: "failed"; input: string; diagnostics: EmetDiagnostic[]; rawOutput: string };

export type BuildDeps = {
  askSave?: (path: string) => Promise<boolean>;
  confirmOverwrite?: (destination: string) => Promise<boolean>;
  pickDestination?: (source: string) => Promise<string | null>;
};

const problemsBySource = new Map<string, Problem[]>();
const inFlightDestinations = new Set<string>();

export const isEmetPath = (path: string | null | undefined): path is string =>
  typeof path === "string" && path.toLowerCase().endsWith(".emet");

export const emetWasmProblems = (): Problem[] =>
  [...problemsBySource.values()].flat();

export const clearEmetWasmProblems = (sourcePath?: string): void => {
  if (sourcePath === undefined) problemsBySource.clear();
  else problemsBySource.delete(sourcePath);
};

const resolveDiagnosticFile = (baseDir: string, sourcePath: string, file: string | null): string => {
  if (!file) return sourcePath;
  const path = fromTool(baseDir, file);
  if (path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path)) return path;
  return `${baseDir}/${path.replace(/^\.\//, "")}`;
};

export const fromEmetDiagnostics = (baseDir: string, sourcePath: string, items: EmetDiagnostic[]): Problem[] =>
  items.map((d) => ({
    file: resolveDiagnosticFile(baseDir, sourcePath, d.file),
    line: d.line && d.line > 0 ? d.line : null,
    col: d.col && d.col > 0 ? d.col : null,
    ...(d.col && d.col > 0 ? { columnUnits: "codePoint" as const } : {}),
    severity: d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "info",
    message: d.message,
    source: "emet",
    code: d.code,
  }));

const defaultAskSave = async (path: string): Promise<boolean> =>
  (await choiceDialog(
    "未保存の変更があります",
    `${basename(path)} に未保存の変更があります。保存してから Wasm に変換しますか？`,
    ["保存して実行"],
    { escape: true },
  )) === 0;

const defaultConfirmOverwrite = (destination: string): Promise<boolean> =>
  confirmDialog(`${basename(destination)} はもうあります。上書きします`, "上書きする");

export const emetWasmMenuItem = (ctx: Ctx, path: string | null | undefined, id: string): MenuItem | null =>
  isEmetPath(path) ? { id, label: "Wasm に変換", run: () => void buildEmetWasm(ctx, path) } : null;

export const buildEmetWasm = async (ctx: Ctx, sourcePath?: string, deps: BuildDeps = {}): Promise<boolean> => {
  const path = sourcePath ?? focused(ctx.store.get())?.path;
  if (!isEmetPath(path)) return false;

  const askSave = deps.askSave ?? defaultAskSave;
  const confirmOverwrite = deps.confirmOverwrite ?? defaultConfirmOverwrite;
  const pickDestination = deps.pickDestination ?? api.pickEmetWasmDestination;

  try {
    const openDoc = allDocs(ctx.store.get()).find((doc) => doc.path === path);
    if (openDoc && dirty(openDoc)) {
      if (!(await askSave(path))) return false;
      await ctx.save([path]);
      const afterSave = allDocs(ctx.store.get()).find((doc) => doc.path === path);
      if (afterSave && dirty(afterSave)) return false;
    }

    const projectHint = openDoc?.project ?? projectOf(path, ctx.projects);
    let plan = await api.planEmetWasm(path, projectHint);
    if (plan.needsDestination || !plan.destination) {
      const chosen = await pickDestination(path);
      if (!chosen) return false;
      plan = await api.planEmetWasm(path, projectHint, chosen);
    }

    const destination = plan.destination;
    if (!destination) return false;

    if (inFlightDestinations.has(destination)) {
      ctx.notify({ message: `warning[A19042]: ${basename(destination)} への変換がまだ続いているため、始めませんでした。終わってから、もう一度「Wasm に変換」を選んでください`, level: "warning" });
      return false;
    }

    if (plan.overwrite && !(await confirmOverwrite(destination))) return false;

    inFlightDestinations.add(destination);
    let outcome: EmetWasmOutcome;
    try {
      outcome = await api.runEmetWasm(path, projectHint, destination, plan.revision, plan.overwrite);
    } finally {
      inFlightDestinations.delete(destination);
    }

    if (outcome.status === "succeeded") {
      clearEmetWasmProblems(path);
      ctx.refresh(["bottomPanel"]);
      await reloadTreeHook?.(ctx).catch(() => {});
      ctx.notify({
        message: `${basename(outcome.destination)} を作りました（${outcome.destination} / SHA-256: ${outcome.sha256}）`,
        actions: [{ label: "Finder で表示", run: () => void api.revealPath(outcome.destination).catch((e) => ctx.notify({ message: String(e), level: "error", sticky: true })) }],
      });
      return true;
    }

    const baseDir = plan.project ?? dirname(path);
    const mapped = fromEmetDiagnostics(baseDir, path, outcome.diagnostics);
    if (mapped.length > 0) {
      problemsBySource.set(path, mapped);
    } else {
      problemsBySource.set(path, [{
        file: path,
        line: null,
        col: null,
        severity: "error",
        message: outcome.rawOutput.trim() || "error[A19043]: emet が理由を出さずに終わったため、Wasm に変換できませんでした。ファイルを確かめてから、もう一度「Wasm に変換」を選んでください",
        source: "emet",
        code: "",
      }]);
    }
    ctx.refresh(["bottomPanel"]);
    ctx.statusActions.problems?.(ctx);
    ctx.notify({
      message: `error[A19044]: ${basename(path)} を Wasm に変換できませんでした。「問題」タブで診断を確かめてください`,
      level: "error",
      sticky: true,
    });
    return false;
  } catch (error) {
    ctx.notify({
      message: withCause("error[A19045]: Emet を Wasm に変換できませんでした。括弧の中の理由を確かめてから、もう一度「Wasm に変換」を選んでください", error),
      level: "error",
      sticky: true,
    });
    return false;
  }
};

export const registerEmetWasmCommand = (ctx: Ctx) => {
  addCommands(ctx.commands, {
    id: "emet.buildWasm",
    menu: true,
    label: "Wasm に変換",
    when: (s) => focused(s)?.kind === "emet",
    run: (c) => void buildEmetWasm(c),
  });
};
