// Publication output previews (docs/adr/0259): format selection, capability checks,
// request/generation tracking, PDF standards & check matching, EPUB edition resolution,
// archive safety limits, and Markdown output sanitization.
import type { Out, OutputPreviewBuild } from "../api.ts";
import { parseDiagnostics } from "../diag/parse.ts";
import { withCause } from "../messages.ts";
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

/** Asks Golem for its targets as JSON (docs/adr/0324, golem root ADR 0774). Rust lets this exact command pass. */
export const LIST_TARGETS_ARGS = ["build", "--list-targets", "--format", "json"];

/** The targets Golem listed, or why there is no list and what to do next. */
export type TargetList = { targets: ReadonlySet<string>; failure: null } | { targets: null; failure: string };

const GOLEM_SETTING = "設定の「Golem・shem・ktav・Sofel」で、Golem を"; // ADR 0189: not an error text

const noList = (cause: unknown, next = `${GOLEM_SETTING}新しい版にしてください`): TargetList => ({
  targets: null,
  failure: withCause(`error[A03047]: Golem から、出力できる形式の一覧を得られませんでした。${next}`, cause),
});

const parseJson = (text: string): { value: unknown } | null => {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
};

const isNamed = (t: unknown): t is { name: string } =>
  typeof t === "object" && t !== null && "name" in t && typeof t.name === "string";

/** Reads the answer to `LIST_TARGETS_ARGS`; fields and target names Aleph does not know are passed over. */
export const readTargetList = (out: Out): TargetList => {
  if (out.code !== 0) {
    const first = out.stderr.split("\n").map((l) => l.trim()).find(Boolean);
    return noList(`終了コード ${out.code}${first ? `: ${first}` : ""}`);
  }
  const json = parseJson(out.stdout);
  if (!json) return noList("答えを JSON として読めません");
  if (typeof json.value !== "object" || json.value === null) return noList("答えが一覧の形ではありません");
  const { version, targets } = json.value as { version?: unknown; targets?: unknown };
  if (version !== 1) {
    return noList(
      version === undefined ? "一覧に版がありません" : `一覧の版 ${JSON.stringify(version)} を読めません`,
      `Aleph を新しい版にするか、${GOLEM_SETTING}この Aleph に合う版にしてください`,
    );
  }
  if (!Array.isArray(targets) || !targets.every(isNamed)) return noList("答えが一覧の形ではありません");
  return { targets: new Set(targets.map((t) => t.name)), failure: null };
};

/** What the output previews know of the Golem in use; `version` is null when it could not be read. */
export type GolemDiscovery = TargetList & { version: string | null };

/** Asks each Golem binary once. A list that was not obtained is not kept, so a repaired setting is seen. */
export const targetDiscovery = (run: {
  tool: (cwd: string, args: string[]) => Promise<Out>;
  version: () => Promise<string>;
}) => {
  let kept: { bin: string; found: GolemDiscovery } | null = null;
  return async (bin: string, cwd: string): Promise<GolemDiscovery> => {
    if (kept?.bin === bin) return kept.found;
    const [list, version] = await Promise.all([
      run.tool(cwd, LIST_TARGETS_ARGS).then(readTargetList, noList),
      run.version().then((v) => v.trim() || null, () => null),
    ]);
    const found = { ...list, version };
    if (found.targets && version) kept = { bin, found };
    return found;
  };
};

/** The lines of 出力情報 about Golem: its version, and why its targets are unknown (docs/adr/0324 I3). */
export const golemInfoLines = (found: GolemDiscovery): string[] => [
  `Golem: ${found.version ?? "版を得られません"}`, // ADR 0189: not an error text
  ...(found.failure === null ? [] : [found.failure]),
];

export type FormatSupportResult = {
  available: boolean;
  /** null when Golem's targets are not known (docs/adr/0324) */
  generatorSupported: boolean | null;
  rendererSupported: boolean;
  reason: string | null;
};

