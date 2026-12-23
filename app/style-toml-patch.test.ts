import assert from "node:assert/strict";
import test from "node:test";
import { applyEdits, fieldValue, readRaw, readString, readStrings, removeKey, removeTable, replay, setKey, tomlArray, tomlString, type Op } from "./style-toml-patch.ts";

// A style.toml as a writer keeps it: comments, a key Aleph does not know, other tables.
const STYLE = `# the trial project
[page]
size = "A5"  # the paper
unknown-key = { a = 1, b = [1, 2] }

[kinsoku-sets.book]
# what the editor asked for
start-add = ["★",
  "☆"]   # two lines
end-remove = []

[frames.lead]
x = "20pt"

[frame-links.lead]
next = "tail"   # flows on

[frame-links.tail]
next = "end"
page-offset = 1
`;

/** The bytes outside [from, to) of `before` are those of `after`, at the start and at the end. */
const keptOutside = (before: string, after: string, from: number, to: number) => {
  assert.equal(after.slice(0, from), before.slice(0, from));
  assert.equal(after.slice(after.length - (before.length - to)), before.slice(to));
};

test("ADR 0254 I1: replacing a value changes only the value, keeping its comment and the other tables", () => {
  const edits = setKey(STYLE, ["frame-links", "lead"], "next", tomlString("end"));
  assert.ok(edits);
  assert.equal(edits.length, 1);
  const after = applyEdits(STYLE, edits);
  assert.ok(after.includes(`next = "end"   # flows on`));
  keptOutside(STYLE, after, edits[0].from, edits[0].to);
});

test("ADR 0254 I1: a key added to a table goes after its last key, and nothing else moves", () => {
  const edits = setKey(STYLE, ["frame-links", "lead"], "page-offset", "1");
  assert.ok(edits);
  const after = applyEdits(STYLE, edits);
  assert.ok(after.includes(`next = "tail"   # flows on\npage-offset = 1\n`));
  assert.equal(edits[0].from, edits[0].to);
  keptOutside(STYLE, after, edits[0].from, edits[0].to);
});

test("ADR 0254 I1: a table not there yet is added at the end", () => {
  const edits = setKey(STYLE, ["composition"], "kinsoku-set", tomlString("book"));
  assert.ok(edits);
  const after = applyEdits(STYLE, edits);
  assert.ok(after.startsWith(STYLE));
  assert.ok(after.endsWith(`\n[composition]\nkinsoku-set = "book"\n`));
  // a text without a final newline gets one before the table
  const bare = applyEdits("[page]\nsize = \"A5\"", setKey("[page]\nsize = \"A5\"", ["composition"], "kinsoku", tomlString("loose"))!);
  assert.equal(bare, "[page]\nsize = \"A5\"\n\n[composition]\nkinsoku = \"loose\"\n");
});

test("ADR 0254 I1: removing the link of a frame deletes only that table", () => {
  const edits = removeTable(STYLE, ["frame-links", "lead"]);
  const after = applyEdits(STYLE, edits);
  assert.ok(!after.includes("[frame-links.lead]"));
  assert.ok(!after.includes(`next = "tail"`));
  assert.ok(after.includes(`[frame-links.tail]\nnext = "end"\npage-offset = 1\n`));
  assert.ok(after.includes(`[frames.lead]\nx = "20pt"\n`));
  assert.equal(edits.length, 1);
  keptOutside(STYLE, after, edits[0].from, edits[0].to);
});

test("ADR 0254 I1: removing a key keeps the comments and the keys around it; a key not there is no edit", () => {
  const after = applyEdits(STYLE, removeKey(STYLE, ["frame-links", "tail"], "page-offset"));
  assert.equal(after, STYLE.replace("page-offset = 1\n", ""));
  assert.deepEqual(removeKey(STYLE, ["frame-links", "tail"], "nothing"), []);
});

test("ADR 0254 I1: a multi-line array is replaced whole, with the comment after it kept", () => {
  const edits = setKey(STYLE, ["kinsoku-sets", "book"], "start-add", tomlArray(["★"]));
  assert.ok(edits);
  const after = applyEdits(STYLE, edits);
  assert.ok(after.includes(`start-add = ["★"]   # two lines\n`));
  assert.ok(after.includes("# what the editor asked for\n"));
  keptOutside(STYLE, after, edits[0].from, edits[0].to);
});

test("ADR 0254 I1: a table written inline or by dotted keys is not edited, so nothing is written twice", () => {
  const inline = `[paragraph-styles]\nverse = { indent = "2zw" }\n`;
  assert.equal(setKey(inline, ["paragraph-styles", "verse"], "kinsoku-set", tomlString("none")), null);
  const dotted = `paragraph-styles.verse.indent = "2zw"\n`;
  assert.equal(setKey(dotted, ["paragraph-styles", "verse"], "kinsoku-set", tomlString("none")), null);
  // a text that does not read as TOML is not edited
  assert.equal(setKey(`[page\nsize = "A5"\n`, ["page"], "size", tomlString("A6")), null);
});

