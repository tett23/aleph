import { showContextMenu } from "../ui/context-menu.ts";
import { snapshotCharacterSpans, type GutterSnapshot } from "../difftab/snapshot.ts";
import { hoverBounds, hoverPosition } from "./diff-hover-placement.ts";
import type { EditorHover } from "../editor/canvas-trial/hover.ts";
import { focusHover, HOVER_LABEL, labelHover } from "./hover-focus.ts";

type Rect = { left: number; top: number; right: number; bottom: number };
type Point = { x: number; y: number };
const contains = (r: Rect, p: Point) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
const withinBridge = (anchor: Rect, popup: Rect, point: Point) => {
  if (contains(anchor, point) || contains(popup, point)) return true;
  // Span the two vertical edges when they are horizontally separated. For the
  // vertical case transpose the axes. This includes diagonal movement.
  const between = (a: Rect, b: Rect, p: Point) => {
    const gap = b.left - a.right;
    if (gap <= 0 || p.x < a.right || p.x > b.left) return false;
    const t = (p.x - a.right) / gap;
    return p.y >= a.top + t * (b.top - a.top) && p.y <= a.bottom + t * (b.bottom - a.bottom);
  };
  const turn = (r: Rect) => ({ left: r.top, right: r.bottom, top: r.left, bottom: r.right });
  return between(anchor, popup, point) || between(popup, anchor, point) ||
    between(turn(anchor), turn(popup), { x: point.y, y: point.x }) ||
    between(turn(popup), turn(anchor), { x: point.y, y: point.x });
};

const markedSlot = (t: EventTarget | null) => {
  const el = t instanceof Element ? t.closest<HTMLElement>(".ed-gut .chg-slot:has(.chg)") : null;
  return el;
};
const rectOf = (slot: HTMLElement) => slot.querySelector(".chg")!.getBoundingClientRect();

const build = (snapshot: GutterSnapshot) => {
  const hover = document.createElement("div");
  hover.className = "ed-diff-hover";
  hover.style.visibility = "hidden";
  labelHover(hover, HOVER_LABEL.change);
  const blocks = (["変更前", "変更後"] as const).map((name) => {
    const panel = document.createElement("section");
    const heading = document.createElement("h2");
    heading.textContent = name;
    const body = document.createElement("div");
    body.className = "ed-diff-scroll";
    body.tabIndex = 0;
    body.setAttribute("aria-label", name);
    panel.append(heading, body);
    hover.append(panel);
    return { heading, body };
  });
  const details = document.createElement("button");
  details.type = "button";
  details.className = "ed-diff-details";
  details.textContent = "詳細";
  hover.append(details);
  for (const run of snapshot.selected) {
    const sections = blocks.map(({ body }) => {
      const pre = document.createElement("pre");
      body.append(pre);
      return pre;
    });
    if (!run.before.length) sections[0].textContent = "なし";
    if (!run.after.length) sections[1].textContent = "なし";
    for (let n = 0; n < Math.max(run.before.length, run.after.length); n++) {
      const before = run.before[n];
      const after = run.after[n];
      const spans = snapshotCharacterSpans(before ?? "", after ?? "");
      for (const [i, text] of [before, after].entries()) {
        if (text === undefined) continue;
        const line = document.createElement("span");
        line.className = "ed-diff-line";
        const skipped = i === 0 ? "added" : "removed";
        for (const span of spans) {
          if (span.kind === skipped) continue;
          if (span.kind === "same") line.append(span.text);
          else {
            const change = document.createElement(span.kind === "removed" ? "del" : "ins");
            change.className = span.kind === "removed" ? "d-word-del" : "d-word-add";
            change.textContent = span.text;
            line.append(change);
          }
        }
        sections[i].append(line);
      }
    }
  }
  return { hover, blocks, details };
};

type Located = { anchor: Rect; mark: Rect };

