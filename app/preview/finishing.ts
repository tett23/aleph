// Cover and jacket finishing preview via `shem cover-preview` (docs/adr/0286).
import { argPath } from "../path.ts";

export type PdfRect = [number, number, number, number];

export type FinishingPaper = {
  name: string;
  weight:
    | { grammageGsm: number }
    | { kg: number; widthMm: number; heightMm: number; sheets: number };
  thicknessMm?: number;
};

export type FinishingPanel = {
  kind: "front" | "spine" | "back" | "frontFlap" | "backFlap";
  box: PdfRect;
};

export type FinishingSpine =
  | { widthMm: number; mode: "explicit" }
  | { widthMm: number; mode: "automatic"; bodyPages: number; adjustmentMm: number };

export type FinishingV1 = {
  version: 1;
  pdfSha256: string;
  page: 1;
  kind: "cover" | "jacket";
  trimBox: PdfRect;
  bleedBox: PdfRect;
  panels: FinishingPanel[];
  paper: { body: FinishingPaper; output: FinishingPaper };
  spine: FinishingSpine;
  finish: "none" | "pp-gloss" | "pp-matte";
  template: boolean;
};

export type CoverBox = "trim" | "bleed";

export type CoverPreviewSettings = {
  box: CoverBox;
  guides: boolean;
  pp: boolean;
};

export type ToolRunner = (
  name: "shem",
  cwd: string,
  args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

export type CoverPreviewResult =
  | { kind: "ok"; png: string; notice: string }
  | { kind: "error"; message: string }
  | { kind: "unsupported"; message: string };

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const newCoverPreviewSettings = (): CoverPreviewSettings => ({
  box: "trim",
  guides: false,
  pp: false,
});

export const finishingJsonPath = (pdfPath: string): string => {
  const i = pdfPath.lastIndexOf("/");
  if (i < 0) return "finishing.json";
  if (i === 0) return "/finishing.json";
  return `${pdfPath.slice(0, i)}/finishing.json`;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isPaper = (v: unknown): v is FinishingPaper =>
  isRecord(v) && typeof v.name === "string" && isRecord(v.weight);

const isSpine = (v: unknown): v is FinishingSpine =>
  isRecord(v) &&
  typeof v.widthMm === "number" &&
  Number.isFinite(v.widthMm) &&
  (v.mode === "explicit" || v.mode === "automatic");

export const parseFinishing = (
  raw: string,
): { ok: true; value: FinishingV1 } | { ok: false; error: string } => {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "finishing.json: JSON を読み取れません" };
  }
  if (!isRecord(data)) return { ok: false, error: "finishing.json: オブジェクトではありません" };
  if (data.version !== 1) return { ok: false, error: "finishing.json: version は 1 である必要があります" };
  if (data.kind !== "cover" && data.kind !== "jacket") {
    return { ok: false, error: "finishing.json: kind は cover または jacket である必要があります" };
  }
  if (!isRecord(data.paper) || !isPaper(data.paper.body) || !isPaper(data.paper.output)) {
    return { ok: false, error: "finishing.json: paper.body と paper.output が必要です" };
  }
  if (!isSpine(data.spine)) {
    return { ok: false, error: "finishing.json: spine が不正です" };
  }
  if (data.finish !== "none" && data.finish !== "pp-gloss" && data.finish !== "pp-matte") {
    return { ok: false, error: "finishing.json: finish が不正です" };
  }
  if (typeof data.template !== "boolean") {
    return { ok: false, error: "finishing.json: template が真偽値ではありません" };
  }
  return { ok: true, value: data as FinishingV1 };
};

export const coverPreviewArgs = (
  pdf: string,
  finishing: string,
  outputPng: string,
  dpi: number,
  settings: CoverPreviewSettings,
): string[] => [
  "cover-preview",
  "--finishing",
  argPath(finishing),
  "--box",
  settings.box,
  "--dpi",
  String(Math.round(dpi)),
  ...(settings.guides ? ["--guides"] : []),
  ...(settings.pp ? ["--pp"] : []),
  argPath(pdf),
  argPath(outputPng),
];

export const isUnsupportedCoverPreview = (log: string): boolean =>
  /unknown command\s+cover-preview|unrecognized subcommand.*cover-preview/i.test(log);

const FINISH_LABEL: Record<FinishingV1["finish"], string> = {
  none: "PP なし",
  "pp-gloss": "PP グロス",
  "pp-matte": "PP マット",
};

export const finishingStatusSummary = (f: FinishingV1): string => {
  const kind = f.kind === "cover" ? "本体表紙" : "ブックカバー";
  const mode = f.spine.mode === "explicit" ? "明示" : "自動";
  const parts = [
    kind,
    `背幅 ${f.spine.widthMm} mm（${mode}）`,
    `本文: ${f.paper.body.name}`,
    `表紙: ${f.paper.output.name}`,
    FINISH_LABEL[f.finish],
  ];
  if (f.template) parts.push("設計用テンプレート（絵柄はそのまま描画）");
  return parts.join(" · ");
};

export const coverControls = (
  settings: CoverPreviewSettings,
  finishing: FinishingV1,
  issue = "",
  unsupported = false,
): string => {
  const status = unsupported
    ? "この shem は cover-preview に対応していません。shem ADR 0112 に対応した shem が必要です。"
    : issue || finishingStatusSummary(finishing);
  const fallback = unsupported
    ? '<button type="button" data-cover-fallback>通常の表示に切り替え</button>'
    : "";
  return (
    '<span class="book-controls" aria-label="表紙とカバーの確認">'
    + '<button type="button" data-cover-box="trim" aria-pressed="' + (settings.box === "trim") + '">仕上がり</button>'
    + '<button type="button" data-cover-box="bleed" aria-pressed="' + (settings.box === "bleed") + '">塗り足し</button>'
    + '<button type="button" data-cover-guides aria-pressed="' + settings.guides + '">断裁・折り線</button>'
    + '<button type="button" data-cover-pp aria-pressed="' + settings.pp + '">PP 加工</button>'
    + fallback
    + '<small class="book-status" role="status">' + esc(status) + "</small></span>"
  );
};

export const coverClick = (
  target: Element,
  settings: CoverPreviewSettings,
): "render" | "fallback" | null => {
  if (target.closest("[data-cover-fallback]")) return "fallback";
  const box = target.closest<HTMLElement>("[data-cover-box]")?.dataset.coverBox;
  if (box === "trim" || box === "bleed") {
    settings.box = box;
    return "render";
  }
  if (target.closest("[data-cover-guides]")) {
    settings.guides = !settings.guides;
    return "render";
  }
  if (target.closest("[data-cover-pp]")) {
    settings.pp = !settings.pp;
    return "render";
  }
  return null;
};

export const renderCoverPreview = async (
  input: {
    cwd: string;
    pdf: string;
    finishingPath: string;
    outputPng: string;
    dpi: number;
    settings: CoverPreviewSettings;
  },
  runTool: ToolRunner,
): Promise<CoverPreviewResult> => {
  const args = coverPreviewArgs(
    input.pdf,
    input.finishingPath,
    input.outputPng,
    input.dpi,
    input.settings,
  );
  const out = await runTool("shem", input.cwd, args);
  const log = (out.stderr || out.stdout).trim();
  if (out.code === 0) {
    return { kind: "ok", png: input.outputPng, notice: log };
  }
  if (isUnsupportedCoverPreview(log)) {
    return {
      kind: "unsupported",
      message: "この shem は cover-preview に対応していません。shem ADR 0112 に対応した shem が必要です。",
    };
  }
  return {
    kind: "error",
    message: log || "shem cover-preview に失敗しました",
  };
};
