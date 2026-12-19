import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

const createEnv = () => {
  const doc = new EventTarget();
  const win = new EventTarget();
  const prev = { document: globalThis.document, window: globalThis.window };
  Object.assign(globalThis, { document: doc, window: win });
  const restore = () => Object.assign(globalThis, prev);
  return { doc, win, restore };
};

const makeNode = (children: object[] = []) => {
  const node = Object.assign(new EventTarget(), {
    children,
    contains(target: object | null) {
      if (!target) return false;
      if (target === node) return true;
      return children.some((child) => child === target || ((child as { contains?: (t: object) => boolean }).contains?.(target) ?? false));
    },
  });
  return node as unknown as Node;
};

const press = (type: "pointerdown" | "mouseup", target: object | null, button = 0, extra: Record<string, unknown> = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    target: { value: target },
    button: { value: button },
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, { value: v }])),
  });
  return event;
};

const key = (name: string, init: Record<string, unknown> = {}) => {
  const event = new Event("keydown", { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    key: { value: name },
    isComposing: { value: false },
    keyCode: { value: name === "Escape" ? 27 : 0 },
    ...Object.fromEntries(Object.entries(init).map(([k, v]) => [k, { value: v }])),
  });
  return event;
};

test("ADR 0314 I1: outside primary pointerdown dismisses without blocking default or propagation", async () => {
  const { doc, restore } = createEnv();
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { dismissOnOutside } = await server.ssrLoadModule("/app/ui/dom.ts");
    const popup = makeNode();
    const reasons: string[] = [];
    const dispose = dismissOnOutside({ inside: popup, onDismiss: (reason: string) => reasons.push(reason) });

    let reachedOther = false;
    doc.addEventListener("pointerdown", () => { reachedOther = true; }, { once: true });
    const outside = press("pointerdown", makeNode(), 0);
    doc.dispatchEvent(outside);

    assert.deepEqual(reasons, ["outside"]);
    assert.equal(outside.defaultPrevented, false);
    assert.equal(reachedOther, true);
    dispose();
  } finally {
    await server.close();
    restore();
  }
});

test("ADR 0314 I2: outside primary mouseup alone dismisses", async () => {
  const { doc, restore } = createEnv();
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { dismissOnOutside } = await server.ssrLoadModule("/app/ui/dom.ts");
    const popup = makeNode();
    const reasons: string[] = [];
    const dispose = dismissOnOutside({ inside: popup, onDismiss: (reason: string) => reasons.push(reason) });

    doc.dispatchEvent(press("mouseup", makeNode(), 0));
    assert.deepEqual(reasons, ["outside"]);
    dispose();
  } finally {
    await server.close();
    restore();
  }
});

test("ADR 0314 I3: secondary press, inside, anchor, isInside, and ignorePress do not dismiss", async () => {
  const { doc, restore } = createEnv();
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { dismissOnOutside } = await server.ssrLoadModule("/app/ui/dom.ts");
    const child = makeNode();
    const popup = makeNode([child]);
    const anchor = makeNode();
    const coordInside = makeNode();
    const ignored = makeNode();
    const reasons: string[] = [];
    const dispose = dismissOnOutside({
      inside: popup,
      anchor,
      isInside: (event: Event) => event.target === coordInside,
      ignorePress: (event: MouseEvent) => {
        if (event.target === ignored) {
          event.preventDefault();
          return true;
        }
        return false;
      },
      onDismiss: (reason: string) => reasons.push(reason),
    });

    doc.dispatchEvent(press("pointerdown", makeNode(), 2));
    doc.dispatchEvent(press("mouseup", makeNode(), 2));
    doc.dispatchEvent(press("pointerdown", child, 0));
    doc.dispatchEvent(press("pointerdown", popup, 0));
    doc.dispatchEvent(press("pointerdown", anchor, 0));
    doc.dispatchEvent(press("pointerdown", coordInside, 0));
    const ignoredEvent = press("pointerdown", ignored, 0);
    doc.dispatchEvent(ignoredEvent);

    assert.deepEqual(reasons, []);
    assert.equal(ignoredEvent.defaultPrevented, true);

    doc.dispatchEvent(press("pointerdown", makeNode(), 0));
    assert.deepEqual(reasons, ["outside"]);
    dispose();
  } finally {
    await server.close();
    restore();
  }
});

test("ADR 0314 I4: window.blur dismisses only when blur is enabled and canDismiss allows it", async () => {
  const { win, restore } = createEnv();
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { dismissOnOutside } = await server.ssrLoadModule("/app/ui/dom.ts");
    const popup = makeNode();
    let pinned = true;
    const reasons: string[] = [];
    const disposePinned = dismissOnOutside({
      inside: popup,
      canDismiss: (reason: string) => reason === "escape" || !pinned,
      onDismiss: (reason: string) => reasons.push(reason),
    });

    win.dispatchEvent(new Event("blur"));
    assert.deepEqual(reasons, []);
    pinned = false;
    win.dispatchEvent(new Event("blur"));
    assert.deepEqual(reasons, ["blur"]);
    disposePinned();

    const disabledReasons: string[] = [];
    const disposeDisabled = dismissOnOutside({
      inside: popup,
      blur: false,
      onDismiss: (reason: string) => disabledReasons.push(reason),
    });
    win.dispatchEvent(new Event("blur"));
    assert.deepEqual(disabledReasons, []);
    disposeDisabled();
  } finally {
    await server.close();
    restore();
  }
});

