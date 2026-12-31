// Galley and final mode switching, caching, style parsing, position anchoring, and galley PDF requests (docs/adr/0245).
import { esc } from "../esc.ts";
import { readGrid } from "../workspace.ts";
import type { LayoutIndex, Run, Source } from "./layout-map.ts";
import { type PageGeometry, toImage, toPdf } from "./page-geometry.ts";
import { firstRunOf } from "./page-jump.ts";

export type ComposeMode = "final" | "galley";

export type PreviewKey = {
  mode: ComposeMode;
  inputSha256: string;
  generation: number;
};

export type GalleyStyle = {
  vertical: boolean;
  fontSize: number;
  lineHeight: number;
  chars: number | null;
};

export type GalleyDefaults = {
  vertical: boolean;
  fontSize: number;
  lineHeight: number;
};

const DEFAULT_GALLEY: GalleyDefaults = {
  vertical: false,
  fontSize: 16,
  lineHeight: 1.75,
};

const LENGTH_PX: Record<string, number> = {
  px: 1,
  pt: 96 / 72,
  mm: 96 / 25.4,
  in: 96,
  Q: (0.25 * 96) / 25.4,
  H: (0.25 * 96) / 25.4,
};

const parseLengthPx = (raw: string | undefined): number | null => {
  if (!raw) return null;
  const m = /^\s*"?([\d.]+)\s*(px|pt|mm|in|Q|H)"?\s*$/.exec(raw);
  return m ? Number(m[1]) * LENGTH_PX[m[2]] : null;
};

const parseSection = (toml: string, name: string): string => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^\\s*\\[${escaped}\\]\\s*(?:#.*)?$([\\s\\S]*?)(?=^\\s*\\[|$(?![\\s\\S]))`, "m").exec(toml);
  return m ? m[1] : "";
};

