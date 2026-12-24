// The HTML of the notifications on the screen (docs/adr/0064), apart from the DOM and Tauri
// (docs/adr/0224): a notification, and the row above the stack. The icons are given.
import { esc } from "./esc.ts";
import type { Fold } from "./notice-fold.ts";
import type { Level, Note } from "./notify.ts";
import { SPINNER, waitTextHtml } from "./waiting.ts";

export const LEVEL_ICON: Record<Level, string> = { info: "info", warning: "triangle-alert", error: "circle-x" };

type Icon = (name: string, size: number) => string;

/** The bar of a progress notification (docs/adr/0078). */
const barHtml = (n: Note) =>
  n.progress
    ? `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(n.progress.value * 100)}"><i style="width:${(n.progress.value * 100).toFixed(1)}%"></i></div><div class="cnt">${esc(n.progress.text)}</div>`
    : "";

/** A long text folds to six lines; the underlined text below it opens and folds it (docs/adr/0111). */
const foldHtml = (f: Fold) => (f.long ? `<span class="fold-btn" data-fold>${f.open ? "折りたたむ" : "すべて表示"}</span>` : "");

/** A notification given two times or more: up to two edges under it and its count (docs/adr/0224). */
const stackHtml = (n: Note) =>
  n.repeats < 2 ? "" : `${'<span class="edge"></span>'.repeat(Math.min(2, n.repeats - 1))}<span class="count">${n.repeats} 件</span>`;

/** The icon, or the turning mark of a wait (docs/adr/0354). */
const iconHtml = (n: Note, icon: Icon) => (n.wait ? `<span class="wait-mark">${SPINNER}</span>` : icon(LEVEL_ICON[n.level], 16));
/** The text; a wait leaves the place of its seconds, which are written apart. */
const messageHtml = (n: Note) => (n.wait ? waitTextHtml({ text: n.message, seconds: null }) : esc(n.message));

export const noteHtml = (n: Note, f: Fold, icon: Icon) =>
  `${stackHtml(n)}<span class="ic">${iconHtml(n, icon)}</span><div class="msg${f.long ? (f.open ? " open" : " fold") : ""}">${messageHtml(n)}</div><span class="x" data-x title="閉じる">${icon("x", 13)}</span>${foldHtml(f)}${barHtml(n)}${
    n.actions.length ? `<div class="btns">${n.actions.map((a, i) => `<span class="btn${a.primary ? " pri" : ""}" data-a="${i}">${esc(a.label)}</span>`).join("")}</div>` : ""
  }`;

/** Whether to draw the button that closes every one on the screen: two or more there (docs/adr/0224). */
export const showsDismissAll = (shown: { notes: readonly Note[]; more: number }) => shown.notes.length + shown.more >= 2;

/** The row at the top of the stack: the count of those not shown, then the button that closes all. */
export const headHtml = (more: number, dismissAll: boolean) =>
  more || dismissAll
    ? `<div class="toasts-head">${more ? `<span class="more" data-more>ほか ${more} 件の通知</span>` : ""}${
        dismissAll ? '<span class="more dismiss-all" data-dismiss-all>すべて閉じる</span>' : ""
      }</div>`
    : "";

/** A row of the history: keeps the notification's buttons until the user closes it or runs one (docs/adr/0303). */
export const noteRowHtml = (n: Note, icon: Icon, timeText: string) =>
  `<div class="nr lv-${esc(n.level)}">${icon(LEVEL_ICON[n.level], 13)}<span class="tm">${esc(timeText)}</span><div class="msg">${esc(n.message)}${
    n.repeats > 1 ? `<span class="rep">×${n.repeats}</span>` : ""
  }${
    n.actions.length
      ? `<div class="btns">${n.actions
          .map((a, i) => `<button type="button" class="btn${a.primary ? " pri" : ""}" data-nid="${n.id}" data-na="${i}">${esc(a.label)}</button>`)
          .join("")}</div>`
      : ""
  }</div></div>`;
