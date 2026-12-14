// The workspace diff's HTML (docs/adr/0088), made from what was read of it: the same in the main window and in a
// tab window it was moved to (docs/adr/0276 I3). Pure: no DOM, no Tauri and no Git here, so that node --test can run it.
import { esc } from "../esc.ts";
import { opensOnClick } from "../workspace.ts";
import type { DiffFile } from "./read.ts";
import { diffTextHtml } from "./text.ts";

/** A workspace's diff against HEAD as read: why it could not be read, or its files. Sent between windows as it is. */
export type WorkspaceDiffRead =
  | { issue: string }
  | { files: DiffFile[]; moreFiles: number; count: number; noHead: boolean };

const fileHtml = (f: DiffFile, fileIcon: string) => {
  const name = f.openable && opensOnClick(f.path) ? `<span class="dname link" data-open="${esc(f.path)}" title="開く">${esc(f.path)}</span>` : `<span class="dname">${esc(f.path)}</span>`;
  const from = f.from !== undefined ? `<small>${esc(f.from)} から</small>` : "";
  const counts = f.body === "lines" ? `<span class="dstat"><span class="d-add">+${f.added}</span> <span class="d-del">−${f.removed}</span></span>` : "";
  const body =
    f.body === "lines"
      ? `<pre>${diffTextHtml(f.lines)}</pre>${f.moreLines ? `<div class="muted dmore">ほか ${f.moreLines} 行</div>` : ""}`
      : `<div class="muted dnote">${f.body === "binary" ? "バイナリ" : f.body === "folder" ? "フォルダ" : "差分はありません"}</div>`;
  return `<section class="dfile"><div class="dfhead">${fileIcon}${name}${from}<span class="dkind">${esc(f.kind)}</span>${counts}</div>${body}</section>`;
};

/** The diff frame's content for a read with files, each file headed by `fileIcon`; null for a read that could not be done. */
export const workspaceDiffBodyHtml = (read: WorkspaceDiffRead, fileIcon = ""): string | null =>
  "issue" in read ? null : read.files.map((f) => fileHtml(f, fileIcon)).join("") + (read.moreFiles ? `<div class="muted dmore">ほか ${read.moreFiles} ファイル</div>` : "");

