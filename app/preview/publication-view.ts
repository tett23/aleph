// UI controller for the "出力形式" view in the preview tab (docs/adr/0259).
import { api, type PdfInspection, type PptxDocument } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import { icon } from "../icons.ts";
import { markdownHtml } from "../md.ts";
import { reasonOf, withCause } from "../messages.ts";
import { withBuildDir } from "../buildlock.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "../ui/select-menu.ts";
import { mountEpubReader } from "./epub.ts";
import { rasterizePdf } from "./pdf.ts";
import { previewWait, subject } from "./preview-wait.ts";
import { waitClock, type WaitStage } from "../waiting.ts";
import { prepareMarkdownHtml, renderHint } from "./render.ts";
import {
  PUBLICATION_FORMATS,
  buildPublicationStateOnFailure,
  drawnStatus,
  evaluateStandardStatus,
  formatCliTarget,
  formatSupport,
  golemInfoLines,
  markdownOutputRoot,
  previewOutcome,
  resolveEpubEdition,
  sanitizeOutputMarkdownHtml,
  shouldAcceptResponse,
  statusAfter,
  targetDiscovery,
  type EpubEdition,
  type OutputArtifact,
  type OutputCheck,
  type OutputRequest,
  type OutputSource,
  type PreviewAnswer,
  type PublicationFormat,
  type PublicationViewState,
} from "./publication.ts";

export type FixedBuildTarget = {
  project: string;
  path: string;
  format: PublicationFormat;
  profile?: "dev" | "prod";
};

export type PublicationSession = {
  active: boolean;
  format: PublicationFormat;
  pdfUaVariant: "print" | "screen";
  source: OutputSource;
  fixedPath: string | null;
  /** Where Rust put the last preview build (docs/adr/0330). */
  outputDir: string | null;
  profile: "dev" | "prod";
  generation: number;
  state: PublicationViewState;
  artifact: OutputArtifact | null;
  pdfInspection: PdfInspection | null;
  pptxDoc: PptxDocument | null;
  pptxSlide: number;
  pptxZoom: number;
  markdownFile: string | null;
  markdownRaw: string;
  markdownMode: "raw" | "render" | "split";
  cleanup: (() => void) | null;
};

const sessions = new Map<string, PublicationSession>();
const checksStore = new Map<string, OutputCheck[]>();
const fixedOpenHandlers = new Set<(target: FixedBuildTarget) => void>();

export const onOpenFixedBuild = (fn: (target: FixedBuildTarget) => void) => {
  fixedOpenHandlers.add(fn);
  return () => fixedOpenHandlers.delete(fn);
};

export const openFixedBuildPreview = (target: FixedBuildTarget) => {
  for (const fn of fixedOpenHandlers) fn(target);
};

export const getPublicationSession = (project: string): PublicationSession => {
  let s = sessions.get(project);
  if (!s) {
    s = {
      active: false,
      format: "PdfX4",
      pdfUaVariant: "print",
      source: "FollowProject",
      fixedPath: null,
      outputDir: null,
      profile: "dev",
      generation: 0,
      state: {
        format: "PdfX4",
        source: "FollowProject",
        status: "idle",
        staleLabel: null,
        artifactSha256: null,
        error: null,
      },
      artifact: null,
      pdfInspection: null,
      pptxDoc: null,
      pptxSlide: 1,
      pptxZoom: 1,
      markdownFile: null,
      markdownRaw: "",
      markdownMode: "split",
      cleanup: null,
    };
    sessions.set(project, s);
  }
  return s;
};

export const markPublicationDirtyOnSave = (project: string) => {
  const s = sessions.get(project);
  if (!s) return;
  if (s.source === "FixedBuild" && s.state.artifactSha256) {
    s.state = { ...s.state, status: "stale", staleLabel: "以前の出力" };
  }
};

/** The last draw begun on each preview region: only it may write the region (docs/adr/0343). `project` is null for the text and the pages. */
const draws = new WeakMap<HTMLElement, { project: string | null }>();

