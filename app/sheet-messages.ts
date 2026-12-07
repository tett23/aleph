// The messages between the main window and a sheet window (docs/adr/0196 メッセージ). No DOM and no Tauri here.
import type { At } from "./ctx.ts";
import type { Batch, ToSheet } from "./sheet-sync.ts";
import type { Grid } from "./store.ts";

/** A sheet as the main window sends it to its window. */
export type WindowDoc = { path: string; kind: string; text: string; project: string | null; workspace: string | null; grid: Grid };

/**
 * Each time the two windows start the versions again from 0 (the state sent, a registration, an answer before
 * closing), they begin a new generation. A message of an older generation is dropped, so that a version of
 * before is never taken for one of after.
 */
export type Gen = number;

/** From the main window to a sheet window, on `aleph:tab:<token>:sheet`. */
export type ToWindow =
  /** The sheets, the one in front, the caret and the writing mode: when moved, and when the window asks again. Each sheet's version is 0. */
  | { kind: "init"; gen: Gen; docs: WindowDoc[]; focus: number; caret: At | null; vertical: boolean }
  /** A change of one sheet with its version, or a refusal. */
  | { kind: "sync"; gen: Gen; path: string; msg: ToSheet }
  | { kind: "renamed"; from: string; to: string }
  /** The file of a PDF or an image changed: drawn again. */
  | { kind: "redraw"; path: string }
  | { kind: "front"; path: string }
  /** The sheet was closed in the main window (its file went away). */
  | { kind: "closed"; path: string }
  | { kind: "saved"; path: string; ok: boolean }
  /** The registration with a reloaded main window was taken. */
  | { kind: "registered"; gen: Gen }
  | { kind: "quitting" }
  | { kind: "quitCancelled" };

/** A sheet's text as the window sends it whole (registering again, answering before the main window closes). */
export type WindowText = { path: string; text: string };

/** From a sheet window to the main window, on `aleph:tab:<token>:main`. */
export type ToMain =
  /** The state, asked when the window starts and again after it was reloaded. */
  | { kind: "state" }
  | { kind: "mounted" }
  | { kind: "failed"; message: string }
  | { kind: "changes"; gen: Gen; path: string; batch: Batch }
  | { kind: "front"; path: string }
  | { kind: "save"; path: string }
  /** The tab given back, with the caret of the sheet in front. */
  | { kind: "return"; caret: At | null }
  /** Registering again with a reloaded main window: the texts shown, and the generation that begins. */
  | { kind: "register"; gen: Gen; docs: WindowText[]; focus: number }
  /** The texts shown, before the main window closes, and the generation that begins. */
  | { kind: "quitAnswer"; gen: Gen; docs: WindowText[] };

export const sheetEvent = (token: string, to: "main" | "sheet") => `aleph:tab:${token}:${to}`;
export const sheetLabel = (token: string) => `sheet-${token}`;
export const MAIN_STARTED = "aleph:main-started";
export const validToken = (token: string) => /^[0-9a-f]{32}$/.test(token);
/** How long the main window waits for sheet windows: to register again after a reload, and to answer before it closes (docs/adr/0196). */
export const WAIT_MS = 1000;
