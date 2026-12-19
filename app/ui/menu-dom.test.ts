import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

type Style = Record<string, string>;
type FakeElement = EventTarget & {
  children: FakeElement[];
  style: Style;
  html: string;
  onmouseup: (event: { button: number }) => void;
  append: (child: FakeElement) => void;
  remove: () => void;
  contains: (child: FakeElement) => boolean;
  getBoundingClientRect: () => { width: number; height: number; top: number; left: number; right: number; bottom: number };
};
const element = (): FakeElement => {
  const children: FakeElement[] = [];
  const node = Object.assign(new EventTarget(), {
    children,
    focus() {},
    style: {} as Style,
    html: "",
    onmouseup: (_event: { button: number }) => {},
    append(child: FakeElement) {
      children.push(child);
    },
    remove() {
      const i = menus.indexOf(node);
      if (i >= 0) menus.splice(i, 1);
    },
    contains(child: FakeElement) {
      return child === node || children.includes(child);
    },
    getBoundingClientRect() {
      assert.ok(menus.includes(node), "measure the mounted menu");
      const width = Math.min(parseFloat(node.style.width) || 173, parseFloat(node.style.maxWidth) || Infinity);
      const height = Math.min(90, parseFloat(node.style.maxHeight) || Infinity);
      const top = parseFloat(node.style.top);
      const left = parseFloat(node.style.left);
      return { width, height, top, left, right: left + width, bottom: top + height };
    },
  });
  Object.defineProperty(node, "isConnected", { get: () => menus.includes(node) });
  return node;
};
const menus: FakeElement[] = [];
const press = (type: "pointerdown" | "mouseup", target: object, button = 0) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    target: { value: target },
    button: { value: button },
  });
  return event;
};
const escapeKey = (init: Record<string, unknown> = {}) => {
  const event = new Event("keydown", { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    key: { value: "Escape" },
    isComposing: { value: false },
    keyCode: { value: 27 },
    ...Object.fromEntries(Object.entries(init).map(([k, v]) => [k, { value: v }])),
  });
  return event;
};

