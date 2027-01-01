// Files changed outside (docs/adr/0063): the FSEvents batches from Rust, the check before
// each save, and what an open sheet does when its file changed or went: reload, take
// both sides' changes in, or stop saving and ask, in words that need no Git.
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api.ts";
import { forgetMeta, freezeMetaForMove } from "./attach.ts";
import type { Ctx } from "./ctx.ts";
import { noteShown } from "./docs.ts";
import { startClient } from "./lsp/client.ts";
import { consumed, followBatch, type Move, type OutsideDeps } from "./outside-move.ts";
import { basename } from "./path.ts";
import { allDocs, type Doc } from "./store.ts";
import { choiceDialog, confirmDialog } from "./ui/dom.ts";
import { settleConflicts } from "./ui/mergedialog.ts";
import { notifications } from "./ui/notices.ts";
import { reloadTree } from "./ui/tree.ts";
import { classifyChange, mergeVersion, saveCheck, type SheetVersion } from "./watch.ts";
import { TEXT_KINDS } from "./workspace.ts";
import { withCause } from "./messages.ts";
import { exportStates } from "./exportstatesmount.ts";

/** Sheets whose saves are stopped until the writer chooses: a conflict with the disk, or the file gone. */
const stopped = new Map<string, "conflict" | "gone">();
const keyOf = (path: string) => `external:${path}`;

const readDisk = async (path: string): Promise<string | null> => ((await api.exists(path)) ? api.readText(path).catch(() => null) : null);
const docOf = (ctx: Ctx, path: string) => allDocs(ctx.store.get()).find((d) => d.path === path);
const textOf = (ctx: Ctx, d: Doc) => ctx.editors.get(d.path)?.text() ?? d.text;
/** The sheet's version now, or null when it is closed (docs/adr/0116). */
const versionOf = (ctx: Ctx, path: string): SheetVersion | null => {
  const d = docOf(ctx, path);
  return d ? { saved: d.saved, text: textOf(ctx, d) } : null;
};

const clear = (path: string) => {
  stopped.delete(path);
  notifications().dismissKey(keyOf(path));
};

export const finishWrite = (path: string) => {
  if (stopped.has(path)) clear(path);
};

/** Puts `text` in the sheet (one edit, caret kept) and makes `saved` the disk's. */
const put = (ctx: Ctx, d: Doc, text: string, disk: string) => {
  const ed = ctx.editors.get(d.path);
  if (ed?.fromOutside) ed.fromOutside(text);
  else if (ed) ed.setText(text);
  else ctx.store.dispatch({ type: "edit", path: d.path, text });
  ctx.store.dispatch({ type: "saved", path: d.path, text: disk });
};

const write = async (ctx: Ctx, path: string, text: string) => {
  await api.writeText(path, text);
  ctx.store.dispatch({ type: "saved", path, text });
  clear(path);
};

/** The disk's text in place of Aleph's changes (⌘Z brings them back). */
const useDisk = async (ctx: Ctx, path: string) => {
  const d = docOf(ctx, path);
  const disk = await readDisk(path);
  if (!d || disk === null) return;
  put(ctx, d, disk, disk);
  clear(path);
};

/**
 * The sheet follows a file that Aleph itself wrote, without the notice of another app. Unsaved text and
 * a file that cannot be read are left to `followChange`, so this never stops what comes after the write.
 */
export const followOwnWrite = async (ctx: Ctx, path: string): Promise<void> => {
  const disk = await readDisk(path).catch(() => null);
  const d = docOf(ctx, path);
  if (!d || disk === null || textOf(ctx, d) !== d.saved) return;
  put(ctx, d, disk, disk);
  finishWrite(path);
};

const confirmOverwrite = (path: string) => confirmDialog(`${basename(path)} を Aleph の内容で上書きします。ほかのアプリでの変更はなくなります`, "上書きする");

/** Aleph's text written over the disk's, after asking. */
const overwrite = async (ctx: Ctx, path: string) => {
  const d = docOf(ctx, path);
  if (!d || !(await confirmOverwrite(path))) return;
  await write(ctx, path, textOf(ctx, d));
};