test("ADR 0314 I5: LIFO Escape stack dismisses only topmost active entry and ignores IME composition", async () => {
  const { win, restore } = createEnv();
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { dismissOnOutside } = await server.ssrLoadModule("/app/ui/dom.ts");
    const events: string[] = [];
    let bubbleReached = 0;
    const disposeBottom = dismissOnOutside({
      inside: makeNode(),
      onDismiss: (reason: string) => { events.push(`bottom:${reason}`); disposeBottom(); },
    });
    const disposeTop = dismissOnOutside({
      inside: makeNode(),
      canDismiss: (reason: string) => reason === "escape",
      onEscape: () => { events.push("top:escape"); disposeTop(); },
      onDismiss: (reason: string) => { events.push(`top:${reason}`); disposeTop(); },
    });
    // Bubbling key-binding listeners run after the capture-phase Escape stack.
    win.addEventListener("keydown", () => { bubbleReached++; });

    // Composing Escape and keyCode 229 Escape are ignored.
    const composing = key("Escape", { isComposing: true });
    win.dispatchEvent(composing);
    const ime229 = key("Escape", { keyCode: 229 });
    win.dispatchEvent(ime229);
    assert.deepEqual(events, []);
    assert.equal(composing.defaultPrevented, false);
    assert.equal(ime229.defaultPrevented, false);
    assert.equal(bubbleReached, 2);

    // First real Escape closes only top.
    const first = key("Escape");
    win.dispatchEvent(first);
    assert.deepEqual(events, ["top:escape"]);
    assert.equal(first.defaultPrevented, true);
    assert.equal(bubbleReached, 2);

    // Second real Escape closes bottom.
    const second = key("Escape");
    win.dispatchEvent(second);
    assert.deepEqual(events, ["top:escape", "bottom:escape"]);
    assert.equal(second.defaultPrevented, true);
    assert.equal(bubbleReached, 2);

    // After both are closed, Escape reaches other listeners.
    win.dispatchEvent(key("Escape"));
    assert.equal(bubbleReached, 3);
  } finally {
    await server.close();
    restore();
  }
});

test("ADR 0314 I5: modal closeOnEscape opened after popover handles Escape before the popover", async () => {
  const { win, restore } = createEnv();
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { dismissOnOutside } = await server.ssrLoadModule("/app/ui/dom.ts");
    const { closeOnEscape } = await server.ssrLoadModule("/app/ui/choice-dialog.ts");
    const events: string[] = [];

    const disposePopover = dismissOnOutside({
      inside: makeNode(),
      onDismiss: () => { events.push("popover"); disposePopover(); },
    });
    const disposeModal = closeOnEscape(win, () => { events.push("modal"); disposeModal(); });

    win.dispatchEvent(key("Escape"));
    assert.deepEqual(events, ["modal"]);
    win.dispatchEvent(key("Escape"));
    assert.deepEqual(events, ["modal", "popover"]);
  } finally {
    await server.close();
    restore();
  }
});

test("ADR 0314 I6: dispose and AbortSignal remove all listeners and dispose is idempotent", async () => {
  const { doc, win, restore } = createEnv();
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { dismissOnOutside } = await server.ssrLoadModule("/app/ui/dom.ts");
    let count = 0;
    const dispose = dismissOnOutside({ inside: makeNode(), onDismiss: () => { count++; } });
    dispose();
    dispose();
    doc.dispatchEvent(press("pointerdown", makeNode(), 0));
    doc.dispatchEvent(press("mouseup", makeNode(), 0));
    win.dispatchEvent(new Event("blur"));
    win.dispatchEvent(key("Escape"));
    assert.equal(count, 0);

    const aborter = new AbortController();
    let abortCount = 0;
    dismissOnOutside({ inside: makeNode(), signal: aborter.signal, onDismiss: () => { abortCount++; } });
    aborter.abort();
    doc.dispatchEvent(press("pointerdown", makeNode(), 0));
    doc.dispatchEvent(press("mouseup", makeNode(), 0));
    win.dispatchEvent(new Event("blur"));
    win.dispatchEvent(key("Escape"));
    assert.equal(abortCount, 0);

    // Pre-aborted signal registers no listeners.
    let preAbortedCount = 0;
    const preAborted = new AbortController();
    preAborted.abort();
    const stopPre = dismissOnOutside({ inside: makeNode(), signal: preAborted.signal, onDismiss: () => { preAbortedCount++; } });
    stopPre();
    doc.dispatchEvent(press("pointerdown", makeNode(), 0));
    win.dispatchEvent(key("Escape"));
    assert.equal(preAbortedCount, 0);
  } finally {
    await server.close();
    restore();
  }
});
