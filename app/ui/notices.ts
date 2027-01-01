// The notifications on the screen (docs/adr/0064): stacked at the bottom right above the
// status bar, timed or sticky, with buttons and ×. Every window has its own; those of the
// other windows (the pages, the plot) also go into the main window's history.
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "../api.ts";
import { esc } from "../esc.ts";
import { h, icon } from "../icons.ts";
import { headHtml, noteHtml, showsDismissAll } from "../notice-html.ts";
import { createWaitPlace, waitClock, writeSeconds, type WaitMark, type WaitPlace } from "../waiting.ts";
import { swallowLatePress } from "./press.ts";
import { copyDisplayedText } from "./copy-displayed-text.ts";
import { createFolds, foldKey } from "../notice-fold.ts";
import { createNotifications, type Action, type Clock, type Handle, type Note, type NotificationEvent, type Notifications, type NotifyOpts } from "../notify.ts";

export { LEVEL_ICON } from "../notice-html.ts";

let model: Notifications | null = null;
let host: HTMLElement | null = null;
const els = new Map<number, HTMLElement>();
/** Whether each long text is folded or open (docs/adr/0111). */
const folds = createFolds();
const FOLD_LINES = 6;
let drawnIds = new Set<number>();

const label = () => {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
};

/** This window's notifications. */
export const notifications = (): Notifications => {
  if (model) return model;
  const windowLabel = label();
  const clock = { now: () => Date.now(), set: (fn: () => void, ms: number) => window.setTimeout(fn, ms), clear: (id: number) => clearTimeout(id) };
  if (windowLabel === "main") {
    const main = createNotifications(clock);
    model = main;
    void listen<NotificationEvent>("aleph:notified", (e) => main.receive(e.payload)).catch(() => {});
  } else {
    const instance = crypto.getRandomValues(new Uint32Array(4)).join("-");
    model = createNotifications(clock, {
      origin: `${windowLabel}:${instance}`,
      send: (event) => void emitTo("main", "aleph:notified", event).catch(() => {}),
    });
  }
  model.subscribe(draw);
  model.onSeconds(writeWait);
  return model;
};

export const notify = (o: NotifyOpts): Handle => notifications().notify(o);

export const copyText = (text: string) => copyDisplayedText(text, api.copyText, notify);

/** A failure: an error that stays until closed. */
export const notifyError = (message: string, actions?: NotifyOpts["actions"]) => notify({ message, level: "error", sticky: true, actions });

/**
 * A wait shown among the notifications (docs/adr/0354): a notification with the same key takes its place, and one
 * closed by the user does not come again, unless `again` is called. `also` gets the mark too.
 */
export const waitNotice = (
  key: string, clock: Clock = waitClock, also?: (mark: WaitMark | null) => void, actions?: Action[],
): WaitPlace & { /** Shows a mark that the user closed, as it is now (docs/adr/0374). */ again: () => void } => {
  let now: WaitMark | null = null;
  const show = (mark: WaitMark) => notify({ key, message: mark.text, wait: mark, actions });
  const place = createWaitPlace(clock, (mark) => {
    now = mark;
    if (mark) show(mark);
    else notifications().endWait(key);
    also?.(mark);
  });
  const again = () => {
    if (!now || notifications().showing(key)) return;
    notifications().endWait(key);
    show(now);
  };
  return { ...place, again };
};

/** Only the seconds of a wait are written when only they change (docs/adr/0354 I7). */
const writeWait = (n: Note) => {
  const el = els.get(n.id);
  if (el && n.wait) writeSeconds(el, n.wait);
};

const elOf = (n: Note) => {
  let el = els.get(n.id);
  if (!el) {
    el = h(`<div class="nt lv-${esc(n.level)}" data-id="${n.id}"></div>`);
    el.addEventListener("mouseenter", () => notifications().hover(n.id, true));
    el.addEventListener("mouseleave", () => notifications().hover(n.id, false));
    els.set(n.id, el);
  }
  const html = noteHtml(n, folds.of(foldKey(n)), icon);
  if (el.dataset.html !== html) {
    el.innerHTML = html;
    el.dataset.html = html;
    writeWait(n);
  }
  return el;
};

/** The stack, its elements kept by id so the pointer's place over them is kept. */
function draw() {
  if (!host) {
    host = h(`<div class="toasts" role="status" aria-live="polite"></div>`);
    document.body.append(host);
    // taken at mouseup, as the menus are: the mousedown can come late in this window (docs/adr/0058)
    host.addEventListener("mouseup", (e) => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (t.closest("[data-more]")) return notifications().expand(true);
      if (t.closest("[data-dismiss-all]")) return (swallowLatePress(), notifications().dismissAllByUser());
      const id = Number(t.closest<HTMLElement>("[data-id]")?.dataset.id);
      if (!id) return;
      if (t.closest("[data-x]")) return (swallowLatePress(), notifications().dismissByUser(id));
      if (t.closest("[data-fold]")) {
        const n = notifications().shown().notes.find((x) => x.id === id);
        if (n) folds.toggle(foldKey(n));
        return draw();
      }
      const a = t.closest<HTMLElement>("[data-a]")?.dataset.a;
      if (a !== undefined) {
        swallowLatePress();
        notifications().press(id, Number(a));
      }
    });
  }
  const shown = notifications().shown();
  const { notes, more } = shown;
  const keep = new Set(notes.map((n) => n.id));
  for (const [id, el] of els)
    if (!keep.has(id)) {
      el.remove();
      els.delete(id);
    }
  const nodes: HTMLElement[] = [];
  // the row at the top: the count of the others and the button that closes all (docs/adr/0224)
  const head = headHtml(more, showsDismissAll(shown));
  if (head) nodes.push(h(head));
  nodes.push(...notes.map(elOf));
  host.querySelector(":scope > .toasts-head")?.remove();
  nodes.forEach((n, i) => {
    if (host!.children[i] !== n) host!.insertBefore(n, host!.children[i] ?? null);
  });
  fit(notes);
}

/** Measures the texts drawn, drops the states of the notifications gone, and keeps the stack on the screen (docs/adr/0111). */
function fit(notes: Note[]) {
  const stack = host!;
  const live = new Set([...notifications().history().filter((n) => n.live), ...notes].map(foldKey));
  folds.keep(live);
  for (const n of notes) {
    const el = els.get(n.id);
    const msg = el?.querySelector<HTMLElement>(":scope > .msg");
    if (!el || !msg) continue;
    const line = parseFloat(getComputedStyle(msg).lineHeight) || 18;
    if (folds.measured(foldKey(n), msg.scrollHeight > line * FOLD_LINES + 1)) elOf(n);
  }
  const wasScroll = stack.classList.contains("scroll");
  const scroll = stack.scrollHeight > stack.clientHeight + 1;
  stack.classList.toggle("scroll", scroll);
  const ids = new Set(notes.map((n) => n.id));
  const added = [...ids].some((id) => !drawnIds.has(id));
  drawnIds = ids;
  // the newest is at the bottom: show it when it comes, and when the stack starts to scroll
  if (scroll && (added || !wasScroll)) stack.scrollTop = stack.scrollHeight;
}