/** The screen to settle the conflicts, on the disk's text as it is now. */
const settle = async (ctx: Ctx, path: string): Promise<void> => {
  const d = docOf(ctx, path);
  const disk = await readDisk(path);
  if (!d || disk === null) return;
  // a sheet moved to a sheet window may be typed in while the screen waits: the answer is shifted past it (docs/adr/0196)
  const read = ctx.view.readSheet?.(d.path) ?? null;
  const base = read?.text ?? textOf(ctx, d);
  // a sheet window shifts its answer past what was typed meanwhile; this window's sheet is merged again when it changed (docs/adr/0116)
  const m = await mergeVersion({ saved: d.saved, text: base }, disk, () => {
    const now = versionOf(ctx, path);
    return now && read ? { ...now, text: base } : now;
  });
  if (!m) {
    read?.finish(base);
    return settle(ctx, path);
  }
  const text = m.conflicts ? await settleConflicts(basename(path), m.chunks) : m.text;
  if (text === null) return void read?.finish(base);
  put(ctx, d, read ? read.finish(text) : text, disk);
  clear(path);
};

const closeSheet = (ctx: Ctx, path: string) => {
  clear(path);
  const s = ctx.store.get();
  s.panes.forEach((p, pi) =>
    p.tabs.forEach((t, ti) => {
      if (t.open.some((x) => x.path === path)) ctx.store.dispatch({ type: "closeTab", pane: pi, index: ti });
    }),
  );
};

/** What an open sheet does now that its file changed or went. */
export const followChange = async (ctx: Ctx, path: string): Promise<void> => {
  const d = docOf(ctx, path);
  if (!d || ctx.moveLocked?.(path)) return;
  const name = basename(path);
  // a view of a file (PDF, images, EPUB) is drawn again
  if (!TEXT_KINDS.includes(d.kind)) {
    if (await api.exists(path)) {
      if (d.kind !== "epub") await noteShown(path);
      ctx.editors.get(path)?.reload?.();
      ctx.view.redrawSheet?.(path);
    }
    return;
  }
  const disk = await readDisk(path);
  if (!docOf(ctx, path) || ctx.moveLocked?.(path)) return;
  const text = textOf(ctx, d);
  const c = classifyChange({ saved: d.saved, text, disk });
  if (c === "none") {
    // back as it was saved (a stopped sheet whose file came back)
    if (stopped.has(path)) clear(path);
    return;
  }
  if (c === "gone") {
    stopped.set(path, "gone");
    ctx.notify({
      level: "warning",
      sticky: true,
      key: keyOf(path),
      message: `warning[A01071]: ほかのアプリで消されたか名前を変えられたため、${name} がディスクにありません。保存は止めています。「閉じる」か「この内容で作りなおす」を選んでください`,
      actions: [
        { label: "閉じる", run: () => closeSheet(ctx, path) },
        { label: "この内容で作りなおす", primary: true, run: () => void write(ctx, path, textOf(ctx, docOf(ctx, path) ?? d)) },
      ],
    });
    return;
  }
  if (c === "reload") {
    clear(path);
    put(ctx, d, disk!, disk!);
    ctx.toast(`ほかのアプリで変更されたので読み込みなおしました：${name}`);
    return;
  }
  // typed in while Rust merged: the sheet's new text is merged instead (docs/adr/0116)
  const m = await mergeVersion({ saved: d.saved, text }, disk!, () => versionOf(ctx, path));
  if (!m) return followChange(ctx, path);
  if (!m.conflicts) {
    clear(path);
    put(ctx, d, m.text, disk!);
    ctx.notify({
      message: `ほかのアプリでの変更を取り込みました：${name}。Aleph での変更も残っています`,
      actions: [{ label: "元に戻す", run: () => void ctx.editors.get(path)?.commands.command("editor.undo") }],
    });
    return;
  }
  stopped.set(path, "conflict");
  ctx.notify({
    level: "warning",
    sticky: true,
    key: keyOf(path),
    message: `warning[A01072]: ${name} がほかのアプリで変更され、Aleph での変更と ${m.conflicts} か所で食い違っています。保存は止めています。「食い違いを直す」を選ぶか、どちらかの内容にしてください`,
    actions: [
      { label: "ほかのアプリの内容にする", run: () => void useDisk(ctx, path) },
      { label: "Aleph の内容で上書きする", run: () => void overwrite(ctx, path) },
      { label: "食い違いを直す", primary: true, run: () => void settle(ctx, path) },
    ],
  });
};

