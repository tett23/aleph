import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

type AttrMap = Record<string, string>;
type Listener = (event: any) => void;

type FakeEl = {
  tagName: string;
  className: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  children: FakeEl[];
  parentNode: FakeEl | null;
  disabled: boolean;
  textContent: string;
  innerHTML: string;
  isConnected: boolean;
  listeners: Map<string, Listener[]>;
  attrs: AttrMap;
  focusCalls: number;
  addEventListener: (type: string, fn: Listener, opts?: any) => void;
  removeEventListener: (type: string, fn: Listener, opts?: any) => void;
  dispatchEvent: (event: any) => boolean;
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  hasAttribute: (name: string) => boolean;
  append: (...nodes: FakeEl[]) => void;
  remove: () => void;
  contains: (other: FakeEl | null) => boolean;
  querySelector: (sel: string) => FakeEl | null;
  querySelectorAll: (sel: string) => FakeEl[];
  focus: (opts?: any) => void;
  getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number; width: number; height: number };
};

const createFakeDom = () => {
  const bodyChildren: FakeEl[] = [];
  const docListeners = new Map<string, Listener[]>();
  const winListeners = new Map<string, Listener[]>();
  let activeElement: FakeEl | null = null;

  const makeEl = (tagName: string): FakeEl => {
    const el: FakeEl = {
      tagName: tagName.toUpperCase(),
      className: "",
      style: {},
      dataset: {},
      children: [],
      parentNode: null,
      disabled: false,
      textContent: "",
      innerHTML: "",
      get isConnected() {
        let cur: FakeEl | null = el;
        while (cur) {
          if (bodyChildren.includes(cur)) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      listeners: new Map(),
      attrs: {},
      focusCalls: 0,
      addEventListener(type, fn) {
        const list = el.listeners.get(type) ?? [];
        list.push(fn);
        el.listeners.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = el.listeners.get(type) ?? [];
        el.listeners.set(type, list.filter((x) => x !== fn));
      },
      dispatchEvent(event) {
        if (!event.target) {
          try { event.target = el; } catch { /* native Event has readonly target */ }
        }
        try { event.currentTarget = el; } catch { /* ignore */ }
        for (const fn of [...(el.listeners.get(event.type) ?? [])]) fn(event);
        if (event.bubbles && el.parentNode && !event.cancelBubble) {
          el.parentNode.dispatchEvent(event);
        }
        return !event.defaultPrevented;
      },
      getAttribute(name) {
        if (name === "disabled") return el.disabled ? "" : null;
        return name in el.attrs ? el.attrs[name] : null;
      },
      setAttribute(name, value) {
        if (name === "disabled") el.disabled = true;
        el.attrs[name] = String(value);
        if (name.startsWith("data-")) {
          const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          el.dataset[camel] = String(value);
        }
      },
      removeAttribute(name) {
        if (name === "disabled") el.disabled = false;
        delete el.attrs[name];
      },
      hasAttribute(name) {
        if (name === "disabled") return el.disabled;
        return name in el.attrs;
      },
      append(...nodes) {
        for (const n of nodes) {
          n.parentNode = el;
          el.children.push(n);
        }
      },
      remove() {
        const idx = bodyChildren.indexOf(el);
        if (idx >= 0) bodyChildren.splice(idx, 1);
        if (el.parentNode) {
          el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
          el.parentNode = null;
        }
      },
      contains(other) {
        if (!other) return false;
        if (other === el) return true;
        return el.children.some((c) => c.contains(other));
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] ?? null;
      },
      querySelectorAll(sel) {
        const results: FakeEl[] = [];
        const walk = (node: FakeEl) => {
          for (const child of node.children) {
            if (matches(child, sel)) results.push(child);
            walk(child);
          }
        };
        walk(el);
        return results;
      },
      focus() {
        el.focusCalls++;
        activeElement = el;
      },
      getBoundingClientRect() {
        const left = parseFloat(el.style.left || "20");
        const top = parseFloat(el.style.top || "20");
        const width = parseFloat(el.style.width || "140");
        const height = parseFloat(el.style.height || "24");
        return { left, top, right: left + width, bottom: top + height, width, height };
      },
    };
    return el;
  };

  const matches = (el: FakeEl, sel: string): boolean => {
    if (sel.startsWith(".")) return el.className.split(/\s+/).includes(sel.slice(1));
    if (sel === "[data-select-trigger]") return "selectTrigger" in el.dataset || "data-select-trigger" in el.attrs;
    if (sel === '[role="option"]') return el.attrs.role === "option";
    if (sel === '[role="listbox"]') return el.attrs.role === "listbox";
    return el.tagName.toLowerCase() === sel.toLowerCase();
  };

  const doc = {
    get activeElement() {
      return activeElement;
    },
    body: {
      append(...nodes: FakeEl[]) {
        for (const n of nodes) {
          n.parentNode = null;
          bodyChildren.push(n);
        }
      },
      get children() {
        return bodyChildren;
      },
    },
    createElement(tag: string) {
      return makeEl(tag);
    },
    addEventListener(type: string, fn: Listener) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: Listener) {
      const list = docListeners.get(type) ?? [];
      docListeners.set(type, list.filter((x) => x !== fn));
    },
    dispatchEvent(event: any) {
      for (const fn of [...(docListeners.get(event.type) ?? [])]) fn(event);
      return !event.defaultPrevented;
    },
  };

  const win = {
    innerWidth: 320,
    innerHeight: 240,
    visualViewport: {
      offsetLeft: 0,
      offsetTop: 0,
      width: 320,
      height: 240,
      addEventListener() {},
      removeEventListener() {},
    },
    addEventListener(type: string, fn: Listener) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, fn: Listener) {
      const list = winListeners.get(type) ?? [];
      winListeners.set(type, list.filter((x) => x !== fn));
    },
    dispatchEvent(event: any) {
      for (const fn of [...(winListeners.get(event.type) ?? [])]) fn(event);
      return !event.defaultPrevented;
    },
  };

  return { doc, win, bodyChildren, makeEl };
};

