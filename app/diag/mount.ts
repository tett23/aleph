// The diagnostics of golem check, lint and preflight (docs/adr/0015): the
// sidebar's panel, the status bar items, and the runs after opening and saving.
import { api } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "../ui/select-menu.ts";
import { icon } from "../icons.ts";
import { missingFontReruns } from "../libpanel.ts";
import { basename } from "../path.ts";
import { allDocs, focused, shownDoc } from "../store.ts";
import { golem } from "../tools.ts";
import { diagItemHtml } from "./item.ts";
import { parseDiagnostics, sortDiagnostics, statusOf, type Diagnostic, type Result } from "./parse.ts";

export type Kind = "check" | "lint" | "preflight";
const KINDS: Kind[] = ["check", "lint", "preflight"];

const results = new Map<string, { result: Result; at: string }>();
const running = new Set<string>();
const resultListeners = new Set<(project: string, kind: Kind) => void>();

export const subscribeGolemResults = (listener: (project: string, kind: Kind) => void) => {
  resultListeners.add(listener);
  return () => { resultListeners.delete(listener); };
};
const key = (project: string, kind: Kind) => `${project}\n${kind}`;
let shown: { project: string | null; kind: Kind } = { project: null, kind: "check" };
const preflightTargets = new Map<string, string>();
const projectPdfOutputs = new Map<string, string[]>();

const readNamedOutputs = async (project: string): Promise<string[]> => {
  const manifest = await api.readText(`${project}/manifest.toml`).catch(() => "");
  const list = manifest ? ((await api.manifestSettings(manifest).catch(() => ({ pdfOutputs: [] }))).pdfOutputs ?? []) : [];
  projectPdfOutputs.set(project, list);
  const selected = preflightTargets.get(project);
  if (selected && !list.some((n) => `pdf:${n}` === selected)) preflightTargets.delete(project);
  return list;
};

/** golem <kind> --format json; the JSON is on standard error. check and lint take -v for infos; preflight accepts --target pdf:<name>. */
export const runDiag = async (ctx: Ctx, project: string, kind: Kind) => {
  const k = key(project, kind);
  if (running.has(k)) return;
  running.add(k);
  ctx.refresh(["status", "sidebar", "bottomPanel"]);
  if (kind === "preflight") await readNamedOutputs(project);
  const target = kind === "preflight" ? preflightTargets.get(project) : undefined;
  const args = kind === "preflight"
    ? ["preflight", "--format", "json", ...(target ? ["--target", target] : [])]
    : [kind, "--format", "json", "-v"];
  const out = await golem(ctx, project, args).catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
  const r = parseDiagnostics(out.stderr, project);
  const done = { result: r.raw === "" && out.code !== 0 ? { items: [], raw: out.stdout.trim() || `終了コード ${out.code}` } : r, at: new Date().toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }) };
  results.set(k, done);
  running.delete(k);
  resultListeners.forEach(listener => listener(project, kind));
  ctx.refresh(["status", "sidebar", "bottomPanel"]);
  return done.result;
};

const drawPanel = (el: HTMLElement, ctx: Ctx) => {
  const project = shown.project ?? focused(ctx.store.get())?.project ?? ctx.projects[0] ?? null;
  shown.project = project;
  if (!project) return void (el.innerHTML = `<div class="sec"><div class="muted">Golem のプロジェクトがありません。</div></div>`);
  const k = key(project, shown.kind);
  const r = results.get(k);
  const items = r ? sortDiagnostics(r.result.items) : [];
  const files = [...new Set(items.map((d) => d.span?.file ?? ""))];
  const outputs = projectPdfOutputs.get(project) ?? [];
  const selectedTarget = preflightTargets.get(project) ?? "";
  if (shown.kind === "preflight" && !projectPdfOutputs.has(project)) {
    void readNamedOutputs(project).then((list) => {
      if (list.length > 0 && shown.project === project && shown.kind === "preflight") drawPanel(el, ctx);
    });
  }
  el.innerHTML = `<div class="diag">
    <div class="sec">${selectMenuHtml({
      className: "wide",
      attrs: "data-project",
      options: ctx.projects.map((p) => ({ value: p, label: basename(p), selected: p === project })),
      value: project,
    })}
      <div class="row">${KINDS.map((x) => `<span class="btn ${x === shown.kind ? "pri" : ""}" data-kind="${x}">${x}${running.has(key(project, x)) ? "…" : ""}</span>`).join("")}<span class="btn" data-run title="もう一度実行する">${icon("refresh-cw", 12)}</span></div>
      ${shown.kind === "preflight" && outputs.length > 0 ? `<div class="row">${selectMenuHtml({
        className: "wide",
        attrs: "data-preflight-target",
        options: [
          { value: "", label: "既定（標準 PDF）", selected: selectedTarget === "" },
          ...outputs.map((n) => ({ value: `pdf:${n}`, label: `pdf:${n}`, selected: selectedTarget === `pdf:${n}` })),
        ],
        value: selectedTarget,
      })}</div>` : ""}
      <div class="muted">${running.has(k) ? "実行しています…" : r ? `${r.at} に実行 · ${items.length} 件` : "まだ実行していません"}</div></div>
    ${
      r?.result.raw
        ? `<div class="sec"><pre class="error">${esc(r.result.raw)}</pre></div>`
        : files
            .map((f) => `<div class="sec"><h5>${esc(f || "（位置のない診断）")}</h5>${items.map((d, i) => ((d.span?.file ?? "") === f ? diagItemHtml(d, i, icon) : "")).join("")}</div>`)
            .join("")
    }</div>`;
  mountSelectMenus(el);
  el.onchange = (e) => {
    const t = e.target as SelectTriggerElement;
    if (t.dataset.project !== undefined) {
      shown.project = t.value;
      drawPanel(el, ctx);
    } else if (t.dataset.preflightTarget !== undefined) {
      if (t.value) preflightTargets.set(project, t.value);
      else preflightTargets.delete(project);
      void runDiag(ctx, project, "preflight");
    }
  };
  el.onclick = (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-kind],[data-run],[data-i]");
    if (!t) return;
    if (t.dataset.kind) {
      shown.kind = t.dataset.kind as Kind;
      if (!results.has(key(project, shown.kind))) void runDiag(ctx, project, shown.kind);
      return drawPanel(el, ctx);
    }
    if (t.dataset.run !== undefined) return void runDiag(ctx, project, shown.kind);
    const d = items[Number(t.dataset.i)];
    if (d?.span) void ctx.open([`${project}/${d.span.file}`], { line: d.span.line, col: Math.max(0, d.span.column - 1) });
  };
};

