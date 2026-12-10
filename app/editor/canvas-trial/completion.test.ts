import assert from "node:assert/strict";
import test from "node:test";
import type { CompletionItem } from "../types.ts";
import { createCompletion, type CompletionPort } from "./completion.ts";

type Answer = { from: number; items: CompletionItem[] } | null;

/** A text with a caret, a manual clock, and plugin calls answered by hand. */
const world = (initial: string, caret = initial.length) => {
  let text = initial;
  let selection = { anchor: caret, head: caret };
  let revision = 0;
  let composing = false;
  const timers: { at: number; run: () => void }[] = [];
  const calls: { pos: number; explicit: boolean; answer: (a: Answer) => Promise<void> }[] = [];
  const shown: { at: number; labels: string[]; pick: (i: CompletionItem) => void } [] = [];
  let open: { labels: string[]; pick: (i: CompletionItem) => void; closed: boolean } | null = null;
  let changes = 0;
  const port: CompletionPort = {
    text: () => text,
    selection: () => ({ ...selection }),
    revision: () => revision,
    composing: () => composing,
    complete: (pos, explicit) => new Promise((resolve) => {
      calls.push({ pos, explicit, answer: async (a) => { resolve(a); await new Promise((r) => setTimeout(r, 0)); } });
    }),
    wait: (ms, run) => {
      const timer = { at: ms, run };
      timers.push(timer);
      return () => { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1); };
    },
    show: (at, items, pick) => {
      const entry = { at, labels: items.map((i) => i.label), pick, closed: false };
      shown.push(entry);
      open = entry;
      return { key: () => false, close: () => { entry.closed = true; } };
    },
    replace: (from, to, insert) => {
      text = text.slice(0, from) + insert + text.slice(to);
      selection = { anchor: from + insert.length, head: from + insert.length };
      revision++;
    },
    visibilityChanged: () => { changes++; },
  };
  const tick = async () => {
    const due = timers.splice(0);
    due.forEach((timer) => timer.run());
    await new Promise((r) => setTimeout(r, 0));
  };
  const type = (s: string) => {
    text = text.slice(0, selection.head) + s + text.slice(selection.head);
    selection = { anchor: selection.head + s.length, head: selection.head + s.length };
    revision++;
  };
  return {
    port, calls, shown, timers, tick, type,
    get text() { return text; }, get selection() { return selection; },
    get open() { return open; }, get changes() { return changes; },
    compose: (on: boolean) => { composing = on; },
    select: (anchor: number, head: number) => { selection = { anchor, head }; },
  };
};

const item = (label: string, apply = label): CompletionItem => ({ label, apply });

test("ADR 0236 I4: picking a candidate replaces from `from` to the caret with its apply and puts the caret after it", async () => {
  const w = world("[fonts.body]\nunicode-f");
  const completion = createCompletion(w.port);
  completion.afterEdit("type");
  assert.equal(w.timers[0].at, 120);
  await w.tick();
  await w.calls[0].answer({ from: 13, items: [item("unicode-font", "unicode-font = "), item("other")] });
  assert.deepEqual(w.shown[0].labels, ["unicode-font"]);
  w.shown[0].pick({ label: "unicode-font", apply: "unicode-font = " });
  assert.equal(w.text, "[fonts.body]\nunicode-font = ");
  assert.deepEqual(w.selection, { anchor: 13 + "unicode-font = ".length, head: 13 + "unicode-font = ".length });
  assert.equal(completion.visible(), false);
});

test("ADR 0236 I4: with `from` at the caret, the candidate is put in at the caret", async () => {
  const w = world("abc ", 4);
  const completion = createCompletion(w.port);
  completion.request(true);
  assert.equal(w.timers[0].at, 0);
  await w.tick();
  assert.equal(w.calls[0].explicit, true);
  await w.calls[0].answer({ from: 4, items: [item("x", "xyz")] });
  w.shown[0].pick(item("x", "xyz"));
  assert.equal(w.text, "abc xyz");
  assert.equal(w.selection.head, 7);
});

