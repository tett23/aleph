// A preview in its own window (docs/adr/0010). The text follows the shown
// sheets in the main window. The pages window follows its own project.
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api } from "../api.ts";
import { normalize } from "../config.ts";
import { reasonOf, withCause } from "../messages.ts";
import { applyTheme, mountAppearance } from "../theme.ts";
import { setUiState, windowUiState } from "../uistate.ts";
import { mountSelectMenus } from "../ui/select-menu.ts";
import { bookChange, bookClick, bookControls, bookView, newBookSettings, TRIM_FAILED } from "./book.ts";
import { prepareBook3d } from "./book3d-host.ts";
import { autoDpi, detailDpi, type DpiInput } from "./pages.ts";
import { pageFit, watchFit } from "./page-fit.ts";
import { bindPreviewCopy, previewCopyButton } from "./copy.ts";
import { fitPages, layoutBookPages, loadZoom, onWheelZoom, prepareMarkdownHtml, preparePages, preparePlain, previewPane, renderFailure, saveZoom, zoomByClick, zoomControls } from "./render.ts";
import { createPreviewFeed, followedPath, previewKey, type PreviewTarget } from "./update.ts";
import { recheckedHtml } from "./xhtmldom.ts";
import { joinTabWindow } from "../tab-window.ts";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { waitClock, type WaitNotice } from "../waiting.ts";
import { createToldWaits, loadingSince, previewWait, subject, waitedFor, type Content, type Loading, type Subject } from "./preview-wait.ts";
import type { PagesNotice, PagesWant, PlainNotice } from "./mount.ts";

