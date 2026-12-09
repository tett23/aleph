import assert from "node:assert/strict";
import test from "node:test";
import { createMetaPointer } from "./meta-pointer.ts";

/** A stand-in for the Canvas editor's pointerdown and click, with the selection replaced by a log. */
const editorWith = (hook: (pos: number) => boolean) => {
  const log: string[] = [];
  const asked: number[] = [];
  const gate = createMetaPointer(() => (pos) => (asked.push(pos), hook(pos)));
  const pointerdown = (e: { button: number; metaKey: boolean }, pos: number) => {
    if (gate.down(e, () => pos)) return;
    log.push(`start ${pos}`);
  };
  const click = (e: { detail: number }, pos: number) => {
    if (gate.click()) return;
    if (e.detail === 2 || e.detail === 3) log.push(`word ${pos}`);
  };
  return { log, asked, pointerdown, click };
};

test("ADR 0231 I3: a ⌘-click the hook takes leaves the selection as it was", () => {
  const ed = editorWith(() => true);
  ed.pointerdown({ button: 0, metaKey: true }, 3);
  ed.click({ detail: 1 }, 3);
  assert.deepEqual(ed.log, []);
  assert.deepEqual(ed.asked, [3]);
});

test("ADR 0231 I3: a ⌘-double-click the hook takes leaves the selection as it was", () => {
  const ed = editorWith(() => true);
  ed.pointerdown({ button: 0, metaKey: true }, 3);
  ed.click({ detail: 1 }, 3);
  ed.pointerdown({ button: 0, metaKey: true }, 3);
  ed.click({ detail: 2 }, 3);
  assert.deepEqual(ed.log, []);
});

test("ADR 0231 I3: a ⌘-click the hook does not take starts the selection", () => {
  const ed = editorWith(() => false);
  ed.pointerdown({ button: 0, metaKey: true }, 4);
  ed.click({ detail: 2 }, 4);
  assert.deepEqual(ed.log, ["start 4", "word 4"]);
});

test("ADR 0231 I3: without ⌘, or with another button, the hook is not asked", () => {
  const ed = editorWith(() => true);
  ed.pointerdown({ button: 0, metaKey: false }, 1);
  ed.click({ detail: 2 }, 1);
  ed.pointerdown({ button: 1, metaKey: true }, 2);
  assert.deepEqual(ed.asked, []);
  assert.deepEqual(ed.log, ["start 1", "word 1", "start 2"]);
});
