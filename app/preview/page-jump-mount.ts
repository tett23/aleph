// The page preview's jumps between a manuscript and its pages (docs/adr/0238): the commands ページへ and
// 原稿へ, a click with ⌥ on a page, and, while 自動で追従 is on, every caret move and click. They use the
// layout map of the pages shown (Golem root ADR 0663) and the geometry of shem ADR 0088; without a map
// they say why and do not move. The runs come from Rust (docs/adr/0352), so an answer is used only while
// its question is the latest and the pages are still those it was asked for.
import { api } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { addCommands } from "../commands.ts";
import { showContextMenu } from "../ui/context-menu.ts";
import { focused } from "../store.ts";
import { basename } from "../path.ts";
import { manuscriptSha256, mapFileOf, sha256Hex, type LayoutIndex, type Run } from "./layout-map.ts";
import { geometryFor } from "./page-geometry.ts";
import { byteAt, clickSources, createJumpLink, firstRunOf, offsetOf, pagePlace, runAtCaret, type Jump, type Target } from "./page-jump.ts";
import { layoutOf } from "./page-link.ts";
import { pagePosition, type PageLocation } from "./render.ts";
import type { PageKind } from "./sheet-preview.ts";

/** The pages drawn in the preview tab: what a jump needs to place a run on them. */
export type ShownPages = {
  project: string; generation: number; dpi: number; trimmed: boolean; pane: HTMLElement;
  composeMode?: PageKind;
  /** scrolls the pane to a place, as a user's scroll (it cancels a pending restoration) */
  scrollTo: (at: { x: number; y: number }) => void;
  read: () => { x: number; y: number };
};

let shown: ShownPages | null = null;
let follow = false;
let lastClick: { project: string; generation: number; page: number; x: number; y: number; width: number } | null = null;
const link = createJumpLink("preview");
/** The latest jump that asked for its runs; it counts apart from the link's, which moves only with a target. */
let asked = 0;

/** The caret that 「ページへ」 goes to once the pages of its sheet's project are back (docs/adr/0355). */
let returning: { path: string; from: number; to: number } | null = null;
export const dropPageJump = () => { returning = null; };
/** The images of the shown pages are in place, so the jump that waited for them is made. */
export const pagesPlaced = (ctx: Ctx) => {
  const jump = returning;
  returning = null;
  if (jump && focused(ctx.store.get())?.path === jump.path) void toPage(ctx, jump.path, jump.from, jump.to, true);
};

/** The preview while it shows another project than that of the sheet it follows, and the way back (docs/adr/0355). */
export type SheetPages = { elsewhere: (path: string) => boolean; show: () => void };
let sheetPages: SheetPages | null = null;

export const setShownPages = (pages: ShownPages | null) => { shown = pages; };

const geometryOf = (map: LayoutIndex, page: number, dpi: number, trimmed: boolean) =>
  geometryFor({ pdfSha256: map.pdfSha256, page, box: trimmed ? map.pages[page - 1].trimBox : map.pages[page - 1].mediaBox, dpi });

const locationOf = (map: LayoutIndex, run: Run, dpi: number, trimmed: boolean): PageLocation =>
  ({ page: run.page, place: (width) => pagePlace(run, geometryOf(map, run.page, dpi, trimmed), { width }) });

/** Whether the pane has the images of the pages' own version, not those that the new ones have yet to replace. */
const inPlace = ({ pane, generation }: ShownPages): boolean =>
  pane.querySelector<HTMLElement>(":scope > .pages")?.dataset.generation?.split("/")[1] === String(generation);

/** The pages shown now, when `turn` is the latest jump and they are the version it asked for; else null. */
const stillShown = (turn: number, pages: ShownPages): ShownPages | null =>
  turn === asked && shown?.generation === pages.generation && shown.project === pages.project && inPlace(shown) ? shown : null;

