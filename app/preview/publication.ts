// Publication output previews (docs/adr/0259): format selection, capability checks,
// request/generation tracking, PDF standards & check matching, EPUB edition resolution,
// archive safety limits, and Markdown output sanitization.
import { within } from "../path.ts";
import { parseTags } from "./test-tags.ts";
import { sanitize, type XNode } from "./xhtml.ts";

export type PublicationFormat =
  | "PdfX4"
  | "PdfA2a"
  | "PdfUa1"
  | "Pdf17"
  | "Epub201"
  | "Epub30"
  | "Epub33"
  | "Pptx"
  | "Markdown";

export type OutputSource = "FollowProject" | "FixedBuild";

export type OutputRequest = {
  project: string;
  generation: number;
  format: PublicationFormat;
  source: OutputSource;
  inputHash: string;
  profile: "dev" | "prod";
  outputId: string;
};

export type EpubEdition = "Epub201" | "Epub30" | "Epub33" | "Unknown";

export type OutputArtifact = {
  sha256: string;
  resources: { path: string; sha256: string }[];
  producerVersion: string;
  epubEdition: EpubEdition | null;
};

export type OutputLocation =
  | { kind: "Page"; page: number }
  | { kind: "ReadingPosition"; spine: number; elementId: string | null; offset: number }
  | { kind: "Slide"; slide: number }
  | { kind: "FileOffset"; path: string; offset: number };

export type OutputCheck = {
  sha256: string;
  standard: string;
  tool: string;
  version: string;
  conditionsHash: string;
  scope: string;
  result: "Pass" | "Fail" | "Indeterminate";
};

export type StandardDeclaration = "declared" | "absent" | "unavailable";
export type StandardCheckStatus = "unchecked" | "Pass" | "Fail" | "Indeterminate";

export type FormatSpec = {
  id: PublicationFormat;
  label: string;
  targetDescription: string;
  checkDescription: string;
};

export const PUBLICATION_FORMATS: readonly FormatSpec[] = [
  {
    id: "PdfX4",
    label: "PDF/X-4",
    targetDescription: "出力インテントを指定して作った印刷用 PDF",
    checkDescription: "shem によるページ、仕上がりと塗り足し、出力インテント、利用可能な分版",
  },
  {
    id: "PdfA2a",
    label: "PDF/A-2a",
    targetDescription: "PDF/A-2a を宣言した印刷用 PDF",
    checkDescription: "ページ、保存用の宣言、出力インテントと検査結果",
  },
  {
    id: "PdfUa1",
    label: "PDF/UA-1",
    targetDescription: "PDF/UA-1 を宣言した印刷用または画面用 PDF",
    checkDescription: "ページとタグの読み順、見出し、図の代替テキスト",
  },
  {
    id: "Pdf17",
    label: "PDF 1.7",
    targetDescription: "pdf-screen の画面用 PDF",
    checkDescription: "shem によるページ、しおりとリンク先",
  },
  {
    id: "Epub201",
    label: "EPUB 2.0.1",
    targetDescription: "2.0.1 向けのパッケージ",
    checkDescription: "NCX の目次、章順、本文、画像と章間リンク",
  },
  {
    id: "Epub30",
    label: "EPUB 3",
    targetDescription: "3.0 互換を指定したパッケージ",
    checkDescription: "ナビゲーション文書、章順、本文とリンク先",
  },
  {
    id: "Epub33",
    label: "EPUB 3.3",
    targetDescription: "3.3 向けのパッケージ",
    checkDescription: "目次、縦横の組み方向、ルビ、注と画像",
  },
  {
    id: "Pptx",
    label: "PPTX",
    targetDescription: "書き出したプレゼンテーション",
    checkDescription: "スライド一覧、選択したスライドの文字、画像、図形と表",
  },
  {
    id: "Markdown",
    label: "Markdown",
    targetDescription: "生成した各 .md と付随する画像",
    checkDescription: "原文と GFM の描画結果、表、脚注、ルビと画像",
  },
];

