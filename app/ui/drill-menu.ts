import { esc } from "../esc.ts";
import { drillLevel, isDrillGroup, visibleDrillItems, type DrillGroup, type DrillItem } from "./drill-menu-model.ts";
import { menuBounds, menuPosition } from "./menu-position.ts";

export type DrillMenuOptions = {
  name: string;
  current?: () => boolean;
  restoreFocus?: () => void;
  watch?: (refresh: () => void) => () => void;
};

type Row = { element: HTMLElement; item: Exclude<DrillItem, "-"> | "back"; key: string | object };
type Level = { group: string; scroll: number };

export function openDrillMenu(
  anchor: HTMLElement, items: DrillItem[], point: { x: number; y: number } | true,
  options: DrillMenuOptions, closed: () => void,
) {
  const menu = document.createElement("div");
  menu.className = "menu drill-menu";
  menu.setAttribute("role", "menu");
  menu.tabIndex = -1;
  const focusBefore = document.activeElement;
  const levels: Level[] = [];
  const aborter = new AbortController();
  const { signal } = aborter;
  const viewport = window.visualViewport;
  let levelItems: DrillItem[] = [];
  let rows: Row[] = [];
  let pressed: HTMLElement | undefined;
  let unwatch: (() => void) | undefined;

  const boundsNow = () => menuBounds(viewport
    ? { left: viewport.offsetLeft, top: viewport.offsetTop, width: viewport.width, height: viewport.height }
    : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
  const place = () => {
    const bounds = boundsNow();
    menu.style.maxWidth = `${bounds.width}px`;
    menu.style.maxHeight = `${bounds.height}px`;
    const { left, top } = menuPosition(point === true ? anchor.getBoundingClientRect()
      : { left: point.x, top: point.y, bottom: point.y }, menu.getBoundingClientRect(), bounds);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  };
  const close = () => {
    if (signal.aborted) return;
    aborter.abort();
    unwatch?.();
    menu.remove();
    closed();
  };
  const valid = () => {
    if (signal.aborted) return false;
    if (options.current?.() !== false && (point !== true || anchor.isConnected)) return true;
    close();
    return false;
  };
  const choose = (key: Row["key"], preventScroll = false) =>
    rows.find(row => row.key === key)?.element.focus({ preventScroll });
  const focusChild = () =>
    (rows.find(row => row.item !== "back")?.element ?? rows[0]?.element ?? menu).focus({ preventScroll: true });
  const keyOf = (item: Exclude<DrillItem, "-">) => item.id ?? item;
  const currentRow = () => rows.find(row => row.element === document.activeElement);
  const sameItem = (left: DrillItem, right: DrillItem) => left === right
    || (isDrillGroup(left) && isDrillGroup(right) && left.id === right.id && left.label === right.label);

  function render(scroll = 0, update = false) {
    if (!valid()) return;
    const root = visibleDrillItems(items);
    if (!root.length) return close();
    const here = drillLevel(root, levels.map(level => level.group));
    const fallen = levels.length > here.path.length ? levels[here.path.length] : undefined;
    const landing = fallen && drillLevel(items, here.path).items;
    levels.splice(here.path.length);
    if (update && !fallen && here.items.length === levelItems.length
      && here.items.every((item, i) => sameItem(item, levelItems[i]))) return;
    const previous = currentRow();
    const previousTop = previous?.element.getBoundingClientRect().top;
    const previousRows = rows;
    const previousIndex = previous ? previousRows.indexOf(previous) : -1;
    levelItems = here.items;
    pressed = undefined;
    rows = [];
    const append = (item: Row["item"], key: Row["key"], html: string, extra = "") => {
      const element = document.createElement("div");
      element.setAttribute("role", "menuitem");
      element.tabIndex = -1;
      element.innerHTML = html;
      const group = item !== "back" && isDrillGroup(item);
      if (group) element.setAttribute("aria-haspopup", "menu");
      if (extra) element.className = extra;
      const disabled = item !== "back" && !isDrillGroup(item) && item.disabled;
      if (disabled) element.setAttribute("aria-disabled", "true");
      else rows.push({ element, item, key });
      menu.append(element);
    };
    menu.replaceChildren();
    menu.setAttribute("aria-label", here.group ? `${options.name} — ${here.group.label}` : options.name);
    if (here.group) append("back", "back", `<span>‹ 戻る</span><span class="drill-heading">${esc(here.group.label)}</span>`, "drill-back");
    for (const item of here.items) {
      if (item === "-") {
        const separator = document.createElement("hr");
        separator.setAttribute("role", "separator");
        menu.append(separator);
      } else if (isDrillGroup(item)) {
        append(item, keyOf(item), `<span>${esc(item.label)}</span><span class="drill-arrow" aria-hidden="true">›</span>`);
      } else {
        append(item, keyOf(item),
          `${item.icon ?? ""}<span>${esc(item.label)}</span>${item.hint ? `<kbd>${esc(item.hint)}</kbd>` : ""}`);
      }
    }
    place();
    menu.scrollTop = fallen?.scroll ?? scroll;

    if (fallen && landing) {
      const index = landing.findIndex(item => item !== "-" && item.id === fallen.group);
      const near = [...landing.slice(index + 1), ...landing.slice(0, index).reverse()];
      const candidate = near.find(item => item !== "-" && rows.some(row => row.key === keyOf(item)));
      if (candidate && candidate !== "-") choose(keyOf(candidate));
      else if (here.group) choose("back");
      else focusChild();
    } else if (update && previous) {
      const order = [previous, ...previousRows.slice(previousIndex + 1), ...previousRows.slice(0, previousIndex).reverse()];
      const keep = order.find(old => rows.some(row => row.key === old.key));
      if (keep) {
        choose(keep.key, true);
        const now = currentRow();
        if (keep === previous && previousTop !== undefined && now) {
          menu.scrollTop += now.element.getBoundingClientRect().top - previousTop;
          const rect = menu.getBoundingClientRect();
          const bounds = boundsNow();
          const desired = rect.top + previousTop - now.element.getBoundingClientRect().top;
          menu.style.top = `${Math.max(bounds.top, Math.min(desired, bounds.top + bounds.height - rect.height))}px`;
        }
      } else focusChild();
    } else focusChild();
  }

  function goBack() {
    const from = levels.pop();
    if (!from) return;
    render(from.scroll);
    choose(from.group, true);
  }

  function enter(row: Row, groupOnly = false) {
    if (!valid()) return;
    if (row.item === "back") {
      if (!groupOnly) goBack();
    } else if (isDrillGroup(row.item)) {
      levels.push({ group: row.item.id, scroll: menu.scrollTop });
      render();
    } else if (!groupOnly && !row.item.disabled) {
      close();
      row.item.run();
    }
  }

  menu.addEventListener("pointerdown", event => {
    if (event.button === 0) pressed = rows.find(row => row.element.contains(event.target as Node))?.element;
  }, { signal });
  menu.addEventListener("click", event => {
    const row = rows.find(row => row.element.contains(event.target as Node));
    if (row && (event.detail === 0 || row.element === pressed)) enter(row);
    pressed = undefined;
  }, { signal });
  menu.addEventListener("keydown", event => {
    const key = event.key;
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", " ", "Escape"].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!valid()) return;
    if (key === "Escape") {
      close();
      if (options.restoreFocus) options.restoreFocus();
      else if (focusBefore instanceof HTMLElement && focusBefore.isConnected) focusBefore.focus({ preventScroll: true });
      else if (anchor.isConnected) anchor.focus({ preventScroll: true });
    } else if (key === "ArrowLeft") goBack();
    else if (key === "ArrowUp" || key === "ArrowDown") {
      const at = rows.indexOf(currentRow()!);
      const next = at < 0 ? (key === "ArrowDown" ? 0 : rows.length - 1)
        : (at + rows.length + (key === "ArrowDown" ? 1 : -1)) % rows.length;
      rows[next]?.element.focus();
    } else {
      const row = currentRow();
      if (row) enter(row, key === "ArrowRight");
    }
  }, { signal });
  document.addEventListener("pointerdown", event => {
    if (event.button === 0 && !menu.contains(event.target as Node)) close();
  }, { capture: true, signal });
  document.addEventListener("mouseup", event => {
    if (event.button === 0 && !menu.contains(event.target as Node)) close();
  }, { capture: true, signal });
  window.addEventListener("resize", place, { signal });
  viewport?.addEventListener("resize", place, { signal });
  viewport?.addEventListener("scroll", place, { signal });
  document.body.append(menu);
  render();
  if (!signal.aborted) unwatch = options.watch?.(() => { valid(); });

  return {
    open: () => !signal.aborted,
    close,
    update: (group: DrillGroup, children: DrillItem[]) => {
      if (!valid()) return;
      group.children = children;
      render(menu.scrollTop, true);
    },
  };
}