/** The first line of a sheet on the pages of a project, for the preview's following (docs/adr/0238 I1). */
export const pageLocator = (project: string, dpi: number, trimmed: boolean, composeMode: PageKind = "final") => (path: string): PageLocation | null => {
  const map = layoutOf(project, composeMode)?.map;
  const file = mapFileOf(project, path);
  const run = map && file !== null ? firstRunOf(map, file) : null;
  return map && run ? locationOf(map, run, dpi, trimmed) : null;
};

const NO_MAP = "warning[A03252]: このページには原稿との対応表がないため、移れません。対応表を出せる Golem で組みなおしてください";
const CHANGED = "warning[A03253]: 原稿が組んだときから変わっているため、移れません。組みなおしてから、もう一度移ってください";
const refuse = (ctx: Ctx, message: string) => void ctx.notify({ message, level: "warning" });

const sameText = async (map: LayoutIndex, file: string, text: string) =>
  manuscriptSha256(map, file) === await sha256Hex(new TextEncoder().encode(text));

/** The page the pane shows most of, for choosing among a repeated text. */
const pageInView = (pane: HTMLElement): number | null => {
  const view = pane.getBoundingClientRect();
  let best: [number, number] | null = null;
  for (const figure of pane.querySelectorAll<HTMLElement>("figure.page")) {
    const r = figure.getBoundingClientRect();
    const seen = Math.max(0, Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top));
    if (seen > 0 && (!best || seen > best[1])) best = [Number(figure.dataset.page) + 1, seen];
  }
  return best?.[0] ?? null;
};

/** From the caret of a sheet to its place on the pages shown. */
const toPage = async (ctx: Ctx, path: string, from: number, to: number, explicit: boolean) => {
  returning = null;
  if (sheetPages?.elsewhere(path)) {
    if (!explicit) return;
    returning = { path, from, to };
    return sheetPages.show();
  }
  const pages = shown;
  if (!pages) return explicit && ctx.toast("ページのプレビューを開いてから使ってください");
  const map = layoutOf(pages.project, pages.composeMode ?? "final")?.map;
  const file = mapFileOf(pages.project, path);
  const editor = ctx.editors.get(path);
  if (!map || file === null || !editor) return explicit && refuse(ctx, NO_MAP);
  if (!inPlace(pages)) return;
  const turn = ++asked;
  const text = editor.text();
  if (!await sameText(map, file, text)) return explicit && refuse(ctx, CHANGED);
  const byte = byteAt(text, from);
  const runs = await api.layoutMapTouching(map.id, file, byte, byte).catch(() => null);
  if (!runs) return explicit && turn === asked && refuse(ctx, NO_MAP);
  const now = stillShown(turn, pages);
  if (!now) return;
  const run = runAtCaret(runs, file, byte, { shownPage: pageInView(now.pane), fileEnd: from === text.length });
  if (!run) return explicit && ctx.toast("この位置の文字はページにありません");
  const jump = link.issue("editor", now.generation, { kind: "source", file, from, to });
  if (!jump) return;
  const location = locationOf(map, run, now.dpi, now.trimmed);
  const at = pagePosition(now.pane, location, now.read());
  if (!at) return;
  const box = location.place(1);
  link.apply(jump, now.generation, { kind: "page", page: run.page, x: box.left, y: box.top }, () => now.scrollTo(at));
};

/** From a click on the pages to its manuscript: the only source, or one chosen among several. */
const toSource = async (ctx: Ctx, click: NonNullable<typeof lastClick>, explicit: boolean, event?: MouseEvent) => {
  const pages = shown;
  const mode = pages?.composeMode ?? "final";
  const map = layoutOf(click.project, mode)?.map;
  if (!pages || pages.generation !== click.generation || !map) return explicit && refuse(ctx, NO_MAP);
  if (!inPlace(pages)) return;
  const turn = ++asked;
  const g = geometryOf(map, click.page, pages.dpi, pages.trimmed);
  const runs = await api.layoutMapPage(map.id, click.page).catch(() => null);
  if (!runs) return explicit && turn === asked && refuse(ctx, NO_MAP);
  if (!stillShown(turn, pages)) return;
  const sources = clickSources(runs, g, { width: click.width }, click.page, click);
  if (!sources.length) return explicit && ctx.toast("この位置には原稿の文字がありません");
  const jump = link.issue("preview", pages.generation, { kind: "page", page: click.page, x: click.x, y: click.y });
  if (!jump) return;
  const go = (index: number) => void open(ctx, click.project, sources[index], jump, mode);
  if (sources.length === 1 || !event) return go(0);
  showContextMenu(event, pages.pane, sources.map((s, i) => ({ label: `${basename(s.file)} ${s.start.line + 1} 行`, run: () => go(i) })));
};