const ev = (type: string, props: Record<string, any> = {}) => ({
  type,
  bubbles: true,
  cancelable: true,
  defaultPrevented: false,
  cancelBubble: false,
  preventDefault() {
    this.defaultPrevented = true;
  },
  stopPropagation() {
    this.cancelBubble = true;
  },
  stopImmediatePropagation() {
    this.cancelBubble = true;
  },
  ...props,
});

test("ADR 0291 I1, I2, I3: custom select menu supports click, keyboard navigation, disabled options, and viewport clamping", async () => {
  const { doc, win, bodyChildren } = createFakeDom();
  const prev = { document: globalThis.document, window: globalThis.window, innerWidth: globalThis.innerWidth, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { document: doc, window: win, innerWidth: 320, HTMLElement: Object });

  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const mod = await server.ssrLoadModule("/app/ui/select-menu.ts");
    const trigger = mod.createSelectMenu({
      ariaLabel: "色空間",
      options: [
        { value: "srgb", label: "sRGB" },
        { value: "p3", label: "Display P3", disabled: true },
        { value: "cmyk", label: "CMYK" },
      ],
      value: "srgb",
    });
    trigger.style.left = "240";
    trigger.style.top = "210";
    trigger.style.width = "120";
    trigger.style.height = "24";
    doc.body.append(trigger);

    assert.equal(trigger.getAttribute("type"), "button");
    assert.equal(trigger.getAttribute("aria-haspopup"), "listbox");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(trigger.value, "srgb");

    const changes: string[] = [];
    trigger.addEventListener("change", () => changes.push(trigger.value));

    // Open with ArrowDown
    trigger.dispatchEvent(ev("keydown", { key: "ArrowDown" }));
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    const listbox = bodyChildren.find((c) => c.getAttribute("role") === "listbox");
    assert.ok(listbox, "listbox should be mounted in body");
    assert.ok(parseFloat(listbox.style.left) + 140 <= 320, "clamped inside right viewport edge");
    assert.ok(parseFloat(listbox.style.top) < 210, "flipped above trigger near bottom edge");

    const options = listbox.querySelectorAll('[role="option"]');
    assert.equal(options.length, 3);
    assert.equal(options[0].getAttribute("aria-selected"), "true");
    assert.equal(options[1].getAttribute("aria-disabled"), "true");

    // ArrowDown from index 0 should skip disabled index 1 and focus index 2
    listbox.dispatchEvent(ev("keydown", { key: "ArrowDown" }));
    assert.equal(doc.activeElement, options[2]);

    // Enter selects index 2, closes menu, dispatches change, returns focus
    listbox.dispatchEvent(ev("keydown", { key: "Enter" }));
    assert.equal(trigger.value, "cmyk");
    assert.deepEqual(changes, ["cmyk"]);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(doc.activeElement, trigger);

    // Reopen and press Escape without changing value
    trigger.dispatchEvent(ev("click"));
    const reopened = bodyChildren.find((c) => c.getAttribute("role") === "listbox");
    assert.ok(reopened);
    win.dispatchEvent(ev("keydown", { key: "Escape", isComposing: false, keyCode: 27 }));
    assert.equal(trigger.value, "cmyk");
    assert.deepEqual(changes, ["cmyk"]);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");

    // Disabled trigger does not open
    trigger.disabled = true;
    trigger.dispatchEvent(ev("click"));
    assert.equal(bodyChildren.some((c) => c.getAttribute("role") === "listbox"), false);

    // selectMenuHtml produces button[type="button"][aria-haspopup="listbox"] and optional hidden input
    const markup = mod.selectMenuHtml({
      name: "workspace",
      ariaLabel: "ワークスペース",
      options: [
        { value: "", label: "選択" },
        { value: "/ws/a", label: "A", selected: true },
      ],
    });
    assert.match(markup, /<button[^>]*type="button"[^>]*aria-haspopup="listbox"[^>]*aria-expanded="false"/);
    assert.match(markup, /<input type="hidden" name="workspace" value="\/ws\/a">/);
    assert.doesNotMatch(markup, /<select/);
  } finally {
    Object.assign(globalThis, prev);
    await server.close();
  }
});

