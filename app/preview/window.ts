// A preview in its own window (docs/adr/0010). The text follows the shown
// sheets in the main window. The pages window follows its own project.
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api } from "../api.ts";
import { normalize } from "../config.ts";
import { applyTheme, mountAppearance } from "../theme.ts";
import { setUiState, windowUiState } from "../uistate.ts";
import { autoDpi } from "./pages.ts";
import { bindPreviewCopy, previewCopyButton } from "./copy.ts";
import { loadZoom, onWheelZoom, prepareMarkdownHtml, preparePages, preparePlain, previewPane, renderHint, saveZoom, zoomByClick, zoomControls } from "./render.ts";
import { createPreviewFeed, plainFocus, previewKey } from "./update.ts";
import { recheckedHtml } from "./xhtmldom.ts";
import { joinTabWindow } from "../tab-window.ts";
import type { PagesNotice, PlainNotice } from "./mount.ts";

/** `session`: the preview tab moved here (docs/adr/0175); the window can give it back. */
export const startPreviewWindow = async (view: "pages" | "plain", project: string, workspace: string, session = "") => {
  const config = normalize(JSON.parse(await api.configLoad().catch(() => "{}")));
  applyTheme(config);
  mountAppearance(config);
  setUiState(windowUiState(config.ui, (part) => void emit("aleph:ui", part)));
  const app = document.getElementById("app")!;
  app.innerHTML = `<div class="pwin"><div class="phead" data-tauri-drag-region></div><div class="pbody"></div></div>`;
  const head = app.querySelector<HTMLElement>(".phead")!;
  const body = app.querySelector<HTMLElement>(".pbody")!;
  let error = "";
  let busy = true;
  let zoom = loadZoom();
  let got: PagesNotice["pages"];
  const drawHead = () => {
    head.innerHTML = `<span>${view === "pages" ? "ページ" : "本文"}</span><small data-preview-status></small><span class="sp"></span>${view === "pages" ? zoomControls(zoom) : previewCopyButton}`;
    const status = head.querySelector<HTMLElement>("[data-preview-status]")!;
    status.classList.toggle("ng", !!error);
    status.title = error;
    status.textContent = error ? "更新できませんでした" : busy ? "更新しています…" : "";
  };
  const updates = previewPane(body, (failure, empty) => {
    error = String(failure);
    busy = false;
    if (empty) renderHint(body, error, true);
    drawHead();
  });
  let closed = false;
  const cleanup: (() => void)[] = [updates.close];
  if (view === "plain") cleanup.push(bindPreviewCopy(head, body));
  window.addEventListener("pagehide", () => {
    closed = true;
    cleanup.splice(0).forEach((off) => off());
  }, { once: true });
  const keep = async (registration: Promise<UnlistenFn>) => {
    const off = await registration;
    if (closed) off();
    else cleanup.push(off);
  };
  drawHead();
  renderHint(body, "待っています…");
  if (session) await joinTabWindow(session, () => ({ kind: "preview", mode: view }));

  if (view === "plain") {
    const take = createPreviewFeed((target) => target.mode === "plain");
    let contentKey = "";
    await keep(listen<PlainNotice>("aleph:plain", ({ payload: { target, generation, sections, markdownHtml, error: problem } }) => {
      const ready = !!sections || typeof markdownHtml === "string" || problem !== undefined;
      if (!take(target, generation, ready)) return;
      error = "";
      busy = !ready;
      drawHead();
      if (!ready) {
        updates.select(target, generation);
        return;
      }
      const revision = JSON.stringify([previewKey(target), sections, markdownHtml, problem]);
      if (problem === undefined && revision === contentKey && updates.followDisplayed(target, generation)) return;
      contentKey = revision;
      void updates.request(target, generation, async () => {
        if (problem !== undefined) throw new Error(problem);
        if (typeof markdownHtml === "string") {
          const path = plainFocus(target);
          if (path) return prepareMarkdownHtml(body, () => recheckedHtml(markdownHtml, workspace), target.vertical, path);
        }
        // Another window sent the HTML: checked again before it is drawn (docs/adr/0208).
        return preparePlain(body, (sections ?? []).map((s) => ({
          path: String(s.path), title: String(s.title), html: recheckedHtml(String(s.html), workspace),
        })), target.vertical);
      });
    }));
    if (!closed) await emit("aleph:plain-want", { project, workspace });
    return;
  }

  const viewport = () => ({ width: body.clientWidth, ratio: devicePixelRatio, zoom });
  const sharpen = () => {
    if (!busy && !error && got?.ok && config.dpi === 0 && autoDpi({ ...viewport(), inches: got.inches }) > got.dpi)
      void emit("aleph:pages-want", { project, workspace, viewport: viewport() });
  };
  const setZoom = (z: number) => {
    zoom = z;
    saveZoom(z);
    drawHead();
    body.querySelector<HTMLElement>(".pview.pages")?.style.setProperty("--zoom", String(z));
    sharpen();
  };
  head.onclick = (e) => {
    const z = zoomByClick(e.target as HTMLElement, zoom);
    if (z !== null) setZoom(z);
  };
  cleanup.push(onWheelZoom(body, () => zoom, setZoom));
  let timer = 0;
  const resize = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = window.setTimeout(sharpen, 300);
  });
  resize.observe(body);
  cleanup.push(() => { clearTimeout(timer); resize.disconnect(); });
  const take = createPreviewFeed((target) => target.mode === "pages" && target.project === project && target.workspace === workspace);
  await keep(listen<PagesNotice>("aleph:pages", ({ payload: { target, generation, pages, error: problem } }) => {
    const ready = !!pages || problem !== undefined;
    if (!take(target, generation, ready)) return;
    error = "";
    busy = true;
    drawHead();
    if (!ready) return void updates.select(target, generation);
    void updates.request(target, generation, async () => {
      if (problem !== undefined) throw new Error(problem);
      const content = await preparePages(body, pages!.pngs, () => zoom, pages!);
      return {
        ...content,
        mount: () => {
          const fonts = content.mount();
          got = pages;
          busy = false;
          drawHead();
          return Promise.resolve(fonts).then(sharpen);
        },
      };
    });
  }));
  if (!closed) await emit("aleph:pages-want", { project, workspace, viewport: viewport() });
};
