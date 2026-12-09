import { test } from "node:test";
import assert from "node:assert/strict";
import { carryLineKeys, carryRanges } from "./carry.ts";
import type { LineMark } from "./diff.ts";

const carried = (marks: Record<number, LineMark>, before: string, after: string, first = 0) =>
  Object.fromEntries(carryLineKeys(new Map(Object.entries(marks).map(([k, v]) => [Number(k), v])), before, after, first));

test("ADR 0183 I5: typing on the line after a marked line keeps the mark", () => {
  assert.deepEqual(carried({ 1: "mod" }, "a\nB\nc\nd", "a\nB\ncx\nd"), { 1: "mod" });
});

test("ADR 0183 I5: adding a line above a marked line moves its mark down one line", () => {
  assert.deepEqual(carried({ 2: "add", 0: "mod" }, "A\nb\nC\nd", "A\nnew\nb\nC\nd"), { 0: "mod", 3: "add" });
});

test("ADR 0183 I5: deleting a marked line drops its mark and keeps the others", () => {
  assert.deepEqual(carried({ 0: "mod", 1: "add", 2: "mod" }, "A\nB\nC", "A\nC"), { 0: "mod", 1: "mod" });
});

test("ADR 0183 I5: the mark of the changed line itself is dropped", () => {
  assert.deepEqual(carried({ 1: "mod", 2: "del" }, "a\nB\nc", "a\nBx\nc"), { 2: "del" });
});

test("ADR 0183 I5: joining two lines drops both marks and shifts the rest up", () => {
  assert.deepEqual(carried({ 0: "add", 1: "mod", 3: "mod" }, "A\nB\nc\nD", "AB\nc\nD"), { 2: "mod" });
});

test("ADR 0183 I5: an unchanged text keeps every mark", () => {
  assert.deepEqual(carried({ 0: "add", 4: "del" }, "a\nb\nc\nd\ne", "a\nb\nc\nd\ne"), { 0: "add", 4: "del" });
});

test("ADR 0183 I5: 1-based keys (lint lines) shift the same way", () => {
  assert.deepEqual(carried({ 1: "mod", 3: "add" }, "a\nb\nc", "a\nx\nb\nc", 1), { 1: "mod", 4: "add" });
});

test("ADR 0183 I5: a newline typed at the end of the text keeps the marks", () => {
  assert.deepEqual(carried({ 0: "add", 1: "add" }, "a\nb", "a\nb\n"), { 0: "add", 1: "add" });
});

test("ADR 0218 I5, I6: ranges before an edit stay, ranges after it shift, a range holding it grows, ranges touching it go", () => {
  const tokens = [
    { from: 0, to: 2, cls: "a" }, { from: 3, to: 5, cls: "b" }, { from: 6, to: 8, cls: "c" },
  ];
  assert.deepEqual(carryRanges(tokens, "ab cd ef", "ab cXd ef"), [
    { from: 0, to: 2, cls: "a" }, { from: 3, to: 6, cls: "b" }, { from: 7, to: 9, cls: "c" },
  ]);
  assert.deepEqual(carryRanges(tokens, "ab cd ef", "ab cd ef"), tokens);
  assert.deepEqual(carryRanges(tokens, "ab cd ef", "ab cd e"), [
    { from: 0, to: 2, cls: "a" }, { from: 3, to: 5, cls: "b" }, { from: 6, to: 7, cls: "c" },
  ]);
  assert.deepEqual(carryRanges(tokens, "ab cd ef", "ab cd "), [
    { from: 0, to: 2, cls: "a" }, { from: 3, to: 5, cls: "b" },
  ]);
});

const word = [{ from: 3, to: 5 }];

test("ADR 0218 I5: a character typed inside a range keeps it and moves its end", () => {
  assert.deepEqual(carryRanges(word, "ab cd ef", "ab cXd ef"), [{ from: 3, to: 6 }]);
});

test("ADR 0218 I5: deleting the last character inside a range keeps it and moves its end back", () => {
  assert.deepEqual(carryRanges(word, "ab cd ef", "ab c ef"), [{ from: 3, to: 4 }]);
});

test("ADR 0218 I5: a character equal to the one before it is typed inside the range", () => {
  assert.deepEqual(carryRanges(word, "ab cd ef", "ab ccd ef"), [{ from: 3, to: 6 }]);
});

test("ADR 0218 I6: deleting the only character of a range drops it", () => {
  assert.deepEqual(carryRanges([{ from: 3, to: 4 }], "ab cd ef", "ab d ef"), []);
});

test("ADR 0218 I6: a character typed at the start of a range shifts it as a range after the edit", () => {
  assert.deepEqual(carryRanges(word, "ab cd ef", "ab Xcd ef"), [{ from: 4, to: 6 }]);
});

test("ADR 0218 I6: a character typed at the end of a range keeps it as a range before the edit", () => {
  assert.deepEqual(carryRanges(word, "ab cd ef", "ab cdX ef"), [{ from: 3, to: 5 }]);
});

test("ADR 0218 I6: an edit across the start of a range drops it", () => {
  assert.deepEqual(carryRanges(word, "ab cd ef", "abYd ef"), []);
});
