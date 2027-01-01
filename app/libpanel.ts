// The shared library in the app (docs/adr/0014): the cross-project panel on the
// left, the open project's on the right, files dropped on them, fonts copied to
// projects, and images dropped on the editor; files and folders dropped on the tree (docs/adr/0078).
import { dropLine } from "./imagedrag.ts";
import { addCommands } from "./commands.ts";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "./api.ts";
import { adopt } from "./config.ts";
import type { Ctx, SettingsSection } from "./ctx.ts";
import { diagHooks } from "./diag/mount.ts";
import { copyWithProgress, dropClientPoint, dropTarget, type Hit, type Progress } from "./dropin.ts";
import { esc } from "./esc.ts";
import { resetEnabled } from "./golem-reload.ts";
import { icon } from "./icons.ts";
import { formatKtavCatalogStatus, isKtavFontDrop } from "./library-ktav.ts";
import { FIGURE_KINDS, figureInsert, freeName, installItem, libSubdir, libraryFiles, stateOf, targetIn, type Fs, type LibFile, type LibState } from "./library.ts";
import { copyMissingFonts, shouldShowRightSidebarCopyButton, type FontsForOpts } from "./missing-fonts.ts";
import { basename, rel } from "./path.ts";
import { allDocs, focused, shownDoc } from "./store.ts";
import { confirmDialog } from "./ui/dom.ts";
import { item } from "./ui/settings.ts";
import { reloadTree } from "./ui/tree.ts";
import { workspaceOf } from "./workspace.ts";
import { withCause } from "./messages.ts";

const fs: Fs = {
  exists: api.exists,
  readBytes: api.readBytes,
  readText: api.readText,
  writeText: api.writeText,
  copyFile: api.copyFile,
  listDir: api.listDir,
};

const LABEL = { font: ["フォント", "type"], plugin: ["プラグイン", "puzzle"], function: ["関数", "sigma"] } as const;
const dropzone = `<div class="dropzone">Emet、Wasm、フォント、画像をここにドロップすると、<br>アセットとして共有ライブラリに登録します。</div>`;

const projectName = (ctx: Ctx, p: string) => {
  const ws = workspaceOf(p, ctx.config.workspaces);
  return ctx.config.workspaces.length > 1 && ws ? `${basename(ws)} / ${rel(ws, p)}` : ws ? rel(ws, p) : basename(p);
};

/** Installs `f` into each project; asks first when some have different contents. */
const install = async (ctx: Ctx, f: LibFile, targets: { project: string; state: LibState }[]) => {
  const todo = targets.filter((t) => t.state !== "same");
  if (!todo.length) return false;
  const changed = todo.filter((t) => t.state === "changed");
  if (changed.length && !(await confirmDialog(`${f.name} を、中身の違う ${changed.map((t) => projectName(ctx, t.project)).join("、")} で上書きします（Git で戻せます）`, "上書きする"))) return false;
  for (const t of todo) await installItem(fs, t.project, f);
  ctx.toast(`${f.name} を ${todo.length} 件のプロジェクトに入れました${f.kind === "plugin" ? "（manifest.toml に宣言を足しました）" : ""}`);
  await reloadTree(ctx);
  return true;
};

const states = async (ctx: Ctx, projects: string[]) => {
  const files = await libraryFiles(fs, ctx.config.libraryDir);
  return Promise.all(files.filter(f => f.kind !== "image").map(async (f) => ({ f, at: await Promise.all(projects.map(async (project) => ({ project, state: await stateOf(fs, f.from, targetIn(project, f)) }))) })));
};

const noLibrary = `<div class="sec"><div class="muted">設定の「共有ライブラリ」でフォルダを決めると、複数のプロジェクトでアセットを共有できます。</div></div>`;

const manageButton = (ctx: Ctx, scope?: string) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = "ライブラリで開く";
  button.onclick = () => ctx.view.openLibrary?.(scope);
  return button;
};