const open = async (ctx: Ctx, project: string, source: { file: string; start: Parameters<typeof offsetOf>[1]; end: Parameters<typeof offsetOf>[1] }, jump: Jump, mode: PageKind = "final") => {
  const map = layoutOf(project, mode)?.map;
  if (!map) return;
  const path = `${project}/${source.file}`;
  await ctx.open([path], { line: source.start.line + 1, col: source.start.column });
  const editor = ctx.editors.get(path);
  if (!editor) return;
  const text = editor.text();
  if (!await sameText(map, source.file, text)) return refuse(ctx, CHANGED);
  const from = offsetOf(text, source.start);
  const to = offsetOf(text, source.end);
  if (from === null || to === null) return;
  const landed: Target = { kind: "source", file: source.file, from, to };
  link.apply(jump, shown?.generation ?? -1, landed, () => editor.select ? editor.select(from, to) : editor.goto(source.start.line + 1, source.start.column));
};

/** Takes the clicks on the pages of a preview pane; returns a remover. */
export const bindPageClicks = (ctx: Ctx, pane: HTMLElement) => {
  const click = (event: MouseEvent) => {
    const pages = shown;
    const img = (event.target as HTMLElement).closest?.("figure.page")?.querySelector("img");
    if (!pages || pages.pane !== pane || !img || !inPlace(pages)) return;
    const frame = img.getBoundingClientRect();
    const figure = img.closest<HTMLElement>("figure.page")!;
    lastClick = {
      project: pages.project, generation: pages.generation, page: Number(figure.dataset.page) + 1,
      x: event.clientX - frame.left, y: event.clientY - frame.top, width: frame.width,
    };
    if (event.altKey || follow) void toSource(ctx, lastClick, event.altKey, event);
  };
  pane.addEventListener("click", click);
  return () => pane.removeEventListener("click", click);
};

export const mountPageJumps = (ctx: Ctx, sheet?: SheetPages) => {
  sheetPages = sheet ?? null;
  // a caret move of a .gm sheet, while following: after the caret has rested a moment
  let timer = 0;
  (ctx.canvasCaret ??= []).push(({ path, from, to }) => {
    if (!follow || !path.endsWith(".gm")) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => void toPage(ctx, path, from, to, false), 150);
  });
  const gm = (s: ReturnType<typeof ctx.store.get>) => focused(s)?.kind === "gm";
  addCommands(ctx.commands,
    {
      id: "preview.toPage", label: "ページへ", icon: "book-open", when: gm,
      run: (c) => {
        const doc = focused(c.store.get());
        const range = doc ? c.editors.get(doc.path)?.range() : undefined;
        if (doc && range) void toPage(c, doc.path, range.from, range.to, true);
      },
    },
    {
      id: "preview.toSource", label: "原稿へ", icon: "file-text", when: () => shown !== null,
      run: (c) => lastClick ? void toSource(c, lastClick, true) : c.toast("ページの位置をクリックしてから使ってください"),
    },
    { id: "preview.follow.on", label: "原稿とページを自動で追従", icon: "book-open", when: () => !follow, run: () => { follow = true; } },
    { id: "preview.follow.off", label: "原稿とページの自動の追従をやめる", icon: "book-open", when: () => follow, run: () => { follow = false; } },
  );
};
