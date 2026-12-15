import assert from "node:assert/strict";
import test from "node:test";
import { parseDiagnostics } from "./diag/parse.ts";
import { frameMarks, overflowOf, overflowSummary, problemActions, restLocation, withFirstAt, type Overflow } from "./frame-overflow.ts";
import { problemLocation } from "./problem-navigation.ts";
import { fromGolem } from "./problems.ts";

// G07139 as `golem build --format json` on Golem main writes it (Golem root ADR 0674,
// modules/golem-typeset/src/Golem/Typeset/Flow/Frames.hs): parallel arrays of the frames,
// their pages and their rectangles in sp ([left, bottom, right, top] from the trimmed
// paper's lower left), the remaining graphemes and UTF-8 byte ranges of the unplaced text.
const SP = 65536 * 72; // one inch
const g07139 = (facts: Record<string, unknown> | undefined, severity = "warning") => ({
  code: "G07139", severity, message: "フレームの中身がフレームの形に収まりません: lead",
  span: { file: "a.gm", start: 8, end: 86, line: 3, column: 1 }, related: [], fixes: [],
  ...(facts ? { facts } : {}),
});
const three = {
  origin: "lead", frames: ["lead", "middle", "end"], pages: [1, 1, 2],
  rects: [0, 0, SP, SP, SP, SP, 2 * SP, 2 * SP, 0, 0, SP, 2 * SP], remaining: 3, first: [9, 12], last: [15, 18],
};
const parsed = (items: unknown[]) => parseDiagnostics(JSON.stringify(items)).items;
const overflowIn = (facts: Record<string, unknown>) => parsed([g07139(facts)])[0].overflow;
const paper = { media: { inches: 4, height: 6 }, trim: { inches: 4, height: 6 }, trimmed: false };

test("ADR 0239 I5: Golem main's G07139 facts become the frames in order with their pages and rectangles", () => {
  const o = overflowIn(three);
  assert.deepEqual(o, {
    origin: "lead",
    visits: [
      { frame: "lead", page: 1, rect: [0, 0, SP, SP] },
      { frame: "middle", page: 1, rect: [SP, SP, 2 * SP, 2 * SP] },
      { frame: "end", page: 2, rect: [0, 0, SP, 2 * SP] },
    ],
    remaining: 3, first: [9, 12], last: [15, 18],
  });
  assert.equal(overflowSummary(o!), "lead（1 ページ）→middle（1 ページ）→end（2 ページ）、残り 3 書記素");
  // the string facts stay as they were for the row's text (ADR 0208)
  assert.deepEqual(parsed([g07139(three)])[0].facts, { origin: "lead" });
});

test("ADR 0239 I5: G07139 is read the same as a warning and as an error", () => {
  assert.deepEqual(parsed([g07139(three, "error")])[0].overflow, overflowIn(three));
});

test("ADR 0262 I2: a G07139 without facts, or with facts that do not agree, offers no frame action", () => {
  const broken: Record<string, unknown>[] = [
    { ...three, origin: undefined },
    { ...three, frames: [] },
    { ...three, pages: [1, 1] },
    { ...three, pages: [1, 0, 2] },
    { ...three, rects: three.rects.slice(0, 8) },
    { ...three, rects: three.rects.map(String) },
    { ...three, remaining: -1 },
    { ...three, remaining: undefined },
  ];
  for (const facts of broken) assert.equal(overflowIn(facts), undefined, JSON.stringify(facts));
  // Golem v0.1.0-rc4 writes G07139 with no facts at all
  const [old] = parsed([g07139(undefined, "error")]);
  assert.equal(old.overflow, undefined);
  assert.deepEqual(problemActions(fromGolem("/b", "build", [old])[0]), { frames: false, rest: false });
  // another code with the same facts is not an overflow
  assert.equal(overflowOf("G07150", three), null);
});

test("ADR 0262 I2: unplaced ranges that are not two ordered byte offsets are dropped, and only they", () => {
  const o = overflowIn({ ...three, first: [12, 9], last: ["15", 18] })!;
  assert.equal(o.first, undefined);
  assert.equal(o.last, undefined);
  assert.equal(o.visits.length, 3);
  const [problem] = fromGolem("/b", "build", parsed([g07139({ ...three, first: undefined })]));
  assert.deepEqual(problemActions(problem), { frames: true, rest: false });
});

test("ADR 0262 I2: a missing font as Golem main reports it has no font action", () => {
  // Golem main still writes G03010 and G08002 without the face, the pinned version and the hash
  const items = parsed([
    { code: "G08002", severity: "error", span: { file: "style.toml", start: 0, end: 0, line: 1, column: 1 }, message: "フォントのファイルがありません: fonts/ja.otf", related: [], fixes: [] },
    { code: "G03010", severity: "warning", span: { file: "style.toml", start: 0, end: 0, line: 1, column: 1 }, message: "フォントのファイルがないので、HTML と EPUB に同梱しません: fonts/ja.otf", related: [], fixes: [] },
  ]);
  for (const problem of fromGolem("/b", "build", items)) {
    assert.deepEqual(problemActions(problem), { frames: false, rest: false });
    assert.deepEqual(problemLocation(problem), { file: "/b/style.toml", at: { line: 1, col: 0, columnUnits: "codePoint" } });
  }
});