const drawProjectContents = async (el: HTMLElement, ctx: Ctx) => {
  if (!ctx.config.libraryDir) return void (el.innerHTML = noLibrary);
  const project = shownDoc(ctx.store.get())?.project;
  if (!project) return void (el.innerHTML = `<div class="sec"><div class="muted">Golem のプロジェクトのシートを開くと、そのプロジェクトでの状態が出ます。</div>${dropzone}</div>`);
  const rows = await states(ctx, [project]);
  const sec = (k: "font" | "plugin" | "function") =>
    `<div class="sec"><h5>${LABEL[k][0]}</h5>${
      rows
        .filter((x) => x.f.kind === k)
        .map(
          ({ f, at: [a] }) =>
            `<div class="libfile">${icon(LABEL[k][1], 14)}<span>${esc(f.name)}</span>${
              a.state === "same" ? `<span class="muted">入っています</span>` : `<span class="btn" data-i="${esc(f.from)}">${a.state === "changed" ? "上書きする" : "入れる"}</span>`
            }</div>`,
        )
        .join("") || `<div class="muted">ありません</div>`
    }${k === "function" ? `<div class="muted libnote">.gm からは <code>@import functions/名前.emet as 名前</code> で使います。</div>` : ""}</div>`;
  el.innerHTML = `<div class="libhost">${sec("plugin")}${sec("function")}${sec("font")}<div class="sec">${dropzone}</div></div>`;
  el.onclick = async (e) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-i]")?.dataset.i;
    const row = rows.find((x) => x.f.from === from);
    if (row && (await install(ctx, row.f, row.at))) await drawProject(el, ctx);
  };
};

const drawProject = async (el: HTMLElement, ctx: Ctx) => {
  const project = shownDoc(ctx.store.get())?.project;
  const showCopy = shouldShowRightSidebarCopyButton(fs, ctx.config.libraryDir, project);
  await drawProjectContents(el, ctx);
  const controls = document.createElement("div");
  controls.className = "sec";
  controls.append(manageButton(ctx, project ? "project:" + project : undefined));
  if (project && (await showCopy)) {
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "btn";
    copyButton.dataset.copyMissingFonts = "";
    copyButton.textContent = "不足フォントをコピー";
    copyButton.onclick = () => void fontsFor(ctx, project, false, true, { recheck: true });
    controls.append(copyButton);
  }
  el.prepend(controls);
};

export type { FontsForOpts };

export const missingFontReruns = new Map<
  string,
  (ctx: Ctx, project: string) => void | Promise<void>
>();

export const fontsFor = async (
  ctx: Ctx,
  project: string,
  quiet = false,
  reportMissing = false,
  opts?: FontsForOpts,
): Promise<void> => {
  const exclusive: Fs = { ...fs, copyFile: (from, to) => api.copyFile(from, to, project) };
  await copyMissingFonts(
    {
      libraryDir: ctx.config.libraryDir,
      fs: exclusive,
      reloadTree: () => reloadTree(ctx),
      refresh: (parts) => ctx.refresh(parts as Parameters<Ctx["refresh"]>[0]),
      changed: (p) => diagHooks.changed([p]),
      recheck: (projects) => diagHooks.recheck(projects),
      recheckPreflight: (p) => diagHooks.recheckPreflight(p),
      reruns: new Map([...missingFontReruns].map(([source, run]) => [source, (p) => run(ctx, p)])),
      toast: (msg) => ctx.toast(msg),
      onCopyError: (error) =>
        ctx.notify({
          message: withCause(
            "warning[A07171]: 共有ライブラリのフォントをコピーできませんでした。プロジェクトのフォルダに書く権限があるかを確かめてから、もう一度操作してください",
            error,
          ),
          level: "warning",
        }),
      onMissing: (missing, actions) =>
        ctx.notify({
          message: `warning[A07172]: style.toml のフォントのうち、プロジェクトにも共有ライブラリにも無いものがあります：${missing.join("、")}。ライブラリでフォントを取り込むか、style.toml のフォントを変えてください`,
          level: "warning",
          sticky: true,
          actions,
        }),
      openLibrary: (scope, kind) => ctx.view.openLibrary?.(scope, kind),
    },
    project,
    quiet,
    reportMissing,
    opts,
  );
};

