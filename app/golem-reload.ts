// Reloading the Golem, shem and ktav binaries from the settings (docs/adr/0112), apart from the
// DOM and Tauri: what a reload does, in which order, and when a path change reloads.
import type { ConfigurableTool } from "./api.ts";
import { withCause } from "./messages.ts";

/** What a reload needs from the app; tests give their own. */
export type ReloadDeps = {
  /** A tree move or an outside move's reference update is running. */
  moving: () => boolean;
  /** The binary found now, by the setting and the search order; throws when there is none. */
  info: (tool: ConfigurableTool) => Promise<{ version: string }>;
  /** Stops and drops every project connection of `golem lsp`. */
  resetLsp: () => void;
  /** Syncs the open LSP documents now: new connections with the binary found now. */
  resync: () => Promise<void>;
  /** Reads kinsoku again for the projects with a .gm editor and drops the others' values. */
  reread: () => Promise<void>;
  /** Forgets that "Golem LSP が移動後の参照の更新に対応していません" was told. */
  forget: () => void;
  /** Draws the settings section again: the rows' versions and paths. */
  redraw: () => void;
  notify: (message: string, level: "info" | "warning" | "error") => void;
};

/** A reload asked for while a move runs. */
const moving = (d: Pick<ReloadDeps, "notify">) =>
  d.notify("warning[A04007]: ファイルの移動か参照の更新の途中のため、読み込みなおせません。移動が終わってから読み込みなおしてください", "warning");
/** A reload whose binary cannot be found or checked. */
const failed = (d: Pick<ReloadDeps, "notify">, tool: ConfigurableTool, error: unknown) =>
  d.notify(withCause(`error[A04008]: ${NAME[tool]} を読み込みなおせませんでした。設定の「Golem・shem・ktav・Sofel」で、${NAME[tool]} の場所を確かめてください`, error), "error");
const NAME: Record<ConfigurableTool, string> = { golem: "Golem", shem: "shem", ktav: "ktav", sofel: "Sofel" };

/** The Golem reload (I1–I4, I6, I9, I10). */
export const reloadGolem = async (d: ReloadDeps) => {
  if (d.moving()) return moving(d);
  d.resetLsp();
  let version: string;
  try {
    version = (await d.info("golem")).version;
  } catch (error) {
    // the connections stay stopped; the next sync tries again
    d.forget();
    d.redraw();
    return failed(d, "golem", error);
  }
  await d.resync();
  await d.reread();
  d.forget();
  d.redraw();
  d.notify(`${NAME.golem} を読み込みなおしました：${version}`, "info");
};

/** Tools without a long-lived connection only need a fresh version lookup. */
const reloadInfo = async (tool: Exclude<ConfigurableTool, "golem">, d: ReloadDeps) => {
  let version: string;
  try {
    version = (await d.info(tool)).version;
  } catch (error) {
    d.redraw();
    return failed(d, tool, error);
  }
  d.redraw();
  d.notify(`${NAME[tool]} を読み込みなおしました：${version}`, "info");
};

export const reloadShem = (d: ReloadDeps) => reloadInfo("shem", d);

export const reload = (tool: ConfigurableTool, d: ReloadDeps) => (tool === "golem" ? reloadGolem(d) : reloadInfo(tool, d));

/** Whether the row's path may change now: Golem's waits until a move is over (I6). */
export const mayChangePath = (tool: ConfigurableTool, d: Pick<ReloadDeps, "moving" | "notify">) => {
  if (tool !== "golem" || !d.moving()) return true;
  moving(d);
  return false;
};

/** After the path was asked to change: a change reloads its row once; a refusal only draws the row back (I8). */
export const afterPathChange = async (tool: ConfigurableTool, changed: boolean, d: ReloadDeps) => {
  if (!changed) return d.redraw();
  await reload(tool, d);
};

/** "デフォルトに戻す" works only when a path is saved (I7). */
export const resetEnabled = (saved: string) => saved.trim() !== "";
