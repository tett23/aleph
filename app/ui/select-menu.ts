import { esc } from "../esc.ts";
import { menuBounds, menuPosition } from "./menu-position.ts";

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
  selected?: boolean;
};

export type SelectTriggerElement = HTMLButtonElement & {
  value: string;
};

export type SelectMenuHtmlOptions = {
  options?: SelectOption[];
  value?: string;
  className?: string;
  attrs?: string;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  id?: string;
  name?: string;
  placeholder?: string;
  required?: boolean;
};

type SelectState = {
  options: SelectOption[];
  value: string;
  placeholder: string;
};

const CHEVRON_SVG =
  '<svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true"><path d="M1.5 1.5L5 4.8L8.5 1.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const states = new WeakMap<Element, SelectState>();
const mounted = new WeakSet<Element>();

let activeClose: (() => void) | undefined;
let beforeOpenHook: (() => void) | undefined;

export const setBeforeSelectMenuOpen = (hook: () => void) => {
  beforeOpenHook = hook;
};

export const dismissSelectMenu = () => {
  activeClose?.();
};

const resolveInitialValue = (options: SelectOption[], explicitValue?: string): string => {
  if (explicitValue !== undefined) return explicitValue;
  const selected = options.find((o) => o.selected);
  if (selected) return selected.value;
  return options[0]?.value ?? "";
};

const findOption = (options: SelectOption[], value: string): SelectOption | undefined =>
  options.find((o) => o.value === value);

const ensureTriggerStructure = (el: HTMLButtonElement) => {
  let labelEl = el.querySelector<HTMLElement>(".select-label");
  if (!labelEl) {
    el.innerHTML = `<span class="select-label"></span><span class="select-chevron" aria-hidden="true">${CHEVRON_SVG}</span>`;
    labelEl = el.querySelector<HTMLElement>(".select-label");
  }
  return labelEl;
};

const renderTrigger = (el: HTMLButtonElement, state: SelectState) => {
  const labelEl = ensureTriggerStructure(el);
  const current = findOption(state.options, state.value) ?? (state.value === "" ? state.options[0] : undefined);
  const text = current ? current.label : state.placeholder || state.value;
  if (labelEl) labelEl.textContent = text;
  el.setAttribute("data-select-value", state.value);
  const nameAttr = el.getAttribute("data-select-name");
  if (nameAttr && el.nextElementSibling && (el.nextElementSibling as HTMLInputElement).type === "hidden" && (el.nextElementSibling as HTMLInputElement).name === nameAttr) {
    (el.nextElementSibling as HTMLInputElement).value = state.value;
  }
};

const bindValueProperty = (el: HTMLButtonElement) => {
  if (mounted.has(el)) return;
  mounted.add(el);
  Object.defineProperty(el, "value", {
    configurable: true,
    get() {
      return states.get(el)?.value ?? el.getAttribute("data-select-value") ?? "";
    },
    set(next: string) {
      setSelectValue(el, String(next ?? ""));
    },
  });
};