// ---- dropping files ----

const dropIntoLibrary = async (ctx: Ctx, paths: string[]) => {
  if (!ctx.config.libraryDir) return ctx.toast("設定で共有ライブラリのフォルダを決めてください");
  const done: string[] = [];
  const imported: string[] = [];
  const skipped: string[] = [];
  for (const p of paths) {
    if (isKtavFontDrop(p)) {
      try {
        await invoke("library_ktav_import", {path: p});
        imported.push(basename(p));
      } catch (error) {
        skipped.push(`${basename(p)}：${String(error)}`);
      }
      continue;
    }
    const sub = libSubdir(p);
    if (!sub) skipped.push(basename(p));
    else {
      const dir = `${ctx.config.libraryDir}/${sub}`;
      const name = sub === "images" ? await freeName(fs, dir, basename(p)) : basename(p);
      await api.copyFile(p, `${dir}/${name}`, sub === "images" ? ctx.config.libraryDir : undefined);
      done.push(`${sub}/${name}`);
    }
  }
  ctx.toast([done.length ? `共有ライブラリにコピーしました：${done.join("、")}` : "",
    imported.length ? `フォントを取り込みました：${imported.join("、")}` : "",
    skipped.length ? `取り込めなかったファイル：${skipped.join("、")}` : ""].filter(Boolean).join("\n"));
  ctx.refresh(["sidebar", "rightSidebar"]);
};

/** Copies files into a directory without overwriting; returns the new paths. */
const copyInto = async (dir: string, paths: string[]) => {
  const out: string[] = [];
  for (const p of paths) {
    const to = `${dir}/${await freeName(fs, dir, basename(p))}`;
    await api.copyFile(p, to);
    out.push(to);
  }
  return out;
};

const dropOnEditor = async (ctx: Ctx, path: string, paths: string[], x: number, y: number) => {
  const d = allDocs(ctx.store.get()).find((o) => o.path === path);
  const t = ctx.editors.get(path);
  if (!d?.project || !t) return;
  const images = paths.filter((p) => FIGURE_KINDS.test(p));
  if (!images.length) return ctx.toast("落とせるのは PNG、JPEG、SVG、PDF の画像です");
  const copied = await copyInto(`${d.project}/images`, images);
  const line = dropLine(t, x, y, "caret");
  const { at, insert } = figureInsert(t.text(), line, copied.map((p) => rel(d.project!, p)));
  t.apply([{ from: at, insert }], "input.drop");
  ctx.toast(`images/ にコピーし、@figure を差し込みました`);
  await reloadTree(ctx);
  ctx.refresh(["sidebar"]);
};

// ---- dropping on the tree (docs/adr/0078) ----

/** Where in the tree `el` is: a folder's or project's row, a file's row, or the tree without a row. */
const treeHit = (el: HTMLElement | null): Hit => {
  if (!el?.closest(".file-tree")) return null;
  const row = el.closest<HTMLElement>("[data-dir],[data-file]");
  if (row?.dataset.dir) return { kind: "dir", path: row.dataset.dir };
  if (row?.dataset.file) return { kind: "file", path: row.dataset.file };
  return { kind: "empty" };
};

/** Marks where a drop would go: the target's row and the rows in it, or the whole tree for the workspace. */
let marked: string | null = null;
const markTarget = (target: string | null, hit: Hit) => {
  const key = target && `${hit?.kind === "empty" ? "tree" : "rows"}:${target}`;
  if (key === marked) return;
  marked = key;
  document.querySelectorAll(".drop-into").forEach((e) => e.classList.remove("drop-into"));
  if (!target) return;
  if (hit?.kind === "empty") return void document.querySelector(".file-tree")?.classList.add("drop-into");
  for (const r of document.querySelectorAll<HTMLElement>(".file-tree [data-dir], .file-tree [data-file]")) {
    const p = r.dataset.dir ?? r.dataset.file ?? "";
    if (p === target || p.startsWith(`${target}/`)) r.classList.add("drop-into");
  }
};

