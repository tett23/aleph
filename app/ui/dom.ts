// Small DOM helpers: toast, ask (Tauri's WebView has no window.prompt), confirm and menu.
import { esc } from "../esc.ts";
import { h } from "../icons.ts";
import { choiceDialogHtml, closeOnEscape } from "./choice-dialog.ts";
import { dismissOnOutside, type DismissOnOutsideOptions, type DismissReason } from "./dismiss.ts";
import { openDrillMenu, type DrillMenuOptions } from "./drill-menu.ts";

export { dismissOnOutside, type DismissOnOutsideOptions, type DismissReason };
import type { DrillItem } from "./drill-menu-model.ts";
import { menuBounds, menuPosition } from "./menu-position.ts";
import { notify } from "./notices.ts";
import { swallowLatePress } from "./press.ts";
import { dismissSelectMenu, setBeforeSelectMenuOpen } from "./select-menu.ts";

/** An information that goes after a while (docs/adr/0064). */
export const toast = (msg: string) => void notify({ message: msg });

const dialog = (title: string, body: string, ok: string) =>
  h(`<div class="dim"><div class="dialog small"><div class="mtitle">${esc(title)}</div>${body}
     <div class="mbuttons"><span class="btn" data-x>やめる</span><span class="btn pri" data-ok>${esc(ok)}</span></div></div></div>`);

/** A one-line question. Resolves to the text, or null when cancelled. */
export const ask = (title: string, value = ""): Promise<string | null> =>
  new Promise((resolve) => {
    const dim = dialog(title, `<input class="field wide" value="${esc(value)}">`, "OK");
    const input = dim.querySelector("input")!;
    const done = (v: string | null) => (dim.remove(), resolve(v));
    dim.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t === dim || t.closest("[data-x]")) done(null);
      if (t.closest("[data-ok]")) done(input.value.trim() || null);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) done(input.value.trim() || null);
      if (e.key === "Escape") done(null);
    });
    document.body.append(dim);
    input.focus();
    input.select();
  });

/** A yes or no question. */
export const confirmDialog = (title: string, ok = "OK"): Promise<boolean> =>
  new Promise((resolve) => {
    const dim = dialog(title, "", ok);
    dim.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t === dim || t.closest("[data-x]")) (dim.remove(), resolve(false));
      if (t.closest("[data-ok]")) (dim.remove(), resolve(true));
    });
    document.body.append(dim);
  });

export type MenuItem = { id?: string; label: string; icon?: string; hint?: string; disabled?: boolean; run: () => void } | "-";

/**
 * Calls `f` for a primary-button press on `el`. Taken at mouseup: under the overlay
 * title bar (the toolbar, the ribbon's top, the panel heads) the mousedown was seen
 * arriving after the mouseup, so no click reached the button that was pressed.
 */
export const onPress = (el: HTMLElement, f: (e: MouseEvent) => void) =>
  el.addEventListener("mouseup", (e) => {
    if (e.button === 0) f(e);
  });

let closeMenu: (() => void) | undefined;
let activeDropdownAnchor: HTMLElement | undefined;

export const dismissMenu = () => {
  closeMenu?.();
  dismissSelectMenu();
};

setBeforeSelectMenuOpen(() => closeMenu?.());

export const drillMenu = (anchor: HTMLElement, items: DrillItem[], point: { x: number; y: number } | true, options: DrillMenuOptions) => {
  dismissMenu();
  const session = openDrillMenu(anchor, items, point, options, () => { closeMenu = undefined; });
  if (session.open()) closeMenu = session.close;
  return session;
};