/** Shows a project's result of `kind` in the panel. */
export const showDiag = (ctx: Ctx, project: string, kind: Kind) => {
  shown = { project, kind };
  const s = ctx.store.get();
  // the same panel's icon folds it, so only switch when it is not shown
  if (s.sidebarPanel !== "diagnostics" || !s.showSidebar) ctx.store.dispatch({ type: "sidebarPanel", panel: "diagnostics" });
  else ctx.refresh(["sidebar"]);
};

/** The last results of check, lint and preflight for a project (the bottom panel, docs/adr/0055); a run that failed is left out. */
export const golemResults = (project: string): { kind: Kind; items: Diagnostic[] }[] =>
  KINDS.flatMap((kind) => {
    const r = results.get(key(project, kind))?.result;
    return r && r.raw === null ? [{ kind, items: r.items }] : [];
  });

/** Lint and preflight for some projects now (a replace's files changed on disk, docs/adr/0041); set by the mount. */
export const diagHooks: { recheck: (projects: string[]) => Promise<void> } = { recheck: async () => {} };

export const mountDiagnostics = (ctx: Ctx) => {
  ctx.sidebar.diagnostics = { icon: "list-checks", title: "診断", render: (el) => drawPanel(el, ctx) };

  // lint and preflight beside the LSP in the status bar
  ctx.status.push((s) => {
    const project = shownDoc(s)?.project;
    if (!project) return "";
    return (["lint", "preflight"] as const)
      .map((kind) => {
        const r = results.get(key(project, kind));
        const st = statusOf(r?.result ?? null);
        return `<span class="chk ${st.cls} ${running.has(key(project, kind)) ? "running" : ""}" data-status="diag-${kind}" title="${kind} の結果を下部パネルに出す">● ${kind}${st.count ? ` ${st.count}` : ""}</span>`;
      })
      .join("");
  });
  for (const kind of ["lint", "preflight"] as const)
    ctx.statusActions[`diag-${kind}`] = (c) => {
      // the bottom panel shows them (docs/adr/0055)
      c.statusActions.problems?.(c);
    };

  // when a project is opened, and 2.5 s after saving its .gm, .emet, .toml or .json (docs/adr/0021): lint, then preflight
  const background = async (project: string) => {
    await runDiag(ctx, project, "lint");
    await runDiag(ctx, project, "preflight");
  };
  const opened = new Set<string>();
  const timers = new Map<string, number>();
  // after a replace across the workspace (docs/adr/0041): at once, the pending runs after saving dropped
  diagHooks.recheck = async (projects) => {
    for (const p of projects) {
      clearTimeout(timers.get(p));
      timers.delete(p);
      await background(p);
    }
  };
  missingFontReruns.set("check", async (c, project) => {
    await runDiag(c, project, "check");
  });
  ctx.store.subscribe((s, prev) => {
    for (const d of allDocs(s)) {
      if (!d.project) continue;
      if (!opened.has(d.project)) {
        opened.add(d.project);
        void background(d.project);
      }
      const before = allDocs(prev).find((x) => x.path === d.path);
      if (before && before.saved !== d.saved && /\.(gm|emet|toml|json)$/.test(d.path)) {
        clearTimeout(timers.get(d.project));
        const p = d.project;
        timers.set(p, window.setTimeout(() => void background(p), 2500));
      }
    }
  });
};