export const ARCHIVE_LIMITS = {
  maxInputBytes: 1024 * 1024 * 1024,
  maxEntries: 16384,
  maxEntryBytes: 256 * 1024 * 1024,
  maxTotalUncompressedBytes: 2 * 1024 * 1024 * 1024,
} as const;

const RENDERER_ALWAYS_SUPPORTED: ReadonlySet<PublicationFormat> = new Set([
  "PdfX4",
  "PdfA2a",
  "PdfUa1",
  "Pdf17",
  "Epub33",
  "Pptx",
  "Markdown",
]);

/** Maps a format to the Golem CLI target name only when Golem supports it. */
export const formatCliTarget = (
  format: PublicationFormat,
  golemTargets: ReadonlySet<string>,
  pdfUaVariant: "print" | "screen" = "print",
): string | null => {
  const candidates: Record<PublicationFormat, string[]> = {
    PdfX4: ["pdf"],
    PdfA2a: ["pdf"],
    PdfUa1: pdfUaVariant === "screen" ? ["pdf-screen", "pdf"] : ["pdf", "pdf-screen"],
    Pdf17: ["pdf-screen"],
    Epub201: ["epub-201"],
    Epub30: ["epub-30"],
    Epub33: ["epub"],
    Pptx: ["pptx"],
    Markdown: ["markdown"],
  };
  for (const candidate of candidates[format]) {
    if (golemTargets.has(candidate)) return candidate;
  }
  return null;
};

/** Parses `golem build --help` output to discover supported `--target` values without guessing. */
export const parseGolemTargets = (helpOutput: string): Set<string> => {
  const match = /--target\s+([a-z0-9|,-]+)/i.exec(helpOutput);
  if (!match) return new Set();
  return new Set(
    match[1]
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean),
  );
};

export type FormatSupportResult = {
  available: boolean;
  generatorSupported: boolean;
  rendererSupported: boolean;
  reason: string | null;
};

export const formatSupport = (
  format: PublicationFormat,
  golemTargets: ReadonlySet<string>,
  megillahEditions: ReadonlySet<EpubEdition> = new Set(["Epub33"]),
): FormatSupportResult => {
  const generatorSupported = formatCliTarget(format, golemTargets) !== null;
  let rendererSupported = RENDERER_ALWAYS_SUPPORTED.has(format);
  if (format === "Epub201" || format === "Epub30" || format === "Epub33") {
    rendererSupported = megillahEditions.has(format);
  }
  const reasons: string[] = [];
  if (!generatorSupported) reasons.push("この Golem では出力できません");
  if (!rendererSupported) reasons.push("この Aleph では表示できません");
  return {
    available: generatorSupported && rendererSupported,
    generatorSupported,
    rendererSupported,
    reason: reasons.length > 0 ? reasons.join(" / ") : null,
  };
};

export type PublicationViewState = {
  format: PublicationFormat;
  source: OutputSource;
  status: "idle" | "loading" | "fresh" | "stale" | "failed" | "failed-stale";
  staleLabel: string | null;
  artifactSha256: string | null;
  error: string | null;
};

export const shouldAcceptResponse = (
  current: OutputRequest,
  response: { project: string; generation: number; format: PublicationFormat; outputId: string },
): boolean =>
  current.project === response.project &&
  current.generation === response.generation &&
  current.format === response.format &&
  current.outputId === response.outputId;

/** I1: On update failure, only a prior successful result of the exact same format may remain. */
export const buildPublicationStateOnFailure = (
  previous: PublicationViewState | null,
  failedFormat: PublicationFormat,
  error: string,
): PublicationViewState => {
  if (previous && previous.format === failedFormat && previous.artifactSha256) {
    return {
      ...previous,
      status: "failed-stale",
      staleLabel: "更新失敗・以前の出力",
      error,
    };
  }
  return {
    format: failedFormat,
    source: previous?.format === failedFormat ? previous.source : "FollowProject",
    status: "failed",
    staleLabel: null,
    artifactSha256: null,
    error,
  };
};

