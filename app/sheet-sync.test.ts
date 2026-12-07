// Keeping a sheet's text the same in the main window and a sheet window (docs/adr/0196 変更と版, 変更を合わせる):
// making changes, shifting them past each other, acceptance and refusal, sending again, waiting for a missing
// version, and a property test over random interleavings of both windows' changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyChange, mainBeginRead, mainFinishRead, mainLocal, mainReceive, mainSync, makeChange, mapPosition, sheetInput,
  sheetReceive, sheetRegister, sheetRegistered, sheetSync, transform, type Batch, type Change, type MainSync, type SheetSync, type ToSheet,
} from "./sheet-sync.ts";

const ins = (at: number, s: string): Change => [{ from: at, to: at, insert: s }];
const del = (from: number, to: number): Change => [{ from, to, insert: "" }];

test("ADR 0196 I3: a change made from two texts gives the second when applied to the first", () => {
  const pairs: [string, string][] = [
    ["", ""], ["", "a"], ["a", ""], ["abc", "abXc"], ["a\nb\nc", "a\nB\nc"], ["a\nb", "a\nc\nb"], ["a", "a\nb"],
    ["a\nb\n", "a\n"], ["x\ny\nz\n", "z\ny\nx\n"], ["一行目\n二行目", "一行目\n挿入\n二行目"], ["abc", "abc\n"], ["abc\n", "abc"],
  ];
  for (const [before, after] of pairs) assert.equal(applyChange(before, makeChange(before, after)), after, JSON.stringify([before, after]));
});

test("ADR 0196 I3: a change from the line comparison trims what both sides share at the head and the tail", () => {
  assert.deepEqual(makeChange("abc\ndef\n", "abc\ndXef\n"), [{ from: 5, to: 5, insert: "X" }]);
  assert.deepEqual(makeChange("a\nb\nc\n", "a\nc\n"), [{ from: 2, to: 4, insert: "" }]);
});

test("ADR 0196 I3, I4: positions after the first change move by what it added or removed", () => {
  const [a2, b2] = transform(ins(1, "XX"), ins(3, "y"), 5);
  assert.deepEqual(b2, ins(5, "y"));
  assert.deepEqual(a2, ins(1, "XX"));
  assert.equal(applyChange(applyChange("01234", ins(1, "XX")), b2), applyChange(applyChange("01234", ins(3, "y")), a2));
});

test("ADR 0196 I3, I4, I5: two inserts at the same position keep both, the first accepted in front", () => {
  const text = "ab";
  const first = ins(1, "M");
  const later = ins(1, "S");
  const [a2, b2] = transform(first, later, text.length);
  assert.equal(applyChange(applyChange(text, first), b2), "aMSb");
  assert.equal(applyChange(applyChange(text, later), a2), "aMSb");
});

test("ADR 0196 I5: what the first change already removed is not removed again", () => {
  const text = "0123456789";
  const first = del(2, 6);
  const later = del(4, 8);
  const [a2, b2] = transform(first, later, text.length);
  assert.equal(applyChange(applyChange(text, first), b2), "0189");
  assert.equal(applyChange(applyChange(text, later), a2), "0189");
});

test("ADR 0196 I5: text inserted by one change inside a range the other removes stays", () => {
  const text = "0123456789";
  // the main window's replace removes 2..8 while the sheet window types at 5
  const replace = del(2, 8);
  const typed = ins(5, "S");
  const [r2, t2] = transform(replace, typed, text.length);
  assert.equal(applyChange(applyChange(text, replace), t2), "01S89");
  assert.equal(applyChange(applyChange(text, typed), r2), "01S89");
  // and the other way: the sheet window's insert accepted first inside the main window's removal
  const [t3, r3] = transform(typed, replace, text.length);
  assert.equal(applyChange(applyChange(text, typed), r3), "01S89");
  assert.equal(applyChange(applyChange(text, replace), t3), "01S89");
});

test("ADR 0196 I4: a caret moves with a change; text inserted at it goes before it", () => {
  assert.equal(mapPosition(ins(2, "abc"), 2), 5);
  assert.equal(mapPosition(ins(2, "abc"), 1), 1);
  assert.equal(mapPosition(del(1, 4), 6), 3);
  assert.equal(mapPosition(del(1, 4), 2), 1);
});

