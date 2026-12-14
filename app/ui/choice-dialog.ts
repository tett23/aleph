// The choice dialog's markup and its Esc (docs/adr/0278): the options on one row, the one cancel below.
import { esc } from "../esc.ts";

/** Two or more options are alike; a lone option is the action a confirmation asks about, so it is the main one. */
export const choiceDialogHtml = (title: string, message: string, options: string[]): string =>
  `<div class="dim"><div class="dialog small choice"><div class="mtitle">${esc(title)}</div>${message ? `<div class="mmsg">${esc(message)}</div>` : ""}` +
  `<div class="mbuttons choices">${options.map((o, i) => `<span class="btn${options.length === 1 ? " pri" : ""}" data-i="${i}">${esc(o)}</span>`).join("")}</div>` +
  `<div class="mbuttons cancel"><span class="btn" data-x>やめる</span></div></div></div>`;

/**
 * Calls `close` on an Esc pressed outside a composition, and keeps that key from every other listener.
 * Listens in the capture phase of `target` (the window) until the returned function is called.
 */
export const closeOnEscape = (target: EventTarget, close: () => void): (() => void) => {
  const onKey = (event: Event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  target.addEventListener("keydown", onKey, true);
  return () => target.removeEventListener("keydown", onKey, true);
};
