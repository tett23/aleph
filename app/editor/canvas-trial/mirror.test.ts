import assert from "node:assert/strict";
import test from "node:test";
import {
  MIRROR_LIMIT, baselineShift, clipPathOf, compositionBox, compositionLook, composedX, inlineComposition, markedText, mirrorFor, mirrorRange, rowPlacement, screenMirror, selectionFromMirror,
} from "./mirror.ts";

const row = (from: number, to: number, x: number, y: number) => ({
  x, y, stops: [{ offset: from, x, y }, { offset: to, x: x + 100, y }],
});
const caretAt = (head: number) => ({ anchor: head, head });

test("ADR 0197 I1, I3: without the screen reader setting the textarea mirrors the wrapped row at the caret", () => {
  const lines = [row(0, 4, 64, 40), row(4, 8, 64, 74)];
  const mirror = mirrorFor({ screenReader: false, composing: false, text: "abcdefgh", selection: caretAt(5),
    lines, caret: { offset: 5, x: 80, y: 74 }, vertical: false, previous: null });
  assert.ok(mirror);
  assert.deepEqual({ from: mirror.from, to: mirror.to, value: mirror.value, start: mirror.start, end: mirror.end },
    { from: 4, to: 8, value: "efgh", start: 1, end: 1 });
  assert.equal(mirror.screen, false);
});

test("ADR 0197 I2, I3: an empty document mirrors nothing with the caret at 0", () => {
  const mirror = screenMirror("", caretAt(0), null);
  assert.deepEqual({ from: mirror.from, to: mirror.to, value: mirror.value, start: mirror.start, end: mirror.end },
    { from: 0, to: 0, value: "", start: 0, end: 0 });
});