export const buildPublicationStateOnSave = (
  state: PublicationViewState,
  _dirty: boolean,
): PublicationViewState => {
  if (state.source === "FixedBuild") {
    return {
      ...state,
      status: "stale",
      staleLabel: "以前の出力",
    };
  }
  return state;
};

export const renderCacheKey = (
  artifact: OutputArtifact,
  viewerVersion: string,
  fontConfig: string,
  renderConfig: string,
): string => {
  const sortedResources = [...artifact.resources]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((r) => `${r.path}:${r.sha256}`);
  return JSON.stringify([artifact.sha256, sortedResources, viewerVersion, fontConfig, renderConfig]);
};

export const restoreLocation = (
  saved: OutputLocation | undefined,
  limits: {
    pages?: number;
    spineCount?: number;
    slides?: number;
    files?: ReadonlyMap<string, number>;
    epubEditionChanged?: boolean;
  },
): OutputLocation | null => {
  if (!saved) return null;
  switch (saved.kind) {
    case "Page":
      return Number.isInteger(saved.page) && saved.page >= 1 && limits.pages !== undefined && saved.page <= limits.pages
        ? saved
        : null;
    case "Slide":
      return Number.isInteger(saved.slide) && saved.slide >= 1 && limits.slides !== undefined && saved.slide <= limits.slides
        ? saved
        : null;
    case "ReadingPosition":
      if (limits.epubEditionChanged) return null;
      return Number.isInteger(saved.spine) &&
        saved.spine >= 0 &&
        limits.spineCount !== undefined &&
        saved.spine < limits.spineCount &&
        Number.isInteger(saved.offset) &&
        saved.offset >= 0
        ? saved
        : null;
    case "FileOffset": {
      const len = limits.files?.get(saved.path);
      return len !== undefined && Number.isInteger(saved.offset) && saved.offset >= 0 && saved.offset <= len
        ? saved
        : null;
    }
  }
};

export type EvaluatedStandard = {
  standard: string;
  declaration: StandardDeclaration;
  status: StandardCheckStatus;
  partial: boolean;
  fullPass: boolean;
  check: OutputCheck | null;
  manualChecks: string[];
};

const MANUAL_CHECKS_BY_STANDARD: Record<string, string[]> = {
  "PDF/X-4": ["印刷機での出力・特色・加工版の目視確認"],
  "PDF/A-2a": ["長期保存要件に応じた文書構造・メタデータの確認"],
  "PDF/UA-1": ["スクリーンリーダーでの読み上げ確認", "論理的な読み順と代替テキストの妥当性確認"],
  "PDF 1.7": ["主要 PDF ビューアでのしおり・リンク動作確認"],
};

/** I2: A PDF check passes only when sha256, standard, conditionsHash, and full scope match. */
export const evaluateStandardStatus = (input: {
  artifactSha256: string;
  standard: string;
  conditionsHash: string;
  declared: StandardDeclaration;
  checks: readonly OutputCheck[];
}): EvaluatedStandard => {
  const matched =
    input.checks.find(
      (c) =>
        c.sha256 === input.artifactSha256 &&
        c.standard === input.standard &&
        c.conditionsHash === input.conditionsHash,
    ) ?? null;

  const partial = matched !== null && matched.scope !== "full";
  const status: StandardCheckStatus = matched ? matched.result : "unchecked";
  const fullPass = matched !== null && matched.result === "Pass" && !partial;

  return {
    standard: input.standard,
    declaration: input.declared,
    status,
    partial,
    fullPass,
    check: matched,
    manualChecks: MANUAL_CHECKS_BY_STANDARD[input.standard] ?? [],
  };
};

