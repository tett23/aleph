// Cover and jacket finishing preview via `shem cover-preview` (docs/adr/0286), and version 2 of
// finishing.json: the spine of the production instructions and the die (docs/adr/0367).
import { withCause } from "../messages.ts";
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

/** The spine that `golem cover` took from the book's production.json. */
export type ProductionSpine = {
  widthMm: number;
  mode: "production";
  productionPdfSha256: string;
  blockThicknessMm: number;
  adjustmentMm: number;
};

/** The shape to cut. shem checks the paths, the corners' names and the sizes. */
export type FinishingDie = {
  outline: unknown[] | null;
  corners: { radiusMm: number; at: unknown[] } | null;
  windows: unknown[];
  pdf: string | null;
};

export type FinishingV2 = Omit<FinishingV1, "version" | "spine"> & {
  version: 2;
  binding: "left" | "right";
  spine: FinishingSpine | ProductionSpine;
  die: FinishingDie | null;
};

export type Finishing = FinishingV1 | FinishingV2;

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

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const isSpine = (v: unknown): v is FinishingSpine =>
  isRecord(v) && isNumber(v.widthMm) && (v.mode === "explicit" || v.mode === "automatic");

const isProductionSpine = (v: unknown): v is ProductionSpine =>
  isRecord(v) &&
  v.mode === "production" &&
  isNumber(v.widthMm) &&
  isNumber(v.blockThicknessMm) &&
  isNumber(v.adjustmentMm) &&
  typeof v.productionPdfSha256 === "string";

const isDie = (v: unknown): v is FinishingDie =>
  isRecord(v) &&
  (v.outline === null || Array.isArray(v.outline)) &&
  (v.corners === null || (isRecord(v.corners) && isNumber(v.corners.radiusMm) && Array.isArray(v.corners.at))) &&
  Array.isArray(v.windows) &&
  (v.pdf === null || typeof v.pdf === "string");

export const parseFinishing = (
  raw: string,
): { ok: true; value: Finishing } | { ok: false; error: string } => {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "error[A03188]: finishing.json: JSON を読み取れません" };
  }
  if (!isRecord(data)) return { ok: false, error: "error[A03189]: finishing.json: オブジェクトではありません" };
  if (data.version !== 1 && data.version !== 2) {
    return { ok: false, error: "error[A03190]: finishing.json: version は 1 または 2 である必要があります" };
  }
  if (data.kind !== "cover" && data.kind !== "jacket") {
    return { ok: false, error: "error[A03191]: finishing.json: kind は cover または jacket である必要があります" };
  }
  if (!isRecord(data.paper) || !isPaper(data.paper.body) || !isPaper(data.paper.output)) {
    return { ok: false, error: "error[A03192]: finishing.json: paper.body と paper.output が必要です" };
  }
  if (!isSpine(data.spine) && !(data.version === 2 && isProductionSpine(data.spine))) {
    return { ok: false, error: "error[A03193]: finishing.json: spine が不正です" };
  }
  if (data.finish !== "none" && data.finish !== "pp-gloss" && data.finish !== "pp-matte") {
    return { ok: false, error: "error[A03194]: finishing.json: finish が不正です" };
  }
  if (typeof data.template !== "boolean") {
    return { ok: false, error: "error[A03195]: finishing.json: template が真偽値ではありません" };
  }
  if (data.version === 1) return { ok: true, value: data as FinishingV1 };
  if (data.binding !== "left" && data.binding !== "right") {
    return { ok: false, error: "error[A03196]: finishing.json: binding は left または right である必要があります" };
  }
  if (data.die !== null && !isDie(data.die)) {
    return { ok: false, error: "error[A03197]: finishing.json: die が不正です" };
  }
  return { ok: true, value: data as FinishingV2 };
};

/** Whether the PDF is the one of the die's lines alone, which `golem cover` writes next to the cover. */
export const isDiePdf = (pdfPath: string, f: Finishing): boolean =>
  f.version === 2 && f.die !== null && f.die.pdf === pdfPath.slice(pdfPath.lastIndexOf("/") + 1);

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

/** A shem from before shem ADR 0146 refuses version 2 with this diagnostic. */
const isUnsupportedVersion2 = (log: string): boolean => log.trimEnd().endsWith("version: expected integer 1");

const UNSUPPORTED_COVER_PREVIEW =
  "error[A03050]: この shem は表紙とカバーの仕上がりを描けません。設定の「Golem・shem・ktav・Sofel」で、shem を shem ADR 0112 に対応した版にするか、「通常の表示に切り替え」を押してください";
const UNSUPPORTED_VERSION_2 =
  "error[A03051]: この shem は finishing.json の version 2 に対応していないため、表紙とカバーの仕上がりを描けません。設定の「Golem・shem・ktav・Sofel」で、shem を shem ADR 0146 に対応した版にするか、「通常の表示に切り替え」を押してください";

/** What the PDF says when its finishing.json cannot be read, with the reason. */
export const finishingFailed = (reason: string) =>
  withCause("error[A03049]: finishing.json を読めないため、表紙とカバーの仕上がりを描けません。PDF と同じフォルダの finishing.json を直してから、PDF を開きなおしてください", reason);

const FINISH_LABEL: Record<Finishing["finish"], string> = {
  none: "PP なし",
  "pp-gloss": "PP グロス",
  "pp-matte": "PP マット",
};

const spineDetail = (spine: Finishing["spine"]): string => {
  switch (spine.mode) {
    case "explicit": return "明示";
    case "automatic": return "自動";
    case "production": return `束幅 ${spine.blockThicknessMm} mm、補正 ${spine.adjustmentMm} mm`;
  }
};

const dieSummary = (die: FinishingDie): string => {
  const parts = [
    ...(die.outline ? ["輪郭あり"] : []),
    ...(die.corners ? [`角丸 ${die.corners.radiusMm} mm（${die.corners.at.length} か所）`] : []),
    ...(die.windows.length > 0 ? [`窓 ${die.windows.length}`] : []),
  ];
  return `型：${parts.join("、") || "輪郭なし"}`; // ADR 0189: not an error text
};

export const finishingStatusSummary = (f: Finishing): string => {
  const kind = f.kind === "cover" ? "本体表紙" : "ブックカバー";
  const parts = [
    kind,
    `背幅 ${f.spine.widthMm} mm（${spineDetail(f.spine)}）`,
    `本文: ${f.paper.body.name}`,
    `表紙: ${f.paper.output.name}`,
    FINISH_LABEL[f.finish],
  ];
  if (f.version === 2 && f.die) parts.push(dieSummary(f.die));
  if (f.template) parts.push("設計用テンプレート（絵柄はそのまま描画）");
  return parts.join(" · ");
};

export const coverControls = (
  settings: CoverPreviewSettings,
  finishing: Finishing,
  issue = "",
  unsupported = false,
): string => {
  const status = unsupported
    ? issue || UNSUPPORTED_COVER_PREVIEW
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
    /** The version of finishing.json, to tell a shem that reads only version 1. */
    version: Finishing["version"];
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
    return { kind: "unsupported", message: UNSUPPORTED_COVER_PREVIEW };
  }
  if (input.version === 2 && isUnsupportedVersion2(log)) {
    return { kind: "unsupported", message: UNSUPPORTED_VERSION_2 };
  }
  return {
    kind: "error",
    message: withCause("error[A03044]: 表紙とカバーの仕上がりを描けませんでした。PDF と同じフォルダの finishing.json を確かめてから、PDF を開きなおしてください", log),
  };
};