test("ADR 0197 I2, I3: the caret's logical line and ten logical lines on each side", () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line${String(i).padStart(2, "0")}`);
  const text = lines.join("\n");
  const head = text.indexOf("line15") + 2;
  const mirror = screenMirror(text, caretAt(head), null);
  assert.equal(mirror.value, lines.slice(5, 26).join("\n"));
  assert.equal(text.slice(mirror.from, mirror.to), mirror.value);
  assert.equal(mirror.start, head - mirror.from);
  assert.equal(mirror.end, head - mirror.from);
});

test("ADR 0197 I2: exactly 4,000 units are all mirrored; one more drops the farthest logical line", () => {
  const exact = ["a".repeat(10), "b".repeat(1988), "c", "d".repeat(1998)].join("\n");
  assert.equal(exact.length, MIRROR_LIMIT);
  const head = exact.indexOf("c");
  assert.deepEqual(mirrorRange(exact, head), { from: 0, to: exact.length });
  const over = ["a".repeat(11), "b".repeat(1988), "c", "d".repeat(1998)].join("\n");
  assert.equal(over.length, MIRROR_LIMIT + 1);
  const range = mirrorRange(over, over.indexOf("c"));
  assert.deepEqual(range, { from: 12, to: over.length });
  assert.equal(range.to - range.from, 3989);
});

test("ADR 0197 I2, I3: a logical line of 5,000 units mirrors the 4,000 around the caret", () => {
  const long = "x".repeat(5000);
  const text = "before\n" + long + "\nafter";
  const start = 7;
  const centred = mirrorRange(text, start + 2500);
  assert.deepEqual(centred, { from: start + 500, to: start + 4500 });
  const nearStart = screenMirror(text, caretAt(start + 10), null);
  assert.deepEqual({ from: nearStart.from, to: nearStart.to, start: nearStart.start }, { from: start, to: start + 4000, start: 10 });
  const nearEnd = mirrorRange(text, start + 4990);
  assert.deepEqual(nearEnd, { from: start + 1000, to: start + 5000 });
});

test("ADR 0197 I2: the window over a long logical line does not cut a surrogate pair", () => {
  const text = "🌊".repeat(2500) + "x";
  const range = mirrorRange(text, 5000);
  assert.deepEqual(range, { from: 1002, to: 5001 });
  assert.ok(range.to - range.from <= MIRROR_LIMIT);
});

test("ADR 0197 I2, I3: pasting 5,000 units near the caret rebuilds the range within 4,000 units", () => {
  const before = Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n");
  const previous = screenMirror(before, caretAt(before.indexOf("l10")), null);
  const at = before.indexOf("l10");
  const pasted = before.slice(0, at) + "p".repeat(5000) + before.slice(at);
  const head = at + 5000;
  const next = screenMirror(pasted, caretAt(head), { text: before, from: previous.from, to: previous.to });
  assert.ok(next.to - next.from <= MIRROR_LIMIT);
  assert.ok(next.from <= head && head <= next.to);
  assert.equal(pasted.slice(next.from, next.to), next.value);
});

test("ADR 0197 I3: a selection across three logical lines goes into the textarea as it is", () => {
  const text = ["one", "two", "three", "four"].join("\n");
  const anchor = text.indexOf("ne");
  const head = text.indexOf("hree") + 2;
  const mirror = screenMirror(text, { anchor: head, head: anchor }, null);
  assert.deepEqual({ start: mirror.start, end: mirror.end, direction: mirror.direction },
    { start: anchor - mirror.from, end: head - mirror.from, direction: "backward" });
  assert.equal(mirror.value.slice(mirror.start, mirror.end), text.slice(anchor, head));
});

test("ADR 0197 I4: the textarea is left alone while the text is composed", () => {
  const text = "abc\ndef";
  const kept = mirrorFor({ screenReader: true, composing: true, text, selection: caretAt(1),
    lines: [], caret: null, vertical: false, previous: null });
  assert.equal(kept, undefined);
  const regular = mirrorFor({ screenReader: false, composing: true, text, selection: caretAt(1),
    lines: [], caret: null, vertical: false, previous: null });
  assert.equal(regular, undefined);
});

test("ADR 0197 I5: moving the caret inside the range keeps the value and changes only the selection", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `row${i}`);
  const text = lines.join("\n");
  const head = text.indexOf("row20") + 1;
  const first = screenMirror(text, caretAt(head), null);
  const moved = screenMirror(text, caretAt(head + 1), { text, from: first.from, to: first.to });
  assert.equal(moved.value, first.value);
  assert.equal(moved.from, first.from);
  assert.equal(moved.start, first.start + 1);
  // two logical lines from the range's start rebuilds the range
  const near = text.indexOf(`row${20 - 8}`);
  const rebuilt = screenMirror(text, caretAt(near), { text, from: first.from, to: first.to });
  assert.notEqual(rebuilt.from, first.from);
  // three logical lines away does not
  const kept = screenMirror(text, caretAt(text.indexOf(`row${20 - 7}`)), { text, from: first.from, to: first.to });
  assert.equal(kept.from, first.from);
  // an edge on the document's start is not judged
  const top = screenMirror(text, caretAt(2), null);
  const stay = screenMirror(text, caretAt(text.indexOf("row1")), { text, from: top.from, to: top.to });
  assert.equal(stay.from, 0);
  assert.equal(stay.to, top.to);
  // outside the range
  const out = screenMirror(text, caretAt(text.length), { text, from: first.from, to: first.to });
  assert.equal(out.to, text.length);
});

test("ADR 0197 I6: the textarea's own selection moves the editor's by the range's start", () => {
  assert.deepEqual(selectionFromMirror({ from: 100 }, 3, 7, "forward"), { anchor: 103, head: 107 });
  assert.deepEqual(selectionFromMirror({ from: 100 }, 3, 7, "backward"), { anchor: 107, head: 103 });
  assert.deepEqual(selectionFromMirror({ from: 0 }, 5, 5, "none"), { anchor: 5, head: 5 });
});

test("ADR 0197 I7: composing on the wrapped second row of the fifth logical line shows only that row", () => {
  const value = ["a", "b", "c", "d", "EEEEFFFF", "g"].join("\n");
  const rowStart = value.indexOf("FFFF");
  const placement = rowPlacement(value, rowStart);
  assert.deepEqual(placement, { linesBefore: 4, lineCount: 6, before: "EEEE" });
  const lineStep = 28;
  const shift = 64;
  const extent = 400;
  const rowPoint = { x: 100, y: 300 };
  const box = compositionBox({ vertical: false, row: rowPoint, lineStep, linesBefore: 4, lineCount: 6, shift, extent });
  const shown = { left: box.left + box.visible.x, top: box.top + box.visible.y, width: box.visible.width, height: box.visible.height };
  assert.deepEqual(shown, { left: 100, top: 300 - lineStep / 2, width: extent, height: lineStep });
  // the caret's logical line sits on the row: its line starts `shift` before the row
  assert.equal(box.top + 4 * lineStep, 300 - lineStep / 2);
  assert.equal(box.left + shift, 100);
  assert.match(clipPathOf(box.visible), /^inset\(/);

  const tate = compositionBox({ vertical: true, row: rowPoint, lineStep, linesBefore: 4, lineCount: 6, shift, extent });
  const tateShown = { left: tate.left + tate.visible.x, top: tate.top + tate.visible.y, width: tate.visible.width, height: tate.visible.height };
  assert.deepEqual(tateShown, { left: 100 - lineStep / 2, top: 300, width: lineStep, height: extent });
  // vertical-rl puts the first line at the right edge: the caret's line is the fifth from the right
  assert.equal(tate.left + tate.width - 5 * lineStep, 100 - lineStep / 2);
  assert.equal(tate.top + shift, 300);
});

test("ADR 0216 I1: the textarea goes down by the Canvas baseline less the textarea's baseline", () => {
  // WebKit's 16px Hiragino Mincho ProN: ascent 14 and descent 3 from the alphabetic baseline, which lies 5 below the
  // middle line. The Canvas baseline is 14 + 5 = 19 below the row's top, the textarea's (28 - 17) / 2 + 14 = 19.5.
  assert.equal(baselineShift({ lineStep: 28, ascent: 14, descent: 3, alphabeticBaseline: -5 }), -0.5);
  // the line step cancels out
  assert.equal(baselineShift({ lineStep: 40, ascent: 14, descent: 3, alphabeticBaseline: -5 }), -0.5);
  // a font whose box the middle line splits where the textarea centres it needs no shift
  assert.equal(baselineShift({ lineStep: 28, ascent: 12, descent: 4, alphabeticBaseline: -4 }), 0);
});

// docs/adr/0218: the look of the unconfirmed text, and where the row and the textarea go while composing.
const glyphsOf = (text: string, first = 0) => [...text].map((ch, i) => ({ offset: first + i, text: ch }));
const bodyLook = { font: "16px serif", color: "black" };
const commandLook = { font: "13px Menlo", color: "blue" };
const sample = "本文[ruby あめ: 雨]の段落。";
const commandEnd = sample.indexOf("]") + 1;
const lookOf = (offset: number) => offset >= 2 && offset < commandEnd ? commandLook : bodyLook;
const fallback = { font: "16px default", color: "text" };

test("ADR 0218 I1: composing in the middle of plain text takes the body's look", () => {
  assert.deepEqual(compositionLook(glyphsOf(sample), 1, lookOf, fallback), bodyLook);
});

test("ADR 0218 I1: composing inside a command's name takes the command's look", () => {
  assert.deepEqual(compositionLook(glyphsOf(sample), sample.indexOf("by"), lookOf, fallback), commandLook);
});

test("ADR 0218 I1: composing right after a command takes the editor's default", () => {
  assert.deepEqual(compositionLook(glyphsOf(sample), commandEnd, lookOf, fallback), fallback);
});

test("ADR 0218 I1: composing right before a command takes the editor's default", () => {
  assert.deepEqual(compositionLook(glyphsOf(sample), 2, lookOf, fallback), fallback);
});

test("ADR 0218 I1: composing at the start of a display row takes the editor's default", () => {
  // the row starts at 4: the character before the caret is on the row above
  assert.deepEqual(compositionLook(glyphsOf(sample.slice(4), 4), 4, () => commandLook, fallback), fallback);
});

test("ADR 0218 I1: composing on an empty row takes the editor's default", () => {
  assert.deepEqual(compositionLook([], 0, lookOf, fallback), fallback);
});

test("ADR 0218 I1: a character of two UTF-16 units before the caret counts as the one before it", () => {
  const glyphs = [{ offset: 0, text: "𠮷" }, { offset: 2, text: "a" }];
  assert.deepEqual(compositionLook(glyphs, 2, () => commandLook, fallback), commandLook);
});

test("ADR 0218 I2: the unconfirmed text is what the value grew by at the caret", () => {
  assert.equal(markedText("本文[ruby あめk: 雨]", 10, 14), "k");
  assert.equal(markedText("本文[ruby あめかな: 雨]", 10, 14), "かな");
  assert.equal(markedText("本文[ruby あめ: 雨]", 10, 14), "");
  assert.equal(markedText("ab", 1, 2), "");
});

test("ADR 0218 I4: one unconfirmed character moves the text after the caret by its width and shows that width", () => {
  const layout = inlineComposition({ caretX: 100, before: 40, marked: 10, edge: 500, lineStep: 28 });
  assert.equal(layout.left, 60);
  assert.deepEqual(layout.visible, { x: 40, y: 0, width: 12, height: 28 });
  assert.equal(composedX(99.5, 100, 10), 99.5);
  assert.equal(composedX(100, 100, 10), 110);
  assert.equal(composedX(130, 100, 10), 140);
  assert.deepEqual(layout.shift, { from: 100, to: 490, by: 10 });
});

test("ADR 0218 I4: an empty unconfirmed text leaves the text after the caret in place and shows the caret's two pixels", () => {
  const layout = inlineComposition({ caretX: 100, before: 40, marked: 0, edge: 500, lineStep: 28 });
  assert.deepEqual(layout.visible, { x: 40, y: 0, width: 2, height: 28 });
  assert.equal(composedX(130, 100, 0), 130);
  assert.deepEqual(layout.shift, { from: 100, to: 500, by: 0 });
});

test("ADR 0218 I4: unconfirmed text past the edge of the editing area is not shown", () => {
  const layout = inlineComposition({ caretX: 450, before: 300, marked: 120, edge: 500, lineStep: 28 });
  assert.deepEqual(layout.visible, { x: 300, y: 0, width: 50, height: 28 });
  assert.deepEqual(layout.shift, { from: 450, to: 450, by: 120 });
});

test("ADR 0218 I3, I4: at the end of the row there is nothing after the caret to move", () => {
  const layout = inlineComposition({ caretX: 500, before: 400, marked: 16, edge: 500, lineStep: 28 });
  assert.deepEqual(layout.visible, { x: 400, y: 0, width: 0, height: 28 });
  assert.deepEqual(layout.shift, { from: 500, to: 500, by: 16 });
});