/** `switched`: the region held another book's output, or none. `live`: whether this draw is still the last one. */
export const beginPreviewDraw = (body: HTMLElement, project: string | null): { switched: boolean; live: () => boolean } => {
  const mine = { project };
  const switched = draws.get(body)?.project !== project;
  draws.set(body, mine);
  return { switched, live: () => draws.get(body) === mine };
};

const discoverGolem = targetDiscovery({
  tool: (cwd, args) => api.tool("golem", cwd, args),
  version: async () => (await api.toolInfo("golem")).version,
});

const renderPptxSlideCanvas = (canvas: HTMLCanvasElement, doc: PptxDocument, slideIndex: number, zoom: number) => {
  const slide = doc.slides[slideIndex - 1];
  if (!slide) return;
  const aspect = doc.heightEmu > 0 ? doc.widthEmu / doc.heightEmu : 16 / 9;
  const baseW = 640 * zoom;
  const baseH = Math.round(baseW / aspect);
  canvas.width = Math.max(1, Math.round(baseW));
  canvas.height = Math.max(1, Math.round(baseH));
  const c = canvas.getContext("2d");
  if (!c) return;
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.strokeStyle = "#cccccc";
  c.strokeRect(0.5, 0.5, canvas.width - 1, canvas.height - 1);
  c.fillStyle = "#222222";
  c.font = `${Math.max(12, Math.round(16 * zoom))}px sans-serif`;
  let y = 32 * zoom;
  for (const line of slide.texts) {
    c.fillText(line, 24 * zoom, y, canvas.width - 48 * zoom);
    y += 24 * zoom;
  }
  c.fillStyle = "#666666";
  c.font = `${Math.max(10, Math.round(12 * zoom))}px sans-serif`;
  c.fillText(
    `図形: ${slide.shapeCount} / 画像: ${slide.imageCount} / 表: ${slide.tableCount}`,
    24 * zoom,
    canvas.height - 16 * zoom,
  );
};

/** Numbers the outputs made for the preview: each is a typesetting of its own. */
let madeOutputs = 0;

