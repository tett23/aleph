// Building a project from Aleph (docs/adr/0058): the toolbar's button and its
// popup, the commands, the status item, and the diagnostics for the bottom panel.
import { api, type OutputFontChoice, type OutputFontReview } from "./api.ts";
import { createBuildLogs, revealBuild, revealBuildAction, type BuildOutputFile } from "./buildlog.ts";
import type { PublicationFormat } from "./preview/publication.ts";
import { withBuildDir } from "./buildlock.ts";
import { addCommands } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { EXPORT_STATES_PLACE } from "./exportstates.ts";
import { exportStates, placeExportStates } from "./exportstatesmount.ts";
import { canPermit, fontRows, leftOver, type FontRow } from "./fontpermission-model.ts";
import { fontList, permissionsDialog, termsForm, type Opener } from "./fontpermission.ts";
import { h } from "./icons.ts";
import { missingFontReruns } from "./libpanel.ts";
import { basename } from "./path.ts";
import { fromGolem, type Problem } from "./problems.ts";
import type { Diagnostic } from "./diag/parse.ts";
import { withFirstAt } from "./frame-overflow.ts";
import {
  buildArgs,
  buildStatus,
  buildTargets,
  createRunner,
  describeVersion,
  isNamedPdfTarget,
  marksApply,
  MARKS,
  PROFILES,
  readBuildOptions,
  readBuildResult,
  type BuildOptions,
  type BuildResult,
} from "./projectbuild.ts";
import { shownDoc } from "./store.ts";
import { uiState } from "./uistate.ts";
import { choiceDialog } from "./ui/dom.ts";
import { dismissOnOutside } from "./ui/dismiss.ts";
import { notifications, waitNotice } from "./ui/notices.ts";
import { SPINNER, waitClock, waitTextHtml, writeSeconds, type WaitHandle, type WaitMark } from "./waiting.ts";
import type { Clock } from "./notify.ts";
import { reloadTree } from "./ui/tree.ts";

const KEY = "buildOptions";
const results = new Map<string, BuildResult>();
export const buildLogs = createBuildLogs();

/** G07139 with the line and character of its first unplaced character, read from the source the build used (docs/adr/0239). */
const locateOverflows = (project: string, items: Diagnostic[]): Promise<Diagnostic[]> =>
  Promise.all(items.map(async (d) => d.overflow?.first && d.span
    ? { ...d, overflow: withFirstAt(await api.readText(`${project}/${d.span.file}`).catch(() => ""), d.overflow) }
    : d));

/** The last build's diagnostics of a project, for the bottom panel. */
export const buildProblems = (project: string): Problem[] => fromGolem(project, "build", results.get(project)?.items ?? []);

const LABEL: Record<string, string> = { all: "すべて", none: "なし", japanese: "日本式", western: "西洋式" };
const seg = <T extends string>(name: string, list: T[], on: T) =>
  `<span class="seg" data-opt="${name}">${list.map((v) => `<span data-v="${v}" class="${v === on ? "on" : ""}">${esc(LABEL[v] ?? v)}</span>`).join("")}</span>`;

/** Today as YYYY-MM-DD, in the writer's time zone. */
const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};

