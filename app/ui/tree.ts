import { showDrillContextMenu } from "./context-menu.ts";
import { placeItems } from "./place-menus.ts";
import { treeMenuItems } from "./tree-menu-model.ts";
import { withUserSection } from "./user-menus.ts";
import { invoke } from "@tauri-apps/api/core";
// The file tree of the current workspace (docs/adr/0004).
import { api, type Entry } from "../api.ts";
import { notifyError } from "./notices.ts";
import { internalError, withCause } from "../messages.ts";
import { autoCommitRow } from "../auto-commit.ts";
import { adopt, autoCommitChoice, isFlatProjects, setFlatProjects, setWorkspaceAutoCommit } from "../config.ts";
import type { Ctx } from "../ctx.ts";
import { forgetGrid, gridOf } from "../docs.ts";
import { forgetManifest, loadManifest } from "../separator.ts";
import { esc } from "../esc.ts";
import { icon } from "../icons.ts";
import { selectedGmInTreeOrder } from "../chapter-export.ts";
import { basename, dirname, ext, stem } from "../path.ts";
import { editingWorkspaces, allDocs, focused } from "../store.ts";
import { collectProjects, flatProjectRows, flatten, FONT_KINDS, IMAGE_KINDS, kindOf, opensOnClick, pluginKindName, projectOf, projectsIn, selectChapters, texOrLockFile, treeRows, workspaceRows, type Row } from "../workspace.ts";
import { handedOver, zipNames } from "../handover.ts";
import { gitFailure, gitOperation } from "../git-ipc.ts";
import { openRepositorySettings } from "../git-settings.ts";
import { golem } from "../tools.ts";
import { runMigrateCommand } from "../migratemount.ts";
import { ask, choiceDialog, toast, type MenuItem } from "./dom.ts";
import { keepScroll } from "./scroll.ts";
import { item, toggle } from "./settings.ts";
import { revealItems } from "../reveal.ts";
import { canRenameTreeItem, renameTarget } from "../tree-rename.ts";
import { renameTreeItemOnDisk } from "../tree-move-flow.ts";
import { titleOrder, treeLoader } from "../tree-load.ts";
import { createdPath, SHEET_KINDS } from "../tree-create.ts";
import { moveProject, orderProjectEntries, projectNeighbors } from "../project-order.ts";
import { clip, cutItem, pasteInto } from "../tree-paste.ts";
import { copyTreeAsset, offersSharedCopy } from "./tree-library-copy.ts";
import { addCommands } from "../commands.ts";
import { isMac } from "../ed/keys.ts";
import { strokeOf } from "../keymap.ts";
import {
  clipKindOf, createClipboardGate, fontRowClick, menuTarget, navigate, rovingFocus, runMenuOp, selectAllPaths,
  type ClipKind, type NavKey, type NavRow, type TreeOp,
} from "../tree-keys.ts";

const ICONS: Record<string, string> = {
  gm: "file-text",
  md: "file-text",
  txt: "file",
  emet: "sigma",
  toml: "settings-2",
  csv: "sheet",
  tsv: "sheet",
  svg: "image",
  mmd: "workflow",
  pdf: "file-type",
  json: "file",
  jsonc: "file",
  json5: "file",
  jsonl: "file",
  ...Object.fromEntries(FONT_KINDS.map((k) => [k, "type"])),
};

let entries: Entry[] = [];
let baseEntries: Entry[] = [];
/** The workspace's default tree, used by search, links and trash independently of display settings. */
export const treeEntries = () => baseEntries;
export const visibleTreeEntries = () => entries;
const chapters = new Map<string, string[]>();
const initializing = new Map<string, 'placing' | 'refreshing'>();

/** Items of a row's right-click menu, by the parts that add them (bookmarks, the trash). */
export const treeMenus: ((path: string, dir: boolean, ctx: Ctx) => MenuItem[])[] = [];

/** Run once after the tree was read again, before the headings (the wikilinks' index, docs/adr/0027, docs/adr/0186). */
export const treeReloaded: ((ctx: Ctx) => void | Promise<void>)[] = [];

type Structure = { base: Entry[]; shown: Entry[]; projects: string[]; chapters: Map<string, string[]> };

/** The first stage: the lists of files of every workspace, at once, and the projects' manifests (docs/adr/0186). */
const readStructure = async (ctx: Ctx): Promise<Structure> => {
  const { workspace: ws, workspaces, templateWorkspace } = ctx.store.get();
  const filtered = !!ws && (!!ctx.config?.showHiddenFiles || ctx.config?.showGitignoredFiles === false);
  const others = (workspaces ?? []).filter((w) => w !== ws && w !== templateWorkspace);
  const none: Entry[] = [];
  const [listed, shownListed, otherTrees] = await Promise.all([
    ws ? api.listTree(ws).catch(() => none) : none,
    filtered ? api.listTree(ws!, { showHidden: ctx.config?.showHiddenFiles ?? false, showIgnored: ctx.config?.showGitignoredFiles ?? true }).catch(() => none) : null,
    Promise.all(others.map((w) => api.listTree(w).catch(() => none))),
  ]);
  const completed = (entry: Entry) => !(ws && ws === templateWorkspace) || !entry.name.startsWith(".aleph-template-");
  const base = listed.filter(completed);
  const shown = shownListed ? shownListed.filter(completed) : base;
  const projects = new Set(ws && ws !== templateWorkspace ? projectsIn(ws, base) : collectProjects(base));
  // projects of every workspace, for the cross-project panels
  others.forEach((w, i) => projectsIn(w, otherTrees[i]).forEach((p) => projects.add(p)));
  if (templateWorkspace) projects.delete(templateWorkspace);
  for (const [root, stage] of initializing) if (stage === 'placing') projects.delete(root);
  const read = await Promise.all(
    [...projects].map(async (p) => [p, (await api.manifestSettings(await api.readText(`${p}/manifest.toml`).catch(() => ""))).chapters.map((r) => `${p}/${r}`)] as const),
  );
  return { base, shown, projects: [...projects], chapters: new Map(read) };
};

