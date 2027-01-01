// Cover and jacket generation via `golem cover` (docs/adr/0288).
import { withCause } from "./messages.ts";
import { argPath, fromTool, isAbsolute } from "./path.ts";

export type CoverPlanRect = {
  leftMm: number;
  topMm: number;
  widthMm: number;
  heightMm: number;
};

export type CoverPlanSpine =
  | { widthMm: number; mode: "explicit" }
  | { widthMm: number; mode: "automatic"; bodyPages?: number; adjustmentMm?: number }
  /** Taken from the book's production.json (docs/adr/0367). */
  | { widthMm: number; mode: "production" };

export type CoverPlan = {
  kind: "cover" | "jacket";
  binding: "left" | "right";
  spine: CoverPlanSpine;
  trim: CoverPlanRect;
  bleed: CoverPlanRect;
  media: CoverPlanRect;
  finish: "none" | "pp-gloss" | "pp-matte";
  template: boolean;
};

export type CoverToolRunner = (
  name: "golem",
  cwd: string,
  args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isRect = (v: unknown): v is CoverPlanRect =>
  isRecord(v) &&
  typeof v.leftMm === "number" &&
  Number.isFinite(v.leftMm) &&
  typeof v.topMm === "number" &&
  Number.isFinite(v.topMm) &&
  typeof v.widthMm === "number" &&
  Number.isFinite(v.widthMm) &&
  typeof v.heightMm === "number" &&
  Number.isFinite(v.heightMm);

const isSpine = (v: unknown): v is CoverPlanSpine =>
  isRecord(v) &&
  typeof v.widthMm === "number" &&
  Number.isFinite(v.widthMm) &&
  (v.mode === "explicit" || v.mode === "automatic" || v.mode === "production");

export const coverPlanArgs = (configPath: string): string[] => [
  "cover",
  argPath(configPath),
  "--plan",
];

export const coverOutputArgs = (configPath: string, outputDir: string): string[] => [
  "cover",
  argPath(configPath),
  "--output",
  argPath(outputDir),
];

export const coverOutputPdfPath = (outputDir: string, kind: CoverPlan["kind"]): string => {
  const base = outputDir.replace(/\/+$/, "");
  return `${base}/${kind}.pdf`;
};

export const parseCoverPlan = (
  raw: string,
): { ok: true; value: CoverPlan } | { ok: false; error: string } => {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "error[A03205]: golem cover --plan の JSON を読み取れません" };
  }
  if (!isRecord(data)) return { ok: false, error: "error[A03206]: golem cover --plan の出力がオブジェクトではありません" };
  if (data.kind !== "cover" && data.kind !== "jacket") {
    return { ok: false, error: "error[A03207]: golem cover --plan: kind は cover または jacket である必要があります" };
  }
  if (data.binding !== "left" && data.binding !== "right") {
    return { ok: false, error: "error[A03208]: golem cover --plan: binding は left または right である必要があります" };
  }
  if (!isSpine(data.spine)) return { ok: false, error: "error[A03209]: golem cover --plan: spine が不正です" };
  if (!isRect(data.trim) || !isRect(data.bleed) || !isRect(data.media)) {
    return { ok: false, error: "error[A03210]: golem cover --plan: trim / bleed / media が不正です" };
  }
  if (data.finish !== "none" && data.finish !== "pp-gloss" && data.finish !== "pp-matte") {
    return { ok: false, error: "error[A03211]: golem cover --plan: finish が不正です" };
  }
  if (typeof data.template !== "boolean") {
    return { ok: false, error: "error[A03212]: golem cover --plan: template が真偽値ではありません" };
  }
  return { ok: true, value: data as CoverPlan };
};

export const fitsOutputPaper = (plan: Pick<CoverPlan, "bleed" | "media">): boolean => {
  const eps = 1e-6;
  return (
    plan.bleed.leftMm >= plan.media.leftMm - eps &&
    plan.bleed.topMm >= plan.media.topMm - eps &&
    plan.bleed.leftMm + plan.bleed.widthMm <= plan.media.leftMm + plan.media.widthMm + eps &&
    plan.bleed.topMm + plan.bleed.heightMm <= plan.media.topMm + plan.media.heightMm + eps
  );
};

const SPINE_LABEL: Record<CoverPlanSpine["mode"], string> = {
  explicit: "明示",
  automatic: "自動",
  production: "製本の指示",
};