export const drawPublicationOutput = async (
  head: HTMLElement,
  body: HTMLElement,
  ctx: Ctx,
  project: string,
  hasUnsaved: boolean,
  onSave: () => Promise<void>,
  redrawTab: () => void,
) => {
  const s = getPublicationSession(project);
  s.cleanup?.();
  s.cleanup = null;
  const { switched, live } = beginPreviewDraw(body, project);
  if (switched) {
    head.innerHTML = "";
    body.innerHTML = "";
  }
  // the mark of the wait over the region (docs/adr/0354)
  const wait = previewWait(body);
  if (switched) wait.has(null);
  const asked = waitClock.now();
  const waitFor = (since: number, brings: string | null, stage: WaitStage) =>
    wait.show({ of: subject([project, "output", s.format]), brings, since, stage });
  waitFor(asked, s.source === "FixedBuild" ? s.fixedPath : null, "compose");

  const found = await discoverGolem(ctx.config.golemPath || "golem", project);
  if (!live()) return;
  const { targets } = found;
  const megillahEditions = new Set<EpubEdition>(["Epub33"]);
  const support = formatSupport(s.format, targets, megillahEditions);

  const formatOptions = PUBLICATION_FORMATS.map((f) => {
    const sup = formatSupport(f.id, targets, megillahEditions);
    return {
      value: f.id,
      label: sup.reason === null ? f.label : `${f.label}（未対応）`,
      selected: f.id === s.format,
    };
  });

  const drawn = drawnStatus(s.state, s.source, hasUnsaved);

  const sourceLabel = s.source === "FixedBuild" ? "固定ビルド" : "プロジェクト追従";
  const locationLabel = () =>
    s.format === "Pptx" && s.pptxDoc
      ? `スライド ${s.pptxSlide}/${s.pptxDoc.slides.length}`
      : s.format === "Markdown" && s.markdownFile
        ? s.markdownFile.slice((s.outputDir ?? project).length + 1)
        : "-";
  const statusClass = () => (s.state.status.startsWith("failed") ? "ng" : "");
  const showStatus = () => {
    const el = head.querySelector<HTMLElement>("[data-preview-status]");
    if (!el) return;
    el.textContent = statusAfter(drawn, s.state, s.source, hasUnsaved);
    el.className = statusClass();
  };

  head.classList.add("phead-stacked");
  head.innerHTML = `<div class="phead-row phead-primary"><span class="seg"><span data-pub-back="plain">本文</span><span data-pub-back="pages">ページ</span><span class="on">出力形式</span></span><small data-preview-status class="${statusClass()}">${esc(drawn)}</small><span class="sp"></span><span class="iconbtn" data-pub-act="refresh" title="更新">${icon("refresh-cw", 14)}</span></div><div class="phead-row phead-secondary">${selectMenuHtml({
    className: "small",
    attrs: 'data-pub-format title="出力形式を選ぶ"',
    options: formatOptions,
    value: s.format,
  })}${s.format === "PdfUa1" ? `<span class="seg"><span data-pub-ua="print" class="${s.pdfUaVariant === "print" ? "on" : ""}">印刷用</span><span data-pub-ua="screen" class="${s.pdfUaVariant === "screen" ? "on" : ""}">画面用</span></span>` : ""}<span class="sp"></span>${hasUnsaved ? `<button type="button" class="btn small" data-pub-act="save-refresh">保存して更新</button>` : ""}</div>`;
  mountSelectMenus(head);

  head.onchange = (e) => {
    if (!live()) return;
    const el = e.target as HTMLElement;
    if (el instanceof HTMLButtonElement && el.dataset.pubFormat !== undefined) {
      s.format = (el as SelectTriggerElement).value as PublicationFormat;
      s.source = "FollowProject";
      s.fixedPath = null;
      void drawPublicationOutput(head, body, ctx, project, hasUnsaved, onSave, redrawTab);
    }
  };
  head.onclick = (e) => {
    if (!live()) return;
    const t = e.target as HTMLElement;
    if (t.closest("[data-pub-back]")) {
      s.active = false;
      redrawTab();
      return;
    }
    const ua = t.closest<HTMLElement>("[data-pub-ua]")?.dataset.pubUa as "print" | "screen" | undefined;
    if (ua && ua !== s.pdfUaVariant) {
      s.pdfUaVariant = ua;
      void drawPublicationOutput(head, body, ctx, project, hasUnsaved, onSave, redrawTab);
      return;
    }
    const act = t.closest<HTMLElement>("[data-pub-act]")?.dataset.pubAct;
    if (act === "save-refresh") {
      // the tab may show another book by then (docs/adr/0343)
      void onSave().then(redrawTab);
      return;
    }
    if (act === "refresh") {
      s.source = "FollowProject";
      s.fixedPath = null;
      // without a list, ask Golem again: its setting may have been repaired (docs/adr/0324)
      if (!targets) void drawPublicationOutput(head, body, ctx, project, hasUnsaved, onSave, redrawTab);
      else void loadAndRender();
    }
  };

  const renderInfoPanel = (): string => {
    const sha = s.artifact?.sha256 ?? "-";
    const checks = checksStore.get(project) ?? [];
    const standardNames =
      s.format === "PdfX4"
        ? ["PDF/X-4"]
        : s.format === "PdfA2a"
          ? ["PDF/A-2a"]
          : s.format === "PdfUa1"
            ? ["PDF/UA-1"]
            : s.format === "Pdf17"
              ? ["PDF 1.7"]
              : [];
    const stdRows = standardNames
      .map((std) => {
        const decl = s.pdfInspection?.declaredStandards.includes(std) ? "declared" : s.pdfInspection ? "absent" : "unavailable";
        const ev = evaluateStandardStatus({
          artifactSha256: sha,
          standard: std,
          conditionsHash: "default",
          declared: decl,
          checks,
        });
        return `<div><strong>${esc(std)}</strong>: 宣言 ${esc(ev.declaration)} / 検査 ${esc(ev.status)}${ev.partial ? "（部分検査）" : ""}</div>
          <div>手動確認: ${esc(ev.manualChecks.join("・"))}</div>`;
      })
      .join("");
    return `<details class="pub-info"${targets ? "" : " open"}><summary>出力情報</summary>
      <div>状態: ${esc(sourceLabel)} / プロファイル: ${esc(s.profile)} / 場所: ${esc(locationLabel())}</div>
      <div>出力先: <code>${esc(s.fixedPath ?? s.outputDir ?? "-")}</code></div>
      ${golemInfoLines(found).map((line) => `<div>${esc(line)}</div>`).join("")}
      <div>SHA-256: <code>${esc(sha)}</code></div>
      ${stdRows}
    </details>`;
  };

  const renderUnsupported = () => {
    wait.has(null);
    wait.show(null);
    body.innerHTML = `<div class="pub-unsupported">
      <p class="ng">${esc(support.reason ?? "error[A03055]: 出力できる形式が分からないため、表示できません。「出力情報」で理由を確かめてください")}</p>
      ${targets ? "<p>利用可能な形式へ切り替えて確認できます。</p>" : ""}
      ${renderInfoPanel()}
    </div>`;
  };

  /** `since`: when the wait for this output began. */
  const loadAndRender = async (since = waitClock.now()) => {
    if (!live()) return;
    if (!support.available && s.source !== "FixedBuild") {
      renderUnsupported();
      return;
    }
    const gen = ++s.generation;
    /** Whether the region still waits for this request: checked after every wait (docs/adr/0343). */
    const current = () => live() && s.generation === gen;
    try {
      await load(gen, current, since);
    } finally {
      if (current()) wait.show(null);
    }
  };

  const load = async (gen: number, current: () => boolean, since: number) => {
    // a fixed build is only read again, and is the typesetting that the region shows
    const typeset = s.source === "FixedBuild" ? `${s.fixedPath}` : String(++madeOutputs);
    const stage = (now: WaitStage) => { if (current()) waitFor(since, typeset, now); };
    const has = () => wait.has({ of: subject([project, "output", s.format]), typeset });
    stage(s.source === "FixedBuild" ? "load" : "queue");
    const req: OutputRequest = {
      project,
      generation: gen,
      format: s.format,
      source: s.source,
      inputHash: "",
      profile: s.profile,
      outputId: s.fixedPath ?? s.format,
    };
    // the output of another format is not a previous one of this format (docs/adr/0259 I1)
    const kept = s.state.format === s.format ? s.state : { ...s.state, artifactSha256: null, staleLabel: null };
    s.state = { ...kept, format: s.format, source: s.source, status: "loading", error: null };
    s.outputDir = null;
    showStatus();

    let targetPath = s.fixedPath;
    if (s.source === "FollowProject") {
      const cliTarget = targets && formatCliTarget(s.format, targets, s.pdfUaVariant);
      if (!cliTarget) {
        renderUnsupported();
        return;
      }
      const answer = await withBuildDir(project, async () => {
        if (!current()) return null;
        stage("compose");
        return api.buildOutputPreview(project, cliTarget, s.profile);
      })
        .then((build): PreviewAnswer | null => build && { build }, (error): PreviewAnswer => ({ error }));
      if (!answer || !shouldAcceptResponse(req, { project, generation: s.generation, format: s.format, outputId: s.fixedPath ?? s.format })) return;
      if ("build" in answer) s.outputDir = answer.build.dir;
      const outcome = previewOutcome(s.state, s.format, answer);
      if (outcome.failed) {
        s.state = outcome.state;
        if (!live()) return;
        showStatus();
        wait.has(null);
        const cmd = outcome.reviewFonts ? ctx.commands.find((c) => c.id === "project.reviewOutputFonts") : undefined;
        const canReview = !!cmd && cmd.when(ctx.store.get());
        body.innerHTML = `<div class="pub-error"><p class="ng">${esc(s.state.error ?? "")}</p>${canReview ? `<div class="preview-error-actions"><button type="button" class="btn small pri" data-pub-review-fonts>出力フォントを確認…</button></div>` : ""}${renderInfoPanel()}</div>`;
        if (canReview && cmd) {
          body.querySelector("[data-pub-review-fonts]")?.addEventListener("click", () => void cmd.run(ctx));
        }
        return;
      }
      targetPath = outcome.file;
    }

    if (!targetPath) {
      s.state = buildPublicationStateOnFailure(s.state, s.format, "error[A03056]: 出力のファイルが見つからないため、表示できません。「更新」でもう一度作ってください");
      showStatus();
      wait.has(null);
      body.innerHTML = `<div class="pub-error"><p class="ng">${esc(s.state.error ?? "")}</p>${renderInfoPanel()}</div>`;
      return;
    }

    const digest = await api.outputArtifactDigest(targetPath, []).catch(() => null);
    if (!shouldAcceptResponse(req, { project, generation: s.generation, format: s.format, outputId: s.fixedPath ?? s.format })) return;

    s.artifact = {
      sha256: digest?.sha256 ?? "",
      resources: digest?.resources ?? [],
      producerVersion: found.version ?? "",
      epubEdition: s.format === "Epub33" ? "Epub33" : s.format === "Epub30" ? "Epub30" : s.format === "Epub201" ? "Epub201" : null,
    };
    s.state = {
      format: s.format,
      source: s.source,
      status: "fresh",
      staleLabel: null,
      artifactSha256: s.artifact.sha256,
      error: null,
    };
    if (!live()) return;
    showStatus();

    if (s.format === "PdfX4" || s.format === "PdfA2a" || s.format === "PdfUa1" || s.format === "Pdf17") {
      const inspection = await api.pdfInspect(targetPath).catch(() => null);
      if (!current()) return;
      s.pdfInspection = inspection;
      stage("draw");
      const rendered = await rasterizePdf(project, targetPath, 150).catch(() => null);
      if (!current()) return;
      body.innerHTML = `<div class="pub-pdf">${renderInfoPanel()}<div class="pub-pages"></div></div>`;
      has();
      stage("load");
      const pagesEl = body.querySelector(".pub-pages")!;
      if (rendered && rendered.ok) {
        for (const p of rendered.pngs) {
          const bytes = await api.readBytes(p).catch(() => null);
          if (!current()) return;
          if (!bytes) continue;
          const img = document.createElement("img");
          img.src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
          img.style.maxWidth = "100%";
          pagesEl.append(img);
        }
      }
      return;
    }

    if (s.format === "Epub201" || s.format === "Epub30" || s.format === "Epub33") {
      const ed = resolveEpubEdition(s.artifact, null);
      if (!support.rendererSupported) {
        renderUnsupported();
        return;
      }
      body.innerHTML = `<div class="pub-epub"><div class="pub-epub-ed">${esc(ed.label)}</div>${renderInfoPanel()}<div class="pub-epub-host"></div></div>`;
      has();
      const host = body.querySelector<HTMLElement>(".pub-epub-host")!;
      const epubPath = targetPath;
      const editor = mountEpubReader(
        host,
        () => epubPath,
        { open: api.epubOpen, update: api.epubUpdate, close: api.epubClose },
        () => {},
      );
      s.cleanup = () => editor.destroy();
      return;
    }

    stage("load");
    if (s.format === "Pptx") {
      const doc = await api.pptxOpen(targetPath).catch((e) => {
        if (current()) s.state = buildPublicationStateOnFailure(s.state, s.format, withCause("error[A03222]: PPTX を表示できませんでした。「更新」でもう一度作ってください", e));
        return null;
      });
      if (!current()) return;
      if (!doc) {
        wait.has(null);
        body.innerHTML = `<div class="pub-error"><p class="ng">${esc(s.state.error ?? "")}</p>${renderInfoPanel()}</div>`;
        return;
      }
      s.pptxDoc = doc;
      s.pptxSlide = Math.min(Math.max(1, s.pptxSlide), Math.max(1, doc.slides.length));
      const slide = doc.slides[s.pptxSlide - 1];
      body.innerHTML = `<div class="pub-pptx">
        ${renderInfoPanel()}
        <div class="pub-pptx-bar">
          <button type="button" class="btn small" data-pptx-prev ${s.pptxSlide <= 1 ? "disabled" : ""}>前へ</button>
          <span>${s.pptxSlide} / ${doc.slides.length}</span>
          <button type="button" class="btn small" data-pptx-next ${s.pptxSlide >= doc.slides.length ? "disabled" : ""}>次へ</button>
          <button type="button" class="btn small" data-pptx-open>元の PPTX を開く</button>
          ${slide?.approximate ? `<span class="warn">近似表示: ${esc(slide.reasons.join("・"))}</span>` : ""}
        </div>
        <canvas class="pub-pptx-canvas"></canvas>
      </div>`;
      has();
      const canvas = body.querySelector<HTMLCanvasElement>(".pub-pptx-canvas");
      if (canvas) renderPptxSlideCanvas(canvas, doc, s.pptxSlide, s.pptxZoom);
      body.onclick = (e) => {
        const t = e.target as HTMLElement;
        if (t.closest("[data-pptx-prev]") && s.pptxSlide > 1) { s.pptxSlide--; void loadAndRender(); }
        if (t.closest("[data-pptx-next]") && s.pptxSlide < doc.slides.length) { s.pptxSlide++; void loadAndRender(); }
        if (t.closest("[data-pptx-open]")) void api.revealPath(targetPath).catch((e) => ctx.notify({ message: reasonOf(e), level: "error", sticky: true }));
      };
      return;
    }

    if (s.format === "Markdown") {
      const file = targetPath;
      const place = { outputDir: markdownOutputRoot(project, file, s.outputDir), fileDir: file.replace(/\/[^/]*$/, "") };
      s.markdownFile = file;
      const raw = await api.readText(file).catch(() => "");
      if (!current()) return;
      s.markdownRaw = raw;
      const rendered = document.createElement("div");
      rendered.className = "pub-md-rendered";
      const prepared = await prepareMarkdownHtml(rendered, async () => sanitizeOutputMarkdownHtml(await markdownHtml(raw, { output: true }), place), false, file)
        .catch((error) => void renderHint(rendered, withCause("error[A03048]: 「表示」を描けませんでした。「更新」でもう一度作ってください", error), true));
      if (!current()) {
        prepared?.dispose();
        return;
      }
      s.cleanup?.();
      s.cleanup = prepared?.dispose ?? null;
      void prepared?.mount();
      body.innerHTML = `<div class="pub-md">
        ${renderInfoPanel()}
        <div class="pub-md-bar">
          <span class="seg">
            <span data-md-mode="raw">原文</span>
            <span data-md-mode="render">表示</span>
            <span data-md-mode="split">左右に並べる</span>
          </span>
        </div>
        <div class="pub-md-panes"><pre class="pub-md-raw">${esc(raw)}</pre></div>
      </div>`;
      body.querySelector(".pub-md-panes")!.append(rendered);
      has();
      /** Both sides are drawn: a switch only hides one (docs/adr/0347). */
      const showMode = () => {
        body.querySelector<HTMLElement>(".pub-md-raw")!.hidden = s.markdownMode === "render";
        rendered.hidden = s.markdownMode === "raw";
        for (const el of body.querySelectorAll<HTMLElement>("[data-md-mode]")) el.classList.toggle("on", el.dataset.mdMode === s.markdownMode);
      };
      showMode();
      body.onclick = (e) => {
        const mode = (e.target as HTMLElement).closest<HTMLElement>("[data-md-mode]")?.dataset.mdMode as PublicationSession["markdownMode"] | undefined;
        if (!mode) return;
        s.markdownMode = mode;
        if (live()) showMode(); // the draw under way shows it otherwise
      };
    }
  };

  if (!support.available && s.source !== "FixedBuild") {
    renderUnsupported();
  } else {
    await loadAndRender(asked);
  }
};