/** The row that holds the tree's one tab stop (docs/adr/0184 I1). */
let treeFocus: string | null = null;
/** The gm and md sheets of the tree, those in open folders first (docs/adr/0186). */
const titledSheets = (ctx: Ctx, s: Structure) => {
  const { workspace, workspaces, expanded } = ctx.store.get();
  const open = new Set([...(expanded ?? []), ...(workspaces ?? []), ...(workspace ? [workspace] : [])]);
  const sheets = [...new Map([...flatten(s.base), ...flatten(s.shown)].map((entry) => [entry.path, entry])).values()]
    .filter((e) => ["gm", "md"].includes(kindOf(e.path)))
    .map((e) => e.path);
  return titleOrder(sheets, (dir) => open.has(dir));
};

// the context of the latest reading; the loader is one for the window
let loaderCtx: Ctx | null = null;
const loader = treeLoader<Structure>({
  read: () => readStructure(loaderCtx!),
  apply: (s) => {
    baseEntries = s.base;
    entries = s.shown;
    loaderCtx!.projects = s.projects;
    chapters.clear();
    s.chapters.forEach((v, k) => chapters.set(k, v));
  },
  titles: (s) => titledSheets(loaderCtx!, s),
  readTitle: (path) => api.treeTitle(path),
  setTitle: (path, title) => {
    const titles = loaderCtx!.titles;
    if ((titles.get(path) ?? null) === title) return false;
    if (title) titles.set(path, title);
    else titles.delete(path);
    return true;
  },
  reloaded: async () => {
    for (const f of treeReloaded) await f(loaderCtx!);
  },
  failed: (error) => notifyError(withCause("error[A01048]: ツリーの読み込みの後の処理に失敗しました。ツリーの「読みなおす」を選んでください", error)),
  forget: () => {
    baseEntries = [];
    entries = [];
    chapters.clear();
  },
  redraw: () => loaderCtx?.refresh?.(["sidebar"]),
});

/**
 * Reads the workspace again in two stages (docs/adr/0186): resolves once the tree, the projects and their chapters
 * are drawn; the sheets' headings follow. `opening`: a workspace was opened, so the tree shown before is dropped and
 * the loading mark shows if the first stage is slow.
 */
export const reloadTree = (ctx: Ctx, opts?: { opening?: boolean }) => {
  loaderCtx = ctx;
  return loader.reload(opts?.opening ?? false);
};

/** Settles when the headings of the latest reading have been read (docs/adr/0186). */
export const treeTitlesRead = () => loader.titlesRead();

// the item cut is drawn faint until it is pasted (docs/adr/0109)
const cutClass = (path: string) => (clip.current()?.path === path ? " cut" : "");

const row = (r: Row, ctx: Ctx) => {
  const s = ctx.store.get();
  const pad = `padding-left:${8 + r.depth * 16}px`;
  // the one row with the focus is reached by Tab; the arrows move it (docs/adr/0184)
  const tab = `tabindex="${r.entry.path === treeFocus ? 0 : -1}"`;
  if (r.t === "dir") {
    const open = s.expanded.includes(r.entry.path);
    const on = s.selected.includes(r.entry.path) ? " on" : "";
    return `<div class="r ${r.project ? "proj" : ""}${on}${cutClass(r.entry.path)}" ${tab} style="${pad}" data-dir="${esc(r.entry.path)}">${icon(open ? "chevron-down" : "chevron-right", 13)}${
      r.project ? `<span class="ic book">${icon("book-open", 15)}</span>` : icon("folder", 14)
    }<span class="ttl">${esc(r.entry.name)}</span>${r.parentRel ? `<span class="fn">${esc(r.parentRel)}</span>` : ""}${r.project ? `<button type="button" class="iconbtn project-git" data-project-git="${esc(r.entry.path)}" title="Git 設定を開く" aria-label="${esc(r.parentRel ? `${r.parentRel}/${r.entry.name}` : r.entry.name)}の Git 設定を開く">${icon("settings", 14)}</button>` : ""}</div>`;
  }
  const p = r.entry.path;
  const k = kindOf(p);
  const title = r.plot ? "プロット" : (ctx.titles.get(p) ?? stem(r.entry.name));
  // a heading as the name, the file's name small beside it (docs/adr/0004); otherwise the kind
  const fn = r.plot ? "" : ctx.titles.has(p) ? r.entry.name.replace(/\.gm$/, "") : (pluginKindName(k) ?? k);
  const on = s.open.some((d) => d.path === p) || s.selected.includes(p) || (r.plot && s.plot === r.project);
  return `<div class="r ${on ? "on" : ""}${cutClass(p)}" ${tab} style="${pad}" data-file="${esc(p)}" ${r.plot ? `data-plot="${esc(r.project!)}"` : ""}>${icon(
    r.plot ? "table-2" : (ICONS[k] ?? (IMAGE_KINDS.includes(k) ? "image" : "file")),
    14,
  )}<span class="ttl">${esc(title)}</span><span class="fn">${esc(fn)}</span><span class="c">${ctx.decor.map((f) => f(p, ctx)).join("")}</span></div>`;
};

const rowsNow = (ctx: Ctx) => {
  const ws = ctx.store.get().workspace;
  const expanded = new Set(ctx.store.get().expanded);
  const of = (p: string) => chapters.get(p) ?? [];
  const known = new Set(ctx.projects);
  if (!ws) return treeRows(entries, expanded, of);
  return isFlatProjects(ctx.config, ws)
    ? flatProjectRows(ws, entries, expanded, of, known)
    : workspaceRows(ws, orderProjectEntries(ws, entries, known, ctx.config.projectOrder), expanded, of, known);
};

/** The paths a drag or a copy from the pressed row hands outside (docs/adr/0077). */
export const handedOverFrom = (ctx: Ctx, pressed: string) => handedOver(pressed, ctx.store.get().selected, rowsNow(ctx).map((r) => r.entry.path));