/** The copies running, by the id Rust reports their progress with. */
const copies = new Map<number, (p: Progress) => void>();
let copySeq = 0;
let hearing: Promise<unknown> | null = null;
const hearProgress = () =>
  (hearing ??= listen<Progress & { id: number }>("aleph:copy-progress", (e) => copies.get(e.payload.id)?.(e.payload)).catch(() => {}));

/** Copies what was dropped into `dir`, off the main thread, with a toast if it takes a while. */
const dropIntoTree = async (ctx: Ctx, dir: string, paths: string[]) => {
  await hearProgress();
  const id = ++copySeq;
  const target = rel(ctx.store.get().workspace ?? "", dir) || basename(dir);
  await copyWithProgress({
    clock: { now: () => Date.now(), set: (fn, ms) => window.setTimeout(fn, ms), clear: (t) => clearTimeout(t) },
    notify: ctx.notify,
    key: `drop-copy-${id}`,
    target,
    run: (onProgress) => {
      copies.set(id, onProgress);
      return api.copyDropped(id, dir, paths).finally(() => copies.delete(id));
    },
  }).catch(() => {});
  await reloadTree(ctx);
  ctx.store.dispatch({ type: "expand", path: dir, on: true });
  ctx.refresh(["sidebar"]);
};

const mountDrops = (ctx: Ctx) => {
  const at = (p: { x: number; y: number }) => {
    const { x, y } = dropClientPoint(p);
    return { x, y, el: document.elementFromPoint(x, y) as HTMLElement | null };
  };
  const overLibrary = (el: HTMLElement | null) => !!el?.closest(".libhost, .right-sidebar .rbody.library");
  void getCurrentWebview().onDragDropEvent((e) => {
    const right = document.querySelector<HTMLElement>(".right-sidebar");
    const p = e.payload;
    if (p.type === "leave") {
      markTarget(null, null);
      return void right?.classList.remove("drop-over");
    }
    if (p.type === "over" || p.type === "enter") {
      const { el } = at(p.position);
      const hit = treeHit(el);
      markTarget(dropTarget(hit, ctx.store.get().workspace), hit);
      return void right?.classList.toggle("drop-over", overLibrary(el));
    }
    markTarget(null, null);
    right?.classList.remove("drop-over");
  });
  // the paths come from Aleph's own event, where Rust writes them as the screen's (docs/adr/0334)
  void getCurrentWebview().listen<{ paths: string[]; position: { x: number; y: number } }>("aleph:library-native-drop", async ({ payload: p }) => {
    const { x, y, el } = at(p.position);
    if (overLibrary(el)) return dropIntoLibrary(ctx, p.paths);
    // the editor of a .gm: images become figures
    const path = el ? [...ctx.editors.entries()].find(([, ed]) => ed.contains(el))?.[0] : undefined;
    if (path?.endsWith(".gm")) return dropOnEditor(ctx, path, p.paths, x, y);
    // a folder of the tree, the folder of a file, or the workspace (docs/adr/0078)
    const dir = dropTarget(treeHit(el), ctx.store.get().workspace);
    if (dir) await dropIntoTree(ctx, dir, p.paths);
  });
};

