// UI controller for the "出力形式" view in the preview tab (docs/adr/0259).
import { api, type PdfInspection, type PptxDocument } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import { icon } from "../icons.ts";
import { golem } from "../tools.ts";
import { withBuildDir } from "../buildlock.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "../ui/select-menu.ts";
import { mountEpubReader } from "./epub.ts";
import { rasterizePdf } from "./pdf.ts";
import {
  PUBLICATION_FORMATS,
  buildPublicationStateOnFailure,
  evaluateStandardStatus,
  formatCliTarget,
  formatSupport,
  parseGolemTargets,
  resolveEpubEdition,
  sanitizeOutputMarkdownHtml,
  shouldAcceptResponse,
  type EpubEdition,
  type OutputArtifact,
  type OutputCheck,
  type OutputRequest,
  type OutputSource,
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
  profile: "dev" | "prod";
  generation: number;
  state: PublicationViewState;
  artifact: OutputArtifact | null;
  pdfInspection: PdfInspection | null;
  pptxDoc: PptxDocument | null;
  pptxSlide: number;
  pptxZoom: number;
  markdownFiles: string[];
  markdownFile: string | null;
  markdownRaw: string;
  markdownMode: "raw" | "render" | "split";
  cleanup: (() => void) | null;
};

const sessions = new Map<string, PublicationSession>();
let cachedGolemTargets: { path: string; targets: Set<string>; version: string } | null = null;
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
      markdownFiles: [],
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

const discoverGolem = async (ctx: Ctx, project: string): Promise<{ targets: Set<string>; version: string }> => {
  const bin = ctx.config.golemPath || "golem";
  if (cachedGolemTargets && cachedGolemTargets.path === bin) {
    return { targets: cachedGolemTargets.targets, version: cachedGolemTargets.version };
  }
  const [help, ver] = await Promise.all([
    golem(ctx, project, ["build", "--help"]).catch(() => ({ code: 1, stdout: "", stderr: "" })),
    golem(ctx, project, ["--version"]).catch(() => ({ code: 1, stdout: "", stderr: "" })),
  ]);
  const targets = parseGolemTargets(help.stdout || help.stderr);
  const version = (ver.stdout || ver.stderr).trim() || "golem";
  cachedGolemTargets = { path: bin, targets, version };
  return { targets, version };
};

const previewWorkDir = (project: string, format: PublicationFormat) => `${project}/build/.aleph-preview/${format.toLowerCase()}`;

const findOutputFile = async (dir: string, format: PublicationFormat): Promise<string | null> => {
  const tree = await api.listTree(dir, { showHidden: false, showIgnored: true }).catch(() => []);
  const files: string[] = [];
  const walk = (entries: typeof tree) => {
    for (const e of entries) {
      if (e.dir) walk(e.children);
      else files.push(e.path);
    }
  };
  walk(tree);
  if (format === "PdfX4" || format === "PdfA2a" || format === "PdfUa1" || format === "Pdf17") {
    return files.find((f) => f.endsWith(".pdf")) ?? null;
  }
  if (format === "Epub201" || format === "Epub30" || format === "Epub33") {
    return files.find((f) => f.endsWith(".epub")) ?? null;
  }
  if (format === "Pptx") {
    return files.find((f) => f.endsWith(".pptx")) ?? null;
  }
  if (format === "Markdown") {
    return files.find((f) => f.endsWith(".md")) ?? null;
  }
  return null;
};

const listMarkdownFiles = async (dir: string): Promise<string[]> => {
  const tree = await api.listTree(dir, { showHidden: false, showIgnored: true }).catch(() => []);
  const files: string[] = [];
  const walk = (entries: typeof tree) => {
    for (const e of entries) {
      if (e.dir) walk(e.children);
      else if (e.path.endsWith(".md")) files.push(e.path);
    }
  };
  walk(tree);
  return files.sort();
};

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