/** Writes a folder as a zip whose names are NFC (docs/adr/0077); Rust asks where. */
const zipFolder = async (ctx: Ctx, dir: string) => {
  try {
    const written = await api.zipFolder(dir, zipNames(await api.zipEntries(dir)));
    if (!written) return;
    ctx.notify({ message: `${basename(written)} に書き出しました` });
    await reloadTree(ctx);
    ctx.refresh(["sidebar"]);
  } catch (error) {
    notifyError(withCause(`error[A01039]: ${basename(dir)} を zip に書き出せませんでした。保存先の空き容量と書く権限を確かめてから、もう一度「zip で書き出す…」を選んでください`, error));
  }
};

const copyFiles = async (ctx: Ctx, pressed: string) => {
  const paths = handedOverFrom(ctx, pressed);
  try {
    await api.copyFiles(paths);
    clip.copied();
    ctx.toast(paths.length === 1 ? `${basename(paths[0])} をコピーしました` : `${paths.length} 件をコピーしました`);
  } catch (error) {
    notifyError(withCause("error[A01040]: ファイルをクリップボードにコピーできませんでした。もう一度「コピー」を選んでください", error));
  }
};

/** The rows as the keys see them; a folder is open when expanded or when its children follow (a root project). */
const navRows = (ctx: Ctx): NavRow[] => {
  const rows = rowsNow(ctx);
  const expanded = new Set(ctx.store.get().expanded);
  return rows.map((r, i) => ({
    path: r.entry.path,
    dir: r.t === "dir",
    open: r.t === "dir" && (expanded.has(r.entry.path) || (rows[i + 1]?.depth ?? -1) > r.depth),
    depth: r.depth,
  }));
};

const rowElement = (el: ParentNode, path: string | null) =>
  path === null ? null : el.querySelector<HTMLElement>(`.file-tree [data-file="${CSS.escape(path)}"], .file-tree [data-dir="${CSS.escape(path)}"]`);

const isTreeRow = (t: EventTarget | null | undefined): t is HTMLElement =>
  typeof (t as Element | null | undefined)?.matches === "function" && (t as Element).matches(".file-tree .r");

/** Moves the tab stop to a row and focuses it, without drawing the tree again. */
const focusRow = (el: ParentNode, path: string) => {
  const target = rowElement(el, path);
  if (!target) return;
  el.querySelectorAll<HTMLElement>('.file-tree .r[tabindex="0"]').forEach((r) => r.setAttribute("tabindex", "-1"));
  target.setAttribute("tabindex", "0");
  treeFocus = path;
  target.focus();
};

// the tree is drawn anew on every change (a sheet chosen, a row opened); it stays where it was scrolled,
// and a row that had the focus has it again (docs/adr/0184)
const draw = (el: HTMLElement, ctx: Ctx) => {
  const hadFocus = isTreeRow(document.activeElement) && el.contains(document.activeElement);
  keepScroll(el, ".file-tree", () => drawRows(el, ctx));
  if (hadFocus) rowElement(el, treeFocus)?.focus({ preventScroll: true });
};

/** The rows now, with the tab stop kept on a row shown (docs/adr/0184 I1). */
const rowsWithFocus = (ctx: Ctx) => {
  const rows = rowsNow(ctx);
  treeFocus = rovingFocus(rows.map((r) => r.entry.path), treeFocus);
  return rows;
};

const drawRows = (el: HTMLElement, ctx: Ctx) => {
  const s = ctx.store.get();
  const flat = isFlatProjects(ctx.config, s.workspace);
  const flatTitle = flat ? "階層ツリーに戻す" : "プロジェクトを平滑化して表示";
  el.innerHTML = `<div class="acts">
      <span class="iconbtn" data-act="new-file" title="新しいシート">${icon("square-pen")}</span>
      <span class="iconbtn" data-act="new-folder" title="新しいフォルダ">${icon("folder-plus")}</span>
      <span class="iconbtn" data-act="new-project" title="新しいプロジェクト（golem new）">${icon("book-plus")}</span>
      <span class="sp"></span>
      <span class="iconbtn" data-act="refresh" title="読みなおす">${icon("refresh-cw")}</span>
      <span class="iconbtn" data-act="collapse" title="すべて閉じる">${icon("chevrons-down-up")}</span>
      <button type="button" class="iconbtn${flat ? " on" : ""}" data-act="toggle-flat-projects" aria-pressed="${flat}" title="${flatTitle}" aria-label="${flatTitle}">${icon("list")}</button>
    </div>
    <div class="file-tree">${
      loader.state() === "loading"
        ? `<div class="tree-loading" role="status">${icon("refresh-cw", 14)}<span>読み込んでいます…</span></div>`
        : loader.state() === "waiting"
        ? ""
        : !s.workspace
        ? `<div class="empty">ワークスペースを足してください。<br><span class="btn" data-act="add-ws">フォルダを選ぶ</span></div>`
        : rowsWithFocus(ctx).map((r) => row(r, ctx)).join("") || `<div class="empty">${
            flat && entries.length > 0
              ? "表示できるプロジェクト（manifest.toml）がありません。ツールバーのボタンで階層ツリーに戻れます。"
              : "空のワークスペースです。"
          }</div>`
    }</div>`;
};

/** A directory for a new file: the open sheet's, or the workspace's root. */
const targetDir = (ctx: Ctx) => {
  const d = focused(ctx.store.get());
  return d ? dirname(d.path) : ctx.store.get().workspace;
};

/** Both rename entry points ask for the new name and rename with every reference of the workspace (ADR 0071, ADR 0265). */
const renameTreeItem = async (ctx: Ctx, from: string) => {
  if (!canRenameTreeItem(from, editingWorkspaces(ctx.store.get()), ctx.projects)) return;
  const name = await ask("名前を変える", basename(from));
  if (name === null) return;
  const to = renameTarget(from, name);
  if (!to) return;
  await renameTreeItemOnDisk(ctx, from, to, reloadTree);
};