const FINISH_LABEL: Record<CoverPlan["finish"], string> = {
  none: "PP なし",
  "pp-gloss": "PP グロス",
  "pp-matte": "PP マット",
};

export const formatCoverPlanSummary = (plan: CoverPlan): string => {
  const kind = plan.kind === "cover" ? "本体表紙" : "ブックカバー";
  const binding = plan.binding === "left" ? "左綴じ" : "右綴じ";
  const fits = fitsOutputPaper(plan) ? "出力用紙に収まる" : "出力用紙に収まらない";
  const lines = [
    `種別: ${kind} / 綴じ方向: ${binding}`,
    `背幅: ${plan.spine.widthMm} mm（${SPINE_LABEL[plan.spine.mode]}）`,
    `仕上がり: ${plan.trim.widthMm} × ${plan.trim.heightMm} mm / 塗り足し: ${plan.bleed.widthMm} × ${plan.bleed.heightMm} mm`,
    `用紙収まり: ${fits}（出力用紙 ${plan.media.widthMm} × ${plan.media.heightMm} mm）`,
    `加工: ${FINISH_LABEL[plan.finish]}${plan.template ? " / 設計用テンプレート" : ""}`,
  ];
  return lines.join("\n");
};

export const runCoverPlan = async (
  input: { cwd: string; configPath: string },
  runTool: CoverToolRunner,
): Promise<{ ok: true; plan: CoverPlan } | { ok: false; error: string }> => {
  const out = await runTool("golem", input.cwd, coverPlanArgs(input.configPath));
  if (out.code !== 0) {
    const log = (out.stderr || out.stdout).trim();
    return { ok: false, error: log || "error[A03213]: golem cover --plan に失敗しました" };
  }
  const parsed = parseCoverPlan(out.stdout);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, plan: parsed.value };
};

export const runCoverOutput = async (
  input: { cwd: string; configPath: string; outputDir: string; kind: CoverPlan["kind"] },
  runTool: CoverToolRunner,
): Promise<{ ok: true; pdfPath: string } | { ok: false; error: string }> => {
  const out = await runTool("golem", input.cwd, coverOutputArgs(input.configPath, input.outputDir));
  if (out.code !== 0) {
    const log = (out.stderr || out.stdout).trim();
    return { ok: false, error: log || "error[A03214]: golem cover --output に失敗しました" };
  }
  return { ok: true, pdfPath: coverOutputPdfPath(input.outputDir, input.kind) };
};

export const resolveInDir = (cwd: string, p: string): string => {
  // a path typed on Windows may be `C:\a` (docs/adr/0334)
  const path = fromTool(cwd, p);
  return isAbsolute(cwd, path) ? path : `${cwd.replace(/\/+$/, "")}/${path.replace(/^\.\//, "")}`;
};

export type CoverWorkflowDeps = {
  runTool: CoverToolRunner;
  confirmPlan: (summary: string) => Promise<boolean>;
  askOutputDir: (defaultDir: string) => Promise<string | null>;
  reloadTree: () => Promise<void>;
  openPreview: (pdfPath: string) => Promise<void>;
  notifyError: (message: string) => void;
};

export const generateCoverWorkflow = async (
  input: { cwd: string; configPath: string; defaultOutputDir: string },
  deps: CoverWorkflowDeps,
): Promise<boolean> => {
  const planRes = await runCoverPlan({ cwd: input.cwd, configPath: input.configPath }, deps.runTool);
  if (!planRes.ok) {
    deps.notifyError(withCause("error[A03203]: 表紙の生成計画を作れませんでした。表紙設定の JSON を直してから、もう一度「表紙を生成…」を選んでください", planRes.error));
    return false;
  }
  const summary = formatCoverPlanSummary(planRes.plan);
  if (!(await deps.confirmPlan(summary))) return false;
  const rawDir = await deps.askOutputDir(input.defaultOutputDir);
  if (!rawDir) return false;
  const outputDir = resolveInDir(input.cwd, rawDir.trim());
  const outRes = await runCoverOutput(
    { cwd: input.cwd, configPath: input.configPath, outputDir, kind: planRes.plan.kind },
    deps.runTool,
  );
  if (!outRes.ok) {
    deps.notifyError(withCause("error[A03204]: 表紙を生成できませんでした。表紙設定の JSON と出力先を確かめてから、もう一度「表紙を生成…」を選んでください", outRes.error));
    return false;
  }
  await deps.reloadTree();
  await deps.openPreview(outRes.pdfPath);
  return true;
};