test("ADR 0196 I3, I4: three changes typed without waiting are applied in order", () => {
  let m = mainSync("abc");
  let s = sheetSync("abc");
  const sent: Batch[] = [];
  for (const c of [ins(3, "d"), ins(4, "e"), ins(5, "f")]) {
    const r = sheetInput(s, c);
    s = r.sync;
    if (r.send) sent.push(r.send);
  }
  // only the first goes at once; the other two wait for its answer
  assert.equal(sent.length, 1);
  const first = mainReceive(m, sent[0]);
  m = first.sync;
  let next: Batch | null = null;
  for (const msg of first.out) {
    const r = sheetReceive(s, msg);
    s = r.sync;
    next = r.send ?? next;
  }
  assert.ok(next);
  assert.equal(next.changes.length, 2);
  const second = mainReceive(m, next);
  m = second.sync;
  for (const msg of second.out) s = sheetReceive(s, msg).sync;
  assert.equal(m.text, "abcdef");
  assert.equal(s.text, m.text);
  assert.equal(s.version, m.version);
  assert.equal(m.version, 3);
});

test("ADR 0196 I3, I4, I5: a batch sent while the main window applied a change from elsewhere is refused, shifted and sent again", () => {
  let m = mainSync("hello world");
  let s = sheetSync("hello world");
  const typed = sheetInput(s, ins(5, ","));
  s = typed.sync;
  // the main window changes the text before the batch arrives
  const local = mainLocal(m, "hello wide world");
  m = local.sync;
  const refused = mainReceive(m, typed.send!);
  m = refused.sync;
  assert.deepEqual(refused.out, [{ kind: "reject", version: 1 }]);
  // the refusal arrives before the change from elsewhere: the window waits for the version
  let r = sheetReceive(s, refused.out[0]);
  s = r.sync;
  assert.equal(r.send, null);
  r = sheetReceive(s, local.out[0]);
  s = r.sync;
  assert.ok(r.send);
  assert.equal(r.send.base, 1);
  const accepted = mainReceive(m, r.send);
  m = accepted.sync;
  for (const msg of accepted.out) s = sheetReceive(s, msg).sync;
  assert.equal(m.text, "hello, wide world");
  assert.equal(s.text, m.text);
  assert.equal(s.version, m.version);
});

test("ADR 0196 I4: a change that skips a version is not applied until the version between arrives", () => {
  let m = mainSync("ab");
  let s = sheetSync("ab");
  const one = mainLocal(m, "abc");
  m = one.sync;
  const two = mainLocal(m, "abcd");
  m = two.sync;
  let r = sheetReceive(s, two.out[0]);
  s = r.sync;
  assert.equal(s.text, "ab");
  assert.equal(r.applied.length, 0);
  r = sheetReceive(s, one.out[0]);
  s = r.sync;
  assert.equal(r.applied.length, 2);
  assert.equal(s.text, "abcd");
  assert.equal(s.version, 2);
});

test("ADR 0196 I4, I5: a change from outside to a later line while the window types: both stay, both windows equal", () => {
  let m = mainSync("first\nsecond\nthird\n");
  let s = sheetSync(m.text);
  const typed = sheetInput(s, ins(5, "!"));
  s = typed.sync;
  const outside = mainLocal(m, "first\nsecond\nTHIRD\n");
  m = outside.sync;
  const reject = mainReceive(m, typed.send!);
  m = reject.sync;
  let send: Batch | null = null;
  for (const msg of [...outside.out, ...reject.out]) {
    const r = sheetReceive(s, msg);
    s = r.sync;
    send = r.send ?? send;
  }
  const ok = mainReceive(m, send!);
  m = ok.sync;
  for (const msg of ok.out) s = sheetReceive(s, msg).sync;
  assert.equal(m.text, "first!\nsecond\nTHIRD\n");
  assert.equal(s.text, m.text);
});

test("ADR 0196 I5: a step that read the text and waited for an answer is shifted past the changes accepted meanwhile", () => {
  let m = mainSync("one\ntwo\nthree\n");
  const read = mainBeginRead(m);
  m = read.sync;
  // the sheet window types while the dialog waits
  const typed = mainReceive(m, { base: 0, changes: [ins(3, " 1")] });
  m = typed.sync;
  // the answer changes the last line from what the dialog read
  const done = mainFinishRead(m, read.id, "one\ntwo\nTHREE\n");
  assert.equal(done.text, "one 1\ntwo\nTHREE\n");
  assert.equal(done.sync.reads.size, 0);
  assert.equal(done.sync.log.length, 0);
});

test("ADR 0196 I4, I9: input typed while registering again is sent against version 0 once the main window answers", () => {
  let s = sheetSync("abc", 7);
  s = sheetInput(s, ins(3, "d")).sync;
  s = sheetRegister(s);
  assert.equal(s.pending.length, 0);
  // the text sent with the registration
  const registered = s.text;
  const typed = sheetInput(s, ins(4, "e"));
  s = typed.sync;
  assert.equal(typed.send, null);
  let m = mainSync(registered);
  const r = sheetRegistered(s);
  s = r.sync;
  assert.deepEqual(r.send, { base: 0, changes: [ins(4, "e")] });
  const ok = mainReceive(m, r.send!);
  m = ok.sync;
  for (const msg of ok.out) s = sheetReceive(s, msg).sync;
  assert.equal(m.text, "abcde");
  assert.equal(s.text, m.text);
  assert.equal(s.version, m.version);
});