/** Creates exactly one child of the row that opened the menu. */
export const createAt = async (ctx: Ctx, parent: string, dir: boolean) => {
  const name = await ask(dir ? "新しいフォルダの名前" : "新しいシートの名前");
  if (name === null) return;
  // the sheet and folder dialogs may be closed with Esc (docs/adr/0278)
  const kindIndex = dir ? null : await choiceDialog("シートの種類", "", [...SHEET_KINDS], { escape: true });
  if (!dir && kindIndex === null) return;
  const path = createdPath(parent, name, kindIndex === null ? null : SHEET_KINDS[kindIndex]);
  if (!path) return toast("名前には一つの名前だけを指定してください");
  try {
    await api.createEntry(path, dir);
    await reloadTree(ctx);
    ctx.store.dispatch({ type: "expand", path: parent, on: true });
    ctx.refresh(["sidebar"]);
    if (!dir) await ctx.open([path]);
  } catch (error) {
    notifyError(withCause(`error[A01041]: ${basename(path)} を作れませんでした。理由を確かめてから、もう一度「${dir ? "フォルダを追加" : "シートを追加"}」を選んでください`, error));
  }
};

/** Adds a folder the writer picks in a native dialog that Rust opens (docs/adr/0050). */
export const addWorkspace = async (ctx: Ctx) => {
  const written = await api.addWorkspace().catch(error => { notifyError(withCause("error[A01042]: ワークスペースを足せませんでした。フォルダを読む権限を確かめてから、もう一度フォルダを選んでください", error)); return null; });
  if (!written) return;
  const before = ctx.config.workspaces;
  adopt(ctx.config, written);
  await ctx.saveConfig();
  const p = ctx.config.workspaces.find((w) => !before.includes(w));
  if (p) ctx.store.dispatch({ type: "workspace", path: p });
};

/** Resolves the ordinary New Sheet name before any file is created (docs/adr/0093). */
const newSheetName = async (input: string): Promise<string | null> => {
  const leaf = basename(input);
  if (ext(leaf)) return input;
  const name = input.replace(/\.+$/, "");
  if (!basename(name)) return toast("シートの名前を指定してください"), null;
  // the dialog's own やめる cancels (docs/adr/0278)
  const formats = [
    { label: "Markdown (.md)", extension: ".md" },
    { label: "Golem (.gm)", extension: ".gm" },
  ];
  const choice = await choiceDialog("シートの形式", "", formats.map(({ label }) => label), { escape: true });
  const extension = choice === null ? "" : formats[choice].extension;
  return extension ? name + extension : null;
};

const prepareProjectFonts = async (ctx: Ctx, project: string) => {
  try {
    for (const prepare of ctx.onNewProject) await prepare(project, ctx);
  } catch (error) {
    ctx.notify({ message: withCause(`warning[A01043]: ${basename(project)} のフォントを用意できませんでした。「ライブラリ」でフォントがあるかを確かめてください`, error), level: "warning" });
  }
};

const initializeProject = async (ctx: Ctx, root: string) => {
  if (ctx.projects.includes(root))
    return void ctx.notify({ message: `warning[A01044]: ${root} はすでに Golem プロジェクトのため、初期化しません。ツリーでそのまま開いてください`, level: "warning" });
  if (initializing.has(root))
    return void ctx.notify({ message: `${root} を初期化しています` });
  initializing.set(root, "placing");
  try {
    try {
      await api.initializeWorkspaceProject(root);
    } catch (error) {
      ctx.notify({ message: withCause(`error[A01045]: ${root} を Golem プロジェクトに初期化できませんでした。フォルダの書く権限を確かめてから、もう一度「Golem プロジェクトに初期化」を選んでください`, error), level: "error", sticky: true });
      return;
    }
    initializing.set(root, "refreshing");

    await prepareProjectFonts(ctx, root);
    try {
      await reloadTree(ctx);
      if (!ctx.projects.includes(root)) throw new Error(internalError("error[A01046]: 初期化したプロジェクトがツリーにありません"));
      forgetGrid(root);
      forgetManifest(root);
      const [grid] = await Promise.all([gridOf(root), loadManifest(root)]);
      ctx.store.dispatch({ type: "projectInitialized", root, grid });
      ctx.refresh(["sidebar", "rightSidebar", "status", "previewTab"]);
    } catch (error) {
      ctx.notify({ message: withCause(`error[A01047]: ${root} は初期化しましたが、読みなおせませんでした。ツリーの「読みなおす」を押してください`, error), level: "error", sticky: true });
      return;
    }
    ctx.notify({ message: `Golem プロジェクトに初期化しました：${root}` });
  } finally {
    initializing.delete(root);
  }
};

/**
 * A Golem project made by golem new in a folder: the root from the button, a folder from its menu
 * (docs/adr/0004, docs/adr/0217). A failing exit and a refused call give the same sticky error.
 */
const newProjectIn = async (ctx: Ctx, dir: string) => {
  const s = ctx.store.get();
  const ws = s.workspace;
  const name = ws && (await ask("新しいプロジェクトの名前（golem new）"));
  if (!ws || !name || ctx.store.get().workspace !== ws) return;
  if (dir === s.templateWorkspace && (!createdPath(dir, name, null) || name.startsWith(".aleph-template-"))) {
    return toast("プロジェクトのフォルダ名を一つ指定してください");
  }
  // a name like an option is not passed to golem (docs/adr/0048)
  if (name.startsWith("-")) return void ctx.notify({ message: "warning[A01085]: 「-」で始まる名前のプロジェクトは作れません。もう一度「新しいプロジェクト」を選んで、ほかの名前にしてください", level: "warning" });
  const failed = (cause: unknown) => void ctx.notify({
    message: withCause(`error[A01049]: golem new でプロジェクト ${name} を作れませんでした。golem の出力を確かめてから、もう一度作ってください`, cause),
    level: "error",
    sticky: true,
  });
  let out: Awaited<ReturnType<typeof golem>>;
  try {
    // fonts come from the shared library, never from golem's download (docs/adr/0004, docs/adr/0014)
    out = await golem(ctx, dir, ["new", name, "--no-fonts"]);
  } catch (error) {
    // Rust refuses a name that is not one folder name (docs/adr/0048)
    return failed(error);
  }
  if (out.code !== 0) return failed(out.stderr || out.stdout);
  const project = `${dir}/${name}`;
  await prepareProjectFonts(ctx, project);
  await reloadTree(ctx);
  if (dir !== ws) ctx.store.dispatch({ type: "expand", path: dir, on: true });
  ctx.store.dispatch({ type: "expand", path: project, on: true });
  return ctx.open([`${project}/chapters/01.gm`]);
};

