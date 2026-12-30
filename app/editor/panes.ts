import { showDrillContextMenu } from "../ui/context-menu.ts";
// The editor area's panes and tabs (docs/adr/0024): one or two panes side by
// side, each with a row of tabs. A tab's editors are kept, hidden, while
// another tab is shown, so the caret, the scroll and the undo history stay.
// The state's panes and tabs are in store.ts; this keeps the DOM in step.
// The preview tab holds no editor: the preview draws its head and body (docs/adr/0087).
// Nor does the diff tab: the diff tab's module reads and draws them (docs/adr/0088).
import { addCommands } from "../commands.ts";
import { notifyError } from "../ui/notices.ts";
import { detachKind } from "../tab-window-model.ts";
import type { Ctx } from "../ctx.ts";
import type { Editor } from "./types.ts";
import { gotoLocation } from "./location.ts";
import { esc } from "../esc.ts";
import { h, icon } from "../icons.ts";
import { basename, rel, stem } from "../path.ts";
import { closeTarget, dirty, type Doc, type State, type Tab } from "../store.ts";
import { canVertical } from "../toolbar.ts";
import { uiState } from "../uistate.ts";
import { openCommandPalette } from "../palette.ts";
import { api } from "../api.ts";
import { revealItems, tabTarget } from "../reveal.ts";
import { placeItems } from "../ui/place-menus.ts";
import { emetWasmMenuItem } from "../emet-wasm.ts";
import { drillGroup } from "../ui/drill-menu-model.ts";
import { withUserSection } from "../ui/user-menus.ts";
import { cancelPresses, presses, tabStripAction } from "../press.ts";

import { bindEditorDoc } from "./binding.ts";
import { dragScroll, edges, reveal, wheelAmount } from "./tabscroll.ts";
import { formatToolbarHtml, mountFormatToolbar, showsFormatToolbar } from "./format-toolbar.ts";
import { composeModeSwitchHtml, type ComposeMode } from "../preview/galley-mode.ts";

const tabKey = (t: Tab) => String(t.id);

/** Whether a tab's sheets are written vertically: the switch is on and every sheet can be. */
const tabVertical = (s: State, t: Tab) => s.vertical && t.open.length > 0 && t.open.every((d) => canVertical(d.kind));

export const tabTitle = (ctx: Ctx, t: Tab) => {
  if (t.preview) return "プレビュー";
  if (t.diff) return "差分";
  if (t.plot) return "プロット";
  if (t.library) return "ライブラリ";
  if (t.fontSpecimen) return t.fontSpecimen.path === null ? `${basename(t.fontSpecimen.project)} の全フォント` : basename(t.fontSpecimen.path);
  const d = t.open[0];
  const name = d ? (ctx.titles.get(d.path) ?? stem(d.path)) : "";
  return t.open.length > 1 ? `${name} ほか ${t.open.length - 1} 章` : name;
};

/** A tab's DOM: its editors by sheet path (in the tab's order), kept while the tab lives. */
type View = { el: HTMLElement; host: HTMLElement | null; editors: Map<string, Editor>; docs: ReturnType<typeof bindEditorDoc>[]; vertical: boolean; snapshot?: Tab["snapshot"]; cleanup?: () => void };

const SPLIT_KEY = "splitRatio";

let redrawToolbars: (() => void) | undefined;
/** Shows or hides the formatting toolbars again after the setting changed (docs/adr/0191). */
export const refreshFormatToolbars = () => redrawToolbars?.();

/** Closes a tab after saving its sheets with changes. */
export const closeTab = async (ctx: Ctx, pane: number, index: number) => {
  const state = ctx.store.get();
  // a tab moved to a sheet window is closed from its window (docs/adr/0196)
  if (state.panes[pane]?.tabs[index]?.window) return;
  if (state.panes[pane]?.tabs[index]?.library && ctx.view.canCloseLibrary?.() === false) return;
  const docs = closeTarget(state, pane, index);
  if (docs.length) await ctx.save(docs.map((d) => d.path));
  ctx.store.dispatch({ type: "closeTab", pane, index });
};

