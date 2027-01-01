// The plot in the app (docs/adr/0013): in place of the editor, from the ribbon
// and the tree; in its own window; its rows for the right sidebar and the tree.
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getAllWebviewWindows } from "@tauri-apps/api/webviewWindow";
import { api } from "../api.ts";
import { delimitedCodecReady } from "../csv.ts";
import { normalize } from "../config.ts";
import type { Ctx } from "../ctx.ts";
import { stubEditor } from "../editor/stub.ts";
import { dirname } from "../path.ts";
import { applyTheme, mountAppearance } from "../theme.ts";
import { notifyError } from "../ui/notices.ts";
import { treeReloaded } from "../ui/tree.ts";
import { setUiState, windowUiState } from "../uistate.ts";
import { createPlotGate, plotTarget } from "./availability.ts";
import { parsePlot, targetRow, type PlotNumber, type PlotRow } from "./data.ts";
import { mountPlot, type PlotView } from "./view.ts";
import { joinTabWindow } from "../tab-window.ts";

type LoadedPlot = { rows: PlotRow[]; targets: Record<string, PlotNumber> };
type PlotRead = { ready?: LoadedPlot; reading: Promise<LoadedPlot> };
const cache = new Map<string, PlotRead>();

/** A project's plot rows and Rust-calculated goals, read once until the plot is saved. */
export const plotRows = async (project: string): Promise<PlotRow[]> => {
  if (!delimitedCodecReady()) return [];
  let current = cache.get(project);
  if (!current) {
    const reading = async (): Promise<LoadedPlot> => {
      const rows = parsePlot(await api.readText(`${project}/plot.csv`).catch(() => "")).rows;
      const targets = !rows.length ? {} : await api.plotTargets(rows.map(targetRow)).catch(error => {
        notifyError(String(error));
        return {};
      });
      return { rows, targets };
    };
    const entry: PlotRead = { reading: reading().then(result => {
      entry.ready = result;
      return result;
    }) };
    cache.set(project, entry);
    current = entry;
  }
  const result = await current.reading;
  const latest = cache.get(project);
  return latest && latest !== current ? plotRows(project) : result.rows;
};

/** Undefined while the plot is loading; null if the file has no planned characters. */
export const plotTargetNow = (project: string, path: string): number | null | undefined => {
  const plot = cache.get(project)?.ready;
  if (!plot) return undefined;
  if (!path.startsWith(project + "/")) return null;
  const file = path.slice(project.length + 1);
  return Object.hasOwn(plot.targets, file) ? Number(plot.targets[file]) : null;
};

export const mountPlotFeature = (ctx: Ctx) => {
  // whether the plot can be opened (docs/adr/0098): checked when the target project changes and
  // after the tree is read again (a file made, deleted or renamed, here or outside); the ribbon is drawn again
  const gate = createPlotGate(api, () => ctx.store.get(), () => ctx.refresh([]));
  ctx.plotGate = gate;
  ctx.store.subscribe((s, prev) => {
    if (plotTarget(s) !== plotTarget(prev)) void gate.check();
  });
  treeReloaded.push(() => void gate.check());
  void gate.check();
  const views = new Set<{ project: string; v: PlotView }>();
  ctx.kindViews.plot = (el, doc, c) => {
    const active = { project: doc.project!, v: null as unknown as PlotView };
    active.v = mountPlot(el, active.project, { onOpenFile: (rel) => void c.open([`${active.project}/${rel}`]) });
    views.add(active);
    return stubEditor(() => {
      active.v.destroy();
      views.delete(active);
    });
  };
  // plot.csv of a project opens as the plot, not as text
  ctx.openers.push((path, c, opts) => {
    const project = dirname(path);
    if (!path.endsWith("/plot.csv") || !c.projects.includes(project)) return false;
    c.store.dispatch({ type: "plot", project, newTab: opts?.newTab });
    return true;
  });
  // a save here or in a plot window: read the rows again; the other view reloads
  const me = getCurrentWindow().label;
  void listen<{ project: string; from: string }>("aleph:plot-saved", (e) => {
    cache.delete(e.payload.project);
    if (e.payload.from !== me) for (const active of views) if (active.project === e.payload.project) void active.v.reload();
    void plotRows(e.payload.project).then(() => ctx.refresh(["sidebar", "rightSidebar"]));
  });
  ctx.beforeRename.push(async (from) => {
    if (!ctx.projects.some((project) => project === from || project.startsWith(`${from}/`))) return;
    await Promise.all([...views].filter((active) => active.project === from || active.project.startsWith(`${from}/`)).map((active) => active.v.flush()));
    const labels = new Set((await getAllWebviewWindows()).map((window) => window.label).filter((label) => label.startsWith("plot-")));
    if (!labels.size) return;
    const request = `${me}-${Date.now()}-${Math.random()}`;
    const received = new Set<string>();
    let done!: () => void;
    const replies = new Promise<void>((resolve) => { done = resolve; });
    const off = await listen<{ request: string; label: string }>("aleph:plot-flushed", (event) => {
      if (event.payload.request !== request || !labels.has(event.payload.label)) return;
      received.add(event.payload.label);
      if (received.size === labels.size) done();
    });
    try {
      await emit("aleph:flush-plots", { request, from });
      await Promise.race([
        replies,
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("error[A03141]: プロットのウィンドウの保存が 5 秒で終わりませんでした")), 5000)),
      ]);
    } finally {
      off();
    }
  });
  ctx.onRename.push((from, to) => {
    const projects = ctx.projects.filter((project) => project === from || project.startsWith(`${from}/`));
    for (const project of projects) {
      const target = to + project.slice(from.length);
      const cached = cache.get(project);
      if (cached?.ready) cache.set(target, cached);
      cache.delete(project);
      for (const active of views) if (active.project === project) {
        active.project = target;
        active.v.setProject(target);
      }
      void emit("aleph:project-renamed", { from: project, to: target }).catch(() => {});
    }
  });
};

/** The plot's own window (index.html?view=plot&project=…). */
/** `session`: the plot tab moved here (docs/adr/0175); the window can give it back. */
export const startPlotWindow = async (project: string, session = "") => {
  const config = normalize(JSON.parse(await api.configLoad().catch(() => "{}")));
  applyTheme(config);
  mountAppearance(config);
  setUiState(windowUiState(config.ui, (part) => void emit("aleph:ui", part)));
  const app = document.getElementById("app")!;
  app.innerHTML = `<div class="pwin plotwin"><div class="pbody"></div></div>`;
  const v = mountPlot(app.querySelector<HTMLElement>(".pbody")!, project, {
    standalone: true,
    onOpenFile: (rel) => void emit("aleph:open", { path: `${project}/${rel}` }),
  });
  const me = getCurrentWindow().label;
  await listen<{ project: string; from: string }>("aleph:plot-saved", (e) => {
    if (e.payload.from !== me && e.payload.project === project) void v.reload();
  });
  await listen<{ from: string; to: string }>("aleph:project-renamed", (e) => {
    if (e.payload.from !== project) return;
    project = e.payload.to;
    v.setProject(project);
  });
  await listen<{ request: string; from: string }>("aleph:flush-plots", async (e) => {
    if (project === e.payload.from || project.startsWith(`${e.payload.from}/`)) await v.flush();
    await emit("aleph:plot-flushed", { request: e.payload.request, label: me });
  });
  // the edits are written before the plot goes back to its tab
  if (session) await joinTabWindow(session, async () => (await v.flush(), { kind: "plot", project }));
};