/** A folder of the open workspace, below its root, that is neither a project nor inside one (docs/adr/0217 I1). */
const takesNewProject = (ctx: Ctx, dir: string) => {
  const { workspace, templateWorkspace } = ctx.store.get();
  return !!workspace && workspace !== templateWorkspace && dir.startsWith(workspace + "/")
    && !ctx.projects.includes(dir) && projectOf(dir, ctx.projects) === null;
};

/** The workspace menu is also available when the root has no tree row. */
export const workspaceProjectItem = (ctx: Ctx, root: string | null): MenuItem | null =>
  root && root === ctx.store.get().workspace && root !== ctx.store.get().templateWorkspace
    ? {
        label: ctx.projects.includes(root) ? "Golem プロジェクトに初期化（初期化済み）" : "Golem プロジェクトに初期化",
        icon: icon("book-plus", 14),
        disabled: ctx.projects.includes(root) || initializing.has(root),
        run: () => { if (root === ctx.store.get().workspace) void runTreeAct(ctx, "init-project"); },
      }
    : null;

let configSave = Promise.resolve();
const queueConfigSave = (ctx: Ctx, onError: (error: unknown) => void) => {
  configSave = configSave.then(() => ctx.saveConfig()).catch(onError);
  return configSave;
};

const toggleFlatProjects = (ctx: Ctx) => {
  const ws = ctx.store.get().workspace;
  if (!ws) return;
  ctx.config.flatProjects = setFlatProjects(ctx.config.flatProjects, ws, !isFlatProjects(ctx.config, ws));
  ctx.refresh(["sidebar"]);
  return queueConfigSave(ctx, (error) => { notifyError(withCause("error[A01053]: ファイルツリーの表示設定を保存できませんでした。もう一度切り替えてください", error)); });
};

/** The tree's actions (the buttons above it), also run as commands (docs/adr/0023). */
export const runTreeAct = async (ctx: Ctx, act: string) => {
  const s = ctx.store.get();
  switch (act) {
    case "init-project":
      if (s.workspace && s.workspace !== s.templateWorkspace) await initializeProject(ctx, s.workspace);
      return;
    case "add-ws":
      return addWorkspace(ctx);
    case "refresh":
      await reloadTree(ctx);
      return ctx.refresh(["sidebar"]);
    case "collapse":
      return ctx.store.dispatch({ type: "collapseAll" });
    case "toggle-flat-projects":
      return toggleFlatProjects(ctx);
    case "new-folder": {
      const dir = targetDir(ctx);
      const name = dir && (await ask("新しいフォルダの名前"));
      if (!dir || !name) return;
      await api.makeDir(`${dir}/${name}`);
      await reloadTree(ctx);
      return ctx.store.dispatch({ type: "expand", path: dir, on: true });
    }
    case "new-project":
      // the button makes it at the root (docs/adr/0217)
      return s.workspace ? newProjectIn(ctx, s.workspace) : undefined;
    case "new-file": {
      const project = focused(s)?.project ?? null;
      const dir = project ?? targetDir(ctx);
      if (!dir) return;
      const proposed = project
        ? await ask("新しい章のファイル名", `chapters/${String((chapters.get(project)?.length ?? 0) + 1).padStart(2, "0")}.gm`)
        : await ask("新しいシートの名前", "untitled.md");
      if (proposed === null) return;
      const name = await newSheetName(proposed);
      if (name === null) return;
      const path = `${dir}/${name}`;
      if (await api.exists(path)) return void ctx.notify({ message: `warning[A01086]: ${name} がもうあるため、作りませんでした。もう一度「新しいシート」を選んで、ほかの名前にしてください`, level: "warning" });
      await api.writeText(path, project ? "# \n" : "", true);
      if (project && ext(name) === "gm") {
        await updateChapter(ctx, path, project, "add");
      }
      await reloadTree(ctx);
      return ctx.open([path], { line: 1, col: 2 });
    }
  }
};

/** Keep an open manifest in step with the checked update, unless the writer edited it meanwhile. */
const updateChapter = async (ctx: Ctx, path: string, project: string, mode: "add" | "toggle") => {
  const manifestPath = `${project}/manifest.toml`;
  try {
    const currentManifest = () => allDocs(ctx.store.get()).find((doc) => doc.path === manifestPath);
    if (currentManifest()) await ctx.save([manifestPath]);
    const before = currentManifest();
    if (before && before.text !== before.saved) return;
    const { text: updated } = await api.updateManifestChapter(project, path, mode);
    const current = currentManifest();
    if (before && current && current.text === before.text && current.saved === before.saved) {
      const editor = ctx.editors.get(manifestPath);
      if (editor && editor.text() !== updated) editor.apply([{ from: 0, to: editor.text().length, insert: updated }], "manifest");
      else ctx.store.dispatch({ type: "edit", path: manifestPath, text: updated });
      ctx.store.dispatch({ type: "saved", path: manifestPath, text: updated });
    }
  } catch (error) {
    notifyError(withCause("error[A01050]: manifest.toml の章の一覧を更新できませんでした。manifest.toml を開いて、章の一覧を確かめてください", error));
  }
};

const toggleChapter = async (ctx: Ctx, path: string, project: string) => {
  await updateChapter(ctx, path, project, "toggle");
  await reloadTree(ctx);
  ctx.refresh(["sidebar"]);
};

const exportSelected = async (ctx: Ctx, paths: string[]) => {
  try {
    const opened = new Map(allDocs(ctx.store.get()).map((doc) => [doc.path, doc]));
    const parts = paths.map((path) => ({
      path,
      live: opened.has(path) ? (ctx.editors.get(path)?.text() ?? opened.get(path)!.text) : null,
    }));
    if (await api.exportChapters(parts)) ctx.toast(`${paths.length} 件の原稿を書き出しました`);
  } catch (error) {
    notifyError(withCause("error[A01051]: 選択した原稿を書き出せませんでした。保存先の書く権限と空き容量を確かめてから、もう一度「選択した原稿を書き出す」を選んでください", error));
  }
};