test("ADR 0236 I5: completionVisible is true only while the list is shown; none left after filtering shows nothing", async () => {
  const w = world("ab");
  const completion = createCompletion(w.port);
  assert.equal(completion.visible(), false);
  completion.request(true);
  await w.tick();
  await w.calls[0].answer({ from: 0, items: [item("zz")] });
  assert.equal(w.shown.length, 0);
  assert.equal(completion.visible(), false);
  completion.request(true);
  await w.tick();
  await w.calls[1].answer({ from: 0, items: [item("abc")] });
  assert.equal(completion.visible(), true);
  assert.equal(w.changes, 1);
  completion.close();
  assert.equal(completion.visible(), false);
  assert.equal(w.open?.closed, true);
  assert.equal(w.changes, 2);
});

test("ADR 0236 I6: an answer after a character was typed is dropped; the next call's answer is shown", async () => {
  const w = world("a");
  const completion = createCompletion(w.port);
  completion.request(true);
  await w.tick();
  w.type("b");
  completion.afterEdit("type");
  await w.calls[0].answer({ from: 0, items: [item("abc")] });
  assert.equal(w.shown.length, 0);
  await w.tick();
  await w.calls[1].answer({ from: 0, items: [item("abc")] });
  assert.deepEqual(w.shown.map((s) => s.labels), [["abc"]]);
});

test("ADR 0236 I6: an answer that comes while composing is dropped", async () => {
  const w = world("a");
  const completion = createCompletion(w.port);
  completion.request(true);
  await w.tick();
  w.compose(true);
  await w.calls[0].answer({ from: 0, items: [item("abc")] });
  assert.equal(w.shown.length, 0);
  assert.equal(completion.visible(), false);
});

test("ADR 0236 I6: an answer after the selection moved is dropped", async () => {
  const w = world("abc", 3);
  const completion = createCompletion(w.port);
  completion.request(true);
  await w.tick();
  w.select(1, 1);
  await w.calls[0].answer({ from: 0, items: [item("abc")] });
  assert.equal(w.shown.length, 0);
});

test("the list closes when the caret goes before `from`, on a range, on blur and on a change that is not typing", async () => {
  const open = async () => {
    const w = world("ab");
    const completion = createCompletion(w.port);
    completion.request(true);
    await w.tick();
    await w.calls[0].answer({ from: 1, items: [item("bc")] });
    assert.equal(completion.visible(), true);
    return { w, completion };
  };
  { const { w, completion } = await open(); w.select(0, 0); completion.afterSelection(); assert.equal(completion.visible(), false); }
  { const { w, completion } = await open(); w.select(1, 2); completion.afterSelection(); assert.equal(completion.visible(), false); }
  { const { completion } = await open(); completion.close(); assert.equal(completion.visible(), false); }
  { const { completion } = await open(); completion.afterEdit("other"); assert.equal(completion.visible(), false); }
  // a deletion while the list is shown asks again
  { const { w, completion } = await open(); completion.afterEdit("delete"); assert.equal(w.timers.length, 1); }
  // a deletion with no list asks nothing
  { const w = world("ab"); const completion = createCompletion(w.port); completion.afterEdit("delete"); assert.equal(w.timers.length, 0); }
});

test("ADR 0236 I6: a move of the selection and back drops the answer asked before it", async () => {
  let selection = { anchor: 3, head: 3 };
  let answer!: (value: { from: number; items: { label: string; apply: string }[] }) => void;
  let shown = 0;
  const completion = createCompletion({
    text: () => "abc", selection: () => selection, revision: () => 0, composing: () => false,
    complete: () => new Promise((resolve) => { answer = resolve; }),
    wait: (_ms, run) => { run(); return () => {}; },
    show: () => { shown++; return { key: () => false, close: () => {} }; },
    replace: () => {}, visibilityChanged: () => {},
  });
  completion.request(true);
  selection = { anchor: 2, head: 2 };
  completion.afterSelection();
  selection = { anchor: 3, head: 3 };
  completion.afterSelection();
  answer({ from: 0, items: [{ label: "abc", apply: "abc" }] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(shown, 0);
});
