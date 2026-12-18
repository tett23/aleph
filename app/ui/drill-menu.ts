import { esc } from "../esc.ts";
import { isDrillGroup, visibleDrillItems, type DrillGroup, type DrillItem } from "./drill-menu-model.ts";
import { menuBounds, menuPosition, submenuPosition } from "./menu-position.ts";

export type DrillMenuOptions = {
  name: string;
  current?: () => boolean;
  restoreFocus?: () => void;
  watch?: (refresh: () => void) => () => void;
};

type Row = { element: HTMLElement; item: Exclude<DrillItem, "-">; key: string | object };
type Panel = {
  group?: DrillGroup;
  element: HTMLElement;
  rows: Row[];
  opener?: HTMLElement;
  items: DrillItem[];
};
type Point = { x: number; y: number };

const HOVER_DELAY_MS = 150;

const sign = (p1: Point, p2: Point, p3: Point) =>
  (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);

const inTriangle = (p: Point, a: Point, b: Point, c: Point) => {
  const d1 = sign(p, a, b), d2 = sign(p, b, c), d3 = sign(p, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

const inSubmenuSafeZone = (prev: Point | undefined, curr: Point, child: DOMRect, parent: DOMRect) => {
  if (!prev || (prev.x === curr.x && prev.y === curr.y)) return false;
  if (child.left >= parent.left) {
    return curr.x > prev.x && inTriangle(curr, prev, { x: child.left, y: child.top }, { x: child.left, y: child.bottom });
  }
  return curr.x < prev.x && inTriangle(curr, prev, { x: child.right, y: child.top }, { x: child.right, y: child.bottom });
};

export function openDrillMenu(
  anchor: HTMLElement, items: DrillItem[], point: Point | true,
  options: DrillMenuOptions, closed: () => void,
) {
  const focusBefore = document.activeElement;
  const panels: Panel[] = [];
  const aborter = new AbortController();
  const { signal } = aborter;
  const viewport = window.visualViewport;
  let pressed: { panel: Panel; element: HTMLElement } | undefined;
  let unwatch: (() => void) | undefined;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingHover: { panelIndex: number; action: () => void } | undefined;
  let prevPointer: Point | undefined;
  let currPointer: Point | undefined;

  const clearHover = () => {
    if (hoverTimer !== undefined) {
      clearTimeout(hoverTimer);
      hoverTimer = undefined;
    }
    pendingHover = undefined;
  };

  const boundsNow = () => menuBounds(viewport
    ? { left: viewport.offsetLeft, top: viewport.offsetTop, width: viewport.width, height: viewport.height }
    : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });

  const placePanel = (index: number) => {
    const panel = panels[index];
    if (!panel) return;
    const bounds = boundsNow();
    panel.element.style.maxWidth = `${bounds.width}px`;
    panel.element.style.maxHeight = `${bounds.height}px`;
    const measured = panel.element.getBoundingClientRect();
    const { left, top } = index === 0
      ? menuPosition(point === true ? anchor.getBoundingClientRect() : { left: point.x, top: point.y, bottom: point.y }, measured, bounds)
      : submenuPosition(panel.opener!.getBoundingClientRect(), measured, bounds);
    panel.element.style.left = `${left}px`;
    panel.element.style.top = `${top}px`;
  };

  const placeAll = () => {
    for (let i = 0; i < panels.length; i++) placePanel(i);
  };

  const close = () => {
    if (signal.aborted) return;
    clearHover();
    aborter.abort();
    unwatch?.();
    for (const panel of panels) panel.element.remove();
    panels.length = 0;
    closed();
  };

  const valid = () => {
    if (signal.aborted) return false;
    if (options.current?.() !== false && (point !== true || anchor.isConnected)) return true;
    close();
    return false;
  };

  const keyOf = (item: Exclude<DrillItem, "-">) => item.id ?? item;
  const sameItem = (left: DrillItem, right: DrillItem) => left === right
    || (isDrillGroup(left) && isDrillGroup(right) && left.id === right.id && left.label === right.label);
  const sameItems = (left: readonly DrillItem[], right: readonly DrillItem[]) =>
    left.length === right.length && left.every((item, i) => sameItem(item, right[i]));
  const currentRow = (panel: Panel) => panel.rows.find(row => row.element === document.activeElement);

  const closeFrom = (depth: number) => {
    if (depth >= panels.length) return;
    const removed = panels.splice(depth);
    for (const panel of removed) {
      panel.opener?.setAttribute("aria-expanded", "false");
      panel.element.remove();
      if (pressed?.panel === panel) pressed = undefined;
    }
  };

  const restoreOriginFocus = () => {
    if (options.restoreFocus) options.restoreFocus();
    else if (focusBefore instanceof HTMLElement && focusBefore.isConnected) focusBefore.focus({ preventScroll: true });
    else if (anchor.isConnected) anchor.focus({ preventScroll: true });
  };

  function renderPanel(panel: Panel, levelItems: DrillItem[], preserve = false) {
    const previous = preserve ? currentRow(panel) : undefined;
    const previousTop = previous?.element.getBoundingClientRect().top;
    const previousRows = panel.rows;
    const previousIndex = previous ? previousRows.indexOf(previous) : -1;
    const previousScroll = panel.element.scrollTop;
    if (pressed?.panel === panel) pressed = undefined;
    panel.items = levelItems;
    panel.rows = [];
    panel.element.replaceChildren();

    const append = (item: Row["item"], key: Row["key"], html: string) => {
      const element = document.createElement("div");
      element.setAttribute("role", "menuitem");
      element.tabIndex = -1;
      element.innerHTML = html;
      if (isDrillGroup(item)) {
        element.setAttribute("aria-haspopup", "menu");
        element.setAttribute("aria-expanded", "false");
      }
      if (!isDrillGroup(item) && item.disabled) element.setAttribute("aria-disabled", "true");
      else panel.rows.push({ element, item, key });
      panel.element.append(element);
    };

    for (const item of levelItems) {
      if (item === "-") {
        const separator = document.createElement("hr");
        separator.setAttribute("role", "separator");
        panel.element.append(separator);
      } else if (isDrillGroup(item)) {
        append(item, keyOf(item), `<span>${esc(item.label)}</span><span class="drill-arrow" aria-hidden="true">›</span>`);
      } else {
        append(item, keyOf(item),
          `${item.icon ?? ""}<span>${esc(item.label)}</span>${item.hint ? `<kbd>${esc(item.hint)}</kbd>` : ""}`);
      }
    }

    if (preserve) {
      panel.element.scrollTop = previousScroll;
      if (previous) {
        const order = [previous, ...previousRows.slice(previousIndex + 1), ...previousRows.slice(0, previousIndex).reverse()];
        const keep = order.find(old => panel.rows.some(row => row.key === old.key));
        if (keep) {
          const matched = panel.rows.find(row => row.key === keep.key);
          matched?.element.focus({ preventScroll: true });
          if (keep === previous && previousTop !== undefined && matched) {
            panel.element.scrollTop += matched.element.getBoundingClientRect().top - previousTop;
            const rect = panel.element.getBoundingClientRect();
            const bounds = boundsNow();
            const desired = rect.top + previousTop - matched.element.getBoundingClientRect().top;
            panel.element.style.top = `${Math.max(bounds.top, Math.min(desired, bounds.top + bounds.height - rect.height))}px`;
          }
        } else {
          (panel.rows[0]?.element ?? panel.element).focus({ preventScroll: true });
        }
      }
    }
  }

  function scheduleHover(panelIndex: number, action: () => void) {
    clearHover();
    const run = () => {
      hoverTimer = undefined;
      pendingHover = undefined;
      if (valid()) action();
    };
    pendingHover = { panelIndex, action: run };
    hoverTimer = setTimeout(run, HOVER_DELAY_MS);
  }

  function openSubmenu(panelIndex: number, row: Row, focusChild: boolean) {
    if (!valid() || !isDrillGroup(row.item)) return;
    clearHover();
    const existing = panels[panelIndex + 1];
    if (existing?.opener === row.element) {
      if (focusChild) (existing.rows[0]?.element ?? existing.element).focus({ preventScroll: true });
      return;
    }
    closeFrom(panelIndex + 1);
    const element = document.createElement("div");
    element.className = "menu drill-menu";
    element.setAttribute("role", "menu");
    element.tabIndex = -1;
    element.style.zIndex = String(80 + panelIndex + 1);
    element.setAttribute("aria-label", `${options.name} — ${row.item.label}`);
    const childPanel: Panel = { group: row.item, element, rows: [], opener: row.element, items: [] };
    panels.push(childPanel);
    row.element.setAttribute("aria-expanded", "true");
    attachPanelListeners(childPanel);
    document.body.append(element);
    renderPanel(childPanel, row.item.children);
    placePanel(panelIndex + 1);
    if (focusChild) (childPanel.rows[0]?.element ?? childPanel.element).focus({ preventScroll: true });
  }

  function activate(panelIndex: number, row: Row, groupOnly = false) {
    if (!valid()) return;
    if (isDrillGroup(row.item)) {
      openSubmenu(panelIndex, row, true);
    } else if (!groupOnly && !row.item.disabled) {
      close();
      row.item.run();
    }
  }

  function attachPanelListeners(panel: Panel) {
    const el = panel.element;
    el.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      const target = panel.rows.find(row => row.element.contains(event.target as Node))?.element;
      pressed = target ? { panel, element: target } : undefined;
    }, { signal });

    el.addEventListener("click", event => {
      const panelIndex = panels.indexOf(panel);
      if (panelIndex < 0) return;
      const row = panel.rows.find(r => r.element.contains(event.target as Node));
      if (row && (event.detail === 0 || (pressed?.panel === panel && pressed.element === row.element))) {
        activate(panelIndex, row);
      }
      pressed = undefined;
    }, { signal });

    el.addEventListener("pointerover", event => {
      const panelIndex = panels.indexOf(panel);
      if (panelIndex < 0) return;
      clearHover();
      const target = event.target as HTMLElement | null;
      const menuItem = target?.closest("[role=menuitem]");
      const child = panels[panelIndex + 1];
      if (child && menuItem === child.opener) return;
      const row = panel.rows.find(r => r.element === menuItem);
      if (row && isDrillGroup(row.item)) {
        scheduleHover(panelIndex, () => openSubmenu(panelIndex, row, false));
      } else if (panels.length > panelIndex + 1) {
        scheduleHover(panelIndex, () => closeFrom(panelIndex + 1));
      }
    }, { signal });

    el.addEventListener("pointerleave", () => {
      const panelIndex = panels.indexOf(panel);
      if (panelIndex >= 0 && pendingHover?.panelIndex === panelIndex && panels.length <= panelIndex + 1) {
        clearHover();
      }
    }, { signal });

    el.addEventListener("keydown", event => {
      const key = event.key;
      if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", " ", "Escape"].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!valid()) return;
      const panelIndex = panels.indexOf(panel);
      if (panelIndex < 0) return;

      if (key === "Escape") {
        close();
        restoreOriginFocus();
      } else if (key === "ArrowLeft") {
        if (panelIndex > 0) {
          const opener = panel.opener;
          closeFrom(panelIndex);
          opener?.focus({ preventScroll: true });
        }
      } else if (key === "ArrowUp" || key === "ArrowDown") {
        if (!panel.rows.length) return;
        const active = currentRow(panel);
        const at = active ? panel.rows.indexOf(active) : -1;
        const next = at < 0 ? (key === "ArrowDown" ? 0 : panel.rows.length - 1)
          : (at + panel.rows.length + (key === "ArrowDown" ? 1 : -1)) % panel.rows.length;
        panel.rows[next]?.element.focus();
      } else {
        const row = currentRow(panel);
        if (row) activate(panelIndex, row, key === "ArrowRight");
      }
    }, { signal });
  }

  document.addEventListener("pointermove", event => {
    prevPointer = currPointer;
    currPointer = { x: event.clientX, y: event.clientY };
    if (!pendingHover || hoverTimer === undefined) return;
    const parent = panels[pendingHover.panelIndex];
    const child = panels[pendingHover.panelIndex + 1];
    if (!parent || !child) return;
    if (inSubmenuSafeZone(prevPointer, currPointer, child.element.getBoundingClientRect(), parent.element.getBoundingClientRect())) {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(pendingHover.action, HOVER_DELAY_MS);
    }
  }, { signal });

  document.addEventListener("pointerdown", event => {
    if (event.button === 0 && !panels.some(panel => panel.element.contains(event.target as Node))) close();
  }, { capture: true, signal });
  document.addEventListener("mouseup", event => {
    if (event.button === 0 && !panels.some(panel => panel.element.contains(event.target as Node))) close();
  }, { capture: true, signal });
  window.addEventListener("resize", placeAll, { signal });
  viewport?.addEventListener("resize", placeAll, { signal });
  viewport?.addEventListener("scroll", placeAll, { signal });

  const rootItems = visibleDrillItems(items);
  if (!rootItems.length) {
    close();
    return { open: () => false, close, update: () => {} };
  }

  const rootElement = document.createElement("div");
  rootElement.className = "menu drill-menu";
  rootElement.setAttribute("role", "menu");
  rootElement.tabIndex = -1;
  rootElement.style.zIndex = "80";
  rootElement.setAttribute("aria-label", options.name);
  const rootPanel: Panel = { element: rootElement, rows: [], items: [] };
  panels.push(rootPanel);
  attachPanelListeners(rootPanel);
  document.body.append(rootElement);
  renderPanel(rootPanel, rootItems);
  placePanel(0);
  (rootPanel.rows[0]?.element ?? rootElement).focus({ preventScroll: true });
  if (!signal.aborted) unwatch = options.watch?.(() => { valid(); });

  return {
    open: () => !signal.aborted,
    close,
    update: (group: DrillGroup, children: DrillItem[]) => {
      if (!valid()) return;
      group.children = children;
      const root = visibleDrillItems(items);
      if (!root.length) return close();
      for (let i = 0; i < panels.length; i++) {
        let nextItems: DrillItem[];
        if (i === 0) {
          nextItems = root;
        } else {
          const found = panels[i - 1].items.find((item): item is DrillGroup =>
            isDrillGroup(item) && item.id === panels[i].group!.id);
          if (!found) {
            const opener = panels[i].opener;
            const hadFocus = panels.slice(i).some(p => p.element.contains(document.activeElement));
            closeFrom(i);
            if (hadFocus) (opener?.isConnected ? opener : panels[i - 1].rows[0]?.element ?? panels[i - 1].element).focus({ preventScroll: true });
            break;
          }
          panels[i].group = found;
          nextItems = found.children;
        }
        if (!sameItems(panels[i].items, nextItems)) {
          renderPanel(panels[i], nextItems, true);
          const child = panels[i + 1];
          if (child) {
            const openerRow = panels[i].rows.find(r => isDrillGroup(r.item) && r.item.id === child.group!.id);
            if (openerRow) {
              child.opener = openerRow.element;
              openerRow.element.setAttribute("aria-expanded", "true");
            }
          }
        }
      }
      placeAll();
    },
  };
}