test("ADR 0254 I1: the unsaved buffer, not the disk, is the base; an outside change is compared again by replaying the panel's changes", () => {
  const ops: Op[] = [
    { kind: "set", table: ["frame-links", "lead"], key: "next", value: tomlString("end") },
    { kind: "drop", table: ["frame-links", "tail"] },
  ];
  // the buffer has an unsaved comment the disk does not
  const buffer = STYLE.replace("[frames.lead]\n", "[frames.lead]\n# unsaved note\n");
  const first = replay(buffer, ops);
  assert.deepEqual(first.failed, []);
  assert.ok(first.text.includes("# unsaved note\n"));
  assert.ok(first.text.includes(`next = "end"   # flows on`));
  assert.ok(!first.text.includes("[frame-links.tail]"));
  // the file changed outside: the same changes on the new text keep what the other side wrote
  const outside = buffer.replace(`size = "A5"  # the paper`, `size = "B6"  # changed outside`);
  const second = replay(outside, ops);
  assert.ok(second.text.includes(`size = "B6"  # changed outside`));
  assert.ok(second.text.includes(`next = "end"   # flows on`));
  // the edits for the editor reproduce the text, and leave the rest as it was
  assert.equal(applyEdits(outside, second.edits), second.text);
  for (const e of second.edits) keptOutside(outside, applyEdits(outside, [e]), e.from, e.to);
  // undo: no changes give back the buffer itself
  assert.equal(replay(buffer, []).text, buffer);
  assert.deepEqual(replay(buffer, []).edits, []);
});

test("values are read back from their tables", () => {
  // ADR 0254
  assert.equal(readString(STYLE, ["frame-links", "lead"], "next"), "tail");
  assert.deepEqual(readStrings(STYLE, ["kinsoku-sets", "book"], "start-add"), ["★", "☆"]);
  assert.equal(readString(STYLE, ["frame-links", "none"], "next"), null);
  assert.equal(tomlString(`a"b\\c`), `"a\\"b\\\\c"`);
});

// ---- docs/adr/0345: what is typed in a field, as the value of its key ----

/** Fields that are a TOML value already, the spelling the panel shows. */
const VALUES = [`"10pt"`, `'10pt'`, `"60pt"`, `-20`, `10`, `1.5`, `""`, `''`, `"a\\"b"`, `"a\\\\"`, `"\\b\\f\\n\\r\\t"`, `'a\\'`, `"a # b"`];
/** Fields that are the text of a string, with the text. */
const TEXTS: [string, string][] = [
  ["10pt", "10pt"],
  ["  10pt\t", "10pt"],
  [`"`, `"`],
  [`'`, `'`],
  [`"60pt`, `"60pt`],
  [`60pt"`, `60pt"`],
  [`"a"b"`, `"a"b"`],
  [`'a'b'`, `'a'b'`],
  [`"a" # b`, `"a" # b`],
  [`"a\\"`, `"a\\"`],
  [`"\\q"`, `"\\q"`],
  [`"\\u0041"`, `"\\u0041"`],
  [`"""a"""`, `"""a"""`],
  [`"a\tb"`, `"a\tb"`],
  ["+5", "+5"],
  ["1_000", "1_000"],
  ["[1]", "[1]"],
];
const GRID = `[page.grid]\nline-pitch = "18pt"  # the pitch\nfont-size = "10pt"\ncolumns = 2\n\n[composition]\nkinsoku = "strict"\n`;
/** The text after the field is written as the grid's font size. */
const written = (field: string): string => {
  const edits = setKey(GRID, ["page", "grid"], "font-size", fieldValue(field));
  assert.ok(edits, field);
  return applyEdits(GRID, edits);
};

test("ADR 0345 I1: a value confirmed as the panel shows it is written with the same spelling", () => {
  for (const v of VALUES) {
    assert.equal(fieldValue(v), v);
    assert.equal(fieldValue(`  ${v} `), v);
    // shown from style.toml, confirmed, and shown again
    const shown = readRaw(written(v), ["page", "grid"], "font-size");
    assert.equal(shown, v);
    assert.equal(written(shown ?? ""), written(v));
  }
  assert.equal(written(`"10pt"`), GRID);
});

test("ADR 0345 I2: any other field is the text of a string, without the spaces around it", () => {
  for (const [field, text] of TEXTS) {
    assert.equal(fieldValue(field), tomlString(text), field);
    assert.equal(JSON.parse(fieldValue(field)), text, field);
  }
});

test("ADR 0345 I3: after any field is written style.toml still reads as TOML, and the other keys keep their values", () => {
  for (const field of [...VALUES, ...TEXTS.map(([f]) => f)]) {
    const after = written(field);
    assert.equal(readRaw(after, ["page", "grid"], "font-size"), fieldValue(field), field);
    assert.equal(readRaw(after, ["page", "grid"], "line-pitch"), `"18pt"`, field);
    assert.equal(readRaw(after, ["page", "grid"], "columns"), "2", field);
    assert.equal(readRaw(after, ["composition"], "kinsoku"), `"strict"`, field);
    assert.equal(after.replace(`font-size = ${fieldValue(field)}\n`, () => `font-size = "10pt"\n`), GRID, field);
  }
});