test("ADR 0262 I1: the frame facts do not change where the row goes", () => {
  const [plain, rich] = fromGolem("/b", "build", parsed([g07139(undefined), g07139(three)]));
  assert.deepEqual(problemLocation(rich), problemLocation(plain));
  assert.deepEqual(problemActions(rich), { frames: true, rest: true });
});

const generation = (facts: Record<string, unknown>[]) =>
  parsed(facts.map((f) => g07139(f))).map((d) => ({ file: d.span!.file, overflow: d.overflow! }));

test("ADR 0239 I5: every frame of the chain is numbered and only the last carries the overflow mark", () => {
  const marks = frameMarks(generation([three]), { file: "a.gm", origin: "lead" }, paper);
  assert.deepEqual(marks.map((m) => [m.order, m.frame, m.page, m.overflow]), [
    [1, "lead", 1, false], [2, "middle", 1, false], [3, "end", 2, true],
  ]);
  // percentages of the page image, measured from its top left
  const round = (m: (typeof marks)[number]) => ({ ...m, left: +m.left.toFixed(6), top: +m.top.toFixed(6), width: +m.width.toFixed(6), height: +m.height.toFixed(6) });
  assert.deepEqual(round(marks[1]), { order: 2, frame: "middle", page: 1, left: 25, top: 66.666667, width: 25, height: 16.666667, overflow: false });
});

test("ADR 0239 I5: the bleed moves the marks on the media box and not on the trimmed pages", () => {
  const bled = { media: { inches: 4.25, height: 6.25 }, trim: { inches: 4, height: 6 }, trimmed: false };
  const [m] = frameMarks(generation([three]), { file: "a.gm", origin: "lead" }, bled);
  assert.equal(m.left, 0.125 / 4.25 * 100);
  assert.equal(m.top, (0.125 + 5) / 6.25 * 100);
  const [t] = frameMarks(generation([three]), { file: "a.gm", origin: "lead" }, { ...bled, trimmed: true });
  assert.equal(t.left, 0);
  assert.equal(t.top, 5 / 6 * 100);
});

test("ADR 0239 I5: a chain that fits in the newer typesetting has no marks, and an older result is never drawn", () => {
  const focus = { file: "a.gm", origin: "lead" };
  // before the font was fetched: the text ran past the end frame
  assert.equal(frameMarks(generation([three]), focus, paper).filter((m) => m.overflow).length, 1);
  // after: the lines broke differently and the text fit in the next frame, so the generation has no G07139
  assert.deepEqual(frameMarks([], focus, paper), []);
  // after, with another chain still overflowing: nothing for this one
  assert.deepEqual(frameMarks(generation([{ ...three, origin: "side", frames: ["side"], pages: [3], rects: [0, 0, SP, SP] }]), focus, paper), []);
  // after, the chain still overflows but now ends in its second frame: the marks follow the newer facts
  const shorter = { ...three, frames: ["lead", "middle"], pages: [1, 1], rects: three.rects.slice(0, 8), remaining: 1 };
  assert.deepEqual(frameMarks(generation([shorter]), focus, paper).map((m) => [m.frame, m.overflow]), [["lead", false], ["middle", true]]);
  // another file's chain of the same name is another chain
  assert.deepEqual(frameMarks(generation([three]), { file: "b.gm", origin: "lead" }, paper), []);
  assert.deepEqual(frameMarks(generation([three]), null, paper), []);
});

test("ADR 0239 I5: a master page's chain is marked on every page where it overflowed", () => {
  const master = { origin: "note", frames: ["note"], pages: [2], rects: [0, 0, SP, SP], remaining: 1, occurrences: [2, 4] };
  const marks = frameMarks(generation([master]), { file: "a.gm", origin: "note" }, paper);
  assert.deepEqual(marks.map((m) => [m.page, m.overflow]), [[2, true], [4, true]]);
});

test("ADR 0239 I5: the rest opens on the first unplaced character, whatever the bytes before it", () => {
  // 「あ」 is three bytes in UTF-8 and one unit in UTF-16; 「𠀋」 is four and two
  const text = "# 題\n\nあ𠀋い\nう";
  const o = { first: [14, 17] } as Overflow;
  assert.deepEqual(restLocation(text, o), { line: 3, col: 3, select: { from: 8, to: 9 } });
  // a range over several characters selects only the first of them
  assert.deepEqual(restLocation(text, { first: [7, 17] } as Overflow), { line: 3, col: 0, select: { from: 5, to: 6 } });
  // the first character is a whole grapheme: a base and its combining mark
  assert.deepEqual(restLocation("がき", { first: [0, 9] } as Overflow), { line: 1, col: 0, select: { from: 0, to: 2 } });
  // a range that the text no longer has, or that splits a character, opens nothing
  assert.equal(restLocation(text, { first: [40, 43] } as Overflow), null);
  assert.equal(restLocation(text, { first: [8, 10] } as Overflow), null);
  assert.equal(restLocation(text, {} as Overflow), null);
});

test("ADR 0239 I5: the row names the line and the character of the first unplaced character", () => {
  const o = overflowIn(three)!;
  // bytes 10..13 are 「い」, the third character of the third line, after a character of two UTF-16 units
  assert.deepEqual(withFirstAt("#\n\nあ𠀋い", { ...o, first: [10, 13] }).firstAt, { line: 3, char: 3 });
  assert.equal(withFirstAt("", o).firstAt, undefined);
});
