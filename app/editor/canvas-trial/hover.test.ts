import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { canScrollHoverRegion, createEditorHover } from "./hover.ts";

const css = readFileSync(new URL("../../style.css", import.meta.url), "utf8");

test("ADR 0301 I1: .editor-hover-content constrains height with flex and --hover-content-height", () => {
  const rule = /^\.editor-hover-content\s*\{([^}]*)\}/m.exec(css);
  assert.ok(rule, ".editor-hover-content rule exists in app/style.css");
  assert.match(rule[1], /\bflex:\s*1 1 auto\b/);
  assert.match(rule[1], /\bmax-height:\s*var\(--hover-content-height\)/);
  assert.match(rule[1], /\boverflow:\s*auto\b/);
  assert.match(rule[1], /\boverscroll-behavior:\s*contain\b/);
});

test("ADR 0301 I2: .editor-hover and .editor-hover-content contain overscroll", () => {
  const hoverRule = /^\.editor-hover\s*\{([^}]*)\}/m.exec(css);
  assert.ok(hoverRule, ".editor-hover rule exists in app/style.css");
  assert.match(hoverRule[1], /\boverscroll-behavior:\s*contain\b/);
  const contentRule = /^\.editor-hover-content\s*\{([^}]*)\}/m.exec(css);
  assert.ok(contentRule, ".editor-hover-content rule exists in app/style.css");
  assert.match(contentRule[1], /\boverscroll-behavior:\s*contain\b/);
});

test("ADR 0301 I3: .ed-popup .hover and .hover-excerpt wrap long lines within hover width", () => {
  const excerptRule = /^\.ed-popup \.hover-excerpt\s*\{([^}]*)\}/m.exec(css);
  assert.ok(excerptRule, ".ed-popup .hover-excerpt rule exists in app/style.css");
  assert.match(excerptRule[1], /\bwhite-space:\s*pre-wrap\b/);
  assert.match(excerptRule[1], /\boverflow-wrap:\s*anywhere\b/);
  assert.doesNotMatch(excerptRule[1], /\bwhite-space:\s*pre\s*;/);

  const hoverRules = [...css.matchAll(/^\.ed-popup \.hover(?:,\s*\.ed-popup \.hover-diag)?\s*\{([^}]*)\}/gm)]
    .map(m => m[1])
    .join(" ");
  assert.match(hoverRules, /\boverflow-wrap:\s*anywhere\b/);
});

test("ADR 0301 I1, I2: canScrollHoverRegion allows scrolling within 0.5px subpixel margin and blocks at edges", () => {
  const scrollable = { scrollTop: 10, clientHeight: 200, scrollHeight: 300 };
  assert.equal(canScrollHoverRegion(scrollable, 16), true);
  assert.equal(canScrollHoverRegion(scrollable, -16), true);
  assert.equal(canScrollHoverRegion(scrollable, 0), false);

  // Within 0.5px of bottom edge
  assert.equal(canScrollHoverRegion({ scrollTop: 99.4, clientHeight: 200, scrollHeight: 300 }, 16), true);
  assert.equal(canScrollHoverRegion({ scrollTop: 99.5, clientHeight: 200, scrollHeight: 300 }, 16), false);
  assert.equal(canScrollHoverRegion({ scrollTop: 100, clientHeight: 200, scrollHeight: 300 }, 16), false);

  // Within 0.5px of top edge
  assert.equal(canScrollHoverRegion({ scrollTop: 0.6, clientHeight: 200, scrollHeight: 300 }, -16), true);
  assert.equal(canScrollHoverRegion({ scrollTop: 0.5, clientHeight: 200, scrollHeight: 300 }, -16), false);
  assert.equal(canScrollHoverRegion({ scrollTop: 0, clientHeight: 200, scrollHeight: 300 }, -16), false);

  // Non-overflowing content
  assert.equal(canScrollHoverRegion({ scrollTop: 0, clientHeight: 200, scrollHeight: 200 }, 16), false);
  assert.equal(canScrollHoverRegion({ scrollTop: 0, clientHeight: 200, scrollHeight: 200 }, -16), false);
});