/** `session`: the preview tab moved here (docs/adr/0175); the window can give it back. */
export const startPreviewWindow = async (view: "pages" | "plain", project: string, workspace: string, session = "") => {
  const config = normalize(JSON.parse(await api.configLoad().catch(() => "{}")));
  applyTheme(config);
  mountAppearance(config);
  setUiState(windowUiState(config.ui, (part) => void emit("aleph:ui", part)));
  const app = document.getElementById("app")!;
  app.innerHTML = `<div class="pwin"><div class="phead" data-tauri-drag-region></div><div class="wait-box"><div class="pbody"></div></div></div>`;
  const head = app.querySelector<HTMLElement>(".phead")!;
  const body = app.querySelector<HTMLElement>(".pbody")!;
  let error = "";
  let busy = true;
  let zoom = loadZoom();
  let got: PagesNotice["pages"];
  type Shown = NonNullable<PagesNotice["pages"]>;
  let received: { data: Shown; target: PreviewTarget; generation: number } | null = null;
  let localGeneration = 0;
  let requested = "";
  const book = newBookSettings();
  const drawHead = () => {
    const binding = received?.data.binding ?? got?.binding ?? null;
    const mode = bookView(book, binding);
    const trimFailed = mode.trim && got?.trimmed && !got.trimmed.ok;
    const bookIssue = trimFailed ? TRIM_FAILED + (mode.status ? "。 " + mode.status : "") : "";
    head.innerHTML = `<span>${view === "pages" ? "ページ" : "本文"}</span><small data-preview-status></small><span class="sp"></span>${view === "pages" ? bookControls(book, binding, bookIssue, { allow3d: true }) + (mode.book3d ? "" : zoomControls(zoom)) : previewCopyButton}`;
    mountSelectMenus(head);
    const status = head.querySelector<HTMLElement>("[data-preview-status]")!;
    status.classList.toggle("ng", !!error);
    status.title = error;
    status.textContent = error ? "更新できませんでした" : ""; // ADR 0189: not an error text
  };
  // The waits of this window (docs/adr/0354): those the main window tells, the content on its way into the pane, and
  // the time since something was asked of the main window until it says what is being done.
  const wait = previewWait(body);
  const told = createToldWaits();
  let asking: number | null = waitClock.now();
  let load: Loading | null = null;
  let of: Subject = subject([workspace, project, view]);
  /** The project whose text the main window shows; the pages window keeps its own. */
  let followed = { workspace, project };
  const follow = () => {
    const build = told.of(followed);
    const redraw = view === "pages" ? told.own() : null;
    const waited = waitedFor(of, { build, load, redraw: redraw && { ...redraw, typeset: wait.content()?.typeset ?? "" } });
    wait.show(waited ?? (asking === null ? null : { of, brings: null, since: asking, stage: "load" }));
  };
  /**
   * When the wait for content that has just come began: this ends what was told of it, and what was asked.
   * `own`: the wait that this window's own images end.
   */
  const arrived = (own?: number) => {
    const since = (own !== undefined ? told.takeOwn(own) : told.take(followed))?.since ?? asking ?? undefined;
    asking = null;
    return since;
  };
  /** Loads content into the pane; `brought` is when the wait for it began, if it came from the main window. */
  const request = (target: PreviewTarget, generation: number, shows: Content, brought: number | undefined, prepare: Parameters<typeof updates.request>[2]) => {
    const mine: Loading = { content: shows, since: loadingSince(load, shows, brought, waitClock.now()) };
    load = mine;
    follow();
    const ended = () => {
      if (load !== mine) return;
      load = null;
      follow();
    };
    void updates.request(target, generation, async () => {
      const next = await prepare();
      return {
        ...next,
        mount: () => {
          const ready = next.mount();
          wait.has(shows);
          ended();
          return ready;
        },
      };
    }).then(ended);
  };
  const updates = previewPane(body, (failure, empty) => {
    error = reasonOf(failure);
    busy = false;
    if (empty) {
      renderFailure(body, withCause("error[A03015]: プレビューを更新できませんでした。シートの問題を直して保存すると、組みなおします", ""), error);
      wait.has(null);
    }
    drawHead();
  });
  let closed = false;
  const cleanup: (() => void)[] = [updates.close, wait.close];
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
  follow();
  if (session) await joinTabWindow(session, () => ({ kind: "preview", mode: view }));

  const label = getCurrentWindow().label;
  await keep(listen<WaitNotice>("aleph:wait", ({ payload }) => {
    if (payload.mode !== view || !told.hear(payload, label, waitClock.now())) return;
    // the main window has answered, or has gone and does not
    if (!payload.project || (payload.project === followed.project && payload.workspace === followed.workspace)) asking = null;
    follow();
  }));

  if (view === "plain") {
    const take = createPreviewFeed((target) => target.mode === "plain");
    let contentKey = "";
    await keep(listen<PlainNotice>("aleph:plain", ({ payload: { target, generation, sections, markdownHtml, error: problem } }) => {
      const ready = !!sections || typeof markdownHtml === "string" || problem !== undefined;
      if (!take(target, generation, ready)) return;
      error = "";
      busy = !ready;
      drawHead();
      followed = { workspace: target.workspace, project: target.project };
      of = subject([target.workspace, target.project, "plain"], target.paths);
      if (!ready) {
        load = null;
        asking = waitClock.now();
        updates.select(target, generation);
        return follow();
      }
      const brought = arrived();
      const revision = JSON.stringify([previewKey(target), sections, markdownHtml, problem]);
      if (problem === undefined && revision === contentKey && updates.followDisplayed(target, generation)) return follow();
      contentKey = revision;
      request(target, generation, { of, typeset: JSON.stringify([sections, markdownHtml]) }, brought, async () => {
        if (problem !== undefined) throw new Error(problem);
        if (typeof markdownHtml === "string") {
          const path = followedPath(target);
          if (path) return prepareMarkdownHtml(body, () => recheckedHtml(markdownHtml, workspace), target.vertical, path);
        }
        // the images are where Rust places the text's preview, not where the other window says (docs/adr/0377)
        const previews = await api.pagePreviewDir(target.project, { kind: "html" }).then((dir) => [dir], () => []);
        // Another window sent the HTML: checked again before it is drawn (docs/adr/0208).
        return preparePlain(body, (sections ?? []).map((s) => ({
          path: String(s.path), title: String(s.title), html: recheckedHtml(String(s.html), workspace, ...previews),
        })), target.vertical);
      });
    }));
    if (!closed) await emit("aleph:plain-want", { project, workspace });
    return;
  }

  const viewport = () => ({ width: body.clientWidth, ratio: devicePixelRatio, zoom });
  /** What the dpi of `data` in this window comes from (docs/adr/0349). */
  const inputOf = (data: Shown): DpiInput => {
    const { facing, trim } = bookView(book, data.binding);
    const shows = trim && data.trimmed?.ok !== false;
    return { ...viewport(), facing: facing && shows, inches: shows ? data.trim.inches : data.inches, fixed: config.dpi };
  };
  let asked = "";
  /** Whether the images shown were drawn for this window alone. */
  let own = false;
  const askForPages = () => {
    const { facing, trim } = bookView(book, got?.binding ?? null);
    void emit("aleph:pages-want", { project, workspace, viewport: viewport(), trim, facing, viewer: label } satisfies PagesWant);
  };
  /** Asks for images of its own when those shown are not of the dpi this window wants; the same wish only once. */
  const compare = () => {
    if (busy || error || !got?.ok || body.clientWidth <= 0) return;
    const view = bookView(book, got.binding);
    if (view.book3d) return;
    const input = inputOf(got);
    const dpi = autoDpi(input);
    const wish = JSON.stringify([got.typeset, input, dpi, view.trim]);
    if (!(view.trim && !got.trimmed) && dpi === got.dpi) asked = "";
    else if (wish !== asked && (view.trim && !got.trimmed || config.dpi === 0)) {
      asked = wish;
      askForPages();
    }
  };
  const fit = () => {
    if (!got || body.clientWidth <= 0) return;
    const drawn = body.querySelector<HTMLElement>(":scope > .pages")?.dataset.trimmed === "true" ? got.trimmed : got;
    if (drawn) fitPages(body, pageFit(inputOf(got), drawn.dpi, drawn.sizes));
  };
  const watch = watchFit(body, () => String(zoom), fit, compare);
  cleanup.push(watch.close);
  const drawPages = (brought?: number) => {
    if (!received) return;
    const { data, target, generation } = received;
    const view = bookView(book, data.binding);
    const isTrimmed = view.trim && !!data.trimmed?.ok;
    const drawn = isTrimmed ? data.trimmed! : data;
    body.classList.toggle("pages-pane", !view.book3d);
    if (!view.book3d) layoutBookPages(body, { settings: book, binding: data.binding }, data.trim.inches);
    const key = JSON.stringify([generation, isTrimmed, view.book3d]);
    if (key === requested) return;
    requested = key;
    request(target, ++localGeneration, { of, typeset: String(data.typeset) }, brought, async () => {
      if (view.book3d) {
        const content = await prepareBook3d(body, {
          project,
          pdfPath: data.pdf,
          dpi: detailDpi({ ...viewport(), inches: data.inches, fixed: config.dpi }, data.dpi),
          binding: view.binding ?? "left",
          gutterWidth: book.gutterWidth,
        });
        return {
          ...content,
          mount: () => {
            content.mount();
            got = data;
            busy = false;
            drawHead();
          },
        };
      }
      const content = await preparePages(body, { paths: drawn.pngs, sizes: drawn.sizes, dpi: drawn.dpi }, () => pageFit(inputOf(data), drawn.dpi, drawn.sizes),
        isTrimmed ? data.trim : data, { settings: book, binding: data.binding, trimmed: isTrimmed });
      return {
        ...content,
        mount: () => {
          const fonts = content.mount();
          got = data;
          busy = false;
          drawHead();
          return Promise.resolve(fonts).then(compare);
        },
      };
    });
  };
  const changeBook = () => {
    drawHead();
    drawPages();
    compare();
  };
  const setZoom = (z: number) => {
    zoom = z;
    saveZoom(z);
    drawHead();
    watch.changed();
  };
  head.onclick = (e) => {
    const target = e.target as HTMLElement;
    if (bookClick(target, book)) return changeBook();
    const z = zoomByClick(target, zoom);
    if (z !== null) setZoom(z);
  };
  head.onchange = (e) => { if (bookChange(e.target as HTMLElement, book)) changeBook(); };
  cleanup.push(onWheelZoom(body, () => zoom, setZoom));
  /** What the next pages are of, as far as the main window has said. */
  let coming: { composeMode?: string; pdfTarget?: string; paths: readonly string[] } = { paths: [] };
  const take = createPreviewFeed((target) => target.mode === "pages" && target.project === project && target.workspace === workspace);
  await keep(listen<PagesNotice>("aleph:pages", ({ payload: { target, generation, pages, viewer, error: problem, composeMode, pdfTarget, wait: ends } }) => {
    if (viewer && viewer !== label) return;
    // images drawn again for another view: this one keeps its own, or has some drawn before the shared files go
    if (!viewer && pages && received && pages.typeset === received.data.typeset) {
      if (pages.dpi !== received.data.dpi && !own) {
        own = true;
        askForPages();
      }
      return;
    }
    const ready = !!pages || problem !== undefined;
    if (!take(target, generation, ready)) return;
    error = "";
    busy = true;
    drawHead();
    coming = { composeMode: composeMode ?? coming.composeMode, pdfTarget: pdfTarget ?? coming.pdfTarget, paths: target.paths };
    of = subject([workspace, project, "pages", coming.composeMode, coming.pdfTarget], coming.paths);
    if (!ready) {
      received = null;
      requested = "";
      load = null;
      asking = waitClock.now();
      updates.select(target, ++localGeneration);
      return follow();
    }
    const brought = arrived(viewer ? ends : undefined);
    if (problem !== undefined || !pages) {
      received = null;
      requested = "";
      return request(target, ++localGeneration, { of, typeset: "" }, brought, async () => {
        if (problem !== undefined) throw new Error(problem);
        throw new Error("error[A03180]: ページの画像がないため、ページを表示できません。シートを保存して、組みなおしてください");
      });
    }
    received = { data: pages, target, generation };
    own = !!viewer;
    drawPages(brought);
  }));
  if (!closed) askForPages();
};