export const mountPanes = (ctx: Ctx, editorFor: (el: HTMLElement, doc: Doc, index: number, scroller: HTMLElement | undefined) => Editor) => {
  const formatToolbar = mountFormatToolbar(ctx);
  ctx.view.editorArea = (el) => {
    const root = h(`<div class="panes"></div>`);
    el.append(root);
    const views = new Map<string, View>();
    let paneEls: HTMLElement[] = [];
    const tabMarkup = new WeakMap<HTMLElement, string>();

    const build = (s: State, t: Tab): View => {
      const view: View = { el: h(`<div class="tabview"></div>`), host: null, editors: new Map(), docs: t.open.map(bindEditorDoc), vertical: tabVertical(s, t) };
      if (t.preview) {
        view.el.classList.add("preview-tab");
        view.el.append(h(`<div class="phead"></div>`), h(`<div class="wait-box"><div class="pbody"></div></div>`));
        return view;
      }
      if (t.diff) {
        view.el.classList.add("diff-tab");
        view.el.append(h(`<div class="dhead"></div>`), h(`<div class="dbody"></div>`));
        return view;
      }
      if (t.library) {
        view.el.classList.add("library-tab");
        view.cleanup = ctx.view.libraryTab?.(view.el);
        return view;
      }
      if (t.fontSpecimen) {
        view.cleanup = ctx.view.fontSpecimenTab?.(view.el, t.fontSpecimen);
        return view;
      }
      if (t.plot) {
        const ed = ctx.kindViews.plot?.(view.el, { path: `${t.plot}/plot.csv`, project: t.plot } as Doc, ctx);
        if (ed) view.editors.set(`plot:${t.plot}`, ed);
        return view;
      }
      const many = t.open.length > 1;
      const host = h(`<div class="${many ? "multi" : "single"}${view.vertical ? " vertical" : ""}"></div>`);
      view.host = host;
      view.el.append(host);
      t.open.forEach((doc, i) => {
        const sec = many
          ? h(`<section class="msec"><div class="mhead">${esc(ctx.titles.get(doc.path) ?? stem(doc.path))}<small>${esc(doc.workspace ? rel(doc.workspace, doc.path) : doc.path)}</small></div><div class="mhost"></div></section>`)
          : h(`<div class="mhost single-host"></div>`);
        host.append(sec);
        const ed = editorFor(sec.querySelector<HTMLElement>(".mhost") ?? sec, view.docs[i].doc, i, many ? host : undefined);
        view.editors.set(doc.path, ed);
        ctx.editors.set(doc.path, ed);
      });
      return view;
    };

    const destroy = (key: string) => {
      const v = views.get(key);
      if (!v) return;
      v.editors.forEach((ed, p) => {
        ed.destroy();
        if (ctx.editors.get(p) === ed) ctx.editors.delete(p);
      });
      if (v.el.classList.contains("preview-tab")) ctx.view.closePreviewTab?.(v.el.querySelector<HTMLElement>(".pbody")!);
      if (v.el.classList.contains("diff-tab")) ctx.view.closeDiffTab?.(v.el.querySelector<HTMLElement>(".dbody")!);
      v.cleanup?.();
      v.el.remove();
      views.delete(key);
    };

    const tabBar = (s: State, pi: number) => {
      const p = s.panes[pi];
      // a tab moved to a sheet window is not in the row; the others keep their indexes (docs/adr/0196)
      const tabs = p.tabs
        .map((t, k) => {
          if (t.window) return "";
          const mark = t.open.some(dirty) ? `<span class="dirty">●</span>` : "";
          const tip = t.fontSpecimen ? (t.fontSpecimen.path ?? t.fontSpecimen.project) : (t.open[0] ? (t.open[0].workspace ? rel(t.open[0].workspace, t.open[0].path) : t.open[0].path) : "");
          return `<div class="tab ${k === p.active ? "on" : ""}" data-tab="${k}" title="${esc(tip)}"><span class="tl">${esc(tabTitle(ctx, t))}</span>${mark}<span class="iconbtn tx" data-tab-x="${k}" title="閉じる（⌘W）">${icon("x", 11)}</span></div>`;
        })
        .join("");
      return tabs;
    };

    const welcome = (s: State) =>
      `<div class="welcome"><img src="/icon.svg" alt=""><div>${(s.workspace || s.workspaces.length) ? "左からシートを選んでください。" : "設定の「ワークスペース」で、Git のリポジトリなどのフォルダを足してください。"}</div></div>`;

    // ---- the tab bar's scroll (docs/adr/0107) ----

    /** Shows the side shadows where tabs hide. */
    const shade = (bar: HTMLElement) => {
      const e = edges(bar);
      const view = bar.parentElement!;
      view.classList.toggle("hide-l", e.left);
      view.classList.toggle("hide-r", e.right);
    };

    /** Scrolls the bar the least to show its selected tab whole. */
    const showActive = (bar: HTMLElement) => {
      const on = bar.querySelector<HTMLElement>(".tab.on");
      if (on) {
        const start = on.getBoundingClientRect().left - bar.getBoundingClientRect().left + bar.scrollLeft;
        bar.scrollLeft = reveal({ start, width: on.getBoundingClientRect().width, view: bar.clientWidth, scroll: bar.scrollLeft });
      }
      shade(bar);
    };

    const watchBar = (bar: HTMLElement) => {
      bar.addEventListener("scroll", () => shade(bar), { passive: true });
      bar.addEventListener(
        "wheel",
        (e) => {
          const dx = wheelAmount({ dx: e.deltaX, dy: e.deltaY, mode: e.deltaMode }, bar);
          if (!dx) return;
          e.preventDefault();
          bar.scrollLeft += dx;
        },
        { passive: false },
      );
      new ResizeObserver(() => showActive(bar)).observe(bar);
    };

    /** Lays out the panes (one, or two with a divider between). */
    const layout = (s: State) => {
      if (paneEls.length === s.panes.length) return;
      // the views are kept across a re-layout; only their panes change
      views.forEach((v) => v.el.remove());
      root.innerHTML = "";
      // the tabs scroll in their bar; the ＋ stays outside it, at the right (docs/adr/0107)
      paneEls = s.panes.map((_, i) =>
        h(
          `<div class="pane" data-pane="${i}"><div class="tabstrip"><div class="tabclip"><div class="tabbar"></div><div class="tfade l"></div><div class="tfade r"></div></div><span class="editor-compose-mode" hidden></span><span class="iconbtn tadd" data-tab-add title="新しいタブ">${icon("plus", 13)}</span></div><div class="format-toolbar" hidden></div><div class="ebody"></div></div>`,
        ),
      );
      paneEls.forEach((p) => formatToolbar.wire(p.querySelector<HTMLElement>(".format-toolbar")!));
      paneEls.forEach((p) => watchBar(p.querySelector<HTMLElement>(".tabbar")!));
      paneEls.forEach((p, i) => {
        if (i > 0) root.append(h(`<div class="ediv" title="ドラッグして幅を変える"></div>`));
        root.append(p);
      });
      if (paneEls.length === 2) paneEls[0].style.flex = `0 0 ${uiState().get(SPLIT_KEY, 0.5) * 100}%`;
    };

    const shownPreviews: HTMLElement[] = [];
    const shownDiffs: HTMLElement[] = [];
    const drawComposeMode = (s: State, pi: number) => {
      const p = s.panes[pi];
      const modeHost = paneEls[pi]?.querySelector<HTMLElement>(".editor-compose-mode");
      if (!p || !modeHost) return;
      const shownTab = p.tabs[p.active]?.window ? undefined : p.tabs[p.active];
      const hasGm = !!shownTab && !shownTab.preview && !shownTab.diff && !shownTab.plot && !shownTab.fontSpecimen && !shownTab.library && shownTab.open.some((d) => d.kind === "gm");
      modeHost.hidden = !hasGm;
      const markup = hasGm ? composeModeSwitchHtml(s.composeMode, ctx.view.galleyRefused?.()) : "";
      if (tabMarkup.get(modeHost) === markup) return;
      modeHost.innerHTML = markup;
      tabMarkup.set(modeHost, markup);
    };
    ctx.view.drawComposeModes = () => ctx.store.get().panes.forEach((_, pi) => drawComposeMode(ctx.store.get(), pi));
    const draw = (s: State, prev: State | null) => {
      layout(s);
      const live = new Set<string>();
      s.panes.forEach((p, pi) => {
        const pe = paneEls[pi];
        pe.classList.toggle("on", s.panes.length > 1 && pi === s.pane);
        const bar = pe.querySelector<HTMLElement>(".tabbar")!;
        const markup = tabBar(s, pi);
        if (tabMarkup.get(bar) !== markup) {
          bar.innerHTML = markup;
          tabMarkup.set(bar, markup);
        }
        showActive(bar);
        // the formatting toolbar, over a pane that shows Golem sheets (docs/adr/0191)
        const fmt = pe.querySelector<HTMLElement>(".format-toolbar")!;
        const shownTab = p.tabs[p.active]?.window ? undefined : p.tabs[p.active];
        drawComposeMode(s, pi);
        fmt.hidden = !showsFormatToolbar(ctx.config.formatToolbar, shownTab);
        const fmtMarkup = fmt.hidden || !shownTab ? "" : formatToolbarHtml(tabVertical(s, shownTab));
        if (tabMarkup.get(fmt) !== fmtMarkup) {
          fmt.innerHTML = fmtMarkup;
          tabMarkup.set(fmt, fmtMarkup);
        }
        const body = pe.querySelector<HTMLElement>(".ebody")!;
        body.querySelector(":scope > .welcome")?.remove();
        if (!p.tabs.some((t) => !t.window)) body.insertAdjacentHTML("beforeend", welcome(s));
        p.tabs.forEach((t, k) => {
          // a tab moved to a sheet window has no view here: its editors go (docs/adr/0196)
          if (t.window) return;
          const key = tabKey(t);
          live.add(key);
          let v = views.get(key);
          const fresh = !v;
          if (!v) {
            v = build(s, t);
            views.set(key, v);
          }
          if (t.diff) {
            v.el.dataset.tabId = String(t.id);
            v.el.dataset.pane = String(pi);
          }
          if (v.el.parentElement !== body) body.append(v.el);
          // a renamed sheet keeps its editor under the new path
          if (!t.plot && [...v.editors.keys()].join("\n") !== t.open.map((d) => d.path).join("\n")) {
            for (const [i, doc] of t.open.entries()) v.docs[i].update(doc);
            const eds = [...v.editors.entries()];
            v.editors = new Map(t.open.map((d, i) => [d.path, eds[i][1]]));
            eds.forEach(([old, ed]) => ctx.editors.get(old) === ed && ctx.editors.delete(old));
            v.editors.forEach((ed, path) => ctx.editors.set(path, ed));
            for (const doc of t.open) {
              const editor = v.editors.get(doc.path);
              editor?.refreshMarks(true, true);
              if (canVertical(doc.kind)) editor?.setWidth(ctx.config.charsOverride ?? doc.grid.chars);
            }
          }
          // A workspace can become a project while its sheets stay open.
          if (!t.plot) t.open.forEach((doc, i) => {
            const current = v.docs[i];
            if (current.doc.project === doc.project && current.doc.grid === doc.grid) return;
            current.update(doc);
            const editor = v.editors.get(doc.path);
            if (canVertical(doc.kind)) editor?.setWidth(ctx.config.charsOverride ?? doc.grid.chars);
          });
          const was = v.el.hidden;
          v.el.hidden = k !== p.active;
          // a press does not outlive the tab it began in being hidden (docs/adr/0115 I2)
          if (v.el.hidden && !was) cancelPresses();
          // the preview tab is drawn while shown only: when it is made or selected, with the sheet followed now (docs/adr/0087)
          if (t.preview && !v.el.hidden && (fresh || was)) shownPreviews.push(v.el);
          if (t.preview && v.el.hidden && !was) ctx.view.pausePreviewTab?.(v.el.querySelector<HTMLElement>(".pbody")!);
          if (t.diff && v.el.hidden && !was) ctx.view.pauseDiffTab?.(v.el.querySelector<HTMLElement>(".dbody")!);
          // the diff tab is read when it is made or selected in its pane, and not while it is not (docs/adr/0088)
          if (t.diff && !v.el.hidden && (fresh || was || v.snapshot !== t.snapshot)) shownDiffs.push(v.el);
          v.snapshot = t.snapshot;
          // the vertical switch changes the writing mode of the editors in place
          const vert = tabVertical(s, t);
          if (vert !== v.vertical) {
            v.vertical = vert;
            v.host?.classList.toggle("vertical", vert);
            if (v.host) (v.host.scrollTop = 0), (v.host.scrollLeft = 0);
            v.editors.forEach((e) => e.setVertical(vert));
          }
        });
      });
      for (const key of [...views.keys()]) if (!live.has(key)) destroy(key);
      for (const el of shownPreviews.splice(0)) ctx.view.previewTab?.(el.querySelector<HTMLElement>(".phead")!, el.querySelector<HTMLElement>(".pbody")!, ctx);
      for (const el of shownDiffs.splice(0)) ctx.view.diffTab?.(el.querySelector<HTMLElement>(".dhead")!, el.querySelector<HTMLElement>(".dbody")!, ctx);

      // the caret: where an opener asked, or in the sheet of a newly selected tab
      const at = ctx.pendingAt;
      ctx.pendingAt = null;
      const d = s.open[s.focus];
      const ed = d && ctx.editors.get(d.path);
      const activeId = (x: State) => x.panes[x.pane]?.tabs[x.panes[x.pane].active]?.id;
      const switched = !prev || activeId(prev) !== activeId(s);
      const sheetSwitched = prev?.open[prev.focus]?.path !== d?.path;
      if (switched || sheetSwitched) ctx.editors.forEach((editor) => editor.closeHovers?.());
      if (at) gotoLocation(ed, at);
      else if (switched) ed?.focus();
    };

    // presses: select a pane, select or close a tab, drag a tab, drag the divider
    // the document's presses are followed from now on, so that the first release has its press (docs/adr/0115 I2)
    const press = presses();
    root.addEventListener(
      "mousedown",
      (e) => {
        const pe = (e.target as HTMLElement).closest<HTMLElement>(".pane");
        const pi = Number(pe?.dataset.pane);
        if (pe && pi !== ctx.store.get().pane) ctx.store.dispatch({ type: "selectPane", pane: pi });
      },
      true,
    );
    root.addEventListener("mousedown", (e) => {
      const t = e.target as HTMLElement;
      if (e.button !== 0) return;
      if (t.closest(".ediv")) return dragDivider(e);
      const tab = t.closest<HTMLElement>("[data-tab]");
      if (!tab || t.closest("[data-tab-x]")) return;
      dragTab(e, Number(tab.closest<HTMLElement>(".pane")!.dataset.pane), Number(tab.dataset.tab));
    });
    // a release closes or adds a tab only when it ends a press of the same button (docs/adr/0115 I2)
    root.addEventListener("click", (e) => {
      const composeBtn = (e.target as HTMLElement).closest<HTMLElement>("[data-compose-mode]");
      if (composeBtn) {
        const mode = composeBtn.dataset.composeMode as ComposeMode;
        ctx.store.dispatch({ type: "composeMode", mode });
        return;
      }
      const action = tabStripAction(press, e);
      if (!action) return;
      if (action.kind === "close") {
        const pane = Number((e.target as HTMLElement).closest<HTMLElement>(".pane")?.dataset.pane);
        return void closeTab(ctx, pane, Number(action.control.dataset?.tabX));
      }
      const c = ctx.commands.find((c) => c.id === "file.newTab");
      if (c) void c.run(ctx);
    });

    // a tab's right-click: "Finder で表示" for the sheet or plot it shows (docs/adr/0053)
    root.addEventListener("contextmenu", (e) => {
      const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]");
      const pane = Number(tab?.closest<HTMLElement>(".pane")?.dataset.pane);
      const t = tab ? ctx.store.get().panes[pane]?.tabs[Number(tab.dataset.tab)] : undefined;
      if (!tab || !t) return;
      const path = tabTarget(t);
      const state = ctx.store.get();
      const locate = () => {
        for (const [pi, p] of ctx.store.get().panes.entries()) {
          const index = p.tabs.findIndex(candidate => candidate.id === t.id);
          if (index >= 0) return { pane: pi, index };
        }
        return null;
      };
      const current = () => {
        const found = locate();
        const now = found && ctx.store.get().panes[found.pane]?.tabs[found.index];
        return tab.isConnected && !!now && tabTarget(now) === path && ctx.store.get().workspace === state.workspace;
      };
      const buildWasm = emetWasmMenuItem(ctx, path, "tab:build-wasm");
      showDrillContextMenu(e, tab, withUserSection(ctx, "tabs", [
        { id: "tab:close", label: "タブを閉じる", run: () => {
          const found = locate();
          if (found) void closeTab(ctx, found.pane, found.index);
        } },
        ...(buildWasm ? [buildWasm] : []),
        drillGroup("tab:movement", "移動と表示", [
          ...(state.panes.length > 1 || state.panes[pane].tabs.length > 1 ? [{ id: "tab:split", label: "別ペインへ移動", run: () => {
            const found = locate();
            if (!found) return;
            const panes = ctx.store.get().panes;
            if (panes.length <= 1 && panes[found.pane].tabs.length <= 1) return;
            ctx.store.dispatch({ type: "selectTab", ...found });
            ctx.store.dispatch({ type: "split" });
          } }] : []),
          ...(detachKind(t) ? [{ id: "tab:detach", label: "別ウィンドウで開く", run: () => ctx.view.moveTabToWindow?.(t.id) }] : []),
          ...(path ? revealItems(path, x => void api.revealPath(x).catch(err => notifyError(String(err))), icon("folder", 14)) : []),
        ]),
        drillGroup("plugins:tabs", "プラグイン", path ? placeItems("tabs", path, current) : []),
      ]), { name: "タブのメニュー", current, watch: refresh => ctx.store.subscribe(refresh),
        restoreFocus: () => { if (tab.isConnected) { tab.tabIndex = -1; tab.focus({ preventScroll: true }); } },
      });

    });

    const dragTab = (down: MouseEvent, pane: number, index: number) => {
      down.preventDefault();
      // the drag acts on the tab pressed; it ends without an action when the window loses the focus (docs/adr/0115 I2)
      const pressedId = ctx.store.get().panes[pane]?.tabs[index]?.id;
      let target: { pane: number; index: number } | null = null;
      let last: MouseEvent | null = null;
      let frame = 0;
      // while the pointer is near an edge of a bar, the bar scrolls toward it (docs/adr/0107)
      const tick = () => {
        frame = 0;
        const bar = last && barAt(last);
        if (!last || !bar || !target) return;
        const r = bar.getBoundingClientRect();
        const dx = dragScroll(last.clientX, { left: r.left, width: r.width });
        if (!dx) return;
        bar.scrollLeft += dx;
        move(last);
      };
      const barAt = (e: MouseEvent) =>
        (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>(".tabstrip")?.querySelector<HTMLElement>(".tabbar") ?? null;
      const move = (e: MouseEvent) => {
        if (Math.abs(e.clientX - down.clientX) < 4 && !target) return;
        last = e;
        root.querySelectorAll(".tab.drop, .tabbar.drop").forEach((x) => x.classList.remove("drop", "after"));
        const bar = barAt(e);
        if (!bar) return void (target = null);
        const toPane = Number(bar.closest<HTMLElement>(".pane")!.dataset.pane);
        const tabs = [...bar.querySelectorAll<HTMLElement>("[data-tab]")];
        // on the ＋ the tab goes to the end, past the tabs hidden on the right (docs/adr/0107)
        const onAdd = !!(document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest("[data-tab-add]");
        let k = onAdd ? -1 : tabs.findIndex((x) => e.clientX < x.getBoundingClientRect().left + x.getBoundingClientRect().width / 2);
        if (k < 0) k = tabs.length;
        // the index in the pane's tabs, counting the tabs moved to sheet windows, which have no element
        target = { pane: toPane, index: tabs[k] ? Number(tabs[k].dataset.tab) : (ctx.store.get().panes[toPane]?.tabs.length ?? 0) };
        (tabs[k] ?? bar).classList.add("drop");
        if (!tabs[k]) bar.classList.add("after");
        if (!frame) frame = requestAnimationFrame(tick);
      };
      const end = () => {
        cancelAnimationFrame(frame);
        last = null;
        document.removeEventListener("mousemove", move, true);
        document.removeEventListener("mouseup", up, true);
        window.removeEventListener("blur", end);
        root.querySelectorAll(".tab.drop, .tabbar.drop").forEach((x) => x.classList.remove("drop", "after"));
      };
      const up = () => {
        end();
        if (ctx.store.get().panes[pane]?.tabs[index]?.id !== pressedId) return;
        if (!target) return ctx.store.dispatch({ type: "selectTab", pane, index });
        // within a pane, dropping after itself keeps the place
        const to = target.pane === pane && target.index > index ? { ...target, index: target.index - 1 } : target;
        if (to.pane === pane && to.index === index) return ctx.store.dispatch({ type: "selectTab", pane, index });
        ctx.store.dispatch({ type: "moveTab", from: { pane, index }, to });
      };
      document.addEventListener("mousemove", move, true);
      document.addEventListener("mouseup", up, true);
      window.addEventListener("blur", end);
    };

    const dragDivider = (down: MouseEvent) => {
      down.preventDefault();
      const box = root.getBoundingClientRect();
      let ratio = uiState().get(SPLIT_KEY, 0.5);
      const move = (e: MouseEvent) => {
        ratio = Math.min(0.85, Math.max(0.15, (e.clientX - box.left) / box.width));
        paneEls[0].style.flex = `0 0 ${ratio * 100}%`;
      };
      const up = () => {
        document.removeEventListener("mousemove", move, true);
        document.removeEventListener("mouseup", up, true);
        uiState().set(SPLIT_KEY, ratio);
      };
      document.addEventListener("mousemove", move, true);
      document.addEventListener("mouseup", up, true);
    };

    draw(ctx.store.get(), null);
    redrawToolbars = () => {
      const state = ctx.store.get();
      draw(state, state);
    };
    const off = ctx.store.subscribe((s, prev) => {
      if (s.panes !== prev.panes || s.pane !== prev.pane || s.vertical !== prev.vertical || s.workspaces !== prev.workspaces || s.composeMode !== prev.composeMode) draw(s, prev);
    });
    return () => {
      off();
      redrawToolbars = undefined;
      for (const key of [...views.keys()]) destroy(key);
      root.remove();
    };
  };

  const tabCount = (st: State) => st.panes[st.pane]?.tabs.filter((t) => !t.window).length ?? 0;
  addCommands(ctx.commands, 
    { id: "file.newTab", label: "新しいタブでシートを開く", icon: "plus", when: (st) => !!st.workspace, run: (c) => openCommandPalette(c, "", { alt: true }) },
    {
      id: "file.closeTab",
      label: "タブを閉じる",
      icon: "x",
      keys: ["Mod-w"],
      when: (st) => tabCount(st) > 0,
      run: (c) => {
        const st = c.store.get();
        return closeTab(c, st.pane, st.panes[st.pane].active);
      },
    },
    { id: "view.nextTab", label: "次のタブ", icon: "chevron-right", keys: ["Ctrl-Tab"], when: (st) => tabCount(st) > 1, run: (c) => c.store.dispatch({ type: "cycleTab", dir: 1 }) },
    { id: "view.prevTab", label: "前のタブ", icon: "chevron-right", keys: ["Ctrl-Shift-Tab"], when: (st) => tabCount(st) > 1, run: (c) => c.store.dispatch({ type: "cycleTab", dir: -1 }) },
    ...Array.from({ length: 9 }, (_, i) => ({
      id: `view.tab${i + 1}`,
      label: `${i + 1} 番目のタブ`,
      icon: "file",
      keys: [`Mod-${i + 1}`],
      when: (st: State) => tabCount(st) > i,
      run: (c: Ctx) => {
        // the i-th tab shown, not counting the tabs moved to sheet windows (docs/adr/0196)
        const tabs = c.store.get().panes[c.store.get().pane]?.tabs ?? [];
        const index = tabs.map((t, k) => (t.window ? -1 : k)).filter((k) => k >= 0)[i];
        if (index !== undefined) c.store.dispatch({ type: "selectTab", pane: c.store.get().pane, index });
      },
    })),
    {
      id: "view.split",
      label: "右に分ける",
      icon: "panel-right",
      menu: true,
      // a pane of one tab is not split; split already, the tab moves to the other pane
      when: (st) => (st.panes.length === 1 ? tabCount(st) > 1 : tabCount(st) > 0),
      run: (c) => c.store.dispatch({ type: "split" }),
    },
  );
};