/** Report a failed open when the user picks a file from the tree or the palette. */
export const openListedFile = async (ctx: Ctx, path: string, newTab: boolean) => {
  try {
    await ctx.open([path], undefined, { newTab });
  } catch (error) {
    notifyError(withCause(`error[A01002]: ${basename(path)} を開けませんでした。ファイルの内容と読み取り権限を確かめてください`, error));
  }
};

type Mods = { altKey: boolean; shiftKey: boolean; metaKey: boolean };

/** A file row pressed by a click, or by Space without modifiers (docs/adr/0184). */
const pressFile = (ctx: Ctx, d: DOMStringMap, mods: Mods) => {
  const s = ctx.store.get();
  const file = d.file!;
  // ⌥ opens in a new tab (docs/adr/0024)
  const newTab = mods.altKey;
  if (d.plot) return void ctx.open([`${d.plot}/plot.csv`], undefined, { newTab });
  // a font in a project opens its specimen tab, never an editor (docs/adr/0184 I6)
  const font = fontRowClick(file, ctx.projects);
  if (font) return ctx.store.dispatch({ type: "showFontSpecimen", font });
  // a kind Aleph cannot open (in a project's build/, a font outside a project) is only selected (docs/adr/0077)
  if (!opensOnClick(file)) return ctx.store.dispatch({ type: "select", paths: [file], anchor: file });
  if (kindOf(file) === "gm" && (mods.shiftKey || mods.metaKey)) {
    const gm = rowsNow(ctx).flatMap((r) => (r.t === "file" && kindOf(r.entry.path) === "gm" ? [r.entry.path] : []));
    const sel = selectChapters(gm, s.selected, s.anchor, file, mods.shiftKey ? "range" : "toggle");
    if (sel.length) return void ctx.open(sel, undefined, { newTab });
    return;
  }
  return void openListedFile(ctx, file, newTab);
};

/**
 * A key's operation on the focused row: the item of that row's right-click menu, or for ⌘V on a
 * file, of its parent folder's (docs/adr/0184 I2). The plot's row has no menu, so only ⌘V acts there.
 */
const treeOp = (ctx: Ctx, op: TreeOp) => {
  const row = rowsNow(ctx).find((r) => r.entry.path === treeFocus);
  if (!row || (op !== "paste" && row.t === "file" && row.plot)) return false;
  const focus = { path: row.entry.path, dir: row.t === "dir" };
  return runMenuOp(treeMenus, menuTarget(op, focus, editingWorkspaces(ctx.store.get())), ctx);
};

const clipboardGate = createClipboardGate();
const hearsFocus = new WeakSet<HTMLElement>();

/** ⌘C, ⌘X or ⌘V in the tree, once per press whether it came as a keydown, a ClipboardEvent or both (I4). */
const runClipboard = (ctx: Ctx, kind: ClipKind, source: "key" | "event") => {
  if (ctx.store.get().modal) return;
  if (clipboardGate(kind, source, performance.now())) treeOp(ctx, kind);
};

const NAV_KEYS: readonly string[] = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

/** The focused row's clipboard and navigation keys (docs/adr/0184, docs/adr/0255). */
const onTreeKey = (ctx: Ctx, el: HTMLElement, e: KeyboardEvent) => {
  if (!isTreeRow(e.target) || e.isComposing || ctx.store.get().modal) return;
  const d = e.target.dataset;
  const kind = clipKindOf(strokeOf(e, isMac()));
  if (kind) {
    e.preventDefault();
    return runClipboard(ctx, kind, "key");
  }
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  // Enter opens TeX and lock files. Other files keep the tree's rename binding.
  if (e.key === "Enter" && d.file && texOrLockFile(d.file)) {
    e.preventDefault();
    return pressFile(ctx, d, e);
  }
  if (e.key === " ") {
    e.preventDefault();
    if (d.dir) return ctx.store.dispatch({ type: "expand", path: d.dir, on: true });
    return pressFile(ctx, d, { altKey: false, shiftKey: false, metaKey: false });
  }
  if (!NAV_KEYS.includes(e.key)) return;
  e.preventDefault();
  const step = navigate(navRows(ctx), d.file ?? d.dir ?? null, e.key as NavKey);
  if (!step) return;
  if ("focus" in step) return focusRow(el, step.focus);
  ctx.store.dispatch({ type: "expand", path: step.expand, on: step.on });
};

/** A workspace in the settings: its path, how it is committed automatically, and the switch for that (docs/adr/0328). */
const workspaceItem = async (ctx: Ctx, ws: string, index: number) => {
  const read = await gitOperation(ws, "repository", {}).then((repository) => ({ repository }), (error) => ({ failure: gitFailure(error).message }));
  const { text, on } = autoCommitRow(ctx.config, ws, read);
  const choice = on === null ? "" : `<span class="auto-commit">自動コミット<button type="button" class="toggle${on ? " on" : ""}" role="switch" aria-checked="${on}" aria-label="${esc(basename(ws))} の自動コミット" data-autows="${esc(ws)}"></button></span>`;
  return item(basename(ws), `${esc(ws)}<br>${esc(text)}`, `${choice}<span class="btn" data-rmws="${index}">外す</span>`);
};

