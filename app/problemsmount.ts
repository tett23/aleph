// The bottom panel under the editor area (docs/adr/0055, names:
// docs/adr/0082): the problems tab with the open sheets' diagnostics and the project's
// check, lint and preflight, grouped by file; the notifications tab with their history
// (docs/adr/0064); the build log tab after a build (docs/adr/0069); and the assistant's tab
// (docs/adr/0081), whose element is kept across redraws so its field keeps what is typed.
// A problem with a code opens to its `golem explain` (docs/adr/0190). Plugins add
// tabs whose frames are kept while their tab is shown (docs/adr/0119).
import { api } from "./api.ts";
import { assistantTab, assistantView } from "./assistant/mount.ts";
import { emetReplView } from "./emet-repl.ts";
import { addCommands } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import { diagHooks, golemResults } from "./diag/mount.ts";
import { renderBuildLog } from "./buildlog.ts";
import type { PublicationFormat } from "./preview/publication.ts";
import { openFixedBuildPreview } from "./preview/publication-view.ts";
import { buildLogs, buildProblems } from "./projectbuildmount.ts";
import { migrateProblems } from "./migratemount.ts";
import { emetWasmProblems } from "./emet-wasm.ts";
import { stylePanelProblems } from "./stylepanel.ts";
import { esc } from "./esc.ts";
import { markdownHtml } from "./md.ts";
import { explainer, keptOpen, problemKey, problemRows, toggleOpen, type ProblemRow } from "./problem-explain.ts";
import { openProblem, problemClickDelay, problemLocation } from "./problem-navigation.ts";
import { overflowSummary, problemActions, restLocation } from "./frame-overflow.ts";
import { fontsFor, missingFontReruns } from "./libpanel.ts";
import { addGrammar, grammarButtonHtml } from "./colouring-grammars.ts";
import { dispatchMissingFontRowClick, missingFontButtonHtml } from "./missing-fonts.ts";
import { setFrameFocus } from "./preview/frame-marks.ts";
import { icon } from "./icons.ts";
import { countProblems, DEFAULT_HEIGHT, emptyText, filterGroups, fromEditor, fromGolem, groupProblems, nextFilter, panelHeight, problemsCopyText, problemSourceText, problemSeverityLabel, type Filter, type Problem } from "./problems.ts";
import { allDocs, shownDoc } from "./store.ts";
import { uiState } from "./uistate.ts";
import { copyText, notifications } from "./ui/notices.ts";
import { choiceDialog } from "./ui/dom.ts";
import { reloadTree } from "./ui/tree.ts";
import { noteRowHtml } from "./notice-html.ts";
import { extraPanelTabs } from "./ui/panel-tabs.ts";
import { badgeText, type Note } from "./notify.ts";

const SHOW = "showBottomPanel";
const HEIGHT = "bottomPanelHeight";
const TAB = "bottomPanelTab";
type BuiltIn = "problems" | "notifications" | "build-log" | "assistant" | "emet-repl";
/** A built-in tab, or the key of a tab another part adds. */
type Tab = BuiltIn | (string & {});
const KEPT: Tab[] = ["problems", "notifications", "assistant", "emet-repl"];

const SEV: Record<Problem["severity"], string> = { error: "circle-x", warning: "triangle-alert", info: "info" };

/** The open sheets' editor diagnostics. */
const editorProblems = (ctx: Ctx): Problem[] =>
  allDocs(ctx.store.get()).flatMap((d) => fromEditor(d.path, ctx.editors.get(d.path)?.diagnostics?.() ?? []));

const allProblems = (ctx: Ctx): Problem[] => {
  const project = shownDoc(ctx.store.get())?.project;
  // the style panel's trial passes its G07139 here (docs/adr/0254, docs/adr/0239)
  return [...editorProblems(ctx), ...emetWasmProblems(), ...(project ? [...golemResults(project).flatMap((r) => fromGolem(project, r.kind, r.items, r.stale)), ...buildProblems(project), ...migrateProblems(project), ...stylePanelProblems(project)] : [])];
};