/**
 * Before a save writes `text`: true when the disk still has what was last read or written. Otherwise the change
 * is followed (reload, merge, or a stop), and nothing is written. A stopped sheet is not written; ⌘S asks.
 */
export const mayWrite = async (ctx: Ctx, d: Doc, explicit: boolean): Promise<boolean> => {
  const why = stopped.get(d.path);
  if (why) {
    if (!explicit) return false;
    const name = basename(d.path);
    if (why === "gone") {
      return confirmDialog(`${name} はディスクにありません。この内容で作りなおします`, "作りなおす");
    }
    const i = await choiceDialog(`${name} の保存は止めています`, "ほかのアプリでの変更と食い違っています。どうしますか。", ["ほかのアプリの内容にする", "Aleph の内容で上書きする", "食い違いを直す"]);
    if (i === 0) await useDisk(ctx, d.path);
    if (i === 1) return confirmOverwrite(d.path);
    if (i === 2) await settle(ctx, d.path);
    return false;
  }
  const disk = await readDisk(d.path);
  if (saveCheck({ saved: d.saved, disk }) === "write") return true;
  await followChange(ctx, d.path);
  return false;
};

export const mountWatch = (ctx: Ctx) => {
  let watching = false;
  let roots = "";
  const watch = async () => {
    const now = JSON.stringify([ctx.config.workspaces, ctx.config.libraryDir]);
    if (now === roots) return;
    roots = now;
    watching = await api.watchRoots().catch(() => false);
    if (!watching && ctx.config.workspaces.length) ctx.notify({ level: "warning", message: "warning[A01073]: ファイルの変更の見張りを始められませんでした。ほかのアプリでファイルを変えたときは、Aleph のウィンドウに戻ると確かめます" });
  };
  void watch();
  // the workspaces or the shared library changed
  ctx.store.subscribe((s, prev) => {
    if (s.workspaces !== prev.workspaces) void watch();
  });

  let treeTimer = 0;
  let gitTimer = 0;
  const under = (path: string, dirs: string[]) => dirs.some((d) => path === d || path.startsWith(`${d}/`));
  // moves made outside Aleph (docs/adr/0108)
  const outside: OutsideDeps = {
    client: (workspace) => startClient(workspace, { onDiagnostics() {}, onExit() {} }, undefined, workspace),
    freezeMeta: freezeMetaForMove,
    forgetMeta,
    clearStopped: clear,
  };
  let batches: Promise<void> = Promise.resolve();
  void listen<{ paths: string[]; git: boolean; rescan: string[]; moves?: Move[] }>("aleph:fs", (e) => {
    const { paths, git, rescan, moves = [] } = e.payload;
    exportStates.changed([...paths, ...moves.flatMap((m) => [m.from, m.to])], rescan);
    // the batches are taken in turn, the moves before the other changes
    batches = batches.then(async () => {
      const done = await followBatch(ctx, outside, moves).catch((error) => {
        ctx.notify({ level: "error", sticky: true, message: withCause("error[A01074]: ほかのアプリでの移動に、開いているシートと参照を合わせられませんでした。移した項目を参照しているシートを開いて、参照を確かめてください", error) });
        return { moves: [] as Move[], kept: [] as string[] };
      });
      for (const path of done.kept) void followChange(ctx, path);
      for (const d of allDocs(ctx.store.get()))
        if ((paths.includes(d.path) || under(d.path, rescan)) && !consumed(done.moves, d.path)) void followChange(ctx, d.path);
      ctx.previewInputsChanged?.(paths, rescan);
    });
    if (paths.length || rescan.length) {
      clearTimeout(treeTimer);
      treeTimer = window.setTimeout(() => void reloadTree(ctx).then(() => ctx.refresh(["sidebar"])), 500);
    }
    if (git) {
      clearTimeout(gitTimer);
      gitTimer = window.setTimeout(() => ctx.gitChanged.forEach((f) => f()), 300);
    }
  });

  // without the watch, the open sheets are checked when the window comes back to the front
  void getCurrentWindow()
    .onFocusChanged(({ payload }) => {
      if (payload && !watching) {
        for (const d of allDocs(ctx.store.get())) void followChange(ctx, d.path);
        ctx.previewInputsChanged?.([], ctx.config.workspaces);
      }
    })
    .catch(() => {});
};
