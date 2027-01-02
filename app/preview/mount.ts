// The preview (docs/adr/0010), shown in the preview tab (docs/adr/0087): Golem's HTML
// for the text, golem build and shem for the pages, and the other kinds; PDF and images
// replace the editor; the text and the pages can go to their own windows.
import { emit, listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { api } from "../api.ts";
import { rememberShown } from "../docs.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "../ui/select-menu.ts";
import { bookChange, bookClick, bookControls, bookView, newBookSettings, TRIM_FAILED, type BookSettings } from "./book.ts";
import { prepareBook3d } from "./book3d-host.ts";
import { mountEpubReader } from "./epub.ts";
import { drawingRevision } from "../appearance.ts";
import type { Ctx } from "../ctx.ts";
import type { Action, Handle } from "../notify.ts";
import type { Editor } from "../editor/types.ts";
import { stubEditor } from "../editor/stub.ts";
import { esc } from "../esc.ts";
import { icon } from "../icons.ts";
import { basename, dirname, ext, stem } from "../path.ts";
import { followedPath, previewKey, type PreviewTarget } from "./update.ts";
import { allDocs, shown, shownDoc, type Doc, type PreviewMode, type State } from "../store.ts";
import { previewLabel, previewsFor, verticalOn } from "../toolbar.ts";
import { previewMessage, previewShows, rebuildPagesOnSave } from "./tab.ts";
import { golem } from "../tools.ts";
import { waitClock, type WaitNotice, type WaitStage } from "../waiting.ts";
import { waitNotice } from "../ui/notices.ts";
import { item, toggle } from "../ui/settings.ts";
import { IMAGE_KINDS, projectsAround } from "../workspace.ts";
import { chooseProject, keptChoice, projectOptions, projectShown, type ProjectChoice } from "./shown-project.ts";
import {
  autoDpi, createPagesSlots, detailDpi, drawnInches, pageHeightInches, pageInches, pagesFolder, pagesPreview, pdfPreviewInput, widestOf,
  type DpiInput, type PagesPlace, type PdfPreviewTarget,
} from "./pages.ts";
import { outputPdfs } from "./output-pdfs.ts";
import { pageFit, watchFit } from "./page-fit.ts";
import { readBuildOptions } from "../projectbuild.ts";
import { uiState } from "../uistate.ts";
import { askPages, createPageTools, drawBoxes, drops, newPageBuild, REPLACED, stopPages, type PageAsk, type PageBuild, type PageRun } from "./page-runs.ts";
import { createPageSaves, pageSaveTiming } from "./page-saves.ts";
import {
  createBackground, createNumbering, createSheetWaiter, NEEDS_WHOLE, numbersNote, pageKind, pageScopeSwitchHtml, requestSheet, scopeSwitch, sheetNote,
  type PageKind, type PageScope, type ScopeInput, type SheetNumbers,
} from "./sheet-preview.ts";
import { uriOf } from "../lsp/protocol.ts";
import { createWaiter } from "./wait.ts";
import { loadingSince, previewWait, subject, waitedFor, type Content, type Loading, type PreviewWait } from "./preview-wait.ts";
import { closePdf, drawPdf, rasterizePdf, type Rasterized } from "./pdf.ts";
import { withBuildDir } from "../buildlock.ts";
import { exportStates } from "../exportstatesmount.ts";
import { showProof } from "./proof/view.ts";
import { createInkReadout, type InkReadout } from "./proof/readout-view.ts";
import {
  beginPreviewDraw,
  drawPublicationOutput,
  getPublicationSession,
  markPublicationDirtyOnSave,
  onOpenFixedBuild,
} from "./publication-view.ts";
import {
  fitPages,
  foldPages,
  layoutBookPages,
  loadZoom,
  onWheelZoom,
  placeInPages,
  scrollToPlace,
  plainHtml,
  renderHint,
  renderImage,
  markdownHook,
  markdownPreviewHtml,
  prepareMarkdown,
  preparePages,
  preparePlain,
  previewPane,
  renderMermaid,
  renderSvg,
  saveZoom,
  zoomByClick,
  zoomControls,
  type PageLocation,
  type PageSize,
} from "./render.ts";
import { readChapterXhtml, xhtmlPath } from "./xhtml.ts";
import { chapterBody } from "./xhtmldom.ts";
import { bindPreviewCopy, previewCopyButton } from "./copy.ts";
import { createProjectInputWatch, previewInput, type InputChange, type InputContent } from "./project-inputs.ts";
import { mountIsolatedError } from "./error-frame.ts";
import { closeEveryTable, closeLayout, createSourceMapBuild, keepLayout, keptMap, layoutOf, readLayout, setLayout, type PageLayout } from "./page-link.ts";
import { bindPageClicks, dropPageJump, mountPageJumps, pageLocator, pagesPlaced, setShownPages } from "./page-jump-mount.ts";
import { mountPageBreaks } from "../editor/page-breaks-mount.ts";
import { reasonOf, withCause } from "../messages.ts";
import { frameMarks, type GenerationOverflow } from "../frame-overflow.ts";
import { hasFolds, type FoldsShown } from "./folds.ts";
import { applyFrameMarks, frameFocus, readPagesBuild } from "./frame-marks.ts";
import {
  centerRun,
  composeModeSwitchHtml,
  galleyPdfRequest,
  resolveTargetPlace,
  type ComposeMode,
} from "./galley-mode.ts";
import { mapFileOf, type LayoutIndex, type Run, type Source } from "./layout-map.ts";
import { geometryFor } from "./page-geometry.ts";
import { inTheMiddle, pagePlace } from "./page-jump.ts";
import { pageKept, pagePosition, scrollPane } from "./render.ts";

// ---- builds ----

/** Golem's HTML of a chapter, with its images as absolute paths in data-src. */
const html = new Map<string, string | null>();
type HtmlBuild = { busy: boolean; queued: string[] | null; error: string; revision: number };
const htmlBuilds = new Map<string, HtmlBuild>();

type Box = "media" | "trim";
/** The pages of a project: PNG files drawn by shem from the PDF golem built. */
export type Pages = Rasterized & {
  binding: ReturnType<typeof pdfPreviewInput>["binding"];
  trim: PageSize;
  trimmed?: Rasterized;
  /** The G07139 with frames of the typesetting that made this PDF (docs/adr/0239). */
  overflows?: GenerationOverflow[];
  /** The build that made this PDF: the images drawn again from it keep the number (docs/adr/0349). */
  typeset: number;
  /** The boxes whose width the images have shown (docs/adr/0349). */
  measured: Box[];
  /** Of the pages of one sheet (docs/adr/0361): what golem said of them. */
  sheet?: SheetNumbers & { evenStart: boolean } & SheetAsked;
};
/** `revision`: how often the sheet's inputs had changed when it was asked for; `renews`: the numbers alone are new (docs/adr/0372). */
type SheetAsked = { path: string; revision: number; renews: boolean };
export type PreviewNotice = { target: PreviewTarget; generation: number };
export type PlainNotice = PreviewNotice & { sections?: ReturnType<typeof sectionsOf>; markdownHtml?: string; error?: string };
export type PagesNotice = PreviewNotice & { pages?: Pages & PageSize; error?: string; pdfTarget?: PdfPreviewTarget; composeMode?: PageKind; /** the one window these images are drawn for (docs/adr/0349); absent for every view */ viewer?: string; /** the wait these images end (docs/adr/0354), by the generation of its `aleph:wait` */ wait?: number };
const pages = new Map<string, PagesNotice>();
const lastGoodPages = new Map<string, { pages: NonNullable<PagesNotice["pages"]>; target: PreviewTarget; pdfTarget: PdfPreviewTarget; composeMode: PageKind }>();
const pagesCacheKey = (project: string, mode: PageKind) => `${project}\0${mode}`;
const selectedPdfOutput = new Map<string, PdfPreviewTarget>();
const projectPdfOutputs = new Map<string, string[]>();
const activePdfTarget = (project: string, mode: PageKind = "final"): PdfPreviewTarget => {
  if (mode === "galley") return "pdf";
  const outputs = projectPdfOutputs.get(project) ?? [];
  const picked = selectedPdfOutput.get(project);
  if (picked && (picked === "pdf" || (picked.startsWith("pdf:") && outputs.includes(picked.slice(4))))) return picked;
  const opt = readBuildOptions(uiState().get<unknown>("buildOptions", {}), outputs).target;
  return opt.startsWith("pdf:") ? (opt as PdfPreviewTarget) : "pdf";
};
type Viewport = Omit<DpiInput, "inches" | "fixed" | "facing">;
/** What a window that shows pages asks for: `viewer` is its label. */
export type PagesWant = { project: string; workspace: string; viewport: Viewport; trim?: boolean; facing?: boolean; viewer: string };
/** What a view shows: its size, one page or two, and the box of the page. */
type PagesView = Viewport & { facing: boolean; trim: boolean };
type PageRequest = { redraw: boolean; onlyChanged: boolean; generation: number; workspace: string; view?: PagesView; pdfTarget: PdfPreviewTarget; composeMode: PageKind;
  /** the pages shown stay until the new ones come; without it the windows get the new target first */
  keepShown: boolean;
  /** the sheet that is built alone (docs/adr/0361) */
  sheet: SheetAsked | null;
};
const pageBuilds = new Map<string, PageBuild<PageRequest>>();
const pagesSlots = createPagesSlots();
/** A name for this load of the webview: Rust stops what an earlier load left running (docs/adr/0353). */
const loadName = Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");
const pageTools = createPageTools(api, loadName);
let generation = 0;
const nextGeneration = () => ++generation;

// ---- waits (docs/adr/0354) ----

/** A build or a drawing asked for: `done` once its result is out. The windows are not told of the tab's own redraws. */
type Asked = { where: Pick<WaitNotice, "workspace" | "project" | "mode" | "viewer">; generation: number; since: number; stage: WaitStage; redraw: boolean; /** the tab alone knows of it: the windows show no sheet alone (docs/adr/0361) */ own: boolean; done: boolean };
/** The last page request of each project and kind, and the last build of each project's text, until they end. */
const pageWaits = new Map<string, Asked>();
const htmlWaits = new Map<string, Asked>();
/** The drawn tabs' marks, which follow the waits without the tab being drawn again. */
const followers = new Map<HTMLElement, () => void>();

const sendWait = (notice: WaitNotice) => void emit("aleph:wait", notice).catch(() => {});
const tellWait = ({ where, generation, since, stage, redraw, own, done }: Asked) => {
  if (!redraw && !own) sendWait({ ...where, generation, stage: done ? null : stage, elapsed: waitClock.now() - since });
};
/** Ends every wait told, whoever told it: this page may have been loaded again. */
const endToldWaits = () => {
  for (const mode of ["plain", "pages"] as const) sendWait({ workspace: "", project: "", mode, generation: 0, stage: null, elapsed: 0 });
};
const askWait = (where: Asked["where"], redraw = false, own = false): Asked => {
  const asked: Asked = { where, generation: nextGeneration(), since: waitClock.now(), stage: "queue", redraw, own, done: false };
  tellWait(asked);
  return asked;
};
const waitStage = (asked: Asked | null | undefined, stage: WaitStage) => {
  if (!asked || asked.done || asked.stage === stage) return;
  asked.stage = stage;
  tellWait(asked);
  followers.forEach((follow) => follow());
};
const running = (asked: Asked | undefined) => (asked && !asked.done ? asked : null);

const workspaceOf = (s: State, project: string) => allDocs(s).find((doc) => doc.project === project)?.workspace || s.workspace || "";

const out = (o: { stdout: string; stderr: string }) => (o.stderr || o.stdout).trim();

const readInput = async (path: string) => {
  try {
    return await api.readText(path);
  } catch {
    return await api.exists(path).catch(() => true) ? undefined : null;
  }
};

const projectInputs = createProjectInputWatch(async (project) => {
  const paths: string[] = [];
  const visit = (entries: Awaited<ReturnType<typeof api.listTree>>) => {
    for (const entry of entries) {
      if (entry.dir) {
        if (entry.path !== project + "/build" && entry.name !== ".git") visit(entry.children);
      } else if (previewInput(project, entry.path)) paths.push(entry.path);
    }
  };
  visit(await api.listTree(project, { showHidden: true, showIgnored: true }));
  return paths;
}, readInput);

/** `queued`: the request that waited for the build before, whose wait began when it was asked for. */
const buildHtml = async (ctx: Ctx, project: string, paths: string[], queued = false) => {
  if (!queued) htmlWaits.set(project, askWait({ workspace: workspaceOf(ctx.store.get(), project), project, mode: "plain" }));
  const b = htmlBuilds.get(project) ?? { busy: false, queued: null, error: "", revision: 0 };
  htmlBuilds.set(project, b);
  if (b.busy) {
    b.queued = [...new Set([...(b.queued ?? []), ...paths])];
    followers.forEach((follow) => follow());
    return;
  }
  b.busy = true;
  b.error = "";
  const revision = b.revision;
  const current = () => !b.queued && b.revision === revision;
  ctx.refresh(["previewTab"]);
  void sendPlain(ctx);
  try {
    const result = await withBuildDir(project, async () => {
      // once another request waits, the wait is that one's
      if (!b.queued) waitStage(htmlWaits.get(project), "compose");
      await projectInputs.start(project);
      if (!current()) return [];
      const manifest = await api.readText(`${project}/manifest.toml`);
      const o = await api.buildPagePreview(project, { kind: "html" }, null);
      if (!o) return [];
      if (o.code !== 0 && out(o)) throw new Error(out(o));
      if (o.code !== 0) throw new Error("error[A03179]: Golem が理由を出さずに終わったため、本文を組めませんでした。シートを保存して、組みなおしてください");
      const chapters = new Set((await api.manifestSettings(manifest)).chapters.map((path) => `${project}/${path}`));
      // Golem builds the index and the chapters into the same freshly generated site.
      const extension = await api.exists(`${o.dir}/index.html`) ? "html" : "xhtml";
      return Promise.all(paths.map(async (p) => {
        const x = xhtmlPath(o.dir, project, p, extension);
        const source = await readChapterXhtml(chapters, p, () => api.readText(x));
        const body = source === null ? null : chapterBody(source, { dir: dirname(x), root: o.dir });
        return [p, body?.html ?? null] as const;
      }));
    });
    if (current()) for (const [path, content] of result) html.set(path, content);
  } catch (e) {
    if (current()) b.error = reasonOf(e);
  }
  b.busy = false;
  if (b.queued) {
    const pending = b.queued;
    b.queued = null;
    void buildHtml(ctx, project, pending, true);
  } else {
    const asked = htmlWaits.get(project);
    if (asked) asked.done = true;
    ctx.refresh(["previewTab"]);
    void sendPlain(ctx).then(() => { if (asked) tellWait(asked); });
    // drawing the tab may have asked for another build
    if (htmlWaits.get(project) === asked) htmlWaits.delete(project);
  }
};

type Sized = Pick<Pages & PageSize, "inches" | "trim" | "trimmed">;
/** Whether the view shows the trimmed images: it wants them, and they were not refused. */
const showsTrim = (view: { trim: boolean }, data: Pick<Sized, "trimmed"> | undefined) => view.trim && data?.trimmed?.ok !== false;

/** What the dpi of a view comes from (docs/adr/0349): the width of the box it shows, and its room. */
const dpiInput = (ctx: Ctx, view: PagesView, data: Sized): DpiInput => {
  const trim = showsTrim(view, data);
  return { ...view, facing: view.facing && trim, inches: trim ? data.trim.inches : data.inches, fixed: ctx.config.dpi };
};

/** What the preview tab shows now; its width is 0 when it is absent or hidden. */
const tabView = (project: string, binding: Pages["binding"]): PagesView => {
  const body = document.querySelector<HTMLElement>(".preview-tab .pbody");
  const tab = body ? tabs.get(body) : undefined;
  const { facing, trim } = bookView(tab?.bookProject === project ? tab.book : newBookSettings(), binding);
  return { width: body?.clientWidth ?? 0, ratio: devicePixelRatio, zoom, facing, trim };
};

/** The dpi for 分版 and the 3D book, which draw the PDF's whole pages themselves. */
const detailOf = (ctx: Ctx, data: Pages & PageSize): number =>
  detailDpi(dpiInput(ctx, { ...tabView("", data.binding), facing: false, trim: false }, data), data.dpi);

/** `data` with the page's width in `box` corrected by its first images (docs/adr/0349); a fixed dpi needs none. */
const measure = <T extends Sized & PageSize & { measured: Box[] }>(ctx: Ctx, data: T, box: Box, drawn: Rasterized | undefined): T => {
  if (ctx.config.dpi > 0 || !drawn?.ok || !drawn.sizes || data.measured.includes(box)) return data;
  const paper = box === "trim" ? data.trim : { inches: data.inches, height: data.height };
  const inches = drawnInches(paper.inches, drawn.sizes, drawn.dpi);
  const seen = inches === paper.inches ? paper : { inches, height: widestOf(drawn.sizes).height / drawn.dpi };
  return { ...data, ...(box === "trim" ? { trim: seen } : seen), measured: [...data.measured, box] };
};

/**
 * Draws the pages of a PDF for a view: the media images, and the trimmed ones at the same dpi when the view shows
 * them or an earlier drawing had them. `keep`, images of this PDF, spares the media when their dpi is still wanted.
 * A drawing for the request `run` stops with it (docs/adr/0353).
 */
const drawFor = async (ctx: Ctx, project: string, view: PagesView, data: Omit<Pages & PageSize, keyof Rasterized> & { pdf: string }, place: PagesPlace, { keep, viewer = "", run = { current: () => true, tool: api.tool } }: { keep?: { images: Rasterized; slot: number }; viewer?: string; run?: Pick<PageRun, "current" | "tool"> }) => {
  const dpi = autoDpi(dpiInput(ctx, view, data));
  const kept = keep?.images.ok && keep.images.dpi === dpi && !data.trimmed ? keep : undefined;
  const slot = kept?.slot ?? place.slot;
  const draw = (box: Box) => rasterizePdf(project, data.pdf, dpi, { ...place, slot }, box, viewer, run.tool);
  const { media, trimmed } = await drawBoxes(run, async () => {
    const drawnMedia = kept?.images ?? await draw("media");
    if (!drawnMedia.ok && drawnMedia.log) throw new Error(drawnMedia.log);
    if (!drawnMedia.ok) throw new Error("error[A03180]: ページの画像がないため、ページを表示できません。シートを保存して、組みなおしてください");
    return drawnMedia;
  }, view.trim || data.trimmed ? () => draw("trim") : null, (): Rasterized => ({
    pdf: data.pdf, dpi, pngs: [], sizes: null, ok: false, log: TRIM_FAILED,
  }));
  const matching = trimmed && trimmed.pngs.length !== media.pngs.length ? { ...trimmed, ok: false, pngs: [], sizes: null } : trimmed;
  const drawn = { ...data, ...media, trimmed: matching };
  return { slot, pages: measure(ctx, measure(ctx, drawn, "media", media), "trim", matching) };
};

const hash = (value: string) => Math.abs([...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));

const publishPages = (ctx: Ctx, notice: PagesNotice) => {
  const mode = notice.composeMode ?? "final";
  pages.set(pagesCacheKey(notice.target.project, mode), notice);
  ctx.refresh(["previewTab"]);
  if (ctx.store.get().composeMode === mode) void emit("aleph:pages", notice).catch(() => {});
};

// builds after a save wait until the input has stopped for 5 s (docs/adr/0056)
const pageClock = { now: () => Date.now(), set: (fn: () => void, ms: number) => window.setTimeout(fn, ms), clear: (id: number) => clearTimeout(id) };
const waiter = createWaiter(pageClock);
const pageSaves = createPageSaves(waiter);
// --source-map for the layout map (Golem root ADR 0663); a Golem without it builds as before
const sourceMapBuild = createSourceMapBuild();

// ---- 「全体」 and 「シート」 (docs/adr/0361) ----

const SCOPES = "pageScopes";
/** The choice remembered for the project; null until 「全体」 or 「シート」 was pressed (docs/adr/0362). */
const scopeOf = (project: string): PageScope | null => {
  const kept = uiState().get<Record<string, unknown>>(SCOPES, {})[project];
  return kept === "sheet" || kept === "all" ? kept : null;
};
const keepScope = (project: string, scope: PageScope) =>
  uiState().set(SCOPES, { ...uiState().get<Record<string, unknown>>(SCOPES, {}), [project]: scope });

const scopeInput = (ctx: Ctx, project: string): ScopeInput => ({
  composeMode: ctx.store.get().composeMode, scope: scopeOf(project),
  supported: ctx.sheetServer ? ctx.sheetServer.supported(project) : false,
  ownSheet: tabNow()?.choice?.shownProject !== project,
  noSheetYet: !lastSheets.has(project) && shownDoc(ctx.store.get())?.kind !== "gm", pdfTarget: activePdfTarget(project),
});
/** The kind of pages that the tab shows of a project. */
const kindOf = (ctx: Ctx, project: string): PageKind => pageKind(scopeInput(ctx, project));

/** The last sheet whose pages were shown alone: it stays while a file that is not a sheet is open. */
const lastSheets = new Map<string, Doc>();
/** The sheet whose text the tab shows: the open one, or that one. */
const followedDoc = (ctx: Ctx, s: State): Doc | null => {
  const doc = shownDoc(s);
  if (!doc?.project || s.previewMode !== "pages" || previewShows(doc, s.previewMode) !== "none") return doc;
  return (kindOf(ctx, doc.project) === "sheet" && lastSheets.get(doc.project)) || doc;
};
/** Whether a file that is not a sheet has the whole book in the place of the sheet that is to be shown (docs/adr/0362). */
const wholeInstead = (s: State, doc: Doc | null, tab: TabPreview): boolean =>
  !!doc?.project && s.previewMode === "pages" && s.composeMode === "final" && previewShows(doc, s.previewMode) === "none"
    && !tab.choice && scopeOf(doc.project) !== "all";
/** The sheet whose pages the tab shows alone now. */
const sheetShown = (ctx: Ctx): (Doc & { project: string }) | null => {
  const s = ctx.store.get();
  const doc = followedDoc(ctx, s);
  const tab = tabNow();
  if (!doc?.project || !tab || tab.choice || previewShows(doc, s.previewMode) !== "pages") return null;
  if (getPublicationSession(doc.project).active || kindOf(ctx, doc.project) !== "sheet") return null;
  return { ...doc, project: doc.project };
};

/** How often what a sheet's pages come from has changed, by project. */
const revisions = new Map<string, number>();
/** The last sheet asked for: its path, what it was built from, and the whole book it took the page numbers from. */
const sheetAsked = new Map<string, { path: string; revision: number; whole: number | undefined }>();
const lastSheetPages = (project: string) => lastGoodPages.get(pagesCacheKey(project, "sheet"));
const wholeBuilt = (project: string) => lastGoodPages.get(pagesCacheKey(project, "final"))?.pages.typeset;
const askedNow = (project: string, path: string) => ({ path, revision: revisions.get(project) ?? 0, whole: wholeBuilt(project) });
/** Whether another request would give other pages. */
const sheetStale = (project: string, path: string): boolean => {
  const asked = sheetAsked.get(project);
  const now = askedNow(project, path);
  return !asked || asked.path !== path || asked.revision !== now.revision
    || (asked.whole !== now.whole && lastSheetPages(project)?.pages.sheet?.pageNumbers !== "current");
};
const sheetWaiter = createSheetWaiter(pageClock);
/** The numbers of the chapters and figures on each project's sheet (docs/adr/0372). */
const numbering = createNumbering();
const buildSheet = (ctx: Ctx, project: string, doc: Doc, renews = false) => {
  sheetWaiter.cancel(project);
  const asked = askedNow(project, doc.path);
  sheetAsked.set(project, asked);
  numbering.asked(project);
  buildPages(ctx, project, false, false, doc.workspace ?? "", undefined, "sheet", "pdf", { sheet: { path: doc.path, revision: asked.revision, renews } });
};
/**
 * Asks again for the sheet in the pane once its numbers are known (docs/adr/0372): not while a request runs or its pages are on their
 * way into the pane, nor while the input goes on, whose request takes the mark.
 */
const renewSheet = (ctx: Ctx, project: string) => {
  const tab = tabNow();
  if (!numbering.owed(project) || tab?.pagesOf !== project || tab.load) return;
  if (sheetWaiter.waiting(project) || pageBuilds.get(pagesCacheKey(project, "sheet"))?.running) return;
  const doc = sheetShown(ctx);
  if (doc?.project === project) buildSheet(ctx, project, doc, true);
};
/** Asks for the sheet shown, when it is the project's and its pages are not those of the text now. */
const refreshSheet = (ctx: Ctx, project: string) => {
  const doc = sheetShown(ctx);
  if (doc?.project === project && sheetStale(project, doc.path)) buildSheet(ctx, project, doc);
};
/** What the sheet's pages come from changed: `now` on ⌘S, else once the input has stopped. */
const sheetInputChanged = (ctx: Ctx, project: string, now = false) => {
  revisions.set(project, (revisions.get(project) ?? 0) + 1);
  if (!ctx.config.rebuildOnSave || sheetShown(ctx)?.project !== project) return;
  if (now) refreshSheet(ctx, project);
  else sheetWaiter.edited(project, () => refreshSheet(ctx, project));
};

/** The whole book built behind the sheet while nobody writes. */
const wholeBehind = (ctx: Ctx) => createBackground(pageClock, {
  ready: (project) => {
    const numbers = lastSheetPages(project)?.pages.sheet?.pageNumbers;
    return ctx.config.rebuildOnSave && sheetShown(ctx)?.project === project && !!numbers && numbers !== "current" && numbering.current(project)
      && !sheetWaiter.waiting(project) && (["sheet", "final"] as const).every((kind) => !pageBuilds.get(pagesCacheKey(project, kind))?.running)
      && allDocs(ctx.store.get()).every((doc) => !doc.path.startsWith(project + "/") || doc.text === doc.saved);
  },
  start: (project) => buildPages(ctx, project, false, false, "", undefined, "final", "pdf", { keepShown: true }),
  stop: (project) => {
    const build = pageBuilds.get(pagesCacheKey(project, "final"));
    if (build) stopPages(build, nextGeneration());
  },
});

let background: ReturnType<typeof wholeBehind> | null = null;

const windowLabel = (view: "plain" | "pages", workspace: string, project: string) => `${view}-${hash(JSON.stringify([workspace, project]))}`;
/** Runs `then` when the project's pages have a window of their own, which always shows the whole. */
const withPagesWindow = (ctx: Ctx, project: string, then: () => void) =>
  void WebviewWindow.getByLabel(windowLabel("pages", workspaceOf(ctx.store.get(), project), project)).then((open) => { if (open) then(); }, () => {});

/** Has golem write the PDF of one sheet into the app's cache, in the folder that the pages shown do not have. */
const composeSheet = async (ctx: Ctx, project: string, sheet: string, shownPdf: string | undefined, ask: PageAsk) => {
  const folder = (slot: number) => `${pagesFolder(project, { mode: "sheet", target: "pdf", slot })}-pdf`;
  const outputDir = await api.tempDir(folder(shownPdf?.includes(`/${folder(0)}/`) ? 1 : 0));
  // the numbers of the last whole that was shown; an export has none (docs/adr/0377)
  const pageValues = await api.pagePreviewDir(project, pagesPreview("pdf", "final")).then((dir) => `${dir}/page-values.json`, () => null);
  const known = pageValues !== null && await api.exists(pageValues).catch(() => false);
  return ask((signal) => requestSheet({
    approved: () => api.approvedSheetFonts(project),
    approve: (fonts) => {
      signal.throwIfAborted();
      return api.approveSheetFonts(project, fonts);
    },
    request: (approvedFonts) => {
      numbering.asked(project);
      return ctx.sheetServer!.request(project, { textDocument: { uri: uriOf(sheet) }, outputDir, ...(known ? { pageValues } : {}), approvedFonts }, signal);
    },
  }));
};

/** The images drawn for each window of its own, by its label (docs/adr/0349). */
type ViewerPages = { slot: number; running: boolean; queued: PagesWant | null; last?: Pages & PageSize; /** the wait of the last wish (docs/adr/0354) */ asked?: Asked };
const viewers = new Map<string, ViewerPages>();

/** Draws the shown PDF again for one window, into its own folders; the last of the wishes during a drawing follows it. */
const drawForViewer = async (ctx: Ctx, own: ViewerPages, want: PagesWant, queued = false): Promise<void> => {
  if (!queued) own.asked = askWait({ workspace: want.workspace, project: want.project, mode: "pages", viewer: want.viewer });
  if (own.running) {
    own.queued = want;
    return;
  }
  own.running = true;
  // the last wish's, unless another comes while this one is drawn
  const wait = own.asked?.generation;
  const { project, workspace, viewer } = want;
  const composeMode = ctx.store.get().composeMode;
  const key = pagesCacheKey(project, composeMode);
  try {
    await withBuildDir(project, async () => {
      // a build that ran meanwhile tells the window itself
      const notice = pages.get(key);
      if (!notice?.pages?.ok || notice.target.workspace !== workspace) return;
      const { trimmed, ...shared } = notice.pages;
      const view: PagesView = { ...want.viewport, facing: want.facing ?? false, trim: want.trim ?? false };
      if (!own.queued) waitStage(own.asked, "draw");
      const refused = trimmed?.ok === false ? trimmed : undefined;
      // the page widths this window's own images have shown
      const { inches, height, trim, measured } = own.last?.typeset === shared.typeset ? own.last : shared;
      const { slot, pages: rendered } = await drawFor(ctx, project, view, { ...shared, inches, height, trim, measured, trimmed: refused }, { mode: composeMode, target: notice.pdfTarget ?? "pdf", slot: own.slot === 0 ? 1 : 0 }, { viewer });
      own.slot = slot;
      own.last = rendered;
      await emit("aleph:pages", { ...notice, generation: nextGeneration(), pages: rendered, viewer, wait } satisfies PagesNotice);
    });
  } catch {
    // the window keeps the images it has
  }
  own.running = false;
  const next = own.queued;
  own.queued = null;
  if (next) return drawForViewer(ctx, own, next, true);
  // drawn, failed, or nothing to draw: the window's wait ends all the same
  if (own.asked) {
    own.asked.done = true;
    tellWait(own.asked);
  }
};

/**
 * golem build --target pdf (or pdf:<name>), then shem; with redraw, only shem on the last built PDF, whose pages stay
 * shown. A request that comes during another of the project and kind stops it (docs/adr/0353).
 */
const buildPages = (
  ctx: Ctx,
  project: string,
  redraw = false,
  onlyChanged = false,
  workspace = "",
  view?: PagesView,
  composeMode: PageKind = ctx.store.get().composeMode,
  pdfTarget = activePdfTarget(project, composeMode),
  { keepShown = false, sheet = null }: { keepShown?: boolean; sheet?: SheetAsked | null } = {},
) => {
  if (!redraw && composeMode !== "sheet") waiter.cancel(project);
  // the build of another request takes the place of the one behind the sheet
  if (!redraw && composeMode === "final") background?.ended(project);
  const key = pagesCacheKey(project, composeMode);
  const existing = pageBuilds.get(key);
  if (drops(existing, { redraw, onlyChanged }, () => pageSaves.inputsFor(project).changed())) return;
  const request: PageRequest = {
    redraw, onlyChanged, view, pdfTarget, composeMode, keepShown, sheet, generation: redraw && existing ? existing.generation : nextGeneration(),
    workspace: workspace || workspaceOf(ctx.store.get(), project),
  };
  const b = existing ?? newPageBuild<PageRequest>();
  pageBuilds.set(key, b);
  // Invalidate any pending image decode in the separate window immediately.
  // The next notification carries the new manifest's exact target.
  const before = pages.get(key);
  if (!redraw && before?.target.workspace === request.workspace && ctx.store.get().composeMode === composeMode)
    void emit("aleph:pages", { target: before.target, generation: request.generation, composeMode, pdfTarget } satisfies PagesNotice).catch(() => {});
  pageWaits.set(key, askWait({ workspace: request.workspace, project, mode: "pages" }, redraw, composeMode === "sheet"));
  const waits = b.running;
  askPages(b, request, (next) => runPages(ctx, project, b, next), (drawn) => {
    const asked = running(pageWaits.get(key));
    if (asked) {
      asked.done = true;
      tellWait(asked);
    }
    pageWaits.delete(key);
    if (composeMode === "final") background?.ended(project);
    if (composeMode === "sheet") numbering.idle(project);
    ctx.refresh(["previewTab"]);
    if (composeMode === "sheet") background?.check(project);
    // the view may have changed meanwhile, or the images may have shown another page width (docs/adr/0349)
    if (drawn) comparePages(ctx, project);
  });
  if (waits) ctx.refresh(["previewTab"]);
};

/** Whether the request drew its pages. */
const runPages = async (ctx: Ctx, project: string, b: PageBuild<PageRequest>, request: PageRequest): Promise<boolean> => {
  ctx.refresh(["previewTab"]);
  const { workspace, generation, redraw, onlyChanged, view, pdfTarget, composeMode, keepShown, sheet } = request;
  const key = pagesCacheKey(project, composeMode);
  const target: PreviewTarget = { workspace, project, paths: [], mode: "pages", vertical: false };
  const run = pageTools(b, generation);
  const { current } = run;
  let noticeGeneration: number | undefined;
  let drawn = false;
  // the tables of this build, until the pages shown take them
  let layout: PageLayout | undefined;
  const notify = (result: Pick<PagesNotice, "pages" | "error">) => {
    if (!current()) return;
    b.published = generation;
    noticeGeneration ??= nextGeneration();
    // the views take the wait's start over with the pages, and the windows get the pages before its end
    const asked = result.pages || result.error !== undefined ? running(pageWaits.get(key)) : null;
    if (asked) asked.done = true;
    publishPages(ctx, { target: { ...target }, generation: noticeGeneration, pdfTarget, composeMode, ...result });
    if (asked) tellWait(asked);
  };
  const stage = (now: WaitStage) => { if (current()) waitStage(pageWaits.get(key), now); };
  const inputs = pageSaves.inputsFor(project);
  // a sheet writes nothing in build/, so it does not wait for a build of the whole
  const placed = composeMode === "sheet" ? (_: string, build: () => Promise<void>) => build() : withBuildDir<void>;
  try {
    await placed(project, async () => {
      if (!current()) return;
      let snapshot: Map<string, InputContent> | undefined;
      const priorGood = lastGoodPages.get(key);
      const prior = priorGood?.pdfTarget === pdfTarget ? priorGood : undefined;
      let pdf = redraw ? prior?.pages.pdf : undefined;
      let inches = prior?.pages.inches ?? pageInches("");
      let height = prior?.pages.height ?? pageHeightInches("");
      let binding = prior?.pages.binding ?? null;
      let trimSize = prior?.pages.trim ?? { inches, height };
      let overflows = prior?.pages.overflows ?? [];
      let typeset = prior?.pages.typeset ?? generation;
      let ofSheet = prior?.pages.sheet;
      if (prior && (pdf || (onlyChanged && !inputs.changed()))) {
        target.paths = prior.target.paths;
        target.vertical = prior.target.vertical;
      }
      if (onlyChanged && !inputs.changed()) {
        if (prior) notify({ pages: prior.pages });
        return;
      }
      if (!pdf) {
        stage("compose");
        await projectInputs.start(project);
        if (!current()) return;
        const readSettings = () => Promise.all([api.readText(`${project}/manifest.toml`), api.readText(`${project}/style.toml`).catch(() => "")]);
        const [manifest, style] = await readSettings();
        const settings = await api.manifestSettings(manifest);
        projectPdfOutputs.set(project, settings.pdfOutputs ?? []);
        const metadata = pdfPreviewInput(project, settings.chapters, style);
        target.paths = sheet ? [sheet.path] : metadata.paths;
        target.vertical = metadata.vertical;
        inches = metadata.inches;
        height = metadata.height;
        binding = metadata.binding;
        trimSize = metadata.trim;
        typeset = generation;
        if (sheet) {
          if (!metadata.paths.includes(sheet.path)) {
            if (settings.chaptersProblem) throw new Error(settings.chaptersProblem);
            throw new Error("error[A03017]: この原稿は本の並びにないので、シートを組めません。ツリーでこの原稿を右クリックして「chapters に追加」を選ぶか、プレビューの「全体」に切り替えてください");
          }
          // the manifest may give a PDF of its own that is chosen, which is built whole
          if (kindOf(ctx, project) !== "sheet") throw REPLACED;
          const built = await composeSheet(ctx, project, sheet.path, prior?.pages.pdf, run.ask);
          numbering.answered(project, built.numbers);
          pdf = built.pdf;
          ofSheet = { ...sheet, numbers: built.numbers, pageNumbers: built.pageNumbers, position: built.position, evenStart: built.firstPage.physical % 2 === 0 };
          overflows = [];
        } else {
          if (!keepShown) notify({});
          snapshot = inputs.snapshot();
          // the diagnostics come with the PDF, so its overflowing frames are of this very typesetting (docs/adr/0239)
          const o = await sourceMapBuild(ctx.config.golemPath || "golem", pagesPreview(pdfTarget, composeMode), (output) => run.build(project, output));
          const built = readPagesBuild(o.code, o.stderr, o.stdout, project);
          if (built.error !== null) throw new Error(built.error);
          overflows = built.overflows;
          if (!current()) return;
          const [afterManifest, afterStyle] = await readSettings();
          if (afterManifest !== manifest || afterStyle !== style) throw new Error("error[A03088]: 組版中にマニフェストかスタイルが変わりました");
          pdf = (await outputPdfs(api, o.dir)).book;
          if (!pdf) throw new Error("error[A03249]: Golem が本の PDF を作りませんでした。「問題」の一覧を確かめてから、組みなおしてください");
        }
        // the layout map of the same build, when this Golem writes one (docs/adr/0238, docs/adr/0242)
        layout = await readLayout(pdf).catch((): PageLayout => ({ map: null, pagesJson: [] }));
      }
      if (!current()) return;
      stage("draw");
      const again = redraw ? prior : undefined;
      // the slot that the pages shown do not have
      const place: PagesPlace = { mode: composeMode, target: pdfTarget, slot: pagesSlots.next(project, composeMode, pdfTarget) };
      const { slot, pages: rendered } = await drawFor(ctx, project, view ?? tabView(project, binding), {
        inches, height, binding, trim: trimSize, overflows, typeset, pdf, sheet: ofSheet, trimmed: prior?.pages.trimmed, measured: again?.pages.measured ?? [],
      }, place, { keep: again && { images: again.pages, slot: place.slot === 0 ? 1 : 0 }, run });
      if (!current()) return;
      pagesSlots.keep(project, { ...place, slot });
      lastGoodPages.set(key, { pages: rendered, target: { ...target }, pdfTarget, composeMode });
      // the text in the middle of the pages in the pane is still looked for in their own table
      if (layout) setLayout(project, layout, composeMode, sheet?.renews && prior && tabNow()?.frames?.data.typeset === prior.pages.typeset ? prior.pages.typeset : undefined);
      layout = undefined;
      if (snapshot) inputs.publish(snapshot);
      notify({ pages: rendered });
      drawn = true;
    });
  } catch (e) {
    // a sheet that cannot be built after all leaves its place to the whole, and is asked for again when it can
    if (sheet && kindOf(ctx, project) !== "sheet") sheetAsked.delete(project);
    else if (e !== REPLACED) {
      if (sheet && current()) numbering.failed(project);
      notify({ error: reasonOf(e) });
    }
  } finally {
    // a build that failed or was replaced leaves no table open (docs/adr/0352 I5)
    closeLayout(layout);
  }
  return drawn;
};

// ---- the preview tab ----

let zoom = loadZoom();
type TabPreview = {
  stopCopy: () => void;
  revision: string;
  focusPath: string | null;
  updates: ReturnType<typeof previewPane>;
  controls: (() => void) | null;
  error: string;
  errorFrame: (() => void) | null;
  book: BookSettings;
  bookProject: string;
  /** the project whose pages the tab shows, or null, and the images in its frames (docs/adr/0349) */
  pagesOf: string | null;
  frames: { project: string; kind: PageKind; data: Pages & PageSize; drawn: Rasterized } | null;
  /** 「表示するもの」 (docs/adr/0355), and its options when the head was drawn */
  choice: ProjectChoice;
  projects: string;
  watch: ReturnType<typeof watchFit>;
  previousComposeMode: ComposeMode;
  /** the switch of the mode whose pages are not in place yet, and the text that was in the middle (docs/adr/0245) */
  pendingAnchor: ModeSwitch | null;
  // the first line of a sheet on the pages shown, and the clicks on them (docs/adr/0238)
  locate: ((path: string) => PageLocation | null) | null;
  stopClicks: () => void;
  // 「インキ量」 of the pages (docs/adr/0323): null while the button is off
  ink: InkReadout | null;
  /** 「折りの位置」 (docs/adr/0356) */
  folds: boolean;
  /** What failed is one sheet's pages (docs/adr/0361): the next failure takes the place of its notification. */
  ofSheet: boolean;
  /** The kind of pages and the project drawn last. */
  kind: string;
  failure: Handle | null;
  /** The mark over the pane, and the content on its way into it (docs/adr/0354). */
  wait: PreviewWait;
  load: Loading | null;
  /** The band under the pane, and the sheet's pages in it, whose numbers the band is about (docs/adr/0372). */
  band: HTMLElement;
  numbered: { project: string; sheet: SheetNumbers | undefined } | null;
  /** What the content on its way into the pane kept waiting. */
  settled: () => void;
};
const reviewFontsActions = (ctx: Ctx, error: string): Action[] | undefined => {
  if (!error.includes("「出力フォントを確認…」")) return undefined;
  const cmd = ctx.commands.find((c) => c.id === "project.reviewOutputFonts");
  if (!cmd || !cmd.when(ctx.store.get())) return undefined;
  return [{ label: "出力フォントを確認…", primary: true, run: () => void cmd.run(ctx) }];
};

const tabs = new WeakMap<HTMLElement, TabPreview>();
/** The tab in the pane, and the project whose pages it shows (docs/adr/0355). */
const tabNow = () => {
  const body = document.querySelector<HTMLElement>(".preview-tab .pbody");
  return body ? tabs.get(body) : undefined;
};
const previewedProject = (s: State) => projectShown(tabNow()?.choice ?? null, shownDoc(s));

/** The tabs that show another project than their sheet's: a sheet opened while one is hidden ends its choice too. */
const chosen = new Set<TabPreview>();
const setChoice = (tab: TabPreview, choice: ProjectChoice) => {
  tab.choice = choice;
  if (choice) chosen.add(tab);
  else chosen.delete(tab);
};
const settleChoices = (ctx: Ctx, s: State) => {
  for (const tab of [...chosen]) setChoice(tab, keptChoice(tab.choice, shownDoc(s), ctx.projects ?? []));
};

/** Under the pane, not over the pages, so that they do not move when it comes and goes. */
const numbersBand = (body: HTMLElement): HTMLElement => {
  const band = document.createElement("div");
  band.className = "numbers-note";
  band.setAttribute("role", "status");
  body.after(band);
  return band;
};
/** The band is of the pages in the pane, not of those asked for; the same words are not written again. */
const drawBand = ({ band, numbered }: TabPreview) => {
  const says = numbered ? numbersNote(numbered.sheet, numbering.refreshFailed(numbered.project)) : "";
  if (band.textContent !== says) band.textContent = says;
};

const tabPreview = (head: HTMLElement, body: HTMLElement, ctx: Ctx): TabPreview => {
  const existing = tabs.get(body);
  if (existing) return existing;
  const tab: TabPreview = {
    revision: "", focusPath: null, controls: null, error: "", errorFrame: null, book: newBookSettings(), bookProject: "", choice: null, projects: "",
    previousComposeMode: "final", pendingAnchor: null, ink: null, folds: true, ofSheet: false, kind: "", failure: null,
    stopCopy: bindPreviewCopy(head, body),
    locate: null, stopClicks: bindPageClicks(ctx, body),
    pagesOf: null, frames: null, band: numbersBand(body), wait: previewWait(body), load: null,
    numbered: null, settled: () => { if (tab.pagesOf) renewSheet(ctx, tab.pagesOf); },
    watch: watchFit(body, () => [zoom, tab.pagesOf].join("/"),
      () => fitTab(ctx, body, tab),
      () => { if (tab.pagesOf) comparePages(ctx, tab.pagesOf); }),
    updates: previewPane(body, (error, empty) => {
      tab.error = reasonOf(error);
      const say = (cause: string) => tab.ofSheet
        ? withCause("error[A03016]: シートのページを組めませんでした。シートの問題を直すと、組みなおします", cause)
        : withCause("error[A03015]: プレビューを更新できませんでした。シートの問題を直して保存すると、組みなおします", cause);
      const actions = reviewFontsActions(ctx, tab.error);
      if (empty) {
        tab.wait.has(null);
        tab.errorFrame?.();
        tab.errorFrame = mountIsolatedError(body, say(""), tab.error, actions);
      }
      if (tab.ofSheet) tab.failure = ctx.notify({ message: say(tab.error), level: "error", actions, key: "sheet-pages" });
      else ctx.notify({ message: say(tab.error), level: "error", actions });
      const status = head.querySelector<HTMLElement>("[data-preview-status]");
      if (status) {
        status.textContent = "更新できませんでした"; // ADR 0189: not an error text
        status.classList.add("ng");
      }
    }, (path) => tab.locate?.(path) ?? null),
  };
  tabs.set(body, tab);
  return tab;
};
/** The tab's mark follows this wait until the tab is drawn for another one. */
const followWait = (body: HTMLElement, follow: (() => void) | null) => {
  if (follow) followers.set(body, follow);
  else followers.delete(body);
};
const leavePages = (body: HTMLElement, tab: TabPreview) => {
  tab.pagesOf = null;
  tab.frames = null;
  keepLayout(null);
  body.classList.remove("pages-pane");
};

/** The chapters of the shown tab: the text of all of them is shown together. */
const chaptersShown = (s: State) => shown(s).open.filter((d) => d.kind === "gm");

/** Whether the shown sheets are written vertically (docs/adr/0019), by the shown tab (docs/adr/0087). */
const verticalShown = (s: State) => verticalOn({ vertical: s.vertical, open: shown(s).open });

/** The head's left part: the shown sheet's name ("ほか N 章" for chapters together) and, for a .gm, the switch of the text and the pages. */
const headModeSeg = (s: State, doc: Doc | null) => {
  if (!doc) return "";
  const modes = previewsFor(doc.kind);
  const outActive = doc.project ? getPublicationSession(doc.project).active : false;
  return modes.length > 1
    ? `<span class="seg">${modes.map((m) => `<span data-preview-mode="${m}" class="${!outActive && s.previewMode === m ? "on" : ""}">${previewLabel(doc.kind, m)}</span>`).join("")}${doc.project ? `<span data-preview-output class="${outActive ? "on" : ""}">出力形式</span>` : ""}</span>`
    : doc.project
      ? `<span class="seg"><span data-preview-output class="${outActive ? "on" : ""}">出力形式</span></span>`
      : "";
};

const headLeft = (s: State, ctx: Ctx, doc: Doc | null) => {
  if (!doc) return "";
  const { open } = shown(s);
  const others = open.length > 1 ? ` <small>ほか ${open.length - 1} 章</small>` : "";
  const name = `<span class="pname">${esc(ctx.titles.get(doc.path) ?? stem(doc.path))}</span>${others}`;
  return name + headModeSeg(s, doc);
};

/** The head's clicks shared by every content: the switch of the text and the pages. */
const modeClick = (ctx: Ctx, e: MouseEvent) => {
  const t = e.target as HTMLElement;
  if (t.closest("[data-preview-output]")) {
    const project = shownDoc(ctx.store.get())?.project;
    if (project) {
      getPublicationSession(project).active = true;
      ctx.refresh(["previewTab"]);
      return true;
    }
  }
  const m = t.closest<HTMLElement>("[data-preview-mode]")?.dataset.previewMode;
  if (m) {
    const project = shownDoc(ctx.store.get())?.project;
    if (project) getPublicationSession(project).active = false;
    ctx.store.dispatch({ type: "previewMode", mode: m as PreviewMode });
  }
  return !!m;
};

const plainTarget = (s: State, docs: Doc[], doc: Doc | null): PreviewTarget => ({
  workspace: doc?.workspace || s.workspace || "", project: doc?.project ?? "",
  paths: docs.map((d) => d.path), mode: "plain", vertical: verticalShown(s), focusPath: doc?.path ?? null,
});

const drawTab = (head: HTMLElement, body: HTMLElement, ctx: Ctx) => {
  drawContent(head, body, ctx);
  const tab = tabs.get(body);
  if (!tab) return;
  drawBand(tab);
  tab.settled();
};
const drawContent = (head: HTMLElement, body: HTMLElement, ctx: Ctx) => {
  const s = ctx.store.get();
  const doc = followedDoc(ctx, s);
  if (doc?.project && getPublicationSession(doc.project).active) {
    const tab = tabPreview(head, body, ctx);
    tab.locate = null;
    leavePages(body, tab);
    setShownPages(null);
    tab.controls?.();
    tab.controls = null;
    tab.ink?.detach();
    tab.errorFrame?.();
    tab.errorFrame = null;
    tab.revision = "";
    tab.error = "";
    tab.updates.reset();
    tab.numbered = null;
    // 出力形式 shows its own waits with the same mark
    tab.load = null;
    followWait(body, null);
    head.classList.remove("phead-stacked");
    const project = doc.project;
    const dirty = allDocs(s).some((d) => d.project === project && d.text !== d.saved);
    void drawPublicationOutput(
      head,
      body,
      ctx,
      project,
      dirty,
      async () => { await ctx.save(); },
      () => ctx.refresh(["previewTab"]),
    );
    return;
  }
  beginPreviewDraw(body, null);
  const tab = tabPreview(head, body, ctx);
  const what = wholeInstead(s, doc, tab) ? "pages" : previewShows(doc, s.previewMode);
  tab.ofSheet = false;
  if (what !== "pages") {
    tab.locate = null;
    leavePages(body, tab);
    setShownPages(null);
    tab.controls?.();
    tab.controls = null;
    tab.ink?.detach();
  }
  if (what === "none" || what === "empty" || (what === "pages" && !doc?.project)) {
    tab.errorFrame?.();
    tab.errorFrame = null;
    head.classList.remove("phead-stacked");
    head.innerHTML = headLeft(s, ctx, doc);
    head.onclick = (e) => void modeClick(ctx, e);
    tab.revision = "";
    tab.error = "";
    tab.updates.reset();
    tab.numbered = null;
    tab.load = null;
    followWait(body, null);
    tab.wait.show(null);
    tab.wait.has(null);
    body.classList.remove("from-right");
    return renderHint(body, what === "pages" ? "Golem のプロジェクトの章で使えます" : previewMessage(what));
  }
  const d = doc!;
  if (what === "pages") return drawPages(head, body, ctx, d, s, tab);
  const project = d.project ?? "";
  const hb = htmlBuilds.get(project);
  const status = tab.error && !(d.kind === "gm" && hb?.busy) ? "更新できませんでした" : ""; // ADR 0189: not an error text
  const left = previewsFor(d.kind).length > 1 ? headModeSeg(s, d) : headLeft(s, ctx, d);
  head.classList.add("phead-stacked");
  head.innerHTML = `<div class="phead-row phead-primary">${left}<small class="${tab.error ? "ng" : ""}" data-preview-status>${status}</small><span class="sp"></span>${
    what === "plain" ? previewCopyButton : ""
  }${
    d.kind === "gm" ? `<span class="iconbtn" data-win="plain" title="別のウィンドウに出す">${icon("external-link", 14)}</span>` : ""
  }</div>`;
  head.onclick = (e) => {
    if (modeClick(ctx, e)) return;
    if ((e.target as HTMLElement).closest("[data-win]")) void openWindow(ctx, "plain", project);
  };
  const docs = d.kind === "gm" ? chaptersShown(s) : [d];
  const target = plainTarget(s, docs, d);
  const contentOf = (typeset: string): Content => ({ of: subject([target.workspace, project, "plain"], target.paths), typeset });
  followWait(body, () => {
    const build = d.kind === "gm" ? running(htmlWaits.get(project)) : null;
    tab.wait.show(waitedFor(contentOf("").of, { build, load: tab.load }));
  });
  if (d.kind === "gm") {
    const sections = sectionsOf(docs);
    if (project && docs.some((x) => !html.has(x.path)) && !hb?.busy && !hb?.error) {
      void buildHtml(ctx, project, docs.map((x) => x.path));
      return;
    }
    updateTab(body, tab, target, JSON.stringify([sections, hb?.busy, hb?.error]), contentOf(JSON.stringify(sections)), hb?.busy ? undefined : async () => {
      if (hb?.error) throw new Error(hb.error);
      return preparePlain(body, sections, target.vertical);
    }, head, htmlWaits.get(project));
    return;
  }
  if (d.kind === "md") {
    const content = JSON.stringify([d.text, markdownHook.version]);
    updateTab(body, tab, target, content, contentOf(content), () => prepareMarkdown(body, d.text, target.vertical, d.path), head);
    return;
  }
  target.mode = "figure";
  // a Mermaid figure takes the theme's colours, so a change of theme draws it again in place (docs/adr/0099)
  const content = d.kind === "svg" ? d.text : drawingRevision(d.text, document.body.classList.contains("theme-dark"));
  // a figure is drawn by Aleph itself, and has no wait
  followWait(body, () => tab.wait.show(null));
  updateTab(body, tab, target, content, { of: subject([target.workspace, project, "figure"], target.paths), typeset: content }, async () => {
    const staging = document.createElement("div");
    if (d.kind === "svg") renderSvg(staging, d.text);
    else await renderMermaid(staging, d.text);
    const urls = [...staging.querySelectorAll("img")].map((img) => img.src);
    return {
      mount: () => { body.classList.remove("from-right"); body.replaceChildren(...staging.childNodes); },
      dispose: () => urls.forEach((url) => URL.revokeObjectURL(url)),
    };
  }, head);
};

type PreviewLoad = Parameters<ReturnType<typeof previewPane>["request"]>[2];
/** `shows`: what the pane has once `load` is in place; `asked`: the build or drawing that made it. */
const updateTab = (body: HTMLElement, tab: TabPreview, target: PreviewTarget, content: string, shows: Content, load: PreviewLoad | undefined, head: HTMLElement, asked?: Asked) => {
  loadTab(body, tab, target, content, shows, load, head, asked);
  followers.get(body)?.();
};
const loadTab = (body: HTMLElement, tab: TabPreview, target: PreviewTarget, content: string, shows: Content, load: PreviewLoad | undefined, head: HTMLElement, asked?: Asked) => {
  const revision = JSON.stringify([previewKey(target), content]);
  const focusPath = followedPath(target);
  const sameContent = revision === tab.revision;
  if (sameContent && focusPath === tab.focusPath) return;
  tab.focusPath = focusPath;
  const generation = nextGeneration();
  if (sameContent && load && tab.updates.followDisplayed(target, generation)) return;
  tab.errorFrame?.();
  tab.errorFrame = null;
  tab.revision = revision;
  tab.error = "";
  const status = head.querySelector<HTMLElement>("[data-preview-status]")!;
  status.classList.remove("ng");
  status.textContent = "";
  if (!load) {
    tab.load = null;
    return void tab.updates.select(target, generation);
  }
  const mine: Loading = { content: shows, since: loadingSince(tab.load, shows, asked?.done ? asked.since : undefined, waitClock.now()) };
  tab.load = mine;
  const ended = () => {
    if (tab.load !== mine) return;
    tab.load = null;
    followers.get(body)?.();
  };
  void tab.updates.request(target, generation, async () => {
    const next = await load();
    return {
      ...next,
      mount: () => {
        tab.numbered = null;
        const ready = next.mount();
        drawBand(tab);
        tab.wait.has(shows);
        ended();
        return ready;
      },
    };
  }).then(() => {
    ended();
    if (!tab.load) tab.settled();
  });
};

const sectionsOf = (docs: Doc[]) => docs.map((x) => ({ path: x.path, title: stem(x.path), html: html.get(x.path) ?? plainHtml(x.saved) }));

/** `path`: the sheet shown at the switch; `top` and `left`: the scroll position that `source` was taken at. */
type ModeSwitch = { mode: PageKind; path: string; file: string | null; source: Promise<Middle | null>; top: number; left: number };
/**
 * A source on the pages, and how far down the pane its first line is, in CSS pixels: `top` as it is, `down` in the pane.
 * `near`: it is in the middle, not only the closest to it.
 */
type Middle = { source: Source; down: number; top: number; near: boolean };

/** The source in the middle of the pane: the place is taken now, and its runs are asked. */
const captureCenterAnchor = async (body: HTMLElement, map: LayoutIndex | null | undefined, dpi: number, trimmed: boolean): Promise<Middle | null> => {
  if (!map) return null;
  const view = body.getBoundingClientRect();
  const cx = view.left + view.width / 2;
  const cy = view.top + view.height / 2;
  let best: { page: number; img: DOMRect; dist: number } | null = null;
  for (const figure of body.querySelectorAll<HTMLElement>("figure.page")) {
    const img = figure.querySelector("img")?.getBoundingClientRect();
    if (!img || img.width <= 0) continue;
    const dx = cx < img.left ? img.left - cx : cx > img.right ? cx - img.right : 0;
    const dy = cy < img.top ? img.top - cy : cy > img.bottom ? cy - img.bottom : 0;
    const dist = dx * dx + dy * dy;
    if (!best || dist < best.dist) best = { page: Number(figure.dataset.page) + 1, img, dist };
  }
  if (!best || best.page < 1 || best.page > map.pages.length) return null;
  const pageEntry = map.pages[best.page - 1];
  const geom = geometryFor({ pdfSha256: map.pdfSha256, page: best.page, box: trimmed ? pageEntry.trimBox : pageEntry.mediaBox, dpi });
  const { page, img } = best;
  const runs = await api.layoutMapPage(map.id, page).catch(() => null);
  const middle = { x: cx - img.left, y: cy - img.top };
  const run = runs && centerRun(runs, page, geom, img.width, middle);
  if (!run) return null;
  const at = pagePlace(run, geom, { width: img.width });
  // the closest text can be out of view beside a blank: it is brought to the edge
  const top = img.top - view.top + at.top;
  const down = Math.max(0, Math.min(top, view.height - (at.bottom - at.top)));
  return { source: run.sources[0], down, top, near: inTheMiddle(at, middle, pageEntry.writingMode === "vertical") };
};

/** Where the pages of the mode switched to are shown from: the anchor's run in their table, or the file's or the book's start. */
const landingOf = async (map: LayoutIndex | null | undefined, anchor: ModeSwitch): Promise<{ map: LayoutIndex; run: Run; down?: number } | null> => {
  if (!map) return null;
  const middle = await anchor.source;
  const source = middle?.source ?? null;
  const touching = source && await api.layoutMapTouching(map.id, source.file, source.start.byte, source.end.byte).catch(() => null);
  const run = resolveTargetPlace(map, touching ?? [], source, anchor.file);
  // the same text stays where it was in the pane, so that switching back and forth does not move the pages (docs/adr/0361)
  return run && { map, run, ...(middle && touching?.includes(run) ? { down: middle.down } : {}) };
};

/**
 * Where the text in the middle of the pane is on the pages that only have new numbers (docs/adr/0372 I7), when the pane does not scroll
 * any more; null when there is none, or it is on neither.
 */
const renewedPlace = async (body: HTMLElement, old: LayoutIndex, { dpi, trimmed }: { dpi: number; trimmed: boolean }, map: LayoutIndex): Promise<{ run: Run; top: number } | null> => {
  for (;;) {
    const { scrollTop, scrollLeft } = body;
    const middle = await captureCenterAnchor(body, old, dpi, trimmed);
    const { file, start, end } = middle?.source ?? {};
    const touching = middle?.near && file && await api.layoutMapTouching(map.id, file, start!.byte, end!.byte).catch(() => null);
    if (body.scrollTop !== scrollTop || body.scrollLeft !== scrollLeft) continue;
    const run = touching && resolveTargetPlace(map, touching, middle!.source, null);
    return run && touching.includes(run) ? { run, top: middle!.top } : null;
  }
};

/** The switch to `mode` from the pages in the pane, whichever mode these are of; null when it shows none of the tab's project. */
const switchFrom = (body: HTMLElement, tab: TabPreview, doc: Doc | null, mode: PageKind): ModeSwitch | null => {
  const root = body.querySelector<HTMLElement>(":scope > .pages");
  const project = projectShown(tab.choice, doc);
  if (!doc?.project || !project || !root || tab.frames?.project !== project) return null;
  return {
    mode, path: doc.path, file: project === doc.project ? mapFileOf(project, doc.path) : null, top: body.scrollTop, left: body.scrollLeft,
    source: captureCenterAnchor(body, layoutOf(project, tab.frames.kind)?.map, tab.frames.drawn.dpi, root.dataset.trimmed === "true"),
  };
};

/** After a switch of the mode by any button: notes the text in the middle, and draws the tab for the mode (docs/adr/0245). */
const composeModeSwitched = (ctx: Ctx, s: State, prev: State) => {
  const body = document.querySelector<HTMLElement>(".preview-tab .pbody");
  const tab = body ? tabs.get(body) : undefined;
  if (body && tab) {
    tab.previousComposeMode = prev.composeMode;
    const doc = followedDoc(ctx, s);
    const project = projectShown(tab.choice, doc);
    tab.pendingAnchor = project ? switchFrom(body, tab, doc, kindOf(ctx, project)) : null;
  }
  ctx.refresh(["previewTab"]);
};

/** Whether files were saved after the whole was built, which 「シート」 leaves unbuilt. */
const owesWhole = (ctx: Ctx, project: string) =>
  ctx.config.rebuildOnSave && lastGoodPages.has(pagesCacheKey(project, "final")) && pageSaves.inputsFor(project).changed();
const buildSaved = (ctx: Ctx, project: string, doc: Doc) =>
  buildPages(ctx, project, false, true, doc.workspace ?? "", undefined, "final", undefined, { keepShown: true });

/** 「全体」 or 「シート」 chosen for the project shown: the text in the middle stays there (docs/adr/0361). */
const chooseScope = (ctx: Ctx, body: HTMLElement, tab: TabPreview, doc: Doc, project: string, scope: PageScope) => {
  keepScope(project, scope);
  const kind = kindOf(ctx, project);
  tab.pendingAnchor = switchFrom(body, tab, doc, kind);
  // the whole waits for a pause of 60 s from here on, unless a window shows it
  if (kind === "sheet") {
    waiter.cancel(project);
    if (owesWhole(ctx, project)) withPagesWindow(ctx, project, () => waiter.request(project, () => buildSaved(ctx, project, doc)));
    if (pages.get(pagesCacheKey(project, "sheet"))?.error) sheetAsked.delete(project);
  }
  ctx.refresh(["previewTab"]);
};

let galleyPdfs = 0;
const openGalleyPdfDialog = (ctx: Ctx, project: string) => {
  const overlay = document.createElement("div");
  overlay.className = "dim";
  overlay.innerHTML = `<div class="dialog small" role="dialog" aria-modal="true" aria-label="ゲラ PDF">
    <div class="mtitle">ゲラ PDF を書き出す</div>
    <label class="galley-redlines-opt"><input type="checkbox" data-galley-show-redlines> 欄外赤字を含める</label>
    <div class="mbuttons"><button type="button" class="btn" data-act="cancel">キャンセル</button><button type="button" class="btn pri" data-act="export">書き出す</button></div>
  </div>`;
  const close = () => overlay.remove();
  overlay.onclick = async (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (e.target === overlay || act === "cancel") return close();
    if (act !== "export") return;
    const showRedlines = overlay.querySelector<HTMLInputElement>("[data-galley-show-redlines]")?.checked ?? false;
    close();
    const { args } = galleyPdfRequest({ showRedlines });
    // the result takes the place of the wait of this export (docs/adr/0354)
    const key = `galley-pdf:${++galleyPdfs}`;
    const place = waitNotice(key);
    const wait = place.begin("queue", "none");
    const failed = (detail: string) =>
      ctx.notify({ message: withCause("error[A03024]: ゲラ PDF を書き出せませんでした。シートの問題を直してから、もう一度書き出してください", detail), level: "error", actions: reviewFontsActions(ctx, detail), key });
    try {
      const result = await withBuildDir(project, () => {
        wait.stage("galleyPdf");
        return golem(ctx, project, args);
      });
      exportStates.exported(project);
      if (result.code !== 0) failed(out(result));
      else ctx.notify({ message: "ゲラ PDF を書き出しました", key });
    } catch (error) {
      failed(reasonOf(error));
    } finally {
      place.close();
    }
  };
  document.body.append(overlay);
};

const drawPages = (head: HTMLElement, body: HTMLElement, ctx: Ctx, doc: Doc, s: State, tab: TabPreview) => {
  setChoice(tab, keptChoice(tab.choice, doc, ctx.projects ?? []));
  const project = tab.choice?.shownProject ?? doc.project!;
  // the sheet that the pages follow: none while they are another project's (docs/adr/0355)
  const sheet = tab.choice || doc.kind !== "gm" ? null : doc.path;
  if (!sheet) {
    tab.locate = null;
    setShownPages(null);
    dropPageJump();
  }
  const workspace = doc.workspace || s.workspace || "";
  const scope = scopeSwitch(scopeInput(ctx, project));
  const composeMode = kindOf(ctx, project);
  const alone = composeMode === "sheet";
  tab.ofSheet = alone;
  if (alone) {
    lastSheets.set(project, doc);
    const shownPath = lastSheetPages(project)?.target.paths[0];
    // with 「保存したらページを組みなおす」 off, only a sheet that has no pages yet is asked for by itself
    const wanted = ctx.config.rebuildOnSave ? !sheetWaiter.waiting(project) && sheetStale(project, doc.path)
      : shownPath !== doc.path && sheetAsked.get(project)?.path !== doc.path;
    if (wanted) buildSheet(ctx, project, doc);
    background?.check(project);
    if (tab.book.mode === "book3d") tab.book.mode = "single";
    tab.ink?.close();
    tab.ink = null;
  } else if (composeMode === "final" && tab.kind === `sheet/${project}`) {
    // by a click, or since the sheet cannot be built now; a build that already runs is used
    background?.release(project);
    sheetWaiter.cancel(project);
    if (owesWhole(ctx, project) && !pageBuilds.get(pagesCacheKey(project, "final"))?.running) buildSaved(ctx, project, doc);
  }
  tab.kind = `${composeMode}/${project}`;
  const cacheKey = pagesCacheKey(project, composeMode);
  const cached = pages.get(cacheKey);
  const notice = cached?.target.workspace === workspace && (!alone || cached.target.paths[0] === doc.path) ? cached : undefined;
  const data = notice?.pages;
  if (tab.bookProject !== project) {
    tab.bookProject = project;
    tab.book = newBookSettings();
    tab.ink?.close();
    tab.ink = null;
  }
  const binding = data?.binding ?? null;
  const view = bookView(tab.book, binding);
  const busy = pageBuilds.get(cacheKey)?.running ?? false;
  const outputs = projectPdfOutputs.get(project) ?? [];
  const pdfTarget = activePdfTarget(project, composeMode);
  const outputSelect = composeMode !== "galley" && outputs.length > 0
    ? selectMenuHtml({
        className: "small",
        attrs: 'data-preview-pdf-output title="表示する PDF 出力"',
        options: [
          { value: "pdf", label: "標準 PDF", selected: pdfTarget === "pdf" },
          ...outputs.map((n) => ({ value: `pdf:${n}`, label: `pdf:${n}`, selected: pdfTarget === `pdf:${n}` })),
        ],
        value: pdfTarget,
      })
    : "";
  const projects = projectOptions(doc.project!, ctx.projects ?? []);
  tab.projects = JSON.stringify(projects);
  const projectSelect = projects.length
    ? selectMenuHtml({ className: "small", attrs: 'data-preview-project title="表示するもの" aria-label="表示するもの"', options: projects, value: project })
    : "";
  const hasError = Boolean(tab.error || notice?.error);
  const revertBtn = hasError && composeMode === "galley"
    ? `<button type="button" class="btn small" data-act="revert-compose-mode">${tab.previousComposeMode === "final" ? "本組に戻る" : "直前のモードに戻る"}</button>`
    : "";
  const inkTitle = alone ? NEEDS_WHOLE : view.book3d ? "製本 3D では使えません。単ページか見開きに切り替えてください" : "ポインタの下の版ごとのインキ量を出す（docs/adr/0323）";
  // the folds of the pages last composed (docs/adr/0356)
  const foldMap = () => {
    const map = composeMode !== "galley" && !view.book3d ? layoutOf(project, composeMode)?.map : null;
    return map?.pages.some(hasFolds) ? map : null;
  };
  const foldSwitch = foldMap()
    ? `<button type="button" class="btn small" data-act="folds" aria-pressed="${tab.folds}" title="折りと仕上がりの線、面の幅と高さをページに重ねる">折りの位置</button>`
    : "";
  const modeActions = composeMode !== "galley"
    ? foldSwitch
      + `<button type="button" class="btn small" data-act="ink" aria-pressed="${!!tab.ink}" title="${inkTitle}"${alone || view.book3d ? " disabled" : ""}>インキ量</button>`
      + `<button type="button" class="btn small" data-act="proof" title="${alone ? `${NEEDS_WHOLE}" disabled` : '版と印刷条件を選んで確かめる（docs/adr/0243）"'}>分版</button>`
    : `<button type="button" class="btn small" data-act="galley-pdf" title="ゲラ PDF を書き出す">ゲラ PDF</button>`;
  const note = busy ? "" : !alone && waiter.waiting(project) ? "入力が止まったら組みなおします" : tab.error ? "更新できませんでした" : ""; // ADR 0189: not an error text
  head.classList.add("phead-stacked");
  head.innerHTML = `<div class="phead-row phead-primary">${headModeSeg(s, doc)}${composeModeSwitchHtml(s.composeMode, alone ? NEEDS_WHOLE : null)}${pageScopeSwitchHtml(scope)}<small class="${tab.error ? "ng" : ""}" data-preview-status>${note}</small><small role="status" data-sheet-status>${sheetNote(tab.frames?.data.sheet)}</small>${revertBtn}<span class="sp"></span><span class="iconbtn" data-act="build" title="組みなおす">${icon(
    "refresh-cw",
    14,
  )}</span><span class="iconbtn" data-win="pages" title="別のウィンドウに出す">${icon("external-link", 14)}</span></div><div class="phead-row phead-secondary">${projectSelect}${bookControls(
    tab.book, binding, view.trim && data?.trimmed && !data.trimmed.ok ? TRIM_FAILED + (view.status ? "。 " + view.status : "") : "",
    { allow3d: true, refused3d: alone ? NEEDS_WHOLE : null },
  )}<span class="sp"></span>${outputSelect}${view.book3d ? "" : zoomControls(zoom)}${modeActions}</div>`;
  mountSelectMenus(head);
  const refreshBook = () => {
    ctx.refresh(["previewTab"]);
    comparePages(ctx, project);
  };
  head.onclick = (e) => {
    if (modeClick(ctx, e)) return;
    const t = e.target as HTMLElement;
    const nextCompose = t.closest<HTMLElement>("[data-compose-mode]")?.dataset.composeMode as ComposeMode | undefined;
    if (nextCompose && nextCompose !== s.composeMode) {
      ctx.store.dispatch({ type: "composeMode", mode: nextCompose });
      return;
    }
    const nextScope = t.closest<HTMLElement>("[data-page-scope]")?.dataset.pageScope as PageScope | undefined;
    if (nextScope) {
      if (nextScope !== scope.shown && !(nextScope === "sheet" && scope.refused)) chooseScope(ctx, body, tab, doc, project, nextScope);
      return;
    }
    if (t.closest("[data-act=revert-compose-mode]")) {
      ctx.store.dispatch({ type: "composeMode", mode: tab.previousComposeMode });
      return;
    }
    if (bookClick(t, tab.book)) return refreshBook();
    const z = zoomByClick(t, zoom);
    if (z !== null) return setZoom(ctx, project, z);
    if (alone && t.closest("[data-act=build]")) return buildSheet(ctx, project, doc);
    if (t.closest("[data-act=build]")) return buildPages(ctx, project, false, false, workspace, undefined, composeMode, pdfTarget);
    if (t.closest("[data-act=galley-pdf]")) return openGalleyPdfDialog(ctx, project);
    // the ink readout is turned on and off in memory only (docs/adr/0323)
    if (composeMode === "final" && !view.book3d && t.closest("[data-act=ink]")) {
      if (tab.ink) tab.ink.close();
      tab.ink = tab.ink ? null : createInkReadout();
      return refreshBook();
    }
    if (t.closest("[data-act=folds]")) {
      tab.folds = !tab.folds;
      return ctx.refresh(["previewTab"]);
    }
    // the proof separates the built PDF itself, at the pages' dpi (docs/adr/0243)
    if (composeMode === "final" && t.closest("[data-act=proof]") && data?.ok && body.parentElement) {
      return showProof(body.closest<HTMLElement>(".preview-tab") ?? body.parentElement, {
        pdf: data.pdf, dpi: detailOf(ctx, data), images: data.pngs, sizes: data.sizes,
        paper: { width: data.inches, height: data.height }, place: placeInPages(body) ?? { page: 0, down: 0 }, zoom,
      }, (place) => { tab.updates.moved(); scrollToPlace(body, place); });
    }
    if (t.closest("[data-win]")) void openWindow(ctx, "pages", project);
  };
  const detach = onWheelZoom(body, () => zoom, (z) => setZoom(ctx, project, z));
  tab.controls?.();
  tab.controls = () => { detach(); head.onchange = null; };
  head.onchange = (e) => {
    const el = e.target as HTMLElement;
    if (el instanceof HTMLButtonElement && el.dataset.previewProject !== undefined) {
      setChoice(tab, chooseProject(doc.project!, (el as SelectTriggerElement).value));
      return ctx.refresh(["previewTab"]);
    }
    if (el instanceof HTMLButtonElement && el.dataset.previewPdfOutput !== undefined) {
      const next = (el as SelectTriggerElement).value as PdfPreviewTarget;
      selectedPdfOutput.set(project, next);
      const kind = kindOf(ctx, project);
      if (kind === "sheet") ctx.refresh(["previewTab"]);
      else buildPages(ctx, project, false, false, workspace, undefined, kind, next);
      return;
    }
    if (bookChange(el, tab.book)) refreshBook();
  };
  tab.pagesOf = project;
  body.classList.toggle("pages-pane", !view.book3d);
  const target: PreviewTarget = { ...(notice?.target ?? { workspace, project, paths: alone ? [doc.path] : [], mode: "pages", vertical: false }), focusPath: sheet };
  const building = pageBuilds.get(cacheKey);
  const shows: Content = { of: subject([workspace, project, "pages", composeMode, pdfTarget], target.paths), typeset: String(data?.typeset ?? "") };
  followWait(body, () => {
    const asked = running(pageWaits.get(cacheKey));
    tab.wait.show(waitedFor(shows.of, asked?.redraw ? { load: tab.load, redraw: { ...asked, typeset: shows.typeset } } : { build: asked, load: tab.load }));
  });
  // after a switch, the pages that this kind has are shown before the new ones come
  const first = !!notice?.pages && tab.frames?.project === project && tab.frames.kind !== composeMode;
  if (!notice || (notice.pdfTarget ?? "pdf") !== pdfTarget || (building?.published !== building?.generation && busy && !first)) {
    updateTab(body, tab, target, `pending:${composeMode}`, shows, undefined, head);
    if (!busy && !alone) buildPages(ctx, project, false, false, workspace, undefined, composeMode, pdfTarget);
    return;
  }
  if (view.trim && data && !data.trimmed && !busy) {
    buildPages(ctx, project, true, false, workspace, undefined, composeMode, pdfTarget);
    return;
  }
  const isTrimmed = view.trim && !!data?.trimmed?.ok;
  const size = isTrimmed ? data!.trim : data;
  if (notice.error || view.book3d) dropPageJump();
  tab.locate = sheet && !view.book3d && data ? pageLocator(project, data.dpi, isTrimmed, composeMode) : null;
  setShownPages(!view.book3d && data && !notice.error ? {
    project, generation: notice.generation, dpi: data.dpi, trimmed: isTrimmed, pane: body, composeMode,
    read: () => ({ x: body.scrollLeft, y: body.scrollTop }),
    scrollTo: (at) => { tab.updates.moved(); scrollPane(body, at); },
  } : null);
  if (data && !view.book3d) layoutBookPages(body, { settings: tab.book, binding, evenStart: data.sheet?.evenStart }, data.trim.inches);
  tab.watch.changed();
  // the ink readout listens only on the final pages, not in the 3D book (docs/adr/0323)
  if (tab.ink && composeMode === "final" && !view.book3d && data?.ok && !notice.error) {
    tab.ink.attach(body, {
      pdf: data.pdf, dpi: data.dpi, trimmed: isTrimmed, revision: `${data.pdf}\0${notice.generation}`,
      layout: () => layoutOf(project, composeMode)?.map ?? null,
    });
  } else tab.ink?.detach();
  // the focused chain's frames, from this typesetting's own G07139 (docs/adr/0239 I5)
  const stamp = `${composeMode}/${notice.generation}/${isTrimmed}`;
  const marks = () => !view.book3d && data
    ? frameMarks(data.overflows ?? [], frameFocus(project), { media: { inches: data.inches, height: data.height }, trim: data.trim, trimmed: isTrimmed })
    : [];
  const folds = (): FoldsShown | null => {
    const map = tab.folds && data ? foldMap() : null;
    return map && { map, dpi: data!.dpi, trimmed: isTrimmed };
  };
  updateTab(body, tab, target, JSON.stringify([composeMode, notice.generation, notice.error, !!data, isTrimmed, view.book3d]), shows, notice.error || data ? async () => {
    if (notice.error) throw new Error(notice.error);
    if (view.book3d) {
      return prepareBook3d(body, {
        project,
        pdfPath: data!.pdf,
        dpi: detailOf(ctx, data!),
        binding: view.binding ?? "left",
        gutterWidth: tab.book.gutterWidth,
      });
    }
    const drawn: Rasterized = isTrimmed ? data!.trimmed! : data!;
    const fit = () => pageFit(dpiInput(ctx, tabView(project, binding), data!), drawn.dpi, drawn.sizes);
    // a sheet chosen after the switch is followed instead (docs/adr/0238)
    const anchor = tab.pendingAnchor?.mode === composeMode && tab.pendingAnchor.path === doc.path ? tab.pendingAnchor : null;
    const landingFrom = (from: ModeSwitch) => landingOf(layoutOf(project, composeMode)?.map, from);
    const landing = anchor && landingFrom(anchor);
    const prepared = await preparePages(body, { paths: drawn.pngs, sizes: drawn.sizes, dpi: drawn.dpi }, fit, size!, {
      settings: tab.book, binding, trimmed: isTrimmed, evenStart: data!.sheet?.evenStart,
    });
    let landed = await landing;
    // the reader scrolled the old pages meanwhile: the text now in the middle is the one to keep
    for (let from = anchor; from && (from.top !== body.scrollTop || from.left !== body.scrollLeft);) {
      from = switchFrom(body, tab, doc, composeMode);
      if (from) landed = await landingFrom(from);
    }
    // the same sheet with its numbers known: nothing was pressed, so the text in the middle stays (docs/adr/0372)
    const before = tab.frames;
    const table = layoutOf(project, composeMode)?.map;
    const old = !anchor && data!.sheet?.renews && before?.data.sheet?.path === data!.sheet.path ? keptMap(before.data.typeset) : null;
    const unwritten = () => before?.data.sheet?.revision === (revisions.get(project) ?? 0);
    const renewed = old && table && unwritten()
      ? await renewedPlace(body, old, { dpi: before!.drawn.dpi, trimmed: body.querySelector<HTMLElement>(":scope > .pages")?.dataset.trimmed === "true" }, table) : null;
    return {
      ...prepared,
      mount: () => {
        const mounted = prepared.mount();
        tab.frames = { project, kind: composeMode, data: data!, drawn };
        tab.numbered = { project, sheet: data!.sheet };
        keepLayout(null);
        const said = head.querySelector<HTMLElement>("[data-sheet-status]");
        if (said) said.textContent = sheetNote(data!.sheet);
        tab.failure?.dismiss();
        tab.failure = null;
        const root = body.querySelector<HTMLElement>(".pview.pages");
        if (root) root.dataset.generation = stamp;
        applyFrameMarks(body, stamp, marks());
        foldPages(body, folds());
        tab.pendingAnchor = null;
        if (sheet) pagesPlaced(ctx);
        return mounted;
      },
      place: () => {
        if (renewed && table && unwritten()) {
          const { run, top } = renewed;
          const { trimBox, mediaBox } = table.pages[run.page - 1];
          const geom = geometryFor({ pdfSha256: table.pdfSha256, page: run.page, box: isTrimmed ? trimBox : mediaBox, dpi: data!.dpi });
          return pageKept(body, { page: run.page, place: (width) => pagePlace(run, geom, { width }) }, top);
        }
        if (!anchor) return null;
        // nothing to tell the text by: the start of the book
        if (!landed) return { x: 0, y: 0 };
        const { map, run, down } = landed;
        const pageBox = isTrimmed ? map.pages[run.page - 1].trimBox : map.pages[run.page - 1].mediaBox;
        const geom = geometryFor({ pdfSha256: map.pdfSha256, page: run.page, box: pageBox, dpi: data!.dpi });
        const to = pagePosition(body, { page: run.page, place: (width) => pagePlace(run, geom, { width }) }, { x: body.scrollLeft, y: body.scrollTop }, down);
        // the web view cuts a scroll to a whole pixel: rounded, the switches there and back undo each other
        return to && { ...to, y: Math.round(to.y) };
      },
    };
  } : undefined, head, pageWaits.get(cacheKey));
  if (!view.book3d) applyFrameMarks(body, stamp, marks());
  // the pages of an earlier drawing keep their own lines until the next are in place
  if (!tab.folds || body.querySelector<HTMLElement>(".pview.pages")?.dataset.generation === stamp) foldPages(body, folds());
};

const setZoom = (ctx: Ctx, project: string, z: number) => {
  zoom = z;
  saveZoom(z);
  ctx.refresh(["previewTab"]);
};

/** Sizes the tab's page frames for its width, its zoom and the screen. */
const fitTab = (ctx: Ctx, body: HTMLElement, tab: TabPreview) => {
  if (!tab.pagesOf || !tab.frames || body.clientWidth <= 0) return;
  const { data, drawn } = tab.frames;
  fitPages(body, pageFit(dpiInput(ctx, tabView(tab.pagesOf, data.binding), data), drawn.dpi, drawn.sizes));
};

/**
 * Draws the PDF again with shem when the pages' dpi is not the one the tab wants (docs/adr/0349). A drawing or a
 * build that runs compares by itself at its end; a hidden tab and the 3D book are not compared.
 */
const comparePages = (ctx: Ctx, project: string) => {
  const composeMode = kindOf(ctx, project);
  const key = pagesCacheKey(project, composeMode);
  const notice = pages.get(key);
  const data = notice?.pages;
  const body = document.querySelector<HTMLElement>(".preview-tab .pbody");
  const tab = body ? tabs.get(body) : undefined;
  if (!data?.ok || !body?.clientWidth || !body.isConnected || tab?.pagesOf !== project) return;
  if (pageBuilds.get(key)?.running || ctx.config.dpi > 0 || tab.book.mode === "book3d") return;
  if (autoDpi(dpiInput(ctx, tabView(project, data.binding), data)) !== data.dpi)
    buildPages(ctx, project, true, false, notice!.target.workspace, undefined, composeMode, notice!.pdfTarget);
};

// ---- other windows ----

let plainRevision = "";
let plainGeneration = 0;
const sendPlain = async (ctx: Ctx, force = false) => {
  const s = ctx.store.get();
  const focused = shownDoc(s);
  const markdown = focused?.kind === "md" ? focused : null;
  const docs = markdown ? [markdown] : chaptersShown(s);
  const target = plainTarget(s, docs, focused);
  const build = focused?.kind === "gm" ? htmlBuilds.get(target.project) : undefined;
  const notice: Omit<PlainNotice, "generation"> = { target };
  if (build?.error && !build.busy) notice.error = build.error;
  else if (!markdown && !build?.busy) notice.sections = sectionsOf(docs);
  const revision = JSON.stringify([notice, markdown?.text, markdown ? markdownHook.version : null]);
  if (!force && revision === plainRevision) return;
  plainRevision = revision;
  const generation = plainGeneration = nextGeneration();
  const notify = () => emit("aleph:plain", { ...notice, generation } satisfies PlainNotice).catch(() => {});
  if (markdown) {
    // Parsing and resolving embeds is only needed when there is a separate text preview.
    if (!force) {
      const windows = await WebviewWindow.getAll().catch(() => []);
      if (generation !== plainGeneration || !windows.some(({ label }) => /^(plain|tab)-/.test(label))) return;
    }
    await notify();
    if (generation !== plainGeneration) return;
    try {
      notice.markdownHtml = await markdownPreviewHtml(markdown.text, markdown.path);
    } catch (error) {
      notice.error = reasonOf(error);
    }
    if (generation !== plainGeneration) return;
  }
  await notify();
};

export const openWindow = async (ctx: Ctx, view: "plain" | "pages", project: string) => {
  const s = ctx.store.get();
  const workspace = shownDoc(s)?.workspace || s.workspace || "";
  const label = windowLabel(view, workspace, project);
  const existing = await WebviewWindow.getByLabel(label);
  if (existing) return void existing.setFocus();
  const w = new WebviewWindow(label, {
    url: `index.html?view=${view}&project=${encodeURIComponent(project)}&workspace=${encodeURIComponent(workspace)}`,
    title: `${view === "pages" ? "ページ" : "本文"} — ${basename(project)}`,
    width: 620,
    height: 820,
  });
  w.once("tauri://error", (e) => ctx.notify({ message: withCause(`error[A03025]: ${basename(project)} のプレビューのウィンドウを開けませんでした。もう一度開いてください`, e.payload), level: "error", sticky: true }));
};

// ---- PDF and images in place of the editor ----

/** A PDF: shem in Aleph, or the default PDF app if shem cannot draw it. */
const pdfView = (el: HTMLElement, doc: Doc, ctx: Ctx): Editor => {
  const pane = document.createElement("div");
  pane.className = "pbody file-preview";
  el.append(pane);
  const draw = () => drawPdf(pane, doc.path, doc.project ?? dirname(doc.path), ctx.config.dpi, (error) => ctx.notify({ level: "error", message: reasonOf(error) }));
  draw();
  // drawn again when the file changes outside (docs/adr/0063)
  return stubEditor(() => { closePdf(pane); pane.remove(); }, undefined, draw);
};

const imageView = (el: HTMLElement, doc: Doc): Editor => {
  const pane = document.createElement("div");
  pane.className = "pbody file-preview";
  el.append(pane);
  void renderImage(pane, doc.path);
  return stubEditor(() => pane.remove(), undefined, () => void renderImage(pane, doc.path));
};

export const mountPreview = (ctx: Ctx) => {
  background = wholeBehind(ctx);
  ctx.view.previewTab = (head, body) => {
    drawTab(head, body, ctx);
    ctx.view.drawComposeModes?.();
  };
  ctx.view.pausePreviewTab = (body) => {
    const tab = tabs.get(body);
    if (!tab) return;
    tab.revision = "";
    tab.pagesOf = null;
    tab.errorFrame?.();
    tab.errorFrame = null;
    tab.updates.pause();
    tab.load = null;
    followWait(body, null);
    tab.wait.show(null);
    tab.controls?.();
    tab.controls = null;
    tab.ink?.detach();
  };
  ctx.view.closePreviewTab = (body) => {
    const tab = tabs.get(body);
    tab?.stopCopy();
    tab?.stopClicks();
    setShownPages(null);
    tab?.errorFrame?.();
    tab?.updates.close();
    followWait(body, null);
    tab?.wait.close();
    tab?.band.remove();
    keepLayout(null);
    tab?.watch.close();
    tab?.controls?.();
    tab?.ink?.close();
    tabs.delete(body);
  };
  closeEveryTable();
  // what the page before told the windows does not go on, nor what this one told once it goes (docs/adr/0354)
  endToldWaits();
  window.addEventListener("pagehide", endToldWaits);
  mountPageJumps(ctx, {
    elsewhere: (path) => {
      const s = ctx.store.get();
      const doc = shownDoc(s);
      return !!tabNow()?.choice && doc?.path === path && previewShows(doc, s.previewMode) === "pages" && !getPublicationSession(doc.project ?? "").active;
    },
    show: () => {
      const tab = tabNow();
      if (tab) setChoice(tab, null);
      ctx.refresh(["previewTab"]);
    },
  });
  ctx.sheetServer?.onRefresh((project) => {
    // the drawing asks, once the pages that came before are in the pane
    if (numbering.settled(project) && tabNow()?.pagesOf === project && sheetShown(ctx)?.project === project) ctx.refresh(["previewTab"]);
  });
  ctx.view.previewedProject = () => previewedProject(ctx.store.get());
  ctx.view.galleyRefused = () => (sheetShown(ctx) ? NEEDS_WHOLE : null);
  ctx.view.previewProjectsRead = () => {
    const tab = tabNow();
    const project = shownDoc(ctx.store.get())?.project;
    if (tab?.pagesOf && project && tab.projects !== JSON.stringify(projectOptions(project, ctx.projects ?? []))) ctx.refresh(["previewTab"]);
  };
  mountPageBreaks(ctx);
  onOpenFixedBuild((target) => {
    const ps = getPublicationSession(target.project);
    ps.active = true;
    ps.source = "FixedBuild";
    ps.fixedPath = target.path;
    ps.format = target.format;
    if (target.profile) ps.profile = target.profile;
    ctx.store.dispatch({ type: "showPreview" });
    ctx.refresh(["previewTab"]);
  });
  ctx.kindViews.pdf = pdfView;
  ctx.kindViews.epub = (el, doc) => mountEpubReader(el, () => doc.path, {
    open: api.epubOpen, update: api.epubUpdate, close: api.epubClose,
  }, rememberShown);
  for (const k of IMAGE_KINDS) ctx.kindViews[k] = (el, doc) => imageView(el, doc);

  /** The projects that a file is an input of: its own, and for an .emet the books around it as well (docs/adr/0355). */
  const inputReaders = (path: string, project: string) =>
    [project, ...projectsAround(project, ctx.projects ?? [])].filter((p) => previewInput(p, path));
  const rebuildInput = (project: string, changes: InputChange[], kind: "explicit" | "automatic") => {
    // before the sheet is asked for: its server reads these again (docs/adr/0361)
    ctx.lspFilesChanged?.(project, changes.map(({ path, before, after }) => ({ path, change: after === null ? "deleted" : before === null ? "created" : "changed" })));
    const s = ctx.store.get();
    const cacheKey = pagesCacheKey(project, s.composeMode);
    const pending = pageBuilds.get(cacheKey);
    const focused = shownDoc(s);
    const eligible = rebuildPagesOnSave({
      setting: ctx.config.rebuildOnSave, kind: "", input: true,
      hasPages: lastGoodPages.has(cacheKey), initialBuild: pending?.running,
      previewTab: s.panes.some((p) => p.tabs.some((t) => t.preview)), mode: s.previewMode,
      followsProject: focused?.kind === "gm" && previewedProject(s) === project,
    });
    const build = () => void buildPages(ctx, project, false, true);
    const timing = kind === "explicit" ? "now" : "wait";
    const alone = kindOf(ctx, project) === "sheet";
    pageSaves.change(project, changes, eligible && !alone ? timing : null, build);
    if (alone) {
      if (eligible) withPagesWindow(ctx, project, () => pageSaves.change(project, [], timing, build));
      // the server has the text of an .emet that is open here
      const known = changes.every(({ path }) => ext(path) === "emet" && allDocs(s).some((doc) => doc.path === path && doc.project === project));
      if (!known) {
        sheetInputChanged(ctx, project, kind === "explicit");
        background?.edited(project);
      }
    } else if (changes.length) revisions.set(project, (revisions.get(project) ?? 0) + 1);
    if (!changes.length) return;
    for (const path of html.keys()) if (path.startsWith(project + "/")) html.delete(path);
    const htmlBuild = htmlBuilds.get(project);
    if (htmlBuild) htmlBuild.revision++;
    const paths = allDocs(s).filter((doc) => doc.kind === "gm" && doc.project === project).map((doc) => doc.path);
    if (paths.length) void buildHtml(ctx, project, [...new Set(paths)]);
    else if (htmlBuild?.busy) htmlBuild.queued = null;
    else htmlBuilds.delete(project);
    if (waiter.waiting(project)) ctx.refresh(["previewTab"]);
  };
  // the last of the head's choice and a successful build decides the PDF (docs/adr/0348)
  ctx.pdfBuilt = (project, target, outputs) => {
    projectPdfOutputs.set(project, outputs);
    selectedPdfOutput.set(project, target);
    // another book, or 出力形式, does not show this PDF, and drawing 出力形式 again would build its output
    const s = ctx.store.get();
    const sheetProject = shownDoc(s)?.project;
    if (sheetProject && previewedProject(s) === project && !getPublicationSession(sheetProject).active) ctx.refresh(["previewTab"]);
  };
  ctx.previewInputsChanged = (paths, rescan) => {
    // the tables and the lock of the plugins, which the server reads as well; the other inputs are compared first
    for (const project of ctx.projects ?? [])
      ctx.lspFilesChanged?.(project, paths.filter((path) => path.startsWith(project + "/") && !path.startsWith(project + "/build/") && !previewInput(project, path))
        .map((path) => ({ path, change: "changed" })));
    void projectInputs.changed(paths, rescan, (project, changes) => rebuildInput(project, changes, "automatic"));
  };

  // after a save: the text is built again; the pages too when the setting says so, once the input has stopped (docs/adr/0056)
  ctx.store.subscribe((s, prev, action) => {
    settleChoices(ctx, s);
    if (s.composeMode !== prev.composeMode) composeModeSwitched(ctx, s, prev);
    if (action.type === "saved") {
      const before = allDocs(prev).find((d) => d.path === action.path);
      if (before?.project) {
        const project = before.project;
        const readers = inputReaders(action.path, project);
        [project, ...readers.filter((p) => p !== project)].forEach(markPublicationDirtyOnSave);
        if (readers.length) {
          const old = action.beforeFormat ?? before.saved;
          const kind = action.pageSave ?? "automatic";
          for (const reader of readers) {
            const result = projectInputs.saved(reader, action.path, old, action.text, kind);
            if (result === "changed") rebuildInput(reader, [{ path: action.path, before: old, after: action.text }], kind === "explicit" ? "explicit" : "automatic");
            if (result === "promote" && waiter.waiting(reader)) rebuildInput(reader, [], "explicit");
          }
        } else {
          const previewTab = s.panes.some((p) => p.tabs.some((t) => t.preview));
          const eligible = rebuildPagesOnSave({ setting: ctx.config.rebuildOnSave, kind: before.kind, hasPages: lastGoodPages.has(pagesCacheKey(project, s.composeMode)), previewTab, mode: s.previewMode });
          const build = () => void buildPages(ctx, project, false, true);
          const alone = kindOf(ctx, project) === "sheet";
          pageSaves.saved(project, action, before.saved, eligible && !alone, build);
          const timing = alone ? pageSaveTiming(action.pageSave ?? "automatic", action.beforeFormat ?? before.saved, action.text, eligible) : null;
          if (timing) withPagesWindow(ctx, project, () => pageSaves.change(project, [], timing, build));
        }
        if (waiter.waiting(project)) ctx.refresh(["previewTab"]);
      }
    }
    for (const d of allDocs(s)) {
      const before = allDocs(prev).find((x) => x.path === d.path);
      if (before && d.project && before.text !== d.text) {
        for (const project of new Set([d.project, ...inputReaders(d.path, d.project)])) {
          waiter.edited(project);
          if (kindOf(ctx, project) === "sheet") background?.edited(project);
          // the server gets the text of these as it is written; the settings are read when they are saved
          if (project === d.project && ["gm", "emet"].includes(ext(d.path))) sheetInputChanged(ctx, project);
        }
      }
      if (!before || before.saved === d.saved) continue;
      if (!d.project) continue;
      if (d.kind === "gm") {
        const paths = chaptersShown(s).filter((x) => x.project === d.project).map((x) => x.path);
        void buildHtml(ctx, d.project, [...new Set([...paths, d.path])]);
      }
    }
    if (action.type === "saved") {
      const project = allDocs(s).find((doc) => doc.path === action.path)?.project;
      if (project && action.pageSave === "explicit" && ctx.config.rebuildOnSave) refreshSheet(ctx, project);
      if (project) background?.check(project);
    }
    if (s.vertical !== prev.vertical || s.open !== prev.open || s.followed !== prev.followed ||
        shownDoc(s)?.path !== shownDoc(prev)?.path) void sendPlain(ctx);
  });

  // the preview windows ask for what they show, and for a sharper drawing
  void listen("aleph:plain-want", () => {
    const { project } = plainTarget(ctx.store.get(), [], shownDoc(ctx.store.get()));
    const asked = running(htmlWaits.get(project));
    if (asked) tellWait(asked);
    void sendPlain(ctx, true);
  });
  void listen<PagesWant>("aleph:pages-want", (e) => {
    const want = e.payload;
    const { project, workspace, viewer } = want;
    const mode = ctx.store.get().composeMode;
    const key = pagesCacheKey(project, mode);
    const notice = pages.get(key);
    const building = pageBuilds.get(key);
    const asked = running(pageWaits.get(key));
    if (asked) tellWait(asked);
    const own = viewers.get(viewer);
    if (!own) viewers.set(viewer, { slot: 1, running: false, queued: null });
    if (!notice || notice.target.workspace !== workspace) {
      if (!building?.running) buildPages(ctx, project, false, false, workspace, { ...want.viewport, facing: want.facing ?? false, trim: want.trim ?? false }, mode);
      return;
    }
    // what was saved while the main window built the sheet alone (docs/adr/0361)
    if (!own && kindOf(ctx, project) === "sheet" && ctx.config.rebuildOnSave && !building?.running && pageSaves.inputsFor(project).changed())
      buildPages(ctx, project, false, true, workspace, undefined, mode);
    // the first time, the window gets what there is; what it then asks for is drawn for it alone (docs/adr/0349)
    if (own && notice.pages) return void drawForViewer(ctx, own, want);
    if (!building?.running || building.published === building.generation) void emit("aleph:pages", notice).catch(() => {});
  });

  ctx.settings.push({
    id: "preview",
    label: "プレビュー",
    group: "Golem",
    render: (c) =>
      item("保存したらページを組みなおす", "golem build と shem をもう一度実行する", toggle("rebuildOnSave", c.config.rebuildOnSave)) +
      item("ページの解像度", "空なら、枠の幅、画面の倍率、拡大率、判型から自動で決める。値を入れると、画像を枠に合わせて縮めるので、文字がぼやけることがある", `<input class="field num" type="number" min="36" max="1200" data-num="dpi" value="${c.config.dpi || ""}" placeholder="自動"> dpi`),
    onClick: async (el, c) => {
      if (el.closest<HTMLElement>("[data-toggle]")?.dataset.toggle !== "rebuildOnSave") return false;
      c.config.rebuildOnSave = !c.config.rebuildOnSave;
      await c.saveConfig();
      return true;
    },
    onChange: async (el, c) => {
      if (el.dataset.num !== "dpi") return false;
      c.config.dpi = el.value === "" ? 0 : Number(el.value);
      await c.saveConfig();
      return true;
    },
  });
};