// This controller never waits on Git. Only marks with a finished comparison
// can start a dwell, and replacing the comparison cancels the dwell. `locate`
// gives the hit area and the drawn mark of a 0-based line, or null when the
// mark is not shown.
const createDiffHover = (
  snapshotAt: (line: number) => GutterSnapshot | null,
  open: (snapshot: GutterSnapshot) => void,
  suppressOtherHover: () => void,
  locate: (line: number) => Located | null,
) => {
  const lifecycle = new AbortController();
  const signal = lifecycle.signal;
  let timer = 0;
  let frame = 0;
  let line = -1;
  let point: Point = { x: -1, y: -1 };
  let anchor: Rect | null = null;
  let popup: ReturnType<typeof build> | null = null;
  let layout = "";
  // a hover opened from the keyboard (docs/adr/0197): it takes the focus once shown, and Escape gives it back
  let back: (() => void) | null = null;
  let wantsFocus = false;

  const close = () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    popup?.hover.remove();
    popup = null;
    timer = frame = 0;
    line = -1;
    anchor = null;
    layout = "";
    back = null;
    wantsFocus = false;
  };
  const place = () => {
    if (!popup || !anchor) return;
    const located = locate(line);
    if (!located) return close();
    const vv = window.visualViewport;
    const bounds = hoverBounds(vv
      ? { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height }
      : { left: 0, top: 0, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight });
    const { hover, blocks, details } = popup;
    anchor = located.anchor;
    const mark = located.mark;
    const nextLayout = JSON.stringify([bounds, mark.left, mark.top, mark.right - mark.left, mark.bottom - mark.top, vv?.scale]);
    if (layout !== nextLayout) {
      layout = nextLayout;
      hover.style.visibility = "hidden";
      if (bounds) {
        hover.style.width = `${Math.min(560, bounds.width)}px`;
        hover.style.maxHeight = `${Math.min(560, bounds.height)}px`;
        hover.style.setProperty("--diff-frame-inset", `${Math.min(8, bounds.width / 8, bounds.height / 8)}px`);
        hover.classList.remove("whole-scroll");
        if (blocks.some(({ body }) => body.clientHeight < 18) || details.offsetTop + details.offsetHeight > hover.clientHeight) {
          hover.classList.add("whole-scroll");
        }
        const rendered = hover.getBoundingClientRect();
        const pos = hoverPosition(bounds, mark, rendered.width, rendered.height);
        if (pos) {
          hover.style.left = `${pos.left}px`;
          hover.style.top = `${pos.top}px`;
          const fitted = hover.getBoundingClientRect();
          if (fitted.left >= bounds.left - 0.02 && fitted.top >= bounds.top - 0.02 &&
              fitted.right <= bounds.right + 0.02 && fitted.bottom <= bounds.bottom + 0.02) {
            hover.style.visibility = "visible";
          }
        }
      }
    }
    if (wantsFocus && hover.style.visibility === "visible") {
      wantsFocus = false;
      focusHover(hover);
    }
    frame = requestAnimationFrame(place);
  };
  const show = (explicit = false) => {
    timer = 0;
    const current = locate(line);
    const snapshot = snapshotAt(line);
    if (!current || !snapshot || (!explicit && !contains(current.anchor, point))) return close();
    popup = build(snapshot);
    popup.hover.addEventListener("mousedown", (e) => {
      if (e.target === popup?.details) e.preventDefault();
    });
    popup.details.onclick = () => { close(); open(snapshot); };
    document.body.append(popup.hover);
    place();
  };
  // `next` is the 0-based line of the mark under the pointer, or -1.
  const move = (next: number, at: Point) => {
    point = at;
    // the pointer does not close what the keyboard opened
    if (back && next < 0) return;
    if (next >= 0 && snapshotAt(next)) {
      suppressOtherHover();
      if (next === line) return;
      close();
      line = next;
      anchor = locate(next)?.anchor ?? null;
      timer = window.setTimeout(() => show(), 300);
    } else if (line >= 0 && (!popup || !anchor || !withinBridge(anchor, popup.hover.getBoundingClientRect(), point))) close();
  };
  const menu = (event: MouseEvent, element: HTMLElement, targetLine: number) => {
    const snapshot = snapshotAt(targetLine);
    if (!snapshot) return;
    close();
    suppressOtherHover();
    showContextMenu(event, element, [
      { label: "変更内容を表示", run: () => {
        if (!locate(targetLine)) return;
        close();
        line = targetLine;
        show(true);
      } },
      { label: "差分タブで開く", run: () => { if (locate(targetLine)) open(snapshot); } },
    ]);
  };
  const press = (targetLine: number) => {
    const snapshot = snapshotAt(targetLine);
    if (!snapshot) return;
    close();
    open(snapshot);
  };
  // "変更内容を表示" from the keyboard (docs/adr/0197 I12): false when the line has no change shown.
  const showFocused = (targetLine: number, restore: () => void) => {
    if (!snapshotAt(targetLine) || !locate(targetLine)) return false;
    close();
    line = targetLine;
    back = restore;
    wantsFocus = true;
    show(true);
    return popup !== null;
  };
  // "差分タブで開く" from the keyboard (docs/adr/0197): false when the line has no change.
  const openAt = (targetLine: number) => {
    const snapshot = snapshotAt(targetLine);
    if (!snapshot) return false;
    close();
    open(snapshot);
    return true;
  };
  // Close when the mark moved under a still popup, as scrolling does.
  const moved = () => {
    if (!anchor) return;
    const r = locate(line)?.anchor;
    if (!r || r.left !== anchor.left || r.top !== anchor.top) close();
  };
  document.addEventListener("mouseleave", close, { signal });
  window.addEventListener("blur", close, { signal });
  // The window's IME gate handles cancellation before it reaches this listener.
  document.addEventListener("keydown", (e) => {
    if (line !== -1 && e.key === "Escape" && !e.isComposing && e.keyCode !== 229) {
      const restore = back;
      close();
      restore?.();
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, { signal, capture: true });
  return { move, menu, press, showFocused, openAt, moved, close, signal, destroy: () => { close(); lifecycle.abort(); } };
};

// The DOM gutter of the ordinary editor: the marks are `.chg` elements in rows.
export const attachDiffHover = (
  content: HTMLElement,
  snapshotAt: (line: number) => GutterSnapshot | null,
  open: (snapshot: GutterSnapshot) => void,
  suppressOtherHover: () => void,
  options: { lineSelector?: string } = {},
) => {
  const lineSelector = options.lineSelector ?? ".ed-line";
  const lineOf = (slot: HTMLElement) => Number(slot.closest<HTMLElement>(lineSelector)?.dataset.line) - 1;
  const locate = (line: number) => {
    const slot = content.querySelector<HTMLElement>(`${lineSelector}[data-line="${line + 1}"] .chg-slot:has(.chg)`);
    return slot?.getClientRects().length ? { anchor: slot.getBoundingClientRect(), mark: rectOf(slot) } : null;
  };
  const hover = createDiffHover(snapshotAt, open, suppressOtherHover, locate);
  const { signal } = hover;

  document.addEventListener("mousemove", (e) => {
    const slot = e.target instanceof Node && content.contains(e.target) ? markedSlot(e.target) : null;
    hover.move(slot && !e.buttons ? lineOf(slot) : -1, { x: e.clientX, y: e.clientY });
  }, { signal, capture: true });
  content.addEventListener("contextmenu", event => {
    const slot = markedSlot(event.target);
    if (slot) hover.menu(event, slot, lineOf(slot));
  }, { signal });
  content.addEventListener("mousedown", (e) => {
    const slot = markedSlot(e.target);
    if (!slot || e.button !== 0 || !snapshotAt(lineOf(slot))) return;
    e.preventDefault();
    e.stopPropagation();
  }, { signal, capture: true });
  content.addEventListener("click", (e) => {
    const slot = markedSlot(e.target);
    if (!slot || e.button !== 0 || !snapshotAt(lineOf(slot))) return;
    e.preventDefault();
    e.stopPropagation();
    hover.press(lineOf(slot));
  }, { signal, capture: true });
  document.addEventListener("scroll", (e) => {
    if (e.target instanceof Element && e.target.contains(content)) hover.moved();
  }, { signal, capture: true });
  return { close: hover.close, destroy: hover.destroy, showFocused: hover.showFocused, openAt: hover.openAt };
};

/**
 * The Canvas gutter (docs/adr/0195): the gutter tells which mark the pointer
 * entered, left, pressed or opened a menu on; `locate` gives the hit area and
 * the drawn mark of a 0-based line in screen coordinates.
 */
export const attachGutterDiffHover = (
  snapshotAt: (line: number) => GutterSnapshot | null,
  open: (snapshot: GutterSnapshot) => void,
  hover: EditorHover,
  locate: (line: number) => DOMRect | null,
) => {
  const owner = Symbol();
  let delay = 0;
  const leave = () => clearTimeout(delay);
  const openAt = (line: number) => {
    const snapshot = snapshotAt(line);
    if (!snapshot) return false;
    leave();
    hover.close();
    open(snapshot);
    return true;
  };
  const show = (line: number, explicit: boolean, restore?: () => void) => {
    leave();
    const snapshot = snapshotAt(line);
    if (!snapshot || !locate(line) || (!explicit && hover.pinned())) return false;
    const { hover: content, details } = build(snapshot);
    const body = document.createDocumentFragment();
    body.append(...content.childNodes);
    details.onclick = () => { hover.close(); open(snapshot); };
    return !!hover.open({
      owner, label: HOVER_LABEL.change, className: "canvas-change-hover", anchor: () => locate(line),
      content: body, explicit, restore,
    });
  };
  return {
    enter(line: number) {
      leave();
      if (hover.pinned()) return;
      const generation = hover.generation();
      delay = window.setTimeout(() => { if (generation === hover.generation()) show(line, false); }, 300);
    },
    leave,
    press: openAt,
    openAt,
    menu(event: MouseEvent, element: HTMLElement, line: number) {
      if (!snapshotAt(line)) return;
      showContextMenu(event, element, [
        { label: "変更内容を表示", run: () => show(line, true) },
        { label: "差分タブで開く", run: () => { openAt(line); } },
      ]);
    },
    showFocused: (line: number, restore: () => void) => show(line, true, restore),
    close() { leave(); hover.dismiss(owner, true); },
  };
};

export const isChangeMarker = (target: EventTarget | null) => markedSlot(target) !== null;