/** `clock`: of the waits (docs/adr/0354); the tests move it. */
export const mountProjectBuild = (ctx: Ctx, clock: Clock = waitClock) => {
  /** The marks of the builds that take long, by project. */
  const marks = new Map<string, WaitMark>();
  /** The mark of a build in the status bar, which is drawn again only when the mark comes and goes. */
  const markStatus = (project: string, mark: WaitMark | null) => {
    const shown = marks.has(project);
    if (mark) marks.set(project, mark);
    else marks.delete(project);
    if (shown !== !!mark) return ctx.refresh(["status"]);
    const item = mark && shownDoc(ctx.store.get())?.project === project && document.querySelector<HTMLElement>('.status-bar [data-status="build"]');
    if (item) writeSeconds(item, mark);
  };
  const namedPdfOutputs = async (project: string): Promise<string[]> => {
    const manifest = await api.readText(`${project}/manifest.toml`).catch(() => "");
    if (!manifest) return [];
    return (await api.manifestSettings(manifest).catch(() => ({ pdfOutputs: [] }))).pdfOutputs ?? [];
  };
  const optionsFor = async (project: string) => readBuildOptions(uiState().get<unknown>(KEY, {}), await namedPdfOutputs(project));
  // the toolbar's build button and the commands follow the shown sheet (docs/adr/0087, docs/adr/0344)
  const projectNow = () => shownDoc(ctx.store.get())?.project ?? null;

  const reviewing = new Set<string>();
  /** The fonts of the output as ktav judges them now, with a notice while it works. */
  const judgedFonts = async (project: string, args: string[], editions = false) => {
    const key = `build:fonts:${project}`;
    ctx.notify({ message: editions ? "ktav にあるフォントの版を検索中…" : "出力フォントを照合中…", key, sticky: true });
    try {
      return await withBuildDir(project, () => api.reviewOutputFonts(project, args, editions));
    } finally {
      notifications().dismissKey(key);
    }
  };
  /** Asks for the edition of each font with candidates; whether they were kept. */
  const chooseEditions = async (project: string, args: string[], listed: OutputFontReview[]): Promise<boolean> => {
    const fonts = listed.some((row) => row.candidates.length > 0) ? listed : await judgedFonts(project, args, true);
    const selectable = fonts.filter((row) => row.candidates.length > 0);
    if (selectable.length === 0) {
      const missing = fonts[0];
      throw new Error(`error[A03014]: 「${missing.path}」（フェイス ${missing.face}）に一致する版がありません。使う版を共有ライブラリに登録してください`);
    }
    const selections: OutputFontChoice[] = [];
    const summary: string[] = [];
    for (const { path, face, sha256, candidates, documents, selected } of selectable) {
      const label = `${path}（フェイス ${face}）`;
      const descriptions = candidates.map((font) => {
        const saved = font.id === selected ? "（現在の選択）" : "";
        const notices = font.licenses.map((doc) => basename(doc.path)).join("、");
        return [describeVersion(font) + saved, notices].filter(Boolean).join(" · ");
      });
      const index = candidates.length === 1 ? 0
        : await choiceDialog(label, "ktav のフォントの版を選んでください", descriptions);
      if (index === null) return false;
      selections.push({ path, face, sha256, id: candidates[index].id });
      const attachment = documents.length ? `添付文書　${documents.join("、")}` : "";
      summary.push([label, descriptions[index], attachment].filter(Boolean).join("\n"));
    }
    const message = `${summary.join("\n\n")}

出力時に形式ごとの許諾を確認します。`;
    if (await choiceDialog("出力フォントの版を確定", message, ["確定"]) === null) return false;
    await withBuildDir(project, () => api.rememberOutputFonts(project, args, selections));
    ctx.toast("出力フォントの版を確定しました");
    return true;
  };
  const opener = (project: string): Opener => ({
    reveal: (path) => reveal(`${project}/${path}`),
    url: (url) => void api.openUrl(url).catch((error) => ctx.notify({ message: String(error), level: "error", sticky: true })),
  });
  /** Reads the terms of a row and saves its permissions; what the list says next, or null when nothing changed. */
  const permit = async (project: string, args: string[], asked: FontRow, refresh: () => Promise<FontRow[]>): Promise<string | null> => {
    let row = asked;
    let notice = "";
    for (;;) {
      const inputs = await termsForm(row, basename(project), today(), opener(project), notice);
      if (inputs === null) return null;
      const added = await withBuildDir(project, () => api.addOutputFontPermissions(project, args, inputs));
      if (added.kind === "saved") {
        ctx.toast("許可を保存しました");
        return "";
      }
      const left = `${added.saved} 件の許可を保存しました。${leftOver(row, inputs, added.saved)}の許可は保存していません。`; // ADR 0376: no code
      if (added.reason.kind === "refused") return `${left}${added.reason.text}`;
      notice = `規約が、表示した後に変わりました。もう一度読んでください。${added.saved ? left : ""}`;
      const again = (await refresh()).find((next) => canPermit(next) && next.name === row.name && next.folder === row.folder);
      if (!again) return notice;
      row = again;
    }
  };
  const reviewFonts = async (project: string) => {
    if (reviewing.has(project)) return;
    reviewing.add(project);
    try {
      const args = buildArgs(await optionsFor(project));
      let fonts = await judgedFonts(project, args);
      const refresh = async () => fontRows(fonts = await judgedFonts(project, args));
      let notice = "";
      while (fonts.length > 0) {
        const action = await fontList(fontRows(fonts), basename(project), notice);
        notice = "";
        if (action === null) return;
        if (action.kind === "editions") {
          if (await chooseEditions(project, args, fonts)) await refresh();
        } else if (action.kind === "terms") {
          const said = await permit(project, args, action.row, refresh);
          if (said === null) continue;
          notice = said;
          await refresh();
        } else {
          const ids = await permissionsDialog(action.row, opener(project));
          if (ids === null) continue;
          await withBuildDir(project, async () => {
            for (const id of ids) await api.revokeOutputFontPermission(project, id);
          });
          ctx.toast("許可を取り消しました");
          await refresh();
        }
      }
      ctx.toast("この出力に含まれるフォントファイルはありません");
    } catch (error) {
      ctx.notify({ message: error instanceof Error ? error.message : String(error), level: "error", sticky: true });
    } finally {
      reviewing.delete(project);
    }
  };

  const run = createRunner(async (project) => {
    const place = waitNotice(`build:${project}`, clock, (mark) => markStatus(project, mark));
    try {
      await buildProject(project, place.begin("queue", "none"));
    } finally {
      place.close();
    }
  });
  const buildProject = async (project: string, wait: WaitHandle) => {
    const started = performance.now();
    const named = await namedPdfOutputs(project);
    const options = readBuildOptions(uiState().get<unknown>(KEY, {}), named);
    const args = buildArgs(options);
    const pending = buildLogs.run(project, args, () => withBuildDir(project, () => {
      wait.stage("build");
      return api.exportBuild(project, args);
    }));
    ctx.refresh(["status", "bottomPanel"]);
    const o = await pending;
    exportStates.exported(project);
    const read = readBuildResult(o.code, o.stderr, o.stdout, project);
    const r: BuildResult = { ...read, items: await locateOverflows(project, read.items), seconds: (performance.now() - started) / 1000 };
    results.set(project, r);
    const buildTree = await api.listTree(`${project}/build`, { showHidden: false, showIgnored: true }).catch(() => []);
    const outputs: BuildOutputFile[] = [];
    const collectOutputs = (entries: typeof buildTree) => {
      for (const entry of entries) {
        if (entry.dir) collectOutputs(entry.children);
        else {
          const rel = entry.path.slice(project.length + 1);
          let format: PublicationFormat | null = null;
          if (entry.path.endsWith(".pdf")) format = entry.path.includes("screen") ? "Pdf17" : "PdfX4";
          else if (entry.path.endsWith(".epub")) format = "Epub33";
          else if (entry.path.endsWith(".pptx")) format = "Pptx";
          else if (entry.path.endsWith(".md")) format = "Markdown";
          if (format) outputs.push({ path: entry.path, format, label: rel });
        }
      }
    };
    collectOutputs(buildTree);
    buildLogs.setOutputs(project, outputs);
    // the outputs show in the tree's build/ (docs/adr/0077)
    await reloadTree(ctx);
    ctx.refresh(["status", "bottomPanel", "sidebar"]);
    const errors = r.items.filter((d) => d.severity === "error").length;
    const open = [{ label: "下部パネルを開く", run: () => ctx.statusActions.problems?.(ctx) }];
    if (r.failed) {
      const reason = o.code === -1 ? r.items[0]?.message : undefined;
      if (reason) {
        const actions = [{ label: "出力フォントを確認…", run: () => void reviewFonts(project) }, ...open];
        ctx.notify({ message: reason, level: "error", sticky: true, actions, key: `build:${project}` });
      }
      else ctx.notify({ message: "error[A03012]: ビルドできませんでした。「下部パネルを開く」でビルドログを確かめてください", level: "error", sticky: true, actions: open, key: `build:${project}` });
    }
    else if (errors) ctx.notify({ message: `error[A03013]: ビルドでエラーが ${errors} 件あります。「下部パネルを開く」で問題を確かめて直してください`, level: "error", sticky: true, actions: open, key: `build:${project}` });
    else {
      // in place of the wait, or of the last build's failure, which no longer holds
      ctx.notify({ message: `ビルドしました（${r.seconds.toFixed(1)} 秒）`, actions: [revealBuildAction(project, revealBuilt)], key: `build:${project}` });
    }
    // the target and the names of the build's start: the settings may have changed since (docs/adr/0348)
    if (o.code === 0 && (options.target === "pdf" || isNamedPdfTarget(options.target))) ctx.pdfBuilt?.(project, options.target, named);
    if (r.failed || errors) ctx.statusActions.problems?.(ctx);
  };

  const build = () => {
    const p = projectNow();
    if (!p) return ctx.toast("Golem のプロジェクトのシートを開いてから実行してください");
    void run(p);
  };
  const reveal = (path: string) => void api.revealPath(path).catch((error) => ctx.notify({ message: String(error), level: "error", sticky: true }));
  const revealBuilt = (path: string) => void revealBuild(path, { exists: api.exists, reveal, tell: (message) => ctx.toast(message) });

  // the popup under the toolbar's button
  let popup: HTMLElement | null = null;
  let stopPopupDismiss: (() => void) | null = null;
  const closePopup = () => {
    stopPopupDismiss?.();
    stopPopupDismiss = null;
    popup?.remove();
    exportStates.show("popup", null);
    popup = null;
  };
  const openPopup = async () => {
    const project = projectNow();
    const anchor = document.querySelector<HTMLElement>('.toolbar [data-toolbar="build"]');
    if (!project) return ctx.toast("Golem のプロジェクトのシートを開いてから実行してください");
    closePopup();
    const named = await namedPdfOutputs(project);
    closePopup();
    const targets = buildTargets(named);
    const currentOptions = () => readBuildOptions(uiState().get<unknown>(KEY, {}), named);
    const draw = (o: BuildOptions) => {
      popup!.innerHTML = `<h4>ビルド<small>${esc(basename(project))}</small></h4>
        <div class="row"><label>ターゲット</label>${seg("target", targets, o.target)}</div>
        <div class="row"><label>プロファイル</label>${seg("profile", PROFILES, o.profile)}</div>
        ${marksApply(o) ? `<div class="row"><label>トンボ</label>${seg("marks", MARKS, o.marks)}</div>` : ""}
        ${EXPORT_STATES_PLACE}
        <div class="btns"><span class="btn" data-act="fonts">出力フォントを確認…</span><span class="btn" data-act="reveal">build/ を Finder で表示</span><span class="btn pri" data-act="build">ビルド（⇧⌘B）</span></div>`;
      placeExportStates("popup", popup!, project);
    };
    popup = h(`<div class="buildpop" tabindex="-1"></div>`);
    document.body.append(popup);
    draw(currentOptions());
    const r = anchor?.getBoundingClientRect();
    const w = popup.offsetWidth;
    Object.assign(popup.style, r ? { top: `${r.bottom + 6}px`, left: `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px` } : { top: "48px", right: "16px" });
    // presses are taken at mouseup, like the menus (docs/adr/0058): near the overlay title bar the
    // mousedown can arrive after the mouseup; mousedown only keeps the focus where it is
    const within = (e: MouseEvent, el: Element | null | undefined) => {
      const r = el?.getBoundingClientRect();
      return !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    };
    popup.addEventListener("mousedown", (e) => e.button === 0 && e.preventDefault());
    popup.addEventListener("mouseup", (e) => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      const v = t.closest<HTMLElement>("[data-v]");
      const opt = t.closest<HTMLElement>("[data-opt]")?.dataset.opt;
      if (v && opt) {
        const next = { ...currentOptions(), [opt]: v.dataset.v };
        uiState().set(KEY, next);
        return draw(readBuildOptions(next, named));
      }
      const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act === "reveal") return revealBuilt(`${project}/build`);
      if (act === "fonts") {
        closePopup();
        void reviewFonts(project);
      }
      if (act === "build") {
        closePopup();
        void run(project);
      }
    });
    popup.focus();
    // a press anywhere but on the popup or its button closes it; judged by where it is, not by its target
    stopPopupDismiss = dismissOnOutside({
      inside: popup,
      anchor,
      isInside: (e) => within(e, popup) || within(e, anchor),
      // a mouseup at (-1, -1) arrives with a press on the popup's button: not a press outside
      ignorePress: (e) => e.clientX < 0 || e.clientY < 0,
      onDismiss: closePopup,
    });
  };

  // the toolbar's button (drawn by the shell when the sheet is in a project)
  ctx.statusActions.buildOptions = () => (popup ? closePopup() : void openPopup());
  missingFontReruns.set("build", (_c, project) => run(project));

  ctx.status.push((s) => {
    const project = shownDoc(s)?.project;
    if (!project) return "";
    const mark = marks.get(project);
    const st = buildStatus(results.get(project) ?? null, !!mark);
    if (!st) return "";
    const text = mark ? `${SPINNER}<span>${waitTextHtml({ text: st.text, seconds: mark.seconds })}</span>` : esc(st.text);
    return `<span class="chk ${mark ? "wait-mark" : st.cls}" data-status="build" title="ビルドログを開く">${text}</span>`;
  });

  addCommands(
    ctx.commands,
    { id: "project.build", label: "ビルド", icon: "hammer", keys: ["Mod-Shift-b"], menu: true, when: (s) => !!shownDoc(s)?.project, run: build },
    { id: "project.reviewOutputFonts", label: "出力フォントを確認…", icon: "hammer", when: (s) => !!shownDoc(s)?.project, run: () => {
      const project = projectNow();
      if (project) void reviewFonts(project);
    } },
    { id: "project.buildOptions", label: "ビルドの設定", icon: "hammer", when: (s) => !!shownDoc(s)?.project, run: openPopup },
  );
};