// the counts beside the tab narrow the list to their severity, and clear it pressed again (docs/adr/0110)
const COUNTS: [Problem["severity"], string, "errors" | "warnings" | "others", string][] = [
  ["error", "circle-x", "errors", "エラー"],
  ["warning", "triangle-alert", "warnings", "警告"],
  ["info", "info", "others", "そのほか"],
];
const countsHtml = (c: ReturnType<typeof countProblems>, filter: Filter) =>
  COUNTS.map(([sev, ic, key, name]) =>
    `<span class="pc sev-${sev}${filter === sev ? " on" : ""}" data-sev="${sev}" title="${filter === sev ? "絞りこみを外す" : `${name}だけを出す`}">${icon(ic, 12)}${c[key]}</span>`,
  ).join("");

const LOADING = "説明を読み込んでいます…";

const toggleHtml = (r: ProblemRow) => {
  if (r.toggle === null) return "";
  const expanded = r.toggle === "open";
  const label = expanded ? "説明を閉じる" : "説明を開く";
  return `<button type="button" class="ptoggle" data-toggle="${esc(r.key)}" aria-expanded="${expanded}" aria-label="${label}" title="${label}"><span aria-hidden="true">${expanded ? "▾" : "▸"}</span></button>`;
};

/** "Show the following frames": the page preview marks this chain from its own typesetting (docs/adr/0239 I5). */
const showFrames = (ctx: Ctx, problem: Problem) => {
  const project = shownDoc(ctx.store.get())?.project;
  if (!project || !problem.overflow || !problem.file?.startsWith(project + "/")) return;
  setFrameFocus(project, { file: problem.file.slice(project.length + 1), origin: problem.overflow.origin });
  ctx.store.dispatch({ type: "showPreview", mode: "pages" });
  ctx.refresh(["previewTab"]);
};

/** "Open the rest": the first unplaced character selected, read from the source as it is on disk. */
const openRest = async (ctx: Ctx, problem: Problem) => {
  if (!problem.file || !problem.overflow) return;
  const at = restLocation(await api.readText(problem.file).catch(() => ""), problem.overflow);
  if (!at) return ctx.toast("残りの文字が今の原稿にありません。組みなおしてください");
  await openProblem(ctx, { file: problem.file, at });
};

/** G07139's chain, what is left and its buttons; only when its facts are all there (docs/adr/0239, docs/adr/0262 I2). */
const overflowHtml = (x: Problem) => {
  const o = x.overflow;
  const actions = problemActions(x);
  if (!o || !actions.frames) return "";
  const at = o.firstAt ? `、未配置の先頭は ${o.firstAt.line} 行 ${o.firstAt.char} 字目` : "";
  return `<small class="overflow-chain">${esc(overflowSummary(o) + at)}</small><button type="button" class="btn small" data-overflow-frames>続きの枠を確認</button>${
    actions.rest ? `<button type="button" class="btn small" data-overflow-rest>残りを開く</button>` : ""
  }`;
};

/** The project of a row: its open sheet's own, or the focused project that golem's results are of. */
const projectOf = (ctx: Ctx, problem: Problem): string | null => {
  const s = ctx.store.get();
  return allDocs(s).find((d) => d.path === problem.file)?.project ?? shownDoc(s)?.project ?? null;
};

/** "Add the grammar to the book": Rust plans and writes; then lint, and check for a row of check (docs/adr/0373). */
const addGrammarOf = (ctx: Ctx, problem: Problem) => {
  const target = projectOf(ctx, problem);
  if (!target || problem.language === undefined) return;
  void addGrammar({
    plan: api.colouringGrammarPlan,
    confirm: async (title, message) => (await choiceDialog(title, message, ["足す"], { escape: true })) === 0,
    apply: api.colouringGrammarApply,
    changed: (project) => diagHooks.changed([project]),
    reload: async () => {
      await reloadTree(ctx);
      ctx.refresh(["sidebar", "rightSidebar"]);
    },
    recheck: async (project, source) => {
      await diagHooks.recheck([project]);
      await missingFontReruns.get(source)?.(ctx, project);
    },
    toast: (text) => ctx.toast(text),
    failed: (message) => void ctx.notify({ message, level: "error", sticky: true }),
  }, target, problem.language, problem.source);
};