export const menu = (anchor: HTMLElement, items: MenuItem[], context?: { x: number; y: number } | true) => {
  const toggleClose = !context && activeDropdownAnchor === anchor;
  dismissMenu();
  if (toggleClose) return () => {};
  const m = h(`<div class="menu"${context ? ' role="menu"' : ""}></div>`);
  if (context) m.style.width = "260px";
  const previousFocus = document.activeElement;
  const focusable: HTMLElement[] = [];
  const viewport = window.visualViewport;

  const place = () => {
    const bounds = menuBounds(viewport
      ? { left: viewport.offsetLeft, top: viewport.offsetTop, width: viewport.width, height: viewport.height }
      : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
    if (!context) m.style.minWidth = `min(220px, ${bounds.width}px)`;
    m.style.maxWidth = `${bounds.width}px`;
    m.style.maxHeight = `${bounds.height}px`;
    const { left, top } = menuPosition(context && context !== true ? { left: context.x, top: context.y, bottom: context.y } : anchor.getBoundingClientRect(), m.getBoundingClientRect(), bounds);
    m.style.left = `${left}px`;
    m.style.top = `${top}px`;
  };
  let stopDismiss: () => void = () => {};
  const close = () => {
    stopDismiss();
    m.remove();
    window.removeEventListener("resize", place);
    viewport?.removeEventListener("resize", place);
    viewport?.removeEventListener("scroll", place);
    if (closeMenu === close) {
      closeMenu = undefined;
      activeDropdownAnchor = undefined;
    }
  };

  const appendItem = (it: MenuItem) => {
    if (it === "-") return m.append(h(context ? '<hr role="separator">' : "<hr>"));
    const d = h(`<div${context ? ' role="menuitem" tabindex="-1"' : ""}${it.disabled ? ' aria-disabled="true"' : ""}>${it.icon ?? ""}<span>${esc(it.label)}</span>${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ""}</div>`);
    const activate = () => {
      if (it.disabled) return;
      close();
      it.run();
    };
    d.onmouseup = e => { if (e.button === 0) activate(); };
    if (context) {
      if (!it.disabled) focusable.push(d);
      d.onkeydown = event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        activate();
      };
    }
    m.append(d);
  };
  items.forEach(appendItem);
  m.style.overflow = "auto";
  document.body.append(m);
  place();
  closeMenu = close;
  activeDropdownAnchor = context ? undefined : anchor;
  if (context) {
    m.addEventListener("keydown", event => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        const index = focusable.indexOf(document.activeElement as HTMLElement);
        const dir = event.key === "ArrowDown" ? 1 : -1;
        focusable[(index + dir + focusable.length) % focusable.length]?.focus();
      }
    });
    focusable[0]?.focus({ preventScroll: true });
  }
  stopDismiss = dismissOnOutside({
    inside: m,
    anchor: context ? null : anchor,
    onDismiss: () => close(),
    onEscape: () => {
      close();
      if (context && typeof HTMLElement !== "undefined" && previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      } else if (!context && anchor.isConnected) {
        anchor.focus?.({ preventScroll: true });
      }
    },
  });
  window.addEventListener("resize", place);
  viewport?.addEventListener("resize", place);
  viewport?.addEventListener("scroll", place);
  return (more: MenuItem[]) => {
    if (!m.isConnected || !more.length) return;
    more.forEach(appendItem);
    place();
  };
};

/**
 * A question with several answers (docs/adr/0063): the index chosen, or null when cancelled.
 * The dialog's own cancel sits on its own row; Esc closes it only where the caller allows (docs/adr/0278).
 */
export const choiceDialog = (title: string, message: string, options: string[], { escape = false } = {}): Promise<number | null> =>
  new Promise((resolve) => {
    const dim = h(choiceDialogHtml(title, message, options));
    const stopEscape = escape ? closeOnEscape(window, () => done(null)) : () => {};
    const done = (v: number | null) => (stopEscape(), dim.remove(), swallowLatePress(), resolve(v));
    // taken at mouseup: in this window a click was seen not to arrive on the first press
    onPress(dim, (e) => {
      const t = e.target as HTMLElement;
      if (t === dim || t.closest("[data-x]")) return done(null);
      const i = t.closest<HTMLElement>("[data-i]")?.dataset.i;
      if (i !== undefined) done(Number(i));
    });
    document.body.append(dim);
  });
