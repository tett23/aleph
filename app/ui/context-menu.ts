import { api } from "../api.ts";
import { dictionaryFieldItems } from "../dictionary-panel.ts";
import { textContextItems, type TextItem } from "./context-menu-model.ts";
import { dismissMenu, drillMenu, menu, type MenuItem } from "./dom.ts";
import type { DrillItem } from "./drill-menu-model.ts";
import type { DrillMenuOptions } from "./drill-menu.ts";
import { notifyError } from "./notices.ts";

const items: Record<TextItem, { label: string; hint: string }> = {
  cut: { label: "切り取り", hint: "⌘X" },
  copy: { label: "コピー", hint: "⌘C" },
  paste: { label: "貼り付け", hint: "⌘V" },
  selectAll: { label: "すべて選択", hint: "⌘A" },
};

export type TextContext = {
  selected: string;
  current: () => boolean;
  replace?: (text: string, action: "paste" | "cut") => void;
  selectAll?: () => void;
};

export const textMenu = (target: TextContext): MenuItem[] =>
  textContextItems({ selected: !!target.selected, editable: !!target.replace, selectAll: !!target.selectAll }).map(id => ({
    ...items[id], id: `text:${id}`, run: () => {
      if (!target.current()) return;
      if (id === "selectAll") return target.selectAll?.();
      const operation = async () => {
        if (id === "paste") {
          const text = await api.pasteText();
          if (text !== null && target.current()) target.replace?.(text, "paste");
        } else {
          await api.copyText(target.selected);
          if (id === "cut" && target.current()) target.replace?.("", "cut");
        }
      };
      void operation().catch(error => notifyError(String(error)));
    },
  }));

export const showContextMenu = (
  event: MouseEvent | KeyboardEvent, anchor: HTMLElement, items: MenuItem[],
  position: { x: number; y: number } | boolean = true,
) => {
  event.preventDefault();
  event.stopPropagation();
  if (!items.length) return;
  const point = typeof position !== "boolean" ? position
    : position && "clientX" in event ? { x: event.clientX, y: event.clientY } : true;
  return menu(anchor, items, point);
};

export const showDrillContextMenu = (
  event: MouseEvent, anchor: HTMLElement, items: DrillItem[], options: DrillMenuOptions, anchored = false,
) => {
  event.preventDefault();
  event.stopPropagation();
  return drillMenu(anchor, items, anchored ? true : { x: event.clientX, y: event.clientY }, options);
};

const fieldMenu = (field: HTMLInputElement | HTMLTextAreaElement): MenuItem[] => {
  const from = field.selectionStart, to = field.selectionEnd, value = field.value;
  if (field.disabled || from === null || to === null || (field instanceof HTMLInputElement && field.type === "password")) return [];
  const current = () => field.isConnected && value === field.value && field.selectionStart === from && field.selectionEnd === to;
  const box = field.getBoundingClientRect();
  // the selection dictionary on ordinary text editing (docs/adr/0256)
  const dictionary = dictionaryFieldItems({
    selected: value.slice(from, to), current, at: { x: box.left, y: box.bottom },
    restore: () => { if (current()) field.focus({ preventScroll: true }); },
  });
  return [...textMenu({
    selected: value.slice(from, to),
    current,
    replace: field.readOnly ? undefined : text => {
      field.focus({ preventScroll: true });
      field.setSelectionRange(from, to);
      // Use the browser's editing transaction on ordinary form fields, preserving undo and input events.
      if (text) document.execCommand("insertText", false, text);
      else document.execCommand("delete");
    },
    selectAll: value ? () => { field.focus({ preventScroll: true }); field.select(); } : undefined,
  }), ...(dictionary.length ? ["-" as const, ...dictionary] : [])];
};

export const installContextMenus = () => {
  let controlPress: { x: number; y: number; at: number } | undefined;
  const lastControlPress = (event: MouseEvent) => controlPress
    && event.timeStamp - controlPress.at < 800
    && event.clientX === controlPress.x && event.clientY === controlPress.y;
  window.addEventListener("mousedown", event => {
    controlPress = undefined;
    if (event.button !== 0 || !event.ctrlKey || !(event.target instanceof Element)) return;
    controlPress = { x: event.clientX, y: event.clientY, at: event.timeStamp };
    event.preventDefault();
    event.stopImmediatePropagation();
    event.target.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, button: 2, clientX: event.clientX, clientY: event.clientY,
    }));
  }, true);
  for (const name of ["mouseup", "click", "contextmenu"] as const) {
    window.addEventListener(name, event => {
      if (!event.isTrusted || !lastControlPress(event) || (name !== "contextmenu" && event.button !== 0)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  // Also covers the frontend when served without a Tauri WebView.
  document.addEventListener("contextmenu", event => {
    event.preventDefault();
    dismissMenu();
  }, { capture: true });
  window.addEventListener("contextmenu", event => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest(".menu")) return;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      showContextMenu(event, target, fieldMenu(target));
      return;
    }
    if (target.closest(".ed")) return;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const selected = range && !selection?.isCollapsed && range.intersectsNode(target) ? selection?.toString() ?? "" : "";
    const scope = target.closest(".as-ans, .preview-tab, .bottom-panel");
    // 「応答をコピー」 is a span so that its text can be selected (docs/adr/0124); it is never disabled
    const whole = scope?.querySelector<HTMLButtonElement>("[data-copy-answer],button[data-copy-preview],button[data-copy-problems]");
    const actions = textMenu({ selected, current: () => target.isConnected });
    if (whole && !whole.disabled) actions.push({
      label: whole.textContent ?? "表示内容をコピー",
      run: () => { if (whole.isConnected && !whole.disabled) whole.click(); },
    });
    if (actions.length) showContextMenu(event, target, actions);
  });
};