export const drawPublicationOutput = async (
  head: HTMLElement,
  body: HTMLElement,
  ctx: Ctx,
  project: string,
  hasUnsaved: boolean,
  onSaveAndRefresh: () => Promise<void>,
  onExitOutputMode: () => void,
) => {
  const s = getPublicationSession(project);
  s.cleanup?.();
  s.cleanup = null;

  const { targets, version } = await discoverGolem(ctx, project);
  const megillahEditions = new Set<EpubEdition>(["Epub33"]);
  const support = formatSupport(s.format, targets, megillahEditions);

  const formatOptions = PUBLICATION_FORMATS.map((f) => {
    const sup = formatSupport(f.id, targets, megillahEditions);
    return {
      value: f.id,
      label: sup.available ? f.label : `${f.label}（未対応）`,
      selected: f.id === s.format,
    };
  });

  const statusText = s.state.staleLabel
    ? s.state.staleLabel
    : s.state.status === "loading"
      ? "出力中…"
      : s.state.status === "failed"
        ? "更新失敗"
        : hasUnsaved
          ? "保存前の変更があります"
          : s.source === "FixedBuild"
            ? "ビルド結果（固定）"
            : "最新";

  const sourceLabel = s.source === "FixedBuild" ? "固定ビルド" : "プロジェクト追従";
  const targetFileLabel = s.fixedPath ?? previewWorkDir(project, s.format);
  const locationLabel =
    s.format === "Pptx" && s.pptxDoc
      ? `スライド ${s.pptxSlide}/${s.pptxDoc.slides.length}`
      : s.format === "Markdown" && s.markdownFile
        ? s.markdownFile.slice(project.length + 1)
        : "-";

  head.classList.add("phead-stacked");
  head.innerHTML = `<div class="phead-row phead-primary"><span class="seg"><span data-pub-back="plain">本文</span><span data-pub-back="pages">ページ</span><span class="on">出力形式</span></span><small data-preview-status class="${s.state.status.startsWith("failed") ? "ng" : ""}">${esc(statusText)}</small><span class="sp"></span><span class="iconbtn" data-pub-act="refresh" title="更新">${icon("refresh-cw", 14)}</span></div><div class="phead-row phead-secondary">${selectMenuHtml({
    className: "small",
    attrs: 'data-pub-format title="出力形式を選ぶ"',
    options: formatOptions,
    value: s.format,
  })}${s.format === "PdfUa1" ? `<span class="seg"><span data-pub-ua="print" class="${s.pdfUaVariant === "print" ? "on" : ""}">印刷用</span><span data-pub-ua="screen" class="${s.pdfUaVariant === "screen" ? "on" : ""}">画面用</span></span>` : ""}<span class="sp"></span>${hasUnsaved ? `<button type="button" class="btn small" data-pub-act="save-refresh">保存して更新</button>` : ""}</div>`;
  mountSelectMenus(head);

  head.onchange = (e) => {
    const el = e.target as HTMLElement;
    if (el instanceof HTMLButtonElement && el.dataset.pubFormat !== undefined) {
      s.format = (el as SelectTriggerElement).value as PublicationFormat;
      s.source = "FollowProject";
      s.fixedPath = null;
      void drawPublicationOutput(head, body, ctx, project, hasUnsaved, onSaveAndRefresh, onExitOutputMode);
    }
  };
  head.onclick = (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-pub-back]")) {
      s.active = false;
      onExitOutputMode();
      return;
    }
    const ua = t.closest<HTMLElement>("[data-pub-ua]")?.dataset.pubUa as "print" | "screen" | undefined;
    if (ua && ua !== s.pdfUaVariant) {
      s.pdfUaVariant = ua;
      void drawPublicationOutput(head, body, ctx, project, hasUnsaved, onSaveAndRefresh, onExitOutputMode);
      return;
    }
    const act = t.closest<HTMLElement>("[data-pub-act]")?.dataset.pubAct;
    if (act === "save-refresh") {
      void onSaveAndRefresh().then(() =>
        drawPublicationOutput(head, body, ctx, project, false, onSaveAndRefresh, onExitOutputMode),
      );
      return;
    }
    if (act === "refresh") {
      s.source = "FollowProject";
      s.fixedPath = null;
      void loadAndRender();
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
    return `<details class="pub-info"><summary>出力情報</summary>
      <div>状態: ${esc(sourceLabel)} / プロファイル: ${esc(s.profile)} / 場所: ${esc(locationLabel)}</div>
      <div>出力先: <code>${esc(targetFileLabel)}</code></div>
      <div>Golem: ${esc(version)}</div>
      <div>SHA-256: <code>${esc(sha)}</code></div>
      ${stdRows}
    </details>`;
  };

  const renderUnsupported = () => {
    body.innerHTML = `<div class="pub-unsupported">
      <p class="ng">${esc(support.reason ?? "対応していません")}</p>
      <p>利用可能な形式へ切り替えて確認できます。</p>
      ${renderInfoPanel()}
    </div>`;
  };

  const loadAndRender = async () => {
    if (!support.available && s.source !== "FixedBuild") {
      renderUnsupported();
      return;
    }
    const gen = ++s.generation;
    const req: OutputRequest = {
      project,
      generation: gen,
      format: s.format,
      source: s.source,
      inputHash: "",
      profile: s.profile,
      outputId: s.fixedPath ?? s.format,
    };
    s.state = { ...s.state, format: s.format, source: s.source, status: "loading", error: null };

    let targetPath = s.fixedPath;
    if (s.source === "FollowProject") {
      const cliTarget = formatCliTarget(s.format, targets, s.pdfUaVariant);
      if (!cliTarget) {
        renderUnsupported();
        return;
      }
      const workDir = previewWorkDir(project, s.format);
      const out = await withBuildDir(project, () =>
        golem(ctx, project, ["build", "--format", "json", "--no-notices", "--profile", s.profile, "--target", cliTarget, "--staging-dir", workDir]),
      );
      if (!shouldAcceptResponse(req, { project, generation: s.generation, format: s.format, outputId: s.fixedPath ?? s.format })) return;
      if (out.code !== 0) {
        const message = out.stderr || out.stdout || "ビルドに失敗しました";
        s.state = buildPublicationStateOnFailure(s.state, s.format, message);
        const cmd = message.includes("「出力フォントを確認…」")
          ? ctx.commands.find((c) => c.id === "project.reviewOutputFonts")
          : undefined;
        const canReview = !!cmd && cmd.when(ctx.store.get());
        body.innerHTML = `<div class="pub-error"><p class="ng">${esc(s.state.error ?? "")}</p>${canReview ? `<div class="preview-error-actions"><button type="button" class="btn small pri" data-pub-review-fonts>出力フォントを確認…</button></div>` : ""}${renderInfoPanel()}</div>`;
        if (canReview && cmd) {
          body.querySelector("[data-pub-review-fonts]")?.addEventListener("click", () => void cmd.run(ctx));
        }
        return;
      }
      targetPath = await findOutputFile(workDir, s.format);
    }

    if (!targetPath) {
      s.state = buildPublicationStateOnFailure(s.state, s.format, "出力ファイルが見つかりませんでした");
      body.innerHTML = `<div class="pub-error"><p class="ng">${esc(s.state.error ?? "")}</p>${renderInfoPanel()}</div>`;
      return;
    }

    const digest = await api.outputArtifactDigest(targetPath, []).catch(() => null);
    if (!shouldAcceptResponse(req, { project, generation: s.generation, format: s.format, outputId: s.fixedPath ?? s.format })) return;

    s.artifact = {
      sha256: digest?.sha256 ?? "",
      resources: digest?.resources ?? [],
      producerVersion: version,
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

    if (s.format === "PdfX4" || s.format === "PdfA2a" || s.format === "PdfUa1" || s.format === "Pdf17") {
      s.pdfInspection = await api.pdfInspect(targetPath).catch(() => null);
      const rendered = await rasterizePdf(project, targetPath, 150).catch(() => null);
      body.innerHTML = `<div class="pub-pdf">${renderInfoPanel()}<div class="pub-pages"></div></div>`;
      const pagesEl = body.querySelector(".pub-pages")!;
      if (rendered && rendered.ok) {
        for (const p of rendered.pngs) {
          const bytes = await api.readBytes(p).catch(() => null);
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

    if (s.format === "Pptx") {
      const doc = await api.pptxOpen(targetPath).catch((e) => {
        s.state = buildPublicationStateOnFailure(s.state, s.format, String(e));
        return null;
      });
      if (!doc) {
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
      const canvas = body.querySelector<HTMLCanvasElement>(".pub-pptx-canvas");
      if (canvas) renderPptxSlideCanvas(canvas, doc, s.pptxSlide, s.pptxZoom);
      body.onclick = (e) => {
        const t = e.target as HTMLElement;
        if (t.closest("[data-pptx-prev]") && s.pptxSlide > 1) { s.pptxSlide--; void loadAndRender(); }
        if (t.closest("[data-pptx-next]") && s.pptxSlide < doc.slides.length) { s.pptxSlide++; void loadAndRender(); }
        if (t.closest("[data-pptx-open]")) void api.revealPath(targetPath);
      };
      return;
    }

    if (s.format === "Markdown") {
      const dir = targetPath.replace(/\/[^/]*$/, "");
      s.markdownFiles = await listMarkdownFiles(dir);
      s.markdownFile = s.markdownFile && s.markdownFiles.includes(s.markdownFile) ? s.markdownFile : targetPath;
      s.markdownRaw = await api.readText(s.markdownFile).catch(() => "");
      const sanitized = sanitizeOutputMarkdownHtml(`<pre>${esc(s.markdownRaw)}</pre>`, { outputDir: dir, fileDir: dir });
      body.innerHTML = `<div class="pub-md">
        ${renderInfoPanel()}
        <div class="pub-md-bar">
          <span class="seg">
            <span data-md-mode="raw" class="${s.markdownMode === "raw" ? "on" : ""}">原文</span>
            <span data-md-mode="render" class="${s.markdownMode === "render" ? "on" : ""}">表示</span>
            <span data-md-mode="split" class="${s.markdownMode === "split" ? "on" : ""}">左右に並べる</span>
          </span>
        </div>
        <div class="pub-md-panes">
          ${s.markdownMode !== "render" ? `<pre class="pub-md-raw">${esc(s.markdownRaw)}</pre>` : ""}
          ${s.markdownMode !== "raw" ? `<div class="pub-md-rendered">${sanitized}</div>` : ""}
        </div>
      </div>`;
      body.onclick = (e) => {
        const mode = (e.target as HTMLElement).closest<HTMLElement>("[data-md-mode]")?.dataset.mdMode as "raw" | "render" | "split" | undefined;
        if (mode) {
          s.markdownMode = mode;
          void loadAndRender();
        }
      };
    }
  };

  if (!support.available && s.source !== "FixedBuild") {
    renderUnsupported();
  } else {
    await loadAndRender();
  }
};