test("ADR 0314 I1, I4, I5: canvas hover ignores outside press and blur while pinned, closes on Escape", () => {
  type FakeNode = EventTarget & {
    className: string;
    textContent: string;
    innerHTML: string;
    type: string;
    tabIndex: number;
    offsetHeight: number;
    dataset: Record<string, string>;
    attrs: Record<string, string>;
    children: FakeNode[];
    style: Record<string, string>;
    classList: { toggle: () => boolean; contains: () => boolean };
    append: (...nodes: (FakeNode | string)[]) => void;
    remove: () => void;
    setAttribute: (name: string, value: string) => void;
    removeAttribute: (name: string) => void;
    focus: () => void;
    contains: (other: unknown) => boolean;
    getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number; width: number; height: number };
  };
  const bodyChildren: FakeNode[] = [];
  const makeNode = (): FakeNode => {
    const node = Object.assign(new EventTarget(), {
      className: "",
      textContent: "",
      innerHTML: "",
      type: "",
      tabIndex: 0,
      offsetHeight: 24,
      dataset: {} as Record<string, string>,
      attrs: {} as Record<string, string>,
      children: [] as FakeNode[],
      style: { setProperty() {} } as unknown as Record<string, string>,
      classList: {
        toggle() { return false; },
        contains() { return false; },
      },
      append(...nodes: (FakeNode | string)[]) {
        for (const n of nodes) if (typeof n !== "string") node.children.push(n);
      },
      remove() {
        const idx = bodyChildren.indexOf(node);
        if (idx >= 0) bodyChildren.splice(idx, 1);
      },
      setAttribute(name: string, value: string) { node.attrs[name] = value; },
      removeAttribute(name: string) { delete node.attrs[name]; },
      focus() {},
      contains(other: unknown): boolean {
        if (other === node) return true;
        return node.children.some((c) => c.contains(other));
      },
      getBoundingClientRect() {
        return { left: 10, top: 10, right: 210, bottom: 110, width: 200, height: 100 };
      },
    });
    return node;
  };
  const doc = Object.assign(new EventTarget(), {
    body: { append: (...nodes: FakeNode[]) => bodyChildren.push(...nodes) },
    createElement: makeNode,
  });
  const win = Object.assign(new EventTarget(), {
    visualViewport: { offsetLeft: 0, offsetTop: 0, width: 800, height: 600, addEventListener() {}, removeEventListener() {} },
  });
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight,
    Element: globalThis.Element,
    Node: globalThis.Node,
  };
  Object.assign(globalThis, { document: doc, window: win, innerWidth: 800, innerHeight: 600, Element: EventTarget, Node: EventTarget });
  try {
    const aborter = new AbortController();
    const scroller = makeNode() as unknown as HTMLElement;
    const hover = createEditorHover(scroller, aborter.signal);
    const owner = Symbol("test");
    const openHover = () => {
      hover.open({
        owner,
        label: "テスト",
        anchor: () => ({ left: 20, top: 20, right: 40, bottom: 40, width: 20, height: 20, x: 20, y: 20, toJSON() {} }),
        content: "body",
      });
    };
    const press = (type: "pointerdown" | "mouseup", target: object, button = 0) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, { target: { value: target }, button: { value: button } });
      return event;
    };
    const escEvent = () => {
      const event = new Event("keydown", { bubbles: true, cancelable: true });
      Object.defineProperties(event, { key: { value: "Escape" }, isComposing: { value: false }, keyCode: { value: 27 } });
      return event;
    };

    // Unpinned hover closes on primary pointerdown outside and on window blur.
    openHover();
    assert.equal(hover.active(owner), true);
    doc.dispatchEvent(press("pointerdown", makeNode(), 0));
    assert.equal(hover.active(owner), false);

    openHover();
    win.dispatchEvent(new Event("blur"));
    assert.equal(hover.active(owner), false);

    // Pinned hover stays open on outside pointerdown and blur, but closes on Escape.
    openHover();
    const header = bodyChildren[0].children[0];
    const pinButton = header.children[1];
    pinButton.dispatchEvent(new Event("click"));
    assert.equal(hover.pinned(), true);
    doc.dispatchEvent(press("pointerdown", makeNode(), 0));
    assert.equal(hover.active(owner), true);
    win.dispatchEvent(new Event("blur"));
    assert.equal(hover.active(owner), true);
    win.dispatchEvent(escEvent());
    assert.equal(hover.active(owner), false);

    // Escape when no hover is open advances generation to cancel pending dwells.
    const before = hover.generation();
    doc.dispatchEvent(escEvent());
    assert.equal(hover.generation(), before + 1);
    aborter.abort();
  } finally {
    Object.assign(globalThis, prev);
  }
});