/** I5: Distinguishes EPUB 3.0 compat vs 3.3 via build record; never guesses from package version alone. */
export const resolveEpubEdition = (
  artifact: Pick<OutputArtifact, "epubEdition">,
  packageVersion: string | null,
): { edition: EpubEdition; label: string } => {
  if (artifact.epubEdition === "Epub201") return { edition: "Epub201", label: "EPUB 2.0.1" };
  if (artifact.epubEdition === "Epub30") return { edition: "Epub30", label: "EPUB 3（3.0 互換）" };
  if (artifact.epubEdition === "Epub33") return { edition: "Epub33", label: "EPUB 3.3" };
  if (packageVersion === "3.0") return { edition: "Unknown", label: "EPUB 3・詳細版不明" };
  if (packageVersion === "2.0") return { edition: "Epub201", label: "EPUB 2.0.1" };
  return { edition: "Unknown", label: "EPUB（版不明）" };
};

export const resolveOutputAsset = (outputDir: string, fileDir: string, relPath: string): string | null => {
  const trimmed = relPath.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//") || trimmed.startsWith("/")) {
    return null;
  }
  return within(outputDir, fileDir, trimmed);
};

const htmlNodes = (rawHtml: string): XNode[] => {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    const convert = (node: ChildNode): XNode | null => {
      if (node.nodeType === 3) return { kind: "text", text: node.textContent ?? "" };
      if (node.nodeType !== 1) return null;
      const el = node as Element;
      const attrs: [string, string][] = [...el.attributes].map((a) => [a.name, a.value]);
      const children = [...el.childNodes].map(convert).filter((x): x is XNode => x !== null);
      return { kind: "el", tag: el.tagName.toLowerCase(), attrs, children };
    };
    return [...doc.body.childNodes].map(convert).filter((x): x is XNode => x !== null);
  }
  return parseTags(rawHtml);
};

/** I4: Applies ADR 0043 + ADR 0047 sanitization to generated Markdown HTML output. */
export const sanitizeOutputMarkdownHtml = (
  rawHtml: string,
  place: { outputDir: string; fileDir: string },
): string => sanitize(htmlNodes(rawHtml), { root: place.outputDir, dir: place.fileDir }).html;

const normalizeArchivePath = (raw: string): string | null => {
  if (!raw || raw.includes("\0") || raw.includes("\\") || raw.startsWith("/")) return null;
  if (/^[a-zA-Z]:/.test(raw)) return null;
  const parts: string[] = [];
  for (const part of raw.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") return null;
    parts.push(part);
  }
  return parts.length > 0 ? parts.join("/") : null;
};

export const validateArchiveManifest = (
  inputBytes: number,
  entries: readonly { path: string; bytes: number }[],
): { ok: boolean; reason?: string } => {
  if (inputBytes > ARCHIVE_LIMITS.maxInputBytes) {
    return { ok: false, reason: "アーカイブが上限（1 GiB）を超えています" };
  }
  if (entries.length > ARCHIVE_LIMITS.maxEntries) {
    return { ok: false, reason: "アーカイブ内の項目数が上限（16,384）を超えています" };
  }
  const seen = new Set<string>();
  let total = 0;
  for (const entry of entries) {
    const norm = normalizeArchivePath(entry.path);
    if (!norm) {
      return { ok: false, reason: `出力の範囲外を指す参照があります: ${entry.path}` };
    }
    if (seen.has(norm)) {
      return { ok: false, reason: `正規化後に重複する項目があります: ${norm}` };
    }
    seen.add(norm);
    if (entry.bytes > ARCHIVE_LIMITS.maxEntryBytes) {
      return { ok: false, reason: `項目が上限（256 MiB）を超えています: ${norm}` };
    }
    total += entry.bytes;
    if (total > ARCHIVE_LIMITS.maxTotalUncompressedBytes) {
      return { ok: false, reason: "展開合計が上限（2 GiB）を超えています" };
    }
  }
  return { ok: true };
};
