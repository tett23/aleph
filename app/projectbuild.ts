// Building a project from Aleph (docs/adr/0058): golem build's arguments, its
// result, the status item, and one build at a time per project.
import type { OutputFontCandidate } from "./api.ts";
import { parseDiagnostics, type Diagnostic } from "./diag/parse.ts";

export type NamedPdfTarget = `pdf:${string}`;
export type BuildTarget = "all" | "pdf" | "html" | "epub" | "text" | NamedPdfTarget;

export type BuildOptions = {
  target: BuildTarget;
  profile: "dev" | "prod";
  marks: "none" | "japanese" | "western";
};

export const TARGETS: BuildOptions["target"][] = ["all", "pdf", "html", "epub", "text"];
export const PROFILES: BuildOptions["profile"][] = ["dev", "prod"];
export const MARKS: BuildOptions["marks"][] = ["none", "japanese", "western"];

export const DEFAULT_OPTIONS: BuildOptions = { target: "all", profile: "dev", marks: "none" };

const RESERVED_WINDOWS_NAMES = new Set([
  "con", "prn", "aux", "nul",
  "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
  "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
]);

export const isNamedPdfTarget = (v: unknown): v is NamedPdfTarget =>
  typeof v === "string" && /^pdf:[a-z][a-z0-9-]*$/.test(v) && !RESERVED_WINDOWS_NAMES.has(v.slice(4));

export const buildTargets = (namedPdfOutputs: readonly string[] = []): BuildTarget[] => [
  ...TARGETS,
  ...namedPdfOutputs.map((name): NamedPdfTarget => `pdf:${name}`),
];

/** Whether the marks apply: they are the PDF's. */
export const marksApply = (o: BuildOptions) => o.target === "all" || o.target === "pdf" || o.target.startsWith("pdf:");

export const buildArgs = (o: BuildOptions): string[] => [
  "build",
  "--format",
  "json",
  "--no-notices",
  "--profile",
  o.profile,
  ...(o.target === "all" ? [] : ["--target", o.target]),
  ...(o.marks !== "none" && marksApply(o) ? ["--marks", o.marks] : []),
];

const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);

/** ui.buildOptions as kept in config.json: unknown or malformed values are the defaults. */
export const readBuildOptions = (v: unknown, namedPdfOutputs?: readonly string[]): BuildOptions => {
  const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const target = namedPdfOutputs !== undefined
    ? pick(r.target, buildTargets(namedPdfOutputs), DEFAULT_OPTIONS.target)
    : isNamedPdfTarget(r.target) ? r.target : pick(r.target, TARGETS, DEFAULT_OPTIONS.target);
  return {
    target,
    profile: pick(r.profile, PROFILES, DEFAULT_OPTIONS.profile),
    marks: pick(r.marks, MARKS, DEFAULT_OPTIONS.marks),
  };
};

export type BuildResult = { failed: boolean; seconds: number; items: Diagnostic[] };

/** golem build's standard error: the diagnostics, or a failure shown by the output's first 20 lines. */
export const readBuildResult = (code: number, stderr: string, stdout: string, root = ""): Omit<BuildResult, "seconds"> => {
  const r = parseDiagnostics(stderr, root);
  if (r.raw === null) return { failed: code !== 0 && !r.items.some((d) => d.severity === "error"), items: r.items };
  const text = (stderr.trim() || stdout.trim()).split("\n").slice(0, 20).join("\n");
  return { failed: true, items: [{ code: "", severity: "error", message: text || `error[A03218]: Golem が理由を出さずに終わったため、ビルドできませんでした（終了コード ${code}）。もう一度「ビルド」を選んでください` }] };
};

/** The status bar's item: null before the first build. `running`: a build has taken long, and the mark of its wait shows (docs/adr/0354). */
export const buildStatus = (r: BuildResult | null, running: boolean): { cls: string; text: string } | null => {
  if (running) return { cls: "running", text: "build" };
  if (!r) return null;
  const has = (s: Diagnostic["severity"]) => r.items.some((d) => d.severity === s);
  return { cls: r.failed || has("error") ? "ng" : has("warning") ? "warn" : "ok", text: `● build ${r.seconds.toFixed(1)} 秒` };
};

/** One run at a time per key; asks while running make one more run after it. */
export const createRunner = (run: (key: string) => Promise<void>) => {
  const state = new Map<string, { busy: boolean; again: boolean }>();
  const go = async (key: string): Promise<void> => {
    const s = state.get(key) ?? { busy: false, again: false };
    state.set(key, s);
    if (s.busy) return void (s.again = true);
    s.busy = true;
    try {
      await run(key);
    } finally {
      s.busy = false;
    }
    if (s.again) {
      s.again = false;
      await go(key);
    }
  };
  return go;
};

/**
 * The description of an output font edition (docs/adr/0178): a candidate without a source,
 * such as a font of ktav's local index, says so in the source's place (docs/adr/0275).
 */
export const describeVersion = (font: OutputFontCandidate): string =>
  [font.family, font.style, font.version, font.source ?? "配布元: 記録なし", font.license_kind].filter(Boolean).join(" · ");