export const mountLibrary = (ctx: Ctx) => {
  ctx.sidebar.library = { icon: "library-big", title: "共有ライブラリ", render: (el) => el.replaceChildren(manageButton(ctx)) };
  ctx.rightSidebar.library = { icon: "library-big", title: "このプロジェクトの共有ライブラリ", render: (el) => drawProject(el, ctx) };
  mountDrops(ctx);

  // new projects take their fonts from the library (made with golem new --no-fonts)
  const seen = new Set<string>();
  ctx.onNewProject.push((project, c) => {
    seen.add(project);
    return fontsFor(c, project, true, true);
  });
  // a project's fonts are completed when one of its sheets is opened
  ctx.store.subscribe((s) => {
    for (const d of allDocs(s))
      if (d.project && !seen.has(d.project)) {
        seen.add(d.project);
        void fontsFor(ctx, d.project, true);
      }
  });
  addCommands(ctx.commands, {
    id: "library.copyFonts",
    menu: true,
    label: "共有ライブラリのフォントをコピー",
    icon: "type",
    when: (s) => !!focused(s)?.project && !!ctx.config.libraryDir,
    run: (c) => fontsFor(c, focused(c.store.get())!.project!, false, true, { recheck: true }),
  });

  ctx.settings.push(librarySettingsSection());
};

export const librarySettingsSection = (): SettingsSection => ({
  id: "library",
  label: "共有ライブラリ",
  group: "Golem",
  render: async (c) => {
    const libraryRow = item(
      "共有ライブラリのフォルダ",
      c.config.libraryDir ? `${esc(c.config.libraryDir)}<br>fonts/、plugins/（.wasm）、functions/（.emet）を置く` : "fonts/、plugins/（.wasm）、functions/（.emet）を置くフォルダ",
      `<span class="btn" data-lib="pick">選ぶ</span><span class="btn" data-lib="make">作る</span>${c.config.libraryDir ? `<span class="btn" data-lib="clear">外す</span>` : ""} <button type="button" class="btn" data-lib="open">ライブラリで開く</button>`,
    );
    const catalogNote = await api.ktavCatalogStatus().then(
      formatKtavCatalogStatus,
      (error) => `<span class="ng">${esc(String(error))}</span>${c.config.ktavCatalogDir ? `<br>${esc(c.config.ktavCatalogDir)}（明示設定）` : ""}`,
    );
    const resetAllowed = resetEnabled(c.config.ktavCatalogDir);
    const catalogRow = item(
      "ktav のカタログフォルダ",
      catalogNote,
      `<span class="btn" data-ktav-catalog="pick">選ぶ</span><span class="btn${resetAllowed ? "" : " disabled"}" data-ktav-catalog="reset"${resetAllowed ? "" : ` aria-disabled="true"`}>デフォルトに戻す</span>`,
    );
    return libraryRow + catalogRow;
  },
  onClick: async (el, c) => {
    const catalogAction = el.closest<HTMLElement>("[data-ktav-catalog]")?.dataset.ktavCatalog;
    if (catalogAction === "reset") {
      if (!resetEnabled(c.config.ktavCatalogDir)) return false;
      c.config.ktavCatalogDir = "";
      await c.saveConfig();
      c.refresh(["sidebar", "rightSidebar", "bottomPanel"]);
      return true;
    }
    if (catalogAction === "pick") {
      // Rust opens the native folder dialog and keeps ktavCatalogDir (docs/adr/0317, docs/adr/0050).
      const written = await api.chooseKtavCatalogDir().catch(error => {
        c.notify({ message: String(error), level: "error" });
        return null;
      });
      if (!written) return false;
      adopt(c.config, written);
      await c.saveConfig();
      c.refresh(["sidebar", "rightSidebar", "bottomPanel"]);
      return true;
    }
    const k = el.closest<HTMLElement>("[data-lib]")?.dataset.lib;
    if (!k) return false;
    if (k === "open") {
      el.closest(".dialog")?.querySelector<HTMLElement>("[data-close]")?.click();
      c.view.openLibrary?.("common");
      return false;
    }
    if (k === "clear") c.config.libraryDir = "";
    else {
      // Rust opens the dialog, makes the folders and keeps the path (docs/adr/0050)
      const written = await api.chooseLibrary(k === "make").catch(error => {
        c.notify({ message: String(error), level: "error" });
        return null;
      });
      if (!written) return false;
      adopt(c.config, written);
    }
    await c.saveConfig();
    c.refresh(["sidebar", "rightSidebar", "bottomPanel"]);
    return true;
  },
});
