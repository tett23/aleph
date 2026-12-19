import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

type FakeNode = EventTarget & {
  tagName: string;
  className: string;
  innerHTML: string;
  value: string;
  textContent: string;
  tabIndex: number;
  offsetWidth: number;
  offsetHeight: number;
  style: Record<string, string>;
  dataset: Record<string, string>;
  children: FakeNode[];
  isConnected: boolean;
  focusCalls: number;
  append: (...nodes: (FakeNode | string)[]) => void;
  remove: () => void;
  focus: () => void;
  setSelectionRange: () => void;
  scrollIntoView: () => void;
  contains: (other: unknown) => boolean;
  closest: (sel: string) => FakeNode | null;
  querySelector: (sel: string) => FakeNode | null;
  getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number; width: number; height: number };
};

const createFakeEnv = () => {
  const bodyChildren: FakeNode[] = [];
  const docListeners = new Map<string, EventListener[]>();
  const makeNode = (tagName = "div", rect = { left: 100, top: 40, width: 200, height: 120 }): FakeNode => {
    let inner = "";
    const inputChild = tagName === "div" ? null : null;
    const node = Object.assign(new EventTarget(), {
      tagName: tagName.toUpperCase(),
      className: "",
      value: "",
      textContent: "",
      tabIndex: 0,
      offsetWidth: rect.width,
      offsetHeight: rect.height,
      style: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      children: [] as FakeNode[],
      focusCalls: 0,
      append(...nodes: (FakeNode | string)[]) {
        for (const n of nodes) if (typeof n !== "string") node.children.push(n);
      },
      remove() {
        const idx = bodyChildren.indexOf(node);
        if (idx >= 0) bodyChildren.splice(idx, 1);
      },
      focus() {
        node.focusCalls++;
      },
      setSelectionRange() {},
      scrollIntoView() {},
      contains(other: unknown) {
        if (other === node) return true;
        return node.children.some((c) => c.contains(other));
      },
      closest(sel: string) {
        if (sel === "[data-x]" && inner.includes("data-x")) return node;
        return null;
      },
      querySelector(sel: string) {
        if (sel === "input") return node.children.find((c) => c.tagName === "INPUT") ?? null;
        if (sel === "ul") return node.children.find((c) => c.tagName === "UL") ?? null;
        if (sel === "[data-x]" || sel === "[aria-selected]") return null;
        return inputChild;
      },
      getBoundingClientRect() {
        return {
          left: rect.left,
          top: rect.top,
          right: rect.left + rect.width,
          bottom: rect.top + rect.height,
          width: rect.width,
          height: rect.height,
        };
      },
    }) as FakeNode;
    Object.defineProperty(node, "isConnected", { get: () => bodyChildren.includes(node) });
    Object.defineProperty(node, "innerHTML", {
      get: () => inner,
      set: (html: string) => {
        inner = html;
        if (html.includes("<input") && !node.children.some((c) => c.tagName === "INPUT")) {
          node.children.push(makeNode("input"));
        }
        if (html.includes("<ul") && !node.children.some((c) => c.tagName === "UL")) {
          node.children.push(makeNode("ul"));
        }
      },
    });
    return node;
  };

  let anchorEl: FakeNode | null = null;
  let activeElement: FakeNode | null = null;
  const doc = {
    get activeElement() {
      return activeElement;
    },
    set activeElement(el: FakeNode | null) {
      activeElement = el;
    },
    body: {
      append: (...nodes: FakeNode[]) => bodyChildren.push(...nodes),
    },
    createElement(tag: string) {
      if (tag === "template") {
        let holder = makeNode("div");
        return {
          set innerHTML(html: string) {
            holder = makeNode("div");
            holder.innerHTML = html;
            if (html.includes("buildpop")) holder.className = "buildpop";
          },
          content: {
            get firstElementChild() {
              return holder;
            },
          },
        };
      }
      return makeNode(tag);
    },
    querySelector(sel: string) {
      if (sel === ".command-palette") return bodyChildren.find((c) => c.className === "command-palette") ?? null;
      if (sel === '.toolbar [data-toolbar="build"]') return anchorEl;
      return null;
    },
    addEventListener(type: string, fn: EventListener) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: EventListener) {
      const list = docListeners.get(type) ?? [];
      docListeners.set(type, list.filter((x) => x !== fn));
    },
    dispatchEvent(event: Event) {
      for (const fn of [...(docListeners.get(event.type) ?? [])]) fn(event);
      return !event.defaultPrevented;
    },
    listenerCount(type: string) {
      return (docListeners.get(type) ?? []).length;
    },
  };

  const win = Object.assign(new EventTarget(), {
    innerWidth: 800,
    innerHeight: 600,
    visualViewport: { offsetLeft: 0, offsetTop: 0, width: 800, height: 600, addEventListener() {}, removeEventListener() {} },
    setTimeout,
    clearTimeout,
  });

  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Element: globalThis.Element,
    localStorage: globalThis.localStorage,
  };
  Object.assign(globalThis, {
    document: doc,
    window: win,
    innerWidth: 800,
    innerHeight: 600,
    HTMLElement: EventTarget,
    Node: EventTarget,
    Element: EventTarget,
    localStorage: { getItem: () => null, setItem() {} },
  });

  return {
    doc,
    win,
    bodyChildren,
    makeNode,
    setAnchor: (el: FakeNode | null) => { anchorEl = el; },
    restore: () => Object.assign(globalThis, prev),
  };
};

const press = (type: "pointerdown" | "mouseup" | "mousedown", target: object, button = 0, clientX = 500, clientY = 500) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    target: { value: target },
    button: { value: button },
    clientX: { value: clientX },
    clientY: { value: clientY },
  });
  return event;
};

