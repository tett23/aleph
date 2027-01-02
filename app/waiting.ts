// The mark of a wait that takes long (docs/adr/0354): when it shows, its words and its whole seconds, and the one
// place that shows it. The clock is given, so tests move it; the elements are written only by `markWriter`.
import { esc } from "./esc.ts";
import type { Clock } from "./notify.ts";

/** The mark shows once a wait has taken longer than this. */
export const WAIT_MARK_AFTER_MS = 500;

export type WaitStage = "queue" | "compose" | "draw" | "load" | "build" | "galleyPdf" | "import" | "importFree" | "importSave";
/** What is seen meanwhile: nothing old, an older typesetting of the same target, or another target. */
export type Behind = "none" | "older" | "other";

export type Wait = {
  /** When it began, by the clock given. */
  since: number;
  stage: WaitStage;
  behind: Behind;
  /** The mark has been shown; it stays when a newer request takes the wait over. */
  marked: boolean;
};
/** `seconds` is null before the first whole second. */
export type WaitMark = { text: string; seconds: number | null };

const STAGE: Record<WaitStage, string> = {
  queue: "ほかの組版が終わるのを待っています…",
  compose: "組んでいます…",
  draw: "ページを描いています…",
  load: "読み込んでいます…",
  build: "ビルドしています…",
  galleyPdf: "ゲラ PDF を書き出しています…",
  import: "原稿に変換しています…",
  importFree: "上限を外して変換しています…",
  importSave: "保存の前に、もう一度変換して確かめています…",
};
const BEHIND: Record<Behind, string> = { none: "", older: "前の版です。", other: "切り替える前の表示です。" };

export const waitMark = (wait: Wait, now: number): WaitMark | null => {
  const elapsed = now - wait.since;
  if (!wait.marked && elapsed <= WAIT_MARK_AFTER_MS) return null;
  return { text: BEHIND[wait.behind] + STAGE[wait.stage], seconds: Math.floor(elapsed / 1000) || null };
};

/** One place that shows a wait. A handle that another one replaced does nothing. */
export type WaitHandle = { stage: (stage: WaitStage) => void; end: () => void };
export type WaitPlace = {
  /** `elapsed`: how long it has gone on already, for a wait told by another window. */
  begin: (stage: WaitStage, behind: Behind, elapsed?: number) => WaitHandle;
  close: () => void;
};

/** `draw` is called when the words or the seconds change, and with null when the mark goes. */
export const createWaitPlace = (clock: Clock, draw: (mark: WaitMark | null) => void): WaitPlace => {
  let wait: Wait | null = null;
  let turn = 0;
  let timer: number | null = null;
  let drawn: WaitMark | null = null;
  let closed = false;

  const put = (mark: WaitMark | null) => {
    if (mark?.text === drawn?.text && mark?.seconds === drawn?.seconds) return;
    drawn = mark;
    draw(mark);
  };
  /** Draws what holds now, whenever the clock calls, and asks to be called at the next change. */
  const update = () => {
    if (timer !== null) clock.clear(timer);
    timer = null;
    if (!wait) return put(null);
    const now = clock.now();
    const elapsed = now - wait.since;
    const mark = waitMark(wait, now);
    if (mark) wait = { ...wait, marked: true };
    timer = clock.set(update, Math.ceil(mark ? 1000 - (elapsed % 1000) : WAIT_MARK_AFTER_MS + 1 - elapsed));
    put(mark);
  };
  return {
    begin: (stage, behind, elapsed = 0) => {
      const mine = ++turn;
      const change = (next: (wait: Wait) => Wait | null) => {
        if (closed || mine !== turn || !wait) return;
        wait = next(wait);
        update();
      };
      if (!closed) {
        wait = { since: clock.now() - elapsed, stage, behind, marked: wait?.marked ?? false };
        update();
      }
      return { stage: (to) => change((of) => ({ ...of, stage: to })), end: () => change(() => null) };
    },
    close: () => {
      closed = true;
      wait = null;
      update();
    },
  };
};

/** The clock of the waits on the screen. */
export const waitClock: Clock = {
  now: () => performance.now(),
  set: (fn, ms) => window.setTimeout(fn, ms),
  clear: (id) => clearTimeout(id),
};

/** The seconds as they follow the words. */
export const secondsText = (mark: Pick<WaitMark, "seconds">): string => (mark.seconds === null ? "" : `　${mark.seconds} 秒`);
export const SPINNER = `<i aria-hidden="true"></i>`;
/** The words, then the seconds, which change alone and are not read aloud. */
export const waitTextHtml = (mark: WaitMark): string =>
  `<span>${esc(mark.text)}</span><span data-wait-seconds aria-hidden="true">${secondsText(mark)}</span>`;
export const waitMarkHtml = (mark: WaitMark): string => `<span class="wait-mark">${SPINNER}<span>${waitTextHtml(mark)}</span></span>`;

/** Writes the seconds of a mark that is already there, and nothing else. */
export const writeSeconds = (region: ParentNode, mark: Pick<WaitMark, "seconds">): void => {
  const el = region.querySelector<HTMLElement>("[data-wait-seconds]");
  if (el) el.textContent = secondsText(mark);
};

/** Shows a mark in a region that stays when there is none; when only the seconds change, only they are written. */
export const markWriter = (region: HTMLElement) => {
  let text: string | null = null;
  return (mark: WaitMark | null): void => {
    if (mark && mark.text === text) return writeSeconds(region, mark);
    text = mark?.text ?? null;
    region.innerHTML = mark ? waitMarkHtml(mark) : "";
  };
};

/** `aleph:wait`, from the main window; `stage` is null at the end, `viewer` names the one window it is for. */
export type WaitNotice = {
  workspace: string; project: string; mode: "plain" | "pages";
  viewer?: string; generation: number; stage: WaitStage | null; elapsed: number;
};