const rowHtml = (r: ProblemRow, g: number, i: number, explanation: string | null, hasProject: boolean, libraryDir: string, grammarButton: string) => {
  const x = r.problem;
  const location = problemLocation(x);
  const open = location?.at ? "診断の位置へ移動" : "診断のファイルを開く";
  return `<div class="pr sev-${x.severity}" data-g="${g}" data-i="${i}" title="${problemSeverityLabel[x.severity]}">${toggleHtml(r)}${icon(SEV[x.severity], 13)}<span class="msg">${esc(x.message)}</span><small>${esc(
    [problemSourceText(x), x.code].filter(Boolean).join(" "),
  )}${x.line !== null ? ` [${x.line}, ${x.col ?? 1}]` : ""}</small>${overflowHtml(x)}${missingFontButtonHtml(hasProject, x, libraryDir)}${grammarButton}${location ? `<button type="button" class="iconbtn problem-open" data-problem-open aria-label="${open}" title="${open}">${icon("arrow-up-right", 13)}</button>` : ""}</div>${
    r.explain ? `<div class="pexp" data-explain>${explanation ?? `<div class="pexp-loading">${LOADING}</div>`}</div>` : ""
  }`;
};

/** The Golem reload's: every kept explanation dropped (docs/adr/0190). */
const reloads = new Set<() => void>();
export const forgetExplanations = () => reloads.forEach((f) => f());

const time = (at: number) => new Date(at).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** A row of the history: keeps the notification's buttons until the user closes it or runs one (docs/adr/0303). */
const noteRow = (n: Note) => noteRowHtml(n, icon, time(n.at));

