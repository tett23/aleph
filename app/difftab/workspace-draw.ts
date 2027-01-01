// Drawing the workspace diff (docs/adr/0088) from what was read of it. The reading is given: the main window
// reads Git itself (./workspace-read.ts), and a tab window asks the main window (docs/adr/0276), so this module
// never calls Git.
import { esc } from "../esc.ts";
import { icon } from "../icons.ts";
import { basename } from "../path.ts";
import { opensOnClick } from "../workspace.ts";
import { mountDiffFrame, validDiffOpen } from "./frame.ts";
import { workspaceDiffBodyHtml, type WorkspaceDiffRead } from "./workspace-view.ts";

const headHtml = (ws: string, count: number | null, noHead: boolean) =>
  `<span class="dws">${esc(basename(ws))}</span><span>HEAD との差分</span>${count !== null ? `<small>${count} ファイル</small>` : ""}${
    noHead ? `<small>コミットはまだありません</small>` : ""
  }<span class="sp"></span><span class="btn small" data-diff-reload title="読みなおす">${icon("refresh-cw", 12)} 再読み込み</span>`;

/** A newer reading of the same body makes its preceding result stale. */
const generations = new WeakMap<HTMLElement, number>();
export const nextGeneration = (body: HTMLElement) => {
  const value = (generations.get(body) ?? 0) + 1;
  generations.set(body, value);
  return value;
};

/** What a drawn workspace diff does, given by the window that draws it (the main window, or a tab window of docs/adr/0196). */
export type WorkspaceDiffActions = {
  /** Reads the workspace's diff; `stale` tells whether the reading is no longer wanted. Null drops the reading. */
  read: (ws: string, stale: () => boolean) => Promise<WorkspaceDiffRead | null>;
  /** Whether the workspace drawn is still the one to show. */
  current: () => boolean;
  /** A file link in the diff was followed; `current` tells whether the diff is still shown. */
  open: (path: string, newTab: boolean, current: () => boolean) => void;
  /** The frame's other requests (keys); true when one was handled. */
  relay?: (request: unknown, current: () => boolean) => boolean;
};

/** Reads a workspace's diff against HEAD with `actions.read` and draws the diff's head and body. */
export const drawWorkspaceDiff = async (head: HTMLElement, body: HTMLElement, ws: string | null, actions: WorkspaceDiffActions): Promise<void> => {
  const mine = nextGeneration(body);
  head.classList.remove("snapshot-head");
  const stale = () => mine !== generations.get(body) || !body.isConnected || !!body.closest<HTMLElement>(".tabview")?.hidden || !actions.current();
  const line = (text: string) => void mountDiffFrame(body, `<div class="muted dline">${esc(text)}</div>`, (request) => {
    actions.relay?.(request, () => !stale());
  });
  head.onclick = (e) => {
    if (e.button === 0 && (e.target as HTMLElement).closest("[data-diff-reload]")) void drawWorkspaceDiff(head, body, ws, actions);
  };
  if (!ws) return void ((head.innerHTML = ""), line("ワークスペースがありません。"));
  const result = await actions.read(ws, stale).catch(() => ({ issue: "error[A02065]: 差分を読み込めませんでした。「再読み込み」を押してください" }));
  if (!result || stale()) return;
  if ("issue" in result) {
    head.innerHTML = headHtml(ws, null, false);
    return line(result.issue || "error[A02065]: 差分を読み込めませんでした。「再読み込み」を押してください");
  }
  head.innerHTML = headHtml(ws, result.count, result.noHead);
  if (!result.files.length) return line("HEAD との差分はありません");
  const allowed = new Set(result.files.filter((file) => file.openable && opensOnClick(file.path)).map((file) => file.path));
  mountDiffFrame(body, workspaceDiffBodyHtml(result, icon("file-text", 13))!, (request) => {
    const current = () => !stale();
    if (!current()) return;
    if (actions.relay?.(request, current)) return;
    const path = validDiffOpen(request, ws, allowed);
    if (path) actions.open(path, (request as { newTab: boolean }).newTab, current);
  });
};