const openSelectPopup = (trigger: HTMLButtonElement) => {
  if (trigger.disabled || trigger.getAttribute("aria-disabled") === "true") return;
  const state = states.get(trigger);
  if (!state) return;

  const wasOpen = trigger.getAttribute("aria-expanded") === "true";
  activeClose?.();
  if (wasOpen) return;
  beforeOpenHook?.();

  const listbox = document.createElement("div");
  listbox.className = "menu select-menu";
  listbox.setAttribute("role", "listbox");
  listbox.setAttribute("tabindex", "-1");
  const label = trigger.getAttribute("aria-label");
  if (label) listbox.setAttribute("aria-label", label);

  const optionEls: HTMLElement[] = [];
  const enabledOptionEls: HTMLElement[] = [];

  for (const opt of state.options) {
    const item = document.createElement("div");
    item.className = "select-option";
    item.setAttribute("role", "option");
    item.setAttribute("tabindex", "-1");
    item.setAttribute("data-value", opt.value);
    const isSelected = opt.value === state.value;
    item.setAttribute("aria-selected", isSelected ? "true" : "false");
    if (opt.disabled) item.setAttribute("aria-disabled", "true");

    const check = document.createElement("span");
    check.className = "select-option-check";
    check.setAttribute("aria-hidden", "true");
    check.textContent = isSelected ? "✓" : "";

    const text = document.createElement("span");
    text.className = "select-option-label";
    text.textContent = opt.label;

    item.append(check, text);
    optionEls.push(item);
    if (!opt.disabled) enabledOptionEls.push(item);
    listbox.append(item);
  }

  const viewport = window.visualViewport;
  const place = () => {
    const bounds = menuBounds(
      viewport
        ? { left: viewport.offsetLeft, top: viewport.offsetTop, width: viewport.width, height: viewport.height }
        : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight },
    );
    const anchorRect = trigger.getBoundingClientRect();
    listbox.style.minWidth = `${Math.min(Math.max(anchorRect.width, 120), bounds.width)}px`;
    listbox.style.maxWidth = `${bounds.width}px`;
    listbox.style.maxHeight = `${Math.min(320, bounds.height)}px`;
    const pos = menuPosition(anchorRect, listbox.getBoundingClientRect(), bounds);
    listbox.style.left = `${pos.left}px`;
    listbox.style.top = `${pos.top}px`;
  };

  const close = (restoreFocus = false) => {
    if (!listbox.isConnected) return;
    listbox.remove();
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onOutsidePress, true);
    document.removeEventListener("mouseup", onOutsidePress, true);
    window.removeEventListener("resize", place);
    viewport?.removeEventListener("resize", place);
    viewport?.removeEventListener("scroll", place);
    if (activeClose === closePopup) activeClose = undefined;
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  };

  const closePopup = () => close(false);

  const commit = (optionEl: HTMLElement) => {
    if (optionEl.getAttribute("aria-disabled") === "true") return;
    const nextValue = optionEl.getAttribute("data-value") ?? "";
    const changed = state.value !== nextValue;
    state.value = nextValue;
    renderTrigger(trigger, state);
    close(true);
    if (changed) {
      trigger.dispatchEvent(new Event("change", { bubbles: true }));
    }
  };

  const onOutsidePress = (e: Event) => {
    const target = e.target as Node | null;
    if (target && (listbox.contains(target) || trigger.contains(target))) return;
    close(false);
  };

  for (const item of optionEls) {
    item.addEventListener("mouseup", (e) => {
      if ((e as MouseEvent).button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      commit(item);
    });
    item.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  }

  listbox.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === "Tab") {
      close(false);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      if (!enabledOptionEls.length) return;
      const cur = enabledOptionEls.indexOf(document.activeElement as HTMLElement);
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const next = cur < 0 ? (dir > 0 ? 0 : enabledOptionEls.length - 1) : (cur + dir + enabledOptionEls.length) % enabledOptionEls.length;
      enabledOptionEls[next]?.focus({ preventScroll: true });
      return;
    }
    if (e.key === "Home") {
      e.preventDefault();
      e.stopPropagation();
      enabledOptionEls[0]?.focus({ preventScroll: true });
      return;
    }
    if (e.key === "End") {
      e.preventDefault();
      e.stopPropagation();
      enabledOptionEls[enabledOptionEls.length - 1]?.focus({ preventScroll: true });
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      const focused = document.activeElement as HTMLElement | null;
      if (focused && enabledOptionEls.includes(focused)) {
        commit(focused);
      }
    }
  });

  document.body.append(listbox);
  trigger.setAttribute("aria-expanded", "true");
  place();
  activeClose = closePopup;

  document.addEventListener("pointerdown", onOutsidePress, true);
  document.addEventListener("mouseup", onOutsidePress, true);
  window.addEventListener("resize", place);
  viewport?.addEventListener("resize", place);
  viewport?.addEventListener("scroll", place);

  const selectedEl = enabledOptionEls.find((el) => el.getAttribute("aria-selected") === "true") ?? enabledOptionEls[0];
  (selectedEl ?? listbox).focus({ preventScroll: true });
};

const attachTriggerHandlers = (trigger: HTMLButtonElement) => {
  if (trigger.dataset.selectBound === "1") return;
  trigger.dataset.selectBound = "1";
  trigger.addEventListener("click", (e) => {
    e.preventDefault();
    openSelectPopup(trigger);
  });
  trigger.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      openSelectPopup(trigger);
    }
  });
};

export const selectMenuHtml = (opts: SelectMenuHtmlOptions = {}): string => {
  const options = opts.options ?? [];
  const value = resolveInitialValue(options, opts.value);
  const current = findOption(options, value) ?? (value === "" ? options[0] : undefined);
  const label = current ? current.label : opts.placeholder ?? value;
  const classes = ["select-trigger", "field", opts.className].filter(Boolean).join(" ");
  const attrParts: string[] = [
    `type="button"`,
    `class="${esc(classes)}"`,
    `aria-haspopup="listbox"`,
    `aria-expanded="false"`,
    `data-select-trigger`,
    `data-select-value="${esc(value)}"`,
    `data-select-options="${esc(JSON.stringify(options))}"`,
  ];
  if (opts.placeholder) attrParts.push(`data-select-placeholder="${esc(opts.placeholder)}"`);
  if (opts.id) attrParts.push(`id="${esc(opts.id)}"`);
  if (opts.name) attrParts.push(`data-select-name="${esc(opts.name)}"`);
  if (opts.ariaLabel) attrParts.push(`aria-label="${esc(opts.ariaLabel)}"`);
  if (opts.title) attrParts.push(`title="${esc(opts.title)}"`);
  if (opts.disabled) attrParts.push("disabled");
  if (opts.required) attrParts.push(`aria-required="true"`);
  if (opts.attrs) attrParts.push(opts.attrs);
  const hiddenInput = opts.name ? `<input type="hidden" name="${esc(opts.name)}" value="${esc(value)}">` : "";
  return `<button ${attrParts.join(" ")}><span class="select-label">${esc(label)}</span><span class="select-chevron" aria-hidden="true">${CHEVRON_SVG}</span></button>${hiddenInput}`;
};