test("ADR 0095 I1, I2, I3, ADR 0143 I1, I2: the menu fits and releases its outside press listeners", async () => {
  const mouseup = new EventTarget();
  const viewportEvents = new EventTarget();
  const viewport = Object.assign(viewportEvents, { width: 310, height: 200, offsetLeft: 0, offsetTop: 0 });
  const resize = new EventTarget();
  const win = Object.assign(resize, { visualViewport: viewport, innerWidth: 310, innerHeight: 200 });
  const doc = Object.assign(mouseup, {
    body: { append: (node: FakeElement) => menus.push(node) },
    querySelectorAll: () => menus.slice(),
    createElement(tag: string) {
      assert.equal(tag, "template");
      const node = element();
      return {
        set innerHTML(html: string) {
          node.html = html;
          for (const [, key, value] of html.matchAll(/(top|left):([^;"]+)/g)) node.style[key] = value;
        },
        content: { firstElementChild: node },
      };
    },
  });
  let outsideChecks = 0;
  const anchor = {
    getBoundingClientRect: () => ({ left: 240, top: 180, bottom: 195 }),
    contains() {
      outsideChecks++;
      return false;
    },
  };
  const globals = { document: globalThis.document, window: globalThis.window, innerWidth: globalThis.innerWidth };
  Object.assign(globalThis, { document: doc, window: win, innerWidth: 310 });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { menu, dismissMenu } = await server.ssrLoadModule("/app/ui/dom.ts");
    const runs: string[] = [];
    const items = [
      { label: "first", run: () => runs.push("first") },
      "-",
      { label: "last".repeat(100), run: () => runs.push("last") },
    ];
    menu(anchor, items);
    const opened = menus[0];
    assert.equal(opened.getBoundingClientRect().bottom, 176);
    assert.equal(opened.getBoundingClientRect().right, 306);
    assert.deepEqual(opened.children.map((child) => child.html), [
      "<div><span>first</span></div>",
      "<hr>",
      `<div><span>${"last".repeat(100)}</span></div>`,
    ]);
    assert.equal(opened.style.overflow, "auto");
    Object.assign(viewport, { width: 130, height: 70, offsetLeft: 10, offsetTop: 20 });
    viewportEvents.dispatchEvent(new Event("resize"));
    assert.equal(opened.style.maxWidth, "122px");
    assert.equal(opened.style.maxHeight, "62px");
    assert.deepEqual(opened.getBoundingClientRect(), { width: 122, height: 62, left: 14, top: 24, right: 136, bottom: 86 });
    assert.deepEqual(runs, []);

    // Opening another menu, choosing and pressing outside all release their listeners.
    const otherAnchor = {
      getBoundingClientRect: () => ({ left: 20, top: 20, bottom: 35 }),
      contains: () => false,
    };
    // Re-calling menu() with the same anchor toggles it closed and returns a no-op append (I7).
    const noopAppend = menu(anchor, items);
    assert.equal(menus.length, 0, "re-pressing the same dropdown anchor toggles it closed");
    noopAppend([{ label: "ignored", run() {} }]);
    assert.equal(menus.length, 0, "toggle-closed append does nothing");

    menu(otherAnchor, items);
    const replacement = menus[0];
    replacement.children[2].onmouseup({ button: 0 });
    assert.deepEqual(runs, ["last"]);

    // Dropdowns dismiss on primary pointerdown alone, primary mouseup alone, blur, and non-composing Escape.
    menu(anchor, items);
    mouseup.dispatchEvent(press("pointerdown", {}, 2));
    assert.equal(menus.length, 1, "secondary pointerdown does not dismiss a dropdown");
    mouseup.dispatchEvent(press("pointerdown", {}, 0));
    assert.equal(menus.length, 0, "pointerdown alone dismisses a dropdown");
    assert.equal(outsideChecks, 1);
    mouseup.dispatchEvent(press("mouseup", {}, 0));
    assert.equal(outsideChecks, 1, "closed dropdown releases its outside listeners");

    menu(anchor, items);
    mouseup.dispatchEvent(press("mouseup", {}, 0));
    assert.equal(menus.length, 0, "mouseup alone still dismisses a dropdown");
    assert.equal(outsideChecks, 2);

    menu(anchor, items);
    win.dispatchEvent(new Event("blur"));
    assert.equal(menus.length, 0, "window blur dismisses a dropdown");

    menu(anchor, items);
    win.dispatchEvent(escapeKey({ isComposing: true }));
    assert.equal(menus.length, 1, "composing Escape does not dismiss a dropdown");
    win.dispatchEvent(escapeKey());
    assert.equal(menus.length, 0, "non-composing Escape dismisses a dropdown");

    resize.dispatchEvent(new Event("resize"));
    viewportEvents.dispatchEvent(new Event("scroll"));

    Object.assign(viewport, { width: 310, height: 200, offsetLeft: 0, offsetTop: 0 });
    menu(anchor, [items[0]], true);
    const treeWidth = menus[0].getBoundingClientRect().width;
    assert.equal(treeWidth, 260);

    const append = menu(anchor, [items[0]], { x: 240, y: 180 });
    const editor = menus[0];
    assert.equal(editor.getBoundingClientRect().width, treeWidth);
    append(["-", { label: "型の定義へ移動", run() {} }]);
    assert.equal(editor.getBoundingClientRect().width, treeWidth);
    assert.equal(editor.children.length, 3);

    viewport.width = 130;
    viewportEvents.dispatchEvent(new Event("resize"));
    assert.equal(editor.getBoundingClientRect().width, 122);
    assert.equal(editor.style.maxWidth, "122px");

    mouseup.dispatchEvent(press("pointerdown", editor.children[0]));
    assert.equal(menus.length, 1, "pressing a menu item keeps the context menu open");
    mouseup.dispatchEvent(press("pointerdown", {}, 2));
    assert.equal(menus.length, 1, "a secondary press does not dismiss the menu");
    let reachedOtherListener = false;
    mouseup.addEventListener("pointerdown", () => { reachedOtherListener = true; }, { once: true });
    const outside = press("pointerdown", {});
    mouseup.dispatchEvent(outside);
    assert.equal(menus.length, 0, "pointerdown alone dismisses a context menu");
    assert.equal(outside.defaultPrevented, false);
    assert.equal(reachedOtherListener, true);

    menu(anchor, [items[0]], true);
    mouseup.dispatchEvent(press("mouseup", {}));
    assert.equal(menus.length, 0, "mouseup still handles the title bar");
    menu(anchor, [items[0]], true);
    mouseup.dispatchEvent(press("pointerdown", {}));
    assert.equal(menus.length, 0);
    menu(anchor, [items[0]], true);
    mouseup.dispatchEvent(press("pointerdown", menus[0].children[0]));
    assert.equal(menus.length, 1, "closed menus release their outside listeners");
    dismissMenu();
    assert.equal(menus.length, 0, "a stale listener cannot unset the current close action");
  } finally {
    menus.length = 0;
    await server.close();
    Object.assign(globalThis, globals);
  }
});