test("ADR 0314 I1, I2, I3, I4, I5, I7: select menu dismisses on pointerdown, mouseup, blur, Escape and toggles on anchor", async () => {
  const { doc, win, bodyChildren, makeEl } = createFakeDom();
  const prev = { document: globalThis.document, window: globalThis.window, innerWidth: globalThis.innerWidth, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { document: doc, window: win, innerWidth: 320, HTMLElement: Object });

  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const mod = await server.ssrLoadModule("/app/ui/select-menu.ts");
    const trigger = mod.createSelectMenu({
      ariaLabel: "形式",
      options: [{ value: "a", label: "A" }, { value: "b", label: "B" }],
      value: "a",
    });
    doc.body.append(trigger);
    const outside = makeEl("div");
    const isOpen = () => bodyChildren.some((c) => c.getAttribute("role") === "listbox");

    // Primary pointerdown outside closes; secondary pointerdown does not.
    trigger.dispatchEvent(ev("click"));
    assert.equal(isOpen(), true);
    doc.dispatchEvent(ev("pointerdown", { target: outside, button: 2 }));
    assert.equal(isOpen(), true);
    doc.dispatchEvent(ev("pointerdown", { target: trigger, button: 0 }));
    assert.equal(isOpen(), true);
    doc.dispatchEvent(ev("pointerdown", { target: outside, button: 0 }));
    assert.equal(isOpen(), false);

    // Primary mouseup outside closes.
    trigger.dispatchEvent(ev("click"));
    assert.equal(isOpen(), true);
    doc.dispatchEvent(ev("mouseup", { target: outside, button: 0 }));
    assert.equal(isOpen(), false);

    // window blur closes.
    trigger.dispatchEvent(ev("click"));
    assert.equal(isOpen(), true);
    win.dispatchEvent(ev("blur"));
    assert.equal(isOpen(), false);

    // Composing Escape does not close; non-composing Escape closes.
    trigger.dispatchEvent(ev("click"));
    win.dispatchEvent(ev("keydown", { key: "Escape", isComposing: true, keyCode: 27, stopImmediatePropagation() {} }));
    assert.equal(isOpen(), true);
    win.dispatchEvent(ev("keydown", { key: "Escape", isComposing: false, keyCode: 27, stopImmediatePropagation() {} }));
    assert.equal(isOpen(), false);

    // Anchor re-click toggles closed.
    trigger.dispatchEvent(ev("click"));
    assert.equal(isOpen(), true);
    trigger.dispatchEvent(ev("click"));
    assert.equal(isOpen(), false);
  } finally {
    Object.assign(globalThis, prev);
    await server.close();
  }
});
