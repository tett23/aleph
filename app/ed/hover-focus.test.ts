import assert from "node:assert/strict";
import test from "node:test";
import { combinedHoverLabel, HOVER_LABEL, keyboardHover, labelHover } from "./hover-focus.ts";

type Fake = EventTarget & { attributes: Map<string, string>; tabIndex: number; setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null; focus(): void; contains(node: unknown): boolean; button: Fake | null };
let active: unknown = null;
const fake = (): Fake => {
  const node: Fake = Object.assign(new EventTarget(), {
    attributes: new Map<string, string>(),
    tabIndex: 0,
    setAttribute(name: string, value: string) { node.attributes.set(name, value); },
    getAttribute(name: string) { return node.attributes.get(name) ?? null; },
    focus() { active = node; },
    contains(other: unknown) { return other === node || other === node.button; },
    button: null as Fake | null,
  });
  return node;
};
const key = (name: string) => Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key: name });

test("ADR 0197 I12: a hover opened from the keyboard takes the focus; Escape closes it and gives the editor its caret back", () => {
  const editor = { focused: false, selection: { anchor: 4, head: 9 } };
  const focusEditor = () => { editor.focused = true; active = editor; };
  active = editor;
  const hover = fake();
  hover.button = fake();
  let closed = 0;
  const kept = { ...editor.selection };
  keyboardHover(hover as unknown as HTMLElement, HOVER_LABEL.change, {
    close: () => { closed++; },
    back: { focus: focusEditor, selection: () => editor.selection, select: (s) => { editor.selection = s; } },
  });
  assert.equal(hover.getAttribute("role"), "dialog");
  assert.equal(hover.getAttribute("aria-label"), "変更内容");
  assert.equal(active, hover);
  // Tab moves to the button inside, as the browser does, and the caret moves meanwhile
  active = hover.button;
  editor.selection = { anchor: 0, head: 0 };
  const escape = key("Escape");
  hover.dispatchEvent(escape);
  assert.equal(closed, 1);
  assert.equal(active, editor);
  assert.deepEqual(editor.selection, kept);
  assert.equal(escape.defaultPrevented, true);
  // a second Escape does nothing more
  hover.dispatchEvent(key("Escape"));
  assert.equal(closed, 1);
  // other keys do nothing
  const other = fake();
  keyboardHover(other as unknown as HTMLElement, HOVER_LABEL.problem, {
    close: () => { closed++; },
    back: { focus: focusEditor, selection: () => editor.selection, select: () => {} },
  });
  other.dispatchEvent(key("Tab"));
  assert.equal(closed, 1);
});

test("ADR 0197 I13: a hover opened by the pointer is labelled and leaves the focus where it was", () => {
  const input = {};
  active = input;
  const hover = fake();
  labelHover(hover as unknown as HTMLElement, HOVER_LABEL.lsp);
  assert.equal(hover.getAttribute("role"), "dialog");
  assert.equal(hover.getAttribute("aria-label"), "説明");
  assert.equal(active, input);
});

// ADR 0197
test("the labels of the hovers", () => {
  assert.deepEqual(HOVER_LABEL, { change: "変更内容", problem: "問題", lsp: "説明" });
  assert.equal(combinedHoverLabel(true), "問題と説明");
  assert.equal(combinedHoverLabel(false), "説明");
});