export const createSelectMenu = (
  opts: SelectMenuHtmlOptions & { onChange?: (value: string) => void } = {},
): SelectTriggerElement => {
  const btn = document.createElement("button") as SelectTriggerElement;
  btn.setAttribute("type", "button");
  btn.className = ["select-trigger", "field", opts.className].filter(Boolean).join(" ");
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("data-select-trigger", "");
  if (opts.id) btn.id = opts.id;
  if (opts.ariaLabel) btn.setAttribute("aria-label", opts.ariaLabel);
  if (opts.title) btn.setAttribute("title", opts.title);
  if (opts.disabled) btn.disabled = true;
  if (opts.required) btn.setAttribute("aria-required", "true");

  const labelEl = document.createElement("span");
  labelEl.className = "select-label";
  const chevronEl = document.createElement("span");
  chevronEl.className = "select-chevron";
  chevronEl.setAttribute("aria-hidden", "true");
  chevronEl.innerHTML = CHEVRON_SVG;
  btn.append(labelEl, chevronEl);

  const options = opts.options ?? [];
  const state: SelectState = {
    options: options.map((o) => ({ ...o })),
    value: resolveInitialValue(options, opts.value),
    placeholder: opts.placeholder ?? "",
  };
  states.set(btn, state);
  bindValueProperty(btn);
  attachTriggerHandlers(btn);
  renderTrigger(btn, state);

  if (opts.onChange) {
    btn.addEventListener("change", () => opts.onChange?.(btn.value));
  }
  return btn;
};

export const mountSelectMenus = (root: ParentNode): SelectTriggerElement[] => {
  const triggers = [...root.querySelectorAll<HTMLButtonElement>("[data-select-trigger]")];
  for (const trigger of triggers) {
    if (!states.has(trigger)) {
      let options: SelectOption[] = [];
      const raw = trigger.getAttribute("data-select-options");
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) options = parsed;
        } catch {
          options = [];
        }
        trigger.removeAttribute("data-select-options");
      }
      const value = resolveInitialValue(options, trigger.getAttribute("data-select-value") ?? undefined);
      const state: SelectState = {
        options,
        value,
        placeholder: trigger.getAttribute("data-select-placeholder") ?? "",
      };
      states.set(trigger, state);
      renderTrigger(trigger, state);
    }
    bindValueProperty(trigger);
    attachTriggerHandlers(trigger);
  }
  return triggers as SelectTriggerElement[];
};

export const setSelectOptions = (el: Element | null | undefined, options: SelectOption[], value?: string) => {
  if (!el) return;
  const trigger = el as HTMLButtonElement;
  const prev = states.get(trigger);
  const nextValue = resolveInitialValue(options, value ?? (prev && findOption(options, prev.value) ? prev.value : undefined));
  const state: SelectState = {
    options: options.map((o) => ({ ...o })),
    value: nextValue,
    placeholder: prev?.placeholder ?? trigger.getAttribute("data-select-placeholder") ?? "",
  };
  states.set(trigger, state);
  bindValueProperty(trigger);
  attachTriggerHandlers(trigger);
  renderTrigger(trigger, state);
};

export const getSelectValue = (el: Element | null | undefined): string => {
  if (!el) return "";
  return states.get(el)?.value ?? el.getAttribute("data-select-value") ?? "";
};

export const getSelectLabel = (el: Element | null | undefined): string => {
  if (!el) return "";
  const state = states.get(el);
  if (state) {
    const current = findOption(state.options, state.value);
    if (current) return current.label;
  }
  return el.querySelector(".select-label")?.textContent ?? "";
};

export const setSelectValue = (el: Element | null | undefined, value: string) => {
  if (!el) return;
  const trigger = el as HTMLButtonElement;
  const state = states.get(trigger);
  if (state) {
    state.value = value;
    renderTrigger(trigger, state);
  } else {
    trigger.setAttribute("data-select-value", value);
  }
};