export const formatSupport = (
  format: PublicationFormat,
  golemTargets: ReadonlySet<string> | null,
  megillahEditions: ReadonlySet<EpubEdition> = new Set(["Epub33"]),
): FormatSupportResult => {
  const generatorSupported = golemTargets && formatCliTarget(format, golemTargets) !== null;
  let rendererSupported = RENDERER_ALWAYS_SUPPORTED.has(format);
  if (format === "Epub201" || format === "Epub30" || format === "Epub33") {
    rendererSupported = megillahEditions.has(format);
  }
  const reasons: string[] = [];
  if (generatorSupported === false) reasons.push("error[A03223]: この Golem では出力できません");
  if (!rendererSupported) reasons.push("error[A03224]: この Aleph では表示できません");
  return {
    available: generatorSupported === true && rendererSupported,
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

/** The status in the head of the tab, as it is drawn; a wait is told by its mark instead (docs/adr/0354). */
export const drawnStatus = (state: PublicationViewState, source: OutputSource, hasUnsaved: boolean): string =>
  state.staleLabel
    ? state.staleLabel
    : state.status === "loading"
      ? ""
      : state.status === "failed"
        ? "更新失敗"
        : hasUnsaved
          ? "保存前の変更があります"
          : source === "FixedBuild"
            ? "ビルド結果（固定）"
            : "最新";

/**
 * The status in the head once `state` has changed after `drawn` was. A fixed build is only read,
 * not built again, so it keeps what was drawn unless it fails (docs/adr/0259 I1).
 */
export const statusAfter = (drawn: string, state: PublicationViewState, source: OutputSource, hasUnsaved: boolean): string =>
  source === "FixedBuild" && !state.status.startsWith("failed") ? drawn : drawnStatus(state, source, hasUnsaved);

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

const FILE_ENDS: Record<PublicationFormat, string> = {
  PdfX4: ".pdf",
  PdfA2a: ".pdf",
  PdfUa1: ".pdf",
  Pdf17: ".pdf",
  Epub201: ".epub",
  Epub30: ".epub",
  Epub33: ".epub",
  Pptx: ".pptx",
  Markdown: ".md",
};

/** The file to open among those a preview build returned. */
export const previewFile = (format: PublicationFormat, files: readonly string[]): string | null =>
  files.find((f) => f.endsWith(FILE_ENDS[format])) ?? null;

/** Why a build failed: Golem's errors, or its output when it wrote none in JSON. */
const buildFailure = (out: Out): string =>
  parseDiagnostics(out.stderr).items
    .filter((d) => d.severity === "error")
    .map((d) => `${d.span ? `${d.span.file}:${d.span.line}:${d.span.column}: ` : ""}error[${d.code}]: ${d.message}`)
    .join("\n")
  || out.stderr.trim() || out.stdout.trim() || `error[A03057]: Golem が理由を出さずに終わったため、出力を作れませんでした（終了コード ${out.code}）。「更新」でもう一度作ってください`;

/** What a preview build answered, or the error of the command: a refusal of the font check is one. */
export type PreviewAnswer = { build: OutputPreviewBuild } | { error: unknown };

export type PreviewOutcome =
  | { failed: false; file: string }
  | { failed: true; state: PublicationViewState; /** offer 「出力フォントを確認…」 */ reviewFonts: boolean };

/** The file to show, or the failure to show with its reason (docs/adr/0330 I6). */
export const previewOutcome = (
  previous: PublicationViewState | null,
  format: PublicationFormat,
  answer: PreviewAnswer,
): PreviewOutcome => {
  const failed = (reason: string): PreviewOutcome => ({
    failed: true,
    state: buildPublicationStateOnFailure(previous, format, reason),
    reviewFonts: reason.includes("「出力フォントを確認…」"),
  });
  if ("error" in answer) return failed(answer.error instanceof Error ? answer.error.message : String(answer.error));
  const { build } = answer;
  if (build.code !== 0) return failed(buildFailure(build));
  const file = previewFile(format, build.files);
  return file === null ? failed("error[A03056]: 出力のファイルが見つからないため、表示できません。「更新」でもう一度作ってください") : { failed: false, file: `${build.dir}/${file}` };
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

/** The folder of the whole Markdown output, which images must stay under: the build's, or `build/markdown` of a fixed build (docs/adr/0347). */
export const markdownOutputRoot = (project: string, file: string, outputDir: string | null): string => {
  if (outputDir) return outputDir;
  const at = file.indexOf("/build/markdown/", file.startsWith(`${project}/`) ? project.length : 0);
  return at < 0 ? file.replace(/\/[^/]*$/, "") : `${file.slice(0, at)}/build/markdown`;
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
    return { ok: false, reason: "error[A03182]: 出力のファイルが上限（1 GiB）を超えているため、開けません。画像を小さくしてから、「更新」でもう一度作ってください" };
  }
  if (entries.length > ARCHIVE_LIMITS.maxEntries) {
    return { ok: false, reason: "error[A03183]: 出力のファイルの中の項目の数が上限（16,384）を超えているため、開けません。画像を減らしてから、「更新」でもう一度作ってください" };
  }
  const seen = new Set<string>();
  let total = 0;
  for (const entry of entries) {
    const norm = normalizeArchivePath(entry.path);
    if (!norm) {
      return { ok: false, reason: `error[A03184]: 出力のファイルの中の ${entry.path} が出力の範囲の外を指すため、開けません。「更新」でもう一度作ってください` };
    }
    if (seen.has(norm)) {
      return { ok: false, reason: `error[A03185]: 出力のファイルの中に ${norm} が二つあるため、開けません。「更新」でもう一度作ってください` };
    }
    seen.add(norm);
    if (entry.bytes > ARCHIVE_LIMITS.maxEntryBytes) {
      return { ok: false, reason: `error[A03186]: 出力のファイルの中の ${norm} が上限（256 MiB）を超えているため、開けません。画像を小さくしてから、「更新」でもう一度作ってください` };
    }
    total += entry.bytes;
    if (total > ARCHIVE_LIMITS.maxTotalUncompressedBytes) {
      return { ok: false, reason: "error[A03187]: 出力のファイルを展開した大きさが上限（2 GiB）を超えるため、開けません。画像を小さくしてから、「更新」でもう一度作ってください" };
    }
  }
  return { ok: true };
};