// ---- the property test ----

/** A small deterministic random source (mulberry32). */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Each window inserts characters of its own, each used once, so that what survives can be told. */
const SHEET_BASE = 0xac00;
const MAIN_BASE = 0x4e00;
const isSheetChar = (c: string) => c.charCodeAt(0) >= SHEET_BASE && c.charCodeAt(0) < SHEET_BASE + 0x2000;

const run = (seed: number, reorder: boolean) => {
  const random = rng(seed);
  const pick = (n: number) => Math.floor(random() * n);
  let nextSheet = SHEET_BASE;
  let nextMain = MAIN_BASE;
  const fresh = (base: "sheet" | "main", n: number) =>
    Array.from({ length: n }, () => (random() < 0.15 ? "\n" : String.fromCharCode(base === "sheet" ? nextSheet++ : nextMain++))).join("");
  const initial = "ab\ncd\nef\n";
  let m: MainSync = mainSync(initial);
  let s: SheetSync = sheetSync(initial);
  const toMain: Batch[] = [];
  const toSheet: ToSheet[] = [];
  const typed = new Set<string>();
  const removedBySheet = new Set<string>();
  const deliverToSheet = () => {
    const i = reorder ? pick(toSheet.length) : 0;
    const [msg] = toSheet.splice(i, 1);
    const r = sheetReceive(s, msg);
    s = r.sync;
    if (r.send) toMain.push(r.send);
  };
  const deliverToMain = () => {
    const r = mainReceive(m, toMain.shift()!);
    m = r.sync;
    toSheet.push(...r.out);
  };
  for (let step = 0; step < 120; step++) {
    const roll = random();
    if (roll < 0.3) {
      // the sheet window types: an insert, a removal, or a replacement of its text, sent through the editor's text
      const from = pick(s.text.length + 1);
      const to = Math.min(s.text.length, from + (random() < 0.5 ? 0 : pick(4)));
      const insert = random() < 0.8 ? fresh("sheet", 1 + pick(3)) : "";
      for (const c of s.text.slice(from, to)) if (isSheetChar(c)) removedBySheet.add(c);
      for (const c of insert) if (isSheetChar(c)) typed.add(c);
      const after = s.text.slice(0, from) + insert + s.text.slice(to);
      const r = sheetInput(s, makeChange(s.text, after));
      s = r.sync;
      assert.equal(s.text, after);
      if (r.send) toMain.push(r.send);
    } else if (roll < 0.5) {
      // the main window changes the text: it may remove only what holds no character typed in the sheet window
      const from = pick(m.text.length + 1);
      let to = Math.min(m.text.length, from + pick(4));
      if ([...m.text.slice(from, to)].some(isSheetChar)) to = from;
      const r = mainLocal(m, m.text.slice(0, from) + fresh("main", pick(3)) + m.text.slice(to));
      m = r.sync;
      toSheet.push(...r.out);
    } else if (roll < 0.75 && toSheet.length) deliverToSheet();
    else if (toMain.length) deliverToMain();
  }
  // every message delivered, no new input
  while (toMain.length || toSheet.length) {
    if (toMain.length) deliverToMain();
    else deliverToSheet();
  }
  return { m, s, typed, removedBySheet };
};

test("ADR 0196 I3, I4, I5: random interleavings of both windows' changes end equal in text and version, with the sheet window's input kept", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const { m, s, typed, removedBySheet } = run(seed, false);
    assert.equal(s.text, m.text, `seed ${seed}: the texts differ`);
    assert.equal(s.version, m.version, `seed ${seed}: the versions differ`);
    assert.equal(s.pending.length, 0, `seed ${seed}: changes still pending`);
    for (const c of typed) if (!removedBySheet.has(c)) assert.ok(m.text.includes(c), `seed ${seed}: ${c} typed in the sheet window was lost`);
  }
});

test("ADR 0196 I4, I5: the same holds when the main window's messages arrive out of order", () => {
  for (let seed = 1001; seed <= 1300; seed++) {
    const { m, s, typed, removedBySheet } = run(seed, true);
    assert.equal(s.text, m.text, `seed ${seed}: the texts differ`);
    assert.equal(s.version, m.version, `seed ${seed}: the versions differ`);
    for (const c of typed) if (!removedBySheet.has(c)) assert.ok(m.text.includes(c), `seed ${seed}: ${c} typed in the sheet window was lost`);
  }
});