export const mountBottomPanel = (ctx: Ctx) => {
  let el: HTMLElement | null = null;
  let cancelSingleClick: (() => void) | undefined;
  let press: { row: HTMLElement; pointer: number; x: number; y: number; moved: boolean } | undefined;
  const rowAt = (target: HTMLElement) => target.closest<HTMLElement>(".pr[data-g]");
  const hasSelection = (host: HTMLElement) => {
    const selection = window.getSelection();
    return !!selection && !selection.isCollapsed && selection.rangeCount > 0 && selection.getRangeAt(0).intersectsNode(host);
  };
  const shortcutClick = (e: MouseEvent) => e.altKey || e.metaKey || e.ctrlKey || e.shiftKey;
  const shown = () => uiState().get(SHOW, false);
  let buildSelected = false;
  let filter: Filter = null;
  // the open rows by problemKey, and what is drawn under each: null while golem explains
  let opened = new Set<string>();
  const drawn = new Map<string, { html: string | null }>();
  // the added tab whose body is open now, and how to close it
  let mounted: { key: string; close: () => void } | null = null;
  const unmount = () => {
    const was = mounted;
    mounted = null;
    was?.close();
  };
  const golem = explainer({
    info: () => api.toolInfo("golem"),
    run: (code) => {
      const s = ctx.store.get();
      return api.tool("golem", shownDoc(s)?.project ?? s.workspace ?? "", ["explain", code]);
    },
  });
  const explain = (key: string, code: string) => {
    const slot = { html: null as string | null };
    drawn.set(key, slot);
    void golem
      .explain(code)
      .then((r) => (r.ok ? markdownHtml(r.text) : `<div class="pexp-err">${esc(r.text)}</div>`))
      .catch((e: unknown) => `<div class="pexp-err">${esc(e instanceof Error ? e.message : String(e))}</div>`)
      .then((html) => {
        if (drawn.get(key) !== slot) return;
        slot.html = html;
        if (shown()) ctx.refresh(["bottomPanel"]);
      });
  };
  // the bundled grammars; another golem found by a reload or a new path has none (docs/adr/0373 I3)
  let grammars: readonly string[] = [];
  let loads = 0;
  const loadGrammars = async () => {
    const load = ++loads;
    const found = await api.colouringGrammars().catch(() => []);
    // a reload asked again meanwhile
    if (load !== loads) return;
    grammars = found;
    if (shown()) ctx.refresh(["bottomPanel"]);
  };
  void loadGrammars();
  reloads.add(() => {
    void loadGrammars();
    golem.clear();
    drawn.clear();
    if (shown()) ctx.refresh(["bottomPanel"]);
  });
  const explanation = (r: ProblemRow) => {
    if (!r.explain) return null;
    if (!drawn.has(r.key)) explain(r.key, r.problem.code);
    return drawn.get(r.key)?.html ?? null;
  };
  const tab = (): Tab => {
    if (buildSelected) return "build-log";
    const kept = uiState().get<string>(TAB, "problems");
    return KEPT.find((t) => t === kept) ?? (extraPanelTabs().some((x) => x.key === kept) ? kept : "problems");
  };
  const setTab = (t: Tab) => {
    buildSelected = t === "build-log";
    if (!buildSelected) uiState().set(TAB, t);
    ctx.refresh(["bottomPanel"]);
  };
  const column = () => el?.parentElement?.clientHeight ?? 800;

  const setShown = (on: boolean) => {
    uiState().set(SHOW, on);
    ctx.refresh(["bottomPanel"]);
  };

  const draw = (host: HTMLElement) => {
    el = host;
    host.hidden = !shown();
    if (host.hidden) { cancelSingleClick?.(); return unmount(); }
    host.style.height = `${panelHeight(uiState().get(HEIGHT, DEFAULT_HEIGHT), column())}px`;
    const s = ctx.store.get();
    const list = allProblems(ctx);
    // a redraw keeps the open rows whose diagnostic is still there (A2)
    opened = keptOpen(opened, list);
    for (const k of drawn.keys()) if (!opened.has(k)) drawn.delete(k);
    const groups = groupProblems(list, shownDoc(s)?.path ?? null, s.workspace);
    // the list shows the filter's severity only; the counts above stay those of every diagnostic
    const shownGroups = filterGroups(groups, filter);
    const project = shownDoc(s)?.project;
    const log = project && buildLogs.get(project);
    const t = tab() === "build-log" && !log ? "problems" : tab();
    const ns = notifications();
    // seeing the tab clears its count
    if (t === "notifications") ns.seen();
    const un = ns.unseen();
    const badge = un.count ? `<span class="nbadge${un.error ? " err" : ""}">${badgeText(un.count)}</span>` : "";
    const history = ns.history();
    const extras = extraPanelTabs();
    const extra = extras.find((x) => x.key === t);
    const head = `<div class="phead2"><span class="bottom-panel-tab${t === "problems" ? " on" : ""}" data-tab="problems">問題</span>${countsHtml(countProblems(groups.flatMap((g) => g.items)), filter)}<span class="bottom-panel-tab${t === "notifications" ? " on" : ""}" data-tab="notifications">通知${badge}</span>${log ? `<span class="bottom-panel-tab${t === "build-log" ? " on" : ""}" data-tab="build-log">ビルドログ</span>` : ""}<span class="bottom-panel-tab${t === "assistant" ? " on" : ""}" data-tab="assistant">アシスタント</span><span class="bottom-panel-tab${t === "emet-repl" ? " on" : ""}" data-tab="emet-repl">Emet REPL</span>${
        extras.map((x) => `<span class="bottom-panel-tab${t === x.key ? " on" : ""}" data-tab="${esc(x.key)}">${esc(x.label)}</span>`).join("")
      }<span class="grow"></span>${
        t === "problems" ? `<button type="button" class="btn small copy-text" data-copy-problems${shownGroups.length ? "" : " disabled"}>問題をコピー</button>`
          : t === "notifications" && history.length ? `<span class="btn small" data-clear>履歴を消す</span>` : ""
      }<span class="iconbtn" data-close title="閉じる（⇧⌘M）">${icon("x", 13)}</span></div>`;
    // the assistant's element stays in place: only the head is drawn again
    const body = host.querySelector<HTMLElement>(".pbody2");
    const scrolled = t === "problems" && body?.dataset.tab === "problems" ? body.scrollTop : 0;
    const toggles = (key: string) => [...host.querySelectorAll<HTMLButtonElement>("button.ptoggle")]
      .filter((button) => button.dataset.toggle === key);
    const active = document.activeElement;
    const focusedToggle = t === "problems" && active instanceof HTMLButtonElement && host.contains(active) ? active.dataset.toggle : undefined;
    const occurrence = focusedToggle === undefined ? -1 : toggles(focusedToggle).indexOf(active as HTMLButtonElement);
    if ((t === "assistant" && body?.firstElementChild === assistantView(ctx)) || (t === "emet-repl" && body?.firstElementChild === emetReplView(ctx)) || (extra && mounted?.key === t && body?.dataset.tab === t)) {
      host.querySelector(".phead2")!.outerHTML = head;
    } else {
      unmount();
      host.innerHTML = `<div class="pgrip" data-grip></div>
      ${head}
      <div class="pbody2${t === "assistant" ? " as-body" : t === "emet-repl" ? " er-body" : extra ? " plugin-body" : ""}" data-tab="${esc(t)}" tabindex="-1">${
        t === "assistant" || t === "emet-repl" || extra ? "" : t === "build-log" && log ? renderBuildLog(log) : t === "notifications"
          ? history.length
            ? history.map(noteRow).join("")
            : `<div class="empty">通知はありません</div>`
          : shownGroups.length
            ? shownGroups.map((g, gi) => `<div class="pg"><div class="pf">${esc(g.label)}<small>${g.items.length}</small></div>${problemRows(g.items, opened).map((r, i) => rowHtml(r, gi, i, explanation(r), !!project, ctx.config.libraryDir, grammarButtonHtml(projectOf(ctx, r.problem), r.problem, grammars))).join("")}</div>`).join("")
            : `<div class="empty">${emptyText(filter)}</div>`
      }</div>`;
    }
    if (t === "assistant") host.querySelector(".pbody2")!.append(assistantView(ctx));
    else if (t === "emet-repl") host.querySelector(".pbody2")!.append(emetReplView(ctx));
    else if (extra && mounted?.key !== t) mounted = { key: t, close: extra.open(host.querySelector<HTMLElement>(".pbody2")!) };
    else if (scrolled) host.querySelector<HTMLElement>(".pbody2")!.scrollTop = scrolled;
    if (focusedToggle !== undefined && occurrence >= 0) toggles(focusedToggle)[occurrence]?.focus({ preventScroll: true });

    host.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      const row = rowAt(target);
      press = row && !shortcutClick(e) && !target.closest("button, a, [data-toggle]")
        ? { row, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false } : undefined;
    };
    host.onpointermove = (e) => {
      if (press?.pointer === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 3) press.moved = true;
    };
    host.onpointerleave = () => { if (press) press.moved = true; };
    host.onpointercancel = () => { press = undefined; };
    host.onmousedown = (e) => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (t.closest("[data-close]")) return void (e.preventDefault(), setShown(false));
      // the assistant's and Emet REPL's tabs take their own clicks, and their fields take the focus
      if (t.closest(".assistant, .emet-repl")) return;
      if (t.closest("[data-grip]")) return drag(e);
      const sev = t.closest<HTMLElement>("[data-sev]")?.dataset.sev as Problem["severity"] | undefined;
      if (sev) {
        e.preventDefault();
        filter = nextFilter(filter, sev);
        return setTab("problems");
      }
      const tb = t.closest<HTMLElement>(".bottom-panel-tab[data-tab]")?.dataset.tab;
      if (tb === "problems" || tb === "notifications" || tb === "build-log" || tb === "assistant" || tb === "emet-repl" || extraPanelTabs().some((x) => x.key === tb)) {
        return void (e.preventDefault(), setTab(tb!));
      }
      if (t.closest("[data-clear]")) return void (e.preventDefault(), notifications().clearHistory());
      const na = t.closest<HTMLElement>("[data-na]");
      if (na) return void (e.preventDefault(), notifications().press(Number(na.dataset.nid), Number(na.dataset.na)));
    };
    host.onclick = (e) => {
      const started = press;
      press = undefined;
      const t = e.target as HTMLElement;
      if (t.closest("[data-copy-problems]")) return void copyText(problemsCopyText(shownGroups));
      if (e.detail === 0) {
        const na = t.closest<HTMLElement>("[data-na]");
        if (na) return void notifications().press(Number(na.dataset.nid), Number(na.dataset.na));
      }
      const openOut = t.closest<HTMLElement>("[data-open-output-preview]");
      if (openOut && project) {
        const path = openOut.dataset.openOutputPreview!;
        const format = (openOut.dataset.outputFormat ?? "PdfX4") as PublicationFormat;
        openFixedBuildPreview({ project, path, format });
        return;
      }
      // only the toggle opens and closes a row (I2)
      const toggled = t.closest("[data-toggle]")?.closest<HTMLElement>("[data-g]");
      if (toggled) {
        const r = problemRows(shownGroups[Number(toggled.dataset.g)]?.items ?? [], opened)[Number(toggled.dataset.i)];
        if (r?.toggle) {
          opened = toggleOpen(opened, r.key);
          ctx.refresh(["bottomPanel"]);
        }
        return;
      }
      const row = rowAt(t);
      if (!row || e.button !== 0) return;
      const problem = shownGroups[Number(row.dataset.g)]?.items[Number(row.dataset.i)];
      // the frame buttons do their own work and never the row's (docs/adr/0239)
      if (problem && t.closest("[data-overflow-frames], [data-overflow-rest]")) {
        cancelSingleClick?.();
        return void (t.closest("[data-overflow-frames]") ? showFrames(ctx, problem) : openRest(ctx, problem));
      }
      // the missing-font copy button does its own work and never the row's (docs/adr/0315)
      const copyFontsBtn = t.closest<HTMLButtonElement>("[data-copy-missing-fonts]");
      if (problem && copyFontsBtn) {
        dispatchMissingFontRowClick({
          problem,
          project,
          libraryDir: ctx.config.libraryDir,
          disabled: copyFontsBtn.disabled,
          cancelSingleClick,
          copy: (p, rerunSource) => fontsFor(ctx, p, false, true, { recheck: true, rerunSource }),
        });
        return;
      }
      // the grammar button too (docs/adr/0373)
      if (problem && t.closest("[data-add-grammar]")) {
        cancelSingleClick?.();
        return addGrammarOf(ctx, problem);
      }
      const location = problem && problemLocation(problem);
      if (!location) return;
      if (t.closest("[data-problem-open]")) {
        cancelSingleClick?.();
        return void openProblem(ctx, location);
      }
      if (e.detail !== 1 || shortcutClick(e) || started?.row !== row || started.moved
        || t.closest("button, a, [data-explain]") || hasSelection(host)) return;
      cancelSingleClick?.();
      const workspace = s.workspace;
      const key = problemKey(problem);
      const chosenFilter = filter;
      const cancel = () => {
        clearTimeout(timer);
        document.removeEventListener("pointerdown", cancel, true);
        cancelSingleClick = undefined;
      };
      const timer = window.setTimeout(() => {
        cancel();
        if (!host.isConnected || !shown() || tab() !== "problems" || workspace !== ctx.store.get().workspace
          || chosenFilter !== filter || hasSelection(host)) return;
        if (allProblems(ctx).some(current => problemKey(current) === key && current.message === problem.message))
          void openProblem(ctx, location);
      }, problemClickDelay());
      cancelSingleClick = cancel;
      document.addEventListener("pointerdown", cancel, true);
    };
    host.onkeydown = (e) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.stopPropagation();
      setShown(false);
    };
  };

  // the top border: drag to change the height, kept in ui.bottomPanelHeight
  const drag = (down: MouseEvent) => {
    down.preventDefault();
    const host = el!;
    const start = host.offsetHeight;
    const move = (e: MouseEvent) => {
      host.style.height = `${panelHeight(start + down.clientY - e.clientY, column())}px`;
    };
    const up = () => {
      document.removeEventListener("mousemove", move, true);
      document.removeEventListener("mouseup", up, true);
      uiState().set(HEIGHT, host.offsetHeight);
    };
    document.addEventListener("mousemove", move, true);
    document.addEventListener("mouseup", up, true);
  };

  ctx.view.bottomPanel = (host) => draw(host);
  // the history and its count follow every notification while the panel is open
  notifications().subscribe(() => shown() && ctx.refresh(["bottomPanel"]));
  // opened from the status bar (the counts, lint and preflight); open stays open
  const openTab = (tab: Tab) => {
    setTab(tab);
    setShown(true);
  };
  ctx.statusActions.problems = () => openTab("problems");
  ctx.statusActions.build = () => openTab("build-log");
  assistantTab.open = () => openTab("assistant");

  // the focused sheet's counts, every source's, also for kinds without a server
  ctx.status.push((s) => {
    const d = shownDoc(s);
    // the regular editor's and the Canvas editor's (docs/adr/0227)
    if (!d || !ctx.editors.get(d.path)?.diagnostics) return "";
    const c = countProblems(editorProblems(ctx).filter((x) => x.file === d.path));
    return `<span class="problems" data-status="problems" title="下部パネル（⇧⌘M）">エラー ${c.errors}　警告 ${c.warnings}</span>`;
  });

  addCommands(ctx.commands, {
    id: "view.bottomPanel",
    label: "下部パネル",
    icon: "list-checks",
    keys: ["Mod-Shift-m"],
    menu: true,
    when: () => true,
    run: () => setShown(!shown()),
  }, {
    id: "view.notifications",
    label: "通知の履歴を表示",
    icon: "info",
    when: () => true,
    run: () => openTab("notifications"),
  });
};