const esc = (init: Record<string, unknown> = {}) => {
  const event = new Event("keydown", { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    key: { value: "Escape" },
    isComposing: { value: false },
    keyCode: { value: 27 },
    ...Object.fromEntries(Object.entries(init).map(([k, v]) => [k, { value: v }])),
  });
  return event;
};

test("ADR 0314 I1, I3, I4, I5, I6: command palette preserves 400ms late-press guard and dismisses cleanly afterward", async () => {
  const env = createFakeEnv();
  const realNow = performance.now.bind(performance);
  let clock = 1000;
  Object.defineProperty(performance, "now", { configurable: true, value: () => clock });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { openCommandPalette } = await server.ssrLoadModule("/app/palette.ts");
    const ctx = {
      store: { get: () => ({ modal: false, open: [], active: null }) },
      commands: [],
      findSheets: () => [],
    };
    const outside = env.makeNode("div");

    openCommandPalette(ctx, ">");
    assert.equal(env.bodyChildren.length, 1);

    // Within 400ms, outside pointerdown and mousedown are ignored with default prevented.
    clock = 1100;
    const earlyPointer = press("pointerdown", outside, 0);
    env.doc.dispatchEvent(earlyPointer);
    assert.equal(earlyPointer.defaultPrevented, true);
    assert.equal(env.bodyChildren.length, 1);

    const earlyMouse = press("mousedown", outside, 0);
    env.doc.dispatchEvent(earlyMouse);
    assert.equal(earlyMouse.defaultPrevented, true);
    assert.equal(env.bodyChildren.length, 1);

    // After 400ms, primary outside pointerdown closes and removes listeners immediately.
    clock = 1500;
    env.doc.dispatchEvent(press("pointerdown", outside, 0));
    assert.equal(env.bodyChildren.length, 0);
    assert.equal(env.doc.listenerCount("pointerdown"), 0);
    assert.equal(env.doc.listenerCount("mouseup"), 0);
    assert.equal(env.doc.listenerCount("mousedown"), 0);

    // Blur and non-composing Escape close cleanly; composing Escape does not.
    clock = 2000;
    openCommandPalette(ctx, ">");
    env.win.dispatchEvent(new Event("blur"));
    assert.equal(env.bodyChildren.length, 0);

    clock = 3000;
    openCommandPalette(ctx, ">");
    env.win.dispatchEvent(esc({ isComposing: true }));
    assert.equal(env.bodyChildren.length, 1);
    env.win.dispatchEvent(esc());
    assert.equal(env.bodyChildren.length, 0);
    assert.equal(env.doc.listenerCount("pointerdown"), 0);
  } finally {
    Object.defineProperty(performance, "now", { configurable: true, value: realNow });
    await server.close();
    env.restore();
  }
});

test("ADR 0314 I1, I3, I4, I5, I6: build options popup removes listeners immediately and ignores negative coordinates", async () => {
  const env = createFakeEnv();
  const anchor = env.makeNode("button", { left: 10, top: 10, width: 32, height: 24 });
  env.setAnchor(anchor);
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { mountProjectBuild } = await server.ssrLoadModule("/app/projectbuildmount.ts");
    const statusActions: Record<string, () => void> = {};
    const ctx = {
      store: {
        get: () => ({
          pane: 0,
          followed: null,
          panes: [{ tabs: [{ kind: "sheet", open: [{ path: "/p/a.gm", project: "/p", kind: "gm" }], focus: 0 }], active: 0 }],
        }),
      },
      commands: [],
      status: [],
      statusActions,
      toast() {},
      notify() {},
    };
    mountProjectBuild(ctx);

    const openPopup = async () => {
      statusActions.buildOptions();
      // wait for namedPdfOutputs promise rejection/fallback
      await new Promise((resolve) => setTimeout(resolve, 20));
    };

    await openPopup();
    assert.equal(env.bodyChildren.length, 1);
    assert.equal(env.doc.listenerCount("pointerdown"), 1);
    assert.equal(env.doc.listenerCount("mouseup"), 1);

    // Negative coordinates (synthetic button click quirk) and anchor press do not close.
    const outside = env.makeNode("div", { left: 500, top: 500, width: 10, height: 10 });
    env.doc.dispatchEvent(press("pointerdown", outside, 0, -1, -1));
    env.doc.dispatchEvent(press("mouseup", outside, 0, -1, -1));
    env.doc.dispatchEvent(press("pointerdown", anchor, 0, 20, 20));
    assert.equal(env.bodyChildren.length, 1);

    // Outside primary pointerdown closes AND releases listeners immediately (no wait for next mouseup).
    env.doc.dispatchEvent(press("pointerdown", outside, 0, 500, 500));
    assert.equal(env.bodyChildren.length, 0);
    assert.equal(env.doc.listenerCount("pointerdown"), 0);
    assert.equal(env.doc.listenerCount("mouseup"), 0);

    // Reopen and close via anchor toggle releases listeners immediately.
    await openPopup();
    assert.equal(env.bodyChildren.length, 1);
    statusActions.buildOptions();
    assert.equal(env.bodyChildren.length, 0);
    assert.equal(env.doc.listenerCount("pointerdown"), 0);
    assert.equal(env.doc.listenerCount("mouseup"), 0);

    // Reopen and close via blur and Escape.
    await openPopup();
    env.win.dispatchEvent(new Event("blur"));
    assert.equal(env.bodyChildren.length, 0);
    assert.equal(env.doc.listenerCount("pointerdown"), 0);

    await openPopup();
    env.win.dispatchEvent(esc());
    assert.equal(env.bodyChildren.length, 0);
    assert.equal(env.doc.listenerCount("pointerdown"), 0);
  } finally {
    await server.close();
    env.restore();
  }
});