export const mountTree = (ctx: Ctx) => {
  // a cut cannot move across workspaces, and its faint row follows it (docs/adr/0109)
  ctx.store.subscribe((s, prev) => { if (s.workspace !== prev.workspace) clip.switched(); });
  clip.listen(() => ctx.refresh(["sidebar"]));
  ctx.sidebar.files = {
    icon: "files",
    title: "ファイル",
    render: async (el) => {
      if (!entries.length && loader.state() === "idle") await reloadTree(ctx);
      draw(el, ctx);
      el.onclick = async (e) => {
        const settings = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-project-git]");
        if (settings?.dataset.projectGit) return openRepositorySettings(ctx, settings.dataset.projectGit, settings.dataset.projectGit, settings);
        const t = (e.target as HTMLElement).closest<HTMLElement>("[data-file],[data-dir],[data-act]");
        if (!t) return;
        const d = t.dataset;
        const s = ctx.store.get();
        if (d.dir) return ctx.store.dispatch({ type: "expand", path: d.dir, on: !s.expanded.includes(d.dir) });
        if (d.file) return pressFile(ctx, d, e as MouseEvent);
        return runTreeAct(ctx, d.act!);
      };
      el.ondblclick = async (e) => {
        const t = (e.target as HTMLElement).closest<HTMLElement>("[data-file]");
        if (t?.dataset.file) await renameTreeItem(ctx, t.dataset.file);
      };
      // the row a click or Tab focuses holds the tab stop (docs/adr/0184 I1)
      if (!hearsFocus.has(el)) {
        hearsFocus.add(el);
        el.addEventListener("focusin", (e) => {
          const path = isTreeRow(e.target) ? (e.target.dataset.file ?? e.target.dataset.dir) : undefined;
          if (path && path !== treeFocus) focusRow(el, path);
        });
      }
      el.onkeydown = (e) => onTreeKey(ctx, el, e);
    },
  };

  // the tree's keys (docs/adr/0184); ⌘C, ⌘X and ⌘V are the app menu's and are not bound here
  const treeCommand = (id: string, label: string, op: TreeOp, keys?: string[]) => ({
    id, label, keys, keyContexts: ["tree"] as const,
    when: () => true,
    run: (c: Ctx) => void treeOp(c, op),
  });
  addCommands(ctx.commands,
    treeCommand("tree.copy", "ファイルツリー：コピー", "copy"),
    treeCommand("tree.cut", "ファイルツリー：切り取り", "cut"),
    treeCommand("tree.paste", "ファイルツリー：貼り付け", "paste"),
    treeCommand("tree.rename", "ファイルツリー：名前を変える", "rename", ["Enter"]),
    treeCommand("tree.trash", "ファイルツリー：ゴミ箱に移す", "trash", ["Mod-Backspace"]),
    {
      id: "tree.selectAll", label: "ファイルツリー：すべて選ぶ", keys: ["Mod-a"], keyContexts: ["tree"] as const,
      when: () => true,
      run: (c: Ctx) => {
        const paths = selectAllPaths(navRows(c));
        c.store.dispatch({ type: "select", paths, anchor: treeFocus });
      },
    },
    {
      id: "tree.toggleFlatProjects", label: "ファイルツリー：プロジェクトの平滑化表示を切り替え",
      when: (s) => Boolean(s.workspace),
      run: (c: Ctx) => void toggleFlatProjects(c),
    },
  );

  // ⌘C, ⌘X and ⌘V may come as the menu's ClipboardEvent instead of, or after, the keydown (I4)
  for (const kind of ["copy", "cut", "paste"] as const)
    document.addEventListener(kind, (e) => {
      if (!isTreeRow(document.activeElement)) return;
      e.preventDefault();
      runClipboard(ctx, kind, "event");
    });

  // a renamed row keeps the focus
  ctx.onRename.push((from, to) => {
    if (treeFocus === from) treeFocus = to;
  });

  // "Finder で表示" for files, folders and projects (docs/adr/0053)
  treeMenus.push((path, dir, c) => {
    const item = dir ? workspaceProjectItem(c, path) : null;
    return item ? [item] : [];
  });
  treeMenus.push((path, dir, c) => !dir && kindOf(path) === "epub"
    ? [{ label: "EPUB を確認", icon: icon("book-open", 14), run: () => void c.open([path]) }]
    : []);
  treeMenus.push((p) => revealItems(p, (x) => void api.revealPath(x).catch((e) => notifyError(String(e))), icon("folder", 14)));
  // the files' URLs on the pasteboard, and a folder's zip (docs/adr/0077)
  treeMenus.push((p, dir) => [
    // cut and paste (docs/adr/0109): one movable item is cut; folders and projects take a paste
    ...(canRenameTreeItem(p, editingWorkspaces(ctx.store.get()), ctx.projects)
      ? [clip.current()?.path === p
          ? { id: "file:cancel-cut", label: "切り取りをやめる", icon: icon("x", 14), run: () => clip.cancel() }
          : { id: "file:cut", label: "切り取り", icon: icon("scissors", 14), run: () => void cutItem(ctx, p, reloadTree) }]
      : []),
    { id: "file:copy", label: "コピー", icon: icon("files", 14), run: () => void copyFiles(ctx, p) },
    ...(dir && !editingWorkspaces(ctx.store.get()).includes(p)
      ? [{ id: "file:paste", label: "貼り付け", icon: icon("clipboard-paste", 14), run: () => void pasteInto(ctx, p, reloadTree) }]
      : []),
    ...(dir ? [{ id: "folder:zip", label: "zip で書き出す…", icon: icon("folder", 14), run: () => void zipFolder(ctx, p) }] : []),
  ]);
  treeMenus.push((p, dir, c) => offersSharedCopy(p, dir, c.config.libraryDir)
    ? [{ id: "file:copy-library", label: "共有ライブラリにコピー", icon: icon("copy", 14), run: () => void copyTreeAsset(
        p, c.config.libraryDir, invoke,
        ({ message, level }) => level === "error" ? notifyError(message) : c.toast(message),
      )}]
    : []);
  treeMenus.push((p) =>
    canRenameTreeItem(p, editingWorkspaces(ctx.store.get()), ctx.projects)
      ? [{ id: "file:rename", label: "名前を変える", icon: icon("pencil", 14), run: () => void renameTreeItem(ctx, p) }]
      : [],
  );

  treeMenus.push((path, dir) => {
    const ws = ctx.store.get().workspace;
    if (!dir || !ws || isFlatProjects(ctx.config, ws)) return [];
    const neighbors = projectNeighbors(ws, entries, new Set(ctx.projects), ctx.config.projectOrder, path);
    return (["up", "down"] as const).flatMap((direction): MenuItem[] => neighbors[direction]
      ? [{ id: `folder:${direction}`, label: direction === "up" ? "一つ上へ" : "一つ下へ", run: () => {
          ctx.config.projectOrder = moveProject(ws, entries, new Set(ctx.projects), ctx.config.projectOrder, path, direction);
          ctx.refresh(["sidebar"]);
          void queueConfigSave(ctx, (error) => { notifyError(withCause("error[A01052]: プロジェクトの並び順を保存できませんでした。もう一度並べ替えてください", error)); });
        } }]
      : []);
  });

  treeMenus.push((p, dir) => dir
    ? [
        { id: "folder:new-folder", label: "フォルダを追加", icon: icon("folder-plus", 14), run: () => void createAt(ctx, p, true) },
        { id: "folder:new-sheet", label: "シートを追加", icon: icon("square-pen", 14), run: () => void createAt(ctx, p, false) },
        // a project in this folder (docs/adr/0217)
        ...(takesNewProject(ctx, p)
          ? [{ id: "folder:new-project", label: "このフォルダに新しいプロジェクト（golem new）…", icon: icon("book-plus", 14), run: () => newProjectIn(ctx, p) }]
          : []),
        ...(ctx.projects.includes(p)
          ? [{ id: "folder:migrate", label: "旧記法を移行…", icon: icon("hammer", 14), run: () => void runMigrateCommand(ctx, p) }]
          : []),
      ]
    : []);

  treeMenus.push((path, dir) => {
    if (dir) return [];
    const items: MenuItem[] = [];
    if (["gm", "md", "txt"].includes(kindOf(path))) items.push(
      { id: "file:open", label: "開く", run: () => void ctx.open([path]) },
      { id: "file:open-other", label: "別ペインで開く", run: () => void ctx.open([path], undefined, { otherPane: true }) },
    );
    const project = projectOf(path, ctx.projects);
    if (kindOf(path) === "gm" && project) {
      const registered = (chapters.get(project) ?? []).includes(path);
      items.push({ id: registered ? "file:chapter-remove" : "file:chapter-add", label: registered ? "chapters から削除" : "chapters に追加", run: () => void toggleChapter(ctx, path, project) });
    }
    const selected = ctx.store.get().selected;
    const paths = selected.includes(path) ? selected : [path];
    const shown = rowsNow(ctx).flatMap((row) => row.t === "file" ? [row.entry.path] : []);
    const ordered = selectedGmInTreeOrder(shown, paths);
    if (ordered) items.push({ id: "file:export", label: "選択した原稿を書き出す", run: () => void exportSelected(ctx, ordered) });
    return items;
  });

  // a row's right-click: the items the other parts add
  document.addEventListener("contextmenu", (e) => {
    if ((e.target as Element).closest<HTMLButtonElement>("[data-project-git]")?.dataset.projectGit) return;
    const row = (e.target as HTMLElement).closest<HTMLElement>(".file-tree [data-file]:not([data-plot]), .file-tree [data-dir]");
    const path = row?.dataset.file ?? row?.dataset.dir;
    if (!row || !path) return;
    let anchor = row;
    if (row.dataset.file && !ctx.store.get().selected.includes(path)) {
      ctx.store.dispatch({ type: "select", paths: [path], anchor: path });
      // Selecting a file redraws its row.
      if (!row.isConnected) {
        const drawn = document.querySelector<HTMLElement>(`.file-tree [data-file="${CSS.escape(path)}"]:not([data-plot])`);
        if (!drawn) return;
        anchor = drawn;
      }
    }
    const state = ctx.store.get();
    const dir = row.dataset.dir !== undefined;
    const current = () => {
      const now = ctx.store.get();
      return anchor.isConnected && now.workspace === state.workspace && now.selected.length === state.selected.length
        && now.selected.every((file, i) => file === state.selected[i]);
    };
    const items = treeMenuItems(treeMenus.flatMap(make => make(path, dir, ctx)),
      dir ? [] : placeItems("tree", path, current), dir);
    showDrillContextMenu(e, anchor, withUserSection(ctx, "tree", items),
      { name: "ファイルツリーのメニュー", current,
        restoreFocus: () => { if (anchor.isConnected) anchor.focus({ preventScroll: true }); },
        watch: refresh => ctx.store.subscribe(refresh) }, true);
  });

  // after saving a manifest or a style, chapters and grids are read again
  ctx.onRename.push((from) => {
    if (from.endsWith("/style.toml")) forgetGrid(dirname(from));
  });

  ctx.settings.push({
    id: "tree-visibility",
    label: "ファイルツリー",
    group: "オプション",
    render: (c) =>
      item("隠しファイルを表示", "名前が . で始まるファイルとフォルダを表示する", toggle("showHiddenFiles", c.config.showHiddenFiles)) +
      item(".gitignore 対象のファイルを表示", "ワークスペースの .gitignore に従う", toggle("showGitignoredFiles", c.config.showGitignoredFiles)),
    onClick: async (el, c) => {
      const setting = el.closest<HTMLElement>("[data-toggle]")?.dataset.toggle;
      if (setting !== "showHiddenFiles" && setting !== "showGitignoredFiles") return false;
      c.config[setting] = !c.config[setting];
      await c.saveConfig();
      await reloadTree(c);
      c.refresh(["sidebar"]);
      return true;
    },
  });

  ctx.settings.push({
    id: "workspaces",
    label: "ワークスペース",
    group: "オプション",
    render: async (c) =>
      (await Promise.all(c.config.workspaces.map((w, i) => workspaceItem(c, w, i)))).join("") +
      item("ワークスペースを足す", "フォルダを一つワークスペースにする。Git のリポジトリなら Git の機能も使える", `<span class="btn" data-addws>フォルダを選ぶ</span>`),
    onClick: async (el, c) => {
      const t = el.closest<HTMLElement>("[data-rmws],[data-addws],[data-autows]");
      if (!t) return false;
      if (t.dataset.autows !== undefined) {
        const ws = t.dataset.autows;
        c.config.workspaceAutoCommit = setWorkspaceAutoCommit(c.config.workspaceAutoCommit, ws, !autoCommitChoice(c.config, ws));
        await c.saveConfig();
      } else if (t.dataset.rmws !== undefined) {
        c.config.workspaces.splice(Number(t.dataset.rmws), 1);
        await c.saveConfig();
      } else await addWorkspace(c);
      return true;
    },
  });
};
