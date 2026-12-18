import { hoverBounds } from "../../ed/diff-hover-placement.ts";
import { focusHover, labelHover } from "../../ed/hover-focus.ts";

type Position = { x: number; y: number };
type Hover = {
  owner: symbol;
  label: string;
  anchor: () => DOMRect | null;
  vertical?: boolean;
  alignRight?: boolean;
  className?: string;
  content: string | Node;
  explicit?: boolean;
  restore?: () => void;
};

const moves: Readonly<Record<string, Position>> = {
  ArrowDown: { x: 0, y: 16 }, ArrowUp: { x: 0, y: -16 },
  ArrowLeft: { x: -16, y: 0 }, ArrowRight: { x: 16, y: 0 },
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export type ScrollMetrics = { scrollTop: number; clientHeight: number; scrollHeight: number };

/** Whether a wheel delta can scroll the hover region further in that direction within a 0.5px subpixel margin (ADR 0301). */
export const canScrollHoverRegion = (region: ScrollMetrics, deltaY: number): boolean =>
  (deltaY > 0 && region.scrollTop + region.clientHeight < region.scrollHeight - 0.5) ||
  (deltaY < 0 && region.scrollTop > 0.5);

/** One dialog per editor, shared by the gutter, keyboard commands and the text's LSP hover. */
export const createEditorHover = (scroller: HTMLElement, signal: AbortSignal, root = scroller) => {
  let current: { owner: symbol; el: HTMLElement; at: Position | null; restore?: () => void; abort: AbortController } | null = null;
  let generation = 0;
  const close = (restore = false, invalidate = true) => {
    if (invalidate) generation++;
    const closed = current;
    current = null;
    closed?.abort.abort();
    closed?.el.remove();
    if (restore) closed?.restore?.();
  };
  const pinned = () => current?.at != null;
  const dismiss = (owner: symbol, force = false) => {
    // Leaving a passive hover must not invalidate the dwell just started on another mark.
    if (current?.owner === owner && (force || !pinned())) close(false, force);
  };

  const open = (hover: Hover) => {
    if (signal.aborted || (pinned() && !hover.explicit)) return null;
    const anchor = hover.anchor();
    if (!anchor) return null;
    close();
    const el = document.createElement("div");
    el.className = `ed-popup ed-hover editor-hover ${hover.className ?? ""}`;
    labelHover(el, hover.label);

    const header = document.createElement("div");
    header.className = "editor-hover-heading";
    const title = document.createElement("span");
    title.textContent = hover.label;
    const pin = document.createElement("button");
    pin.type = "button";
    pin.dataset.hoverPin = "";
    pin.textContent = "ピン止め";
    pin.setAttribute("aria-pressed", "false");
    const dismissButton = document.createElement("button");
    dismissButton.type = "button";
    dismissButton.dataset.hoverClose = "";
    dismissButton.textContent = "閉じる";
    header.append(title, pin, dismissButton);
    const body = document.createElement("div");
    body.className = "editor-hover-content";
    body.tabIndex = 0;
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", hover.label);
    if (typeof hover.content === "string") body.innerHTML = hover.content;
    else body.append(hover.content);
    el.append(header, body);
    document.body.append(el);

    const state = { owner: hover.owner, el, at: null as Position | null, restore: hover.restore, abort: new AbortController() };
    current = state;
    const life = { signal: state.abort.signal };
    const viewport = () => {
      const vv = window.visualViewport;
      return { x: vv?.offsetLeft ?? 0, y: vv?.offsetTop ?? 0, width: vv?.width ?? innerWidth, height: vv?.height ?? innerHeight };
    };
    const diff = hover.className === "canvas-change-hover";
    const place = () => {
      if (current !== state) return;
      const { x, y, width, height } = viewport();
      const bounds = hoverBounds({ left: x, top: y, width, height });
      el.style.visibility = bounds ? "visible" : "hidden";
      if (!bounds) return;
      el.classList.toggle("compact", bounds.width < 220 || bounds.height < 70);
      el.style.maxWidth = `${Math.min(diff ? 560 : 520, bounds.width)}px`;
      if (diff) el.style.width = el.style.maxWidth;
      const maxHeight = Math.min(diff ? 560 : Math.max(height / 2, header.offsetHeight + 24), bounds.height);
      el.style.maxHeight = `${maxHeight}px`;
      const available = maxHeight - header.offsetHeight - 2;
      el.style.setProperty("--hover-content-height", `${available}px`);
      el.classList.toggle("whole-scroll", available < 110);
      const { width: w, height: h } = el.getBoundingClientRect();
      let at = state.at;
      if (!at) {
        const source = hover.anchor();
        if (!source) return close(true);
        at = hover.vertical
          ? { x: source.left - w - 6, y: source.top }
          : { x: hover.alignRight ? source.right : source.left, y: source.bottom + 4 };
        if (hover.vertical && at.x < bounds.left) at.x = source.right + 6;
        if (!hover.vertical && at.y + h > bounds.bottom) at.y = source.top - h - 4;
      }
      let { x: left, y: top } = at;
      left = clamp(left, bounds.left, bounds.right - w);
      top = clamp(top, bounds.top, bounds.bottom - h);
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    };

    const origin = () => {
      const { left, top } = el.getBoundingClientRect();
      return { x: left, y: top };
    };
    pin.addEventListener("click", () => {
      if (state.at) {
        state.at = null;
        const source = hover.anchor();
        const { x, y, width, height } = viewport();
        const port = scroller.getBoundingClientRect();
        if (!source ||
            source.right < Math.max(x, port.left) || source.left >= Math.min(x + width, port.right) ||
            source.bottom < Math.max(y, port.top) || source.top >= Math.min(y + height, port.bottom)) {
          close(true);
          return;
        }
        header.removeAttribute("tabindex");
        pin.textContent = "ピン止め";
      } else {
        state.at = origin();
        header.tabIndex = 0;
        pin.textContent = "ピン止めを外す";
        header.focus({ preventScroll: true });
      }
      pin.setAttribute("aria-pressed", String(pinned()));
      el.classList.toggle("pinned", pinned());
      place();
    }, life);
    dismissButton.addEventListener("click", () => close(true), life);
    header.addEventListener("keydown", event => {
      if (!state.at || event.target !== header) return;
      const move = Object.hasOwn(moves, event.key) ? moves[event.key] : null;
      if (!move) return;
      event.preventDefault();
      const { x, y } = origin();
      state.at = { x: x + move.x, y: y + move.y };
      place();
    }, life);
    let drag: { id: number; x: number; y: number } | null = null;
    header.addEventListener("pointerdown", event => {
      if (!state.at || event.button !== 0 || (event.target instanceof Element && event.target.closest("button"))) return;
      const { x, y } = origin();
      drag = { id: event.pointerId, x: event.clientX - x, y: event.clientY - y };
      event.preventDefault();
      header.focus({ preventScroll: true });
    }, life);
    window.addEventListener("pointermove", event => {
      if (!drag || drag.id !== event.pointerId) return;
      state.at = { x: event.clientX - drag.x, y: event.clientY - drag.y };
      place();
    }, life);
    const stopDrag = (event: PointerEvent) => { if (drag?.id === event.pointerId) drag = null; };
    window.addEventListener("pointerup", stopDrag, life);
    window.addEventListener("pointercancel", stopDrag, life);

    const onMove = (event: MouseEvent) => {
      if (state.at || state.restore || (event.target instanceof Node && el.contains(event.target))) return;
      const source = hover.anchor();
      const card = el.getBoundingClientRect();
      if (source && event.clientX >= Math.min(source.left, card.left) && event.clientX <= Math.max(source.right, card.right) &&
          event.clientY >= Math.min(source.top, card.top) && event.clientY <= Math.max(source.bottom, card.bottom)) return;
      dismiss(hover.owner);
    };
    document.addEventListener("mousemove", onMove, life);
    document.addEventListener("mouseleave", () => { if (!state.restore) dismiss(hover.owner); }, life);
    el.addEventListener("wheel", event => {
      event.stopPropagation();
      if (event.ctrlKey) return;
      const section = event.target instanceof Element ? event.target.closest<HTMLElement>(".ed-diff-scroll") : null;
      const region = section && el.classList.contains("canvas-change-hover") && !el.classList.contains("whole-scroll") ? section : body;
      if (!(event.target instanceof Node) || !body.contains(event.target) || !canScrollHoverRegion(region, event.deltaY)) event.preventDefault();
    }, { ...life, passive: false });
    window.addEventListener("resize", place, life);
    window.visualViewport?.addEventListener("resize", place, life);
    window.visualViewport?.addEventListener("scroll", place, life);
    place();
    if (hover.restore) focusHover(el);
    return { el, place };
  };

  scroller.addEventListener("scroll", () => { if (current && !pinned()) close(); }, { signal });
  window.addEventListener("blur", () => { if (current && !pinned()) close(); }, { signal });
  document.addEventListener("mousedown", event => {
    if (current && !pinned() && !(event.target instanceof Node && current.el.contains(event.target))) close();
  }, { signal, capture: true });
  document.addEventListener("focusin", event => {
    const target = event.target;
    if (target instanceof Element && target.closest(".canvas-trial") && !root.contains(target)) close();
  }, { signal });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
    if (!current) {
      generation++;
      return;
    }
    close(true);
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { signal, capture: true });
  signal.addEventListener("abort", () => close(), { once: true });

  return { open, close: () => close(), dismiss, pinned, generation: () => generation,
    active: (owner: symbol) => current?.owner === owner };
};
export type EditorHover = ReturnType<typeof createEditorHover>;