const parseTomlValue = (section: string, key: string): string | undefined => {
  const m = new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*(?:#.*)?$`, "m").exec(section);
  return m?.[1];
};

/**
 * Reads `[galley]` from `style.toml` merged onto bundled defaults and `[page]` writing-mode (docs/adr/0245).
 */
export const readGalleyStyle = (styleToml: string, defaults: GalleyDefaults = DEFAULT_GALLEY): GalleyStyle => {
  const pageVertical = readGrid(styleToml).vertical;
  const galley = parseSection(styleToml, "galley");
  const writing = parseTomlValue(galley, "writing-mode");
  const vertical = writing === '"vertical"' || writing === "'vertical'"
    ? true
    : writing === '"horizontal"' || writing === "'horizontal'"
      ? false
      : galley ? pageVertical : (pageVertical || defaults.vertical);

  const fontSize = parseLengthPx(parseTomlValue(galley, "font-size")) ?? defaults.fontSize;
  const rawLineHeight = parseTomlValue(galley, "line-height") ?? parseTomlValue(galley, "leading");
  let lineHeight = defaults.lineHeight;
  if (rawLineHeight) {
    const asPx = parseLengthPx(rawLineHeight);
    if (asPx !== null && fontSize > 0) lineHeight = asPx / fontSize;
    else {
      const asNum = Number(rawLineHeight.replace(/^["']|["']$/g, ""));
      if (Number.isFinite(asNum) && asNum > 0) lineHeight = asNum;
    }
  }
  const rawChars = parseTomlValue(galley, "characters") ?? parseTomlValue(galley, "chars");
  const parsedChars = rawChars ? Number(rawChars) : Number.NaN;
  const chars = Number.isSafeInteger(parsedChars) && parsedChars > 0 ? parsedChars : null;
  return { vertical, fontSize, lineHeight, chars };
};

/**
 * Per-mode and per-input-hash cache with out-of-order completion protection (docs/adr/0245 I1).
 */
export const createModePreviewCache = <T>() => {
  let activeMode: ComposeMode = "final";
  let activeGeneration = 0;
  let displayed: { key: PreviewKey; value: T } | null = null;
  const entries = new Map<string, { key: PreviewKey; value: T }>();

  const cacheKey = (mode: ComposeMode, inputSha256: string) => `${mode}:${inputSha256}`;

  return {
    setMode: (mode: ComposeMode, generation: number) => {
      if (generation < activeGeneration) return false;
      activeMode = mode;
      activeGeneration = generation;
      return true;
    },
    accept: (key: PreviewKey): boolean =>
      key.mode === activeMode && key.generation === activeGeneration,
    store: (key: PreviewKey, value: T): boolean => {
      entries.set(cacheKey(key.mode, key.inputSha256), { key, value });
      if (key.mode !== activeMode || key.generation !== activeGeneration) return false;
      displayed = { key, value };
      return true;
    },
    getCached: (mode: ComposeMode, inputSha256: string): T | undefined =>
      entries.get(cacheKey(mode, inputSha256))?.value,
    current: () => displayed,
    active: () => ({ mode: activeMode, generation: activeGeneration }),
  };
};

/**
 * Finds, among the runs of `page`, the body run closest to `center` (in CSS px relative to the page image) on `page` (docs/adr/0245).
 */
export const centerRun = (
  runs: readonly Run[],
  page: number,
  geometry: PageGeometry,
  cssWidth: number,
  center: { x: number; y: number },
): Run | null => {
  if (geometry.page !== page || cssWidth <= 0) return null;
  const ratio = cssWidth / geometry.width;
  const pdfCenter = toPdf(geometry, center.x / ratio, center.y / ratio);
  const candidates = runs.filter((r) => r.page === page && r.role === "body" && r.sources.length > 0);
  if (!candidates.length) return null;

  let best: Run | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const run of candidates) {
    let dist: number;
    if (pdfCenter) {
      const [px, py] = pdfCenter;
      const dx = px < run.rect[0] ? run.rect[0] - px : px > run.rect[2] ? px - run.rect[2] : 0;
      const dy = py < run.rect[1] ? run.rect[1] - py : py > run.rect[3] ? py - run.rect[3] : 0;
      dist = dx * dx + dy * dy;
    } else {
      const imgRect = toImage(geometry, run.rect);
      const cx = ((imgRect.left + imgRect.right) / 2) * ratio;
      const cy = ((imgRect.top + imgRect.bottom) / 2) * ratio;
      dist = (cx - center.x) ** 2 + (cy - center.y) ** 2;
    }
    if (dist < bestDist || (dist === bestDist && best && run.id < best.id)) {
      best = run;
      bestDist = dist;
    }
  }
  return best;
};

/** The source range of that run. */
export const centerSourceRange = (...at: Parameters<typeof centerRun>): Source | null => centerRun(...at)?.sources[0] ?? null;

/**
 * Resolves the target run in a switched mode's layout map, whose runs that touch the anchor are `touching`:
 * 1) matching source range, 2) start of that file, 3) start of the document (docs/adr/0245 A1).
 */
export const resolveTargetPlace = (
  map: LayoutIndex,
  touching: readonly Run[],
  anchor: Source | null,
  currentFile: string | null,
): Run | null => {
  if (anchor) {
    const overlap = touching.filter((run) =>
      run.sources.some((s) =>
        s.file === anchor.file && s.start.byte < anchor.end.byte && anchor.start.byte < s.end.byte));
    if (overlap.length > 0) {
      overlap.sort((a, b) => Number(a.role !== "body") - Number(b.role !== "body") || a.id - b.id);
      return overlap[0];
    }
    const fileStart = firstRunOf(map, anchor.file);
    if (fileStart) return fileStart;
  }
  if (currentFile) {
    const fileStart = firstRunOf(map, currentFile);
    if (fileStart) return fileStart;
  }
  return map.firstRun;
};

export type RedlineTicketInput = {
  redline_id: string;
  target_file: string;
  anchor: { state: "confirmed" | "pending" | "orphaned" | "missing"; byte_range: [number, number]; exact: string };
  author: { id: string; name: string; email?: string };
  created_at: string;
  kind: "suggestion" | "comment" | "query";
  intent: string;
  status: "open" | "accepted" | "rejected";
  assignee?: string | null;
  suggestion_text?: string | null;
  thread?: readonly unknown[];
};

export type GolemRedlineV1 = {
  version: 1;
  redline_id: string;
  target_file: string;
  anchor: RedlineTicketInput["anchor"];
  author: string;
  created_at: string;
  text: string;
};

const KIND_LABEL: Record<RedlineTicketInput["kind"], string> = {
  suggestion: "提案",
  comment: "コメント",
  query: "確認依頼",
};

/**
 * Converts an open, confirmed ADR 0246 ticket into Golem v1 redline format for `--galley-redlines`.
 * Omits thread history, email addresses, and assignee (docs/adr/0245).
 */
export const toGolemRedlineV1 = (ticket: RedlineTicketInput): GolemRedlineV1 | null => {
  if (ticket.status !== "open" || ticket.anchor.state !== "confirmed") return null;
  const head = `[${KIND_LABEL[ticket.kind]}] ${ticket.intent}`.trim();
  const text = ticket.kind === "suggestion"
    ? `${head}\n変更前: ${ticket.anchor.exact}\n変更後: ${ticket.suggestion_text ?? ""}`
    : head;
  return {
    version: 1,
    redline_id: ticket.redline_id,
    target_file: ticket.target_file,
    anchor: ticket.anchor,
    author: ticket.author.name,
    created_at: ticket.created_at,
    text,
  };
};

/** Ensures galley PDF output filenames end with `-galley.pdf` (docs/adr/0245). */
export const galleyPdfFilename = (baseName: string): string => {
  const stem = baseName.replace(/\.pdf$/i, "").replace(/-galley$/i, "");
  return `${stem || "book"}-galley.pdf`;
};

export type GalleyPdfOptions = {
  showRedlines?: boolean;
  hasUnsavedOrFiltered?: boolean;
  snapshotPath?: string;
  tickets?: readonly RedlineTicketInput[];
};

/**
 * Builds the `golem build` arguments and optional redline snapshot for Galley PDF export.
 * When `showRedlines` is false (the default), no ticket text or author names appear in args or snapshot (docs/adr/0245 I2).
 */
export const galleyPdfRequest = (options: GalleyPdfOptions = {}): { args: string[]; snapshot: GolemRedlineV1[] | null } => {
  const showRedlines = options.showRedlines ?? false;
  const args = ["build", "--galley", "--format", "json"];
  if (!showRedlines) return { args, snapshot: null };
  args.push("--show-redlines");
  if (!options.hasUnsavedOrFiltered) return { args, snapshot: null };
  const snapshot = (options.tickets ?? []).map(toGolemRedlineV1).filter((t): t is GolemRedlineV1 => t !== null);
  if (options.snapshotPath) args.push("--galley-redlines", options.snapshotPath);
  return { args, snapshot };
};

/**
 * Renders the two-way Galley / Final segmented toggle with ADR 0291 compliant `<button type="button">` elements.
 * `refused`: why the galley cannot be chosen now, while the pages are of one sheet (docs/adr/0361).
 */
export const composeModeSwitchHtml = (mode: ComposeMode, refused: string | null = null): string => {
  const items: { value: ComposeMode; label: string }[] = [
    { value: "galley", label: "ゲラ" },
    { value: "final", label: "本組" },
  ];
  return `<span class="seg compose-mode-seg" role="group" aria-label="組版モード">${items.map((item) => {
    const active = mode === item.value;
    return `<button type="button" data-compose-mode="${item.value}" aria-pressed="${active}" class="${active ? "on" : ""}"${refused && item.value === "galley" && !active ? ` title="${esc(refused)}" disabled` : ""}>${esc(item.label)}</button>`;
  }).join("")}</span>`;
};
