import { test } from "node:test";
import assert from "node:assert/strict";
import { createUndoText } from "./editor/undo-text.ts";
import {
  addCharacterStyle,
  alignEdit,
  alignLabels,
  characterStyles,
  escapeProse,
  rubyEdit,
  styleAddition,
  unalignEdit,
  wrapInline,
  type FormatEdit,
} from "./format.ts";

const run = (text: string, e: FormatEdit | null) => (e ? text.slice(0, e.from) + e.insert + text.slice(e.to) : text);
const sel = (from: number, to = from) => ({ from, to });

// ---- I1: the selected word is wrapped, the rest unchanged, special characters escaped

test("ADR 0191 I1, ADR 0131 I2: the selected 五月雨 with the reading さみだれ becomes [ruby さみだれ: 五月雨]", () => {
  const text = "雨の名は五月雨という。";
  const e = rubyEdit(text, sel(4, 7), "さみだれ");
  assert.equal(run(text, e), "雨の名は[ruby さみだれ: 五月雨]という。");
});

test("ADR 0191 I1: a] b selected and wrapped in kenten is escaped as a\\]b", () => {
  const text = "xa]by";
  assert.equal(run(text, wrapInline(text, sel(1, 4), "kenten")), "x[kenten: a\\]b]y");
});

test("ADR 0191 I1: [, ], | and \\ are escaped in the wrapped word", () => {
  assert.equal(escapeProse("[a|b]\\c"), "\\[a\\|b\\]\\\\c");
  const text = "前[x]後";
  assert.equal(run(text, wrapInline(text, sel(0, text.length), "strong")), "[strong: 前\\[x\\]後]");
});

test("ADR 0191 I1: strong, bold, tcy and a character style wrap with their own notation", () => {
  const text = "ab!?cd";
  assert.equal(run(text, wrapInline(text, sel(2, 4), "tcy")), "ab[tcy: !?]cd");
  assert.equal(run(text, wrapInline(text, sel(0, 2), "bold")), "[bold: ab]!?cd");
  assert.equal(run(text, wrapInline(text, sel(4, 6), "strong")), "ab!?[strong: cd]");
  assert.equal(run(text, wrapInline(text, sel(0, 6), "style deleted")), "[style deleted: ab!?cd]");
});

test("ADR 0191 I1: a backward selection wraps the same word", () => {
  const text = "abc";
  assert.equal(run(text, wrapInline(text, { from: 2, to: 1 }, "kenten")), "a[kenten: b]c");
});

test("ADR 0191 I1: the reading is escaped too, and the placeholder 読み is used for an empty reading", () => {
  const text = "語";
  assert.equal(run(text, rubyEdit(text, sel(0, 1), "a]b")), "[ruby a\\]b: 語]");
  const e = rubyEdit(text, sel(0, 1));
  assert.equal(run(text, e), "[ruby 読み: 語]");
  // the placeholder is selected, ready to be replaced
  assert.equal(run(text, e).slice(e.select.anchor, e.select.head), "読み");
});

// ---- I2: with nothing selected, the frame is inserted and the caret put after ": "

test("ADR 0191 I2: kenten with nothing selected inserts [kenten: ] with the caret after ': '", () => {
  const text = "前後";
  const e = wrapInline(text, sel(1), "kenten");
  const after = run(text, e);
  assert.equal(after, "前[kenten: ]後");
  assert.deepEqual(e.select, { anchor: 1 + "[kenten: ".length, head: 1 + "[kenten: ".length });
  assert.equal(after.slice(0, e.select.head), "前[kenten: ");
});

test("ADR 0191 I2: every inline item inserts its frame with the caret after ': '", () => {
  for (const head of ["strong", "bold", "tcy", "style deleted"]) {
    const e = wrapInline("", sel(0), head);
    assert.equal(e.insert, `[${head}: ]`);
    assert.equal(e.select.head, `[${head}: `.length);
  }
});

// ---- I3: one press is one undo step back to the text and the selection before it

test("ADR 0191 I3: ⌘Z once after bold gives back the text and the selection before the press", () => {
  const core = createUndoText("一二三四");
  core.select({ anchor: 1, head: 3 });
  const e = wrapInline(core.text(), core.range(), "bold");
  core.apply([{ from: e.from, to: e.to, insert: e.insert }], "format", e.select);
  assert.equal(core.text(), "一[bold: 二三]四");
  core.undo();
  assert.equal(core.text(), "一二三四");
  assert.deepEqual(core.sel(), { anchor: 1, head: 3 });
});

test("ADR 0191 I3: every item is one edit", () => {
  const text = "段落\n";
  for (const e of [wrapInline(text, sel(0, 2), "kenten"), rubyEdit(text, sel(0, 2), "だんらく"), alignEdit(text, sel(0), "right")!]) {
    const core = createUndoText(text);
    core.apply([{ from: e.from, to: e.to, insert: e.insert }], "format", e.select);
    assert.notEqual(core.text(), text);
    core.undo();
    assert.equal(core.text(), text);
  }
});

// ---- I4: alignment wraps whole paragraphs in a fenced @style, and only that form is removed

test("ADR 0191 I4: two selected paragraphs aligned right are wrapped together in one @style body fence", () => {
  const text = "一つ目の段落。\n続き。\n\n二つ目の段落。\n\n三つ目。\n";
  const e = alignEdit(text, sel(2, 16), "right");
  assert.equal(run(text, e), '@style body align="right"\n:::\n一つ目の段落。\n続き。\n\n二つ目の段落。\n:::\n\n三つ目。\n');
});

test("ADR 0191 I4: with nothing selected, the caret's paragraph is wrapped and its characters are unchanged", () => {
  const text = "前。\n\nここ。\nまだここ。\n\n後。";
  const at = text.indexOf("まだ");
  const after = run(text, alignEdit(text, sel(at), "center"));
  assert.equal(after, '前。\n\n@style body align="center"\n:::\nここ。\nまだここ。\n:::\n\n後。');
  assert.equal(after.replace(/@style[^\n]*\n:::\n|\n:::/g, ""), text);
});

test("ADR 0191 I4: a paragraph in the body of @style quote is wrapped in @style quote", () => {
  const text = "@style quote\n:::\n引用の段落。\n:::\n";
  const at = text.indexOf("引用");
  assert.equal(run(text, alignEdit(text, sel(at), "center")), '@style quote\n:::\n@style quote align="center"\n:::\n引用の段落。\n:::\n:::\n');
});

test("ADR 0191 I4: the paragraph directly after @style quote and an indented body take quote, keeping the indent", () => {
  const direct = "@style quote\n引用の段落。\n";
  assert.equal(run(direct, alignEdit(direct, sel(14), "right")), '@style quote\n@style quote align="right"\n:::\n引用の段落。\n:::\n');
  const indented = "@style verse\n  一行目\n  二行目\n";
  assert.equal(run(indented, alignEdit(indented, sel(16), "left")), '@style verse\n  @style verse align="left"\n  :::\n  一行目\n  二行目\n  :::\n');
});

test("ADR 0191 I4: aligning a paragraph already in the inserted form changes its value instead of nesting", () => {
  const text = '@style body align="right"\n:::\n段落。\n:::\n';
  assert.equal(run(text, alignEdit(text, sel(text.indexOf("段落")), "center")), '@style body align="center"\n:::\n段落。\n:::\n');
});

test("ADR 0191 I4: the caret on a blank line has no paragraph to align", () => {
  assert.equal(alignEdit("a\n\nb", sel(2), "right"), null);
});

test("ADR 0191 I4: remove alignment takes off the inserted form", () => {
  const text = '前。\n\n@style body align="right"\n:::\nここ。\nまだ。\n:::\n\n後。';
  const e = unalignEdit(text, sel(text.indexOf("まだ")));
  assert.equal(run(text, e), "前。\n\nここ。\nまだ。\n\n後。");
});

test("ADR 0191 I4: aligning then removing gives the text back", () => {
  const text = "@style quote\n:::\n引用。\n:::\n\n本文。\n";
  for (const at of [text.indexOf("引用"), text.indexOf("本文")]) {
    const aligned = run(text, alignEdit(text, sel(at), "right"));
    const inside = aligned.indexOf(text.slice(at, at + 2));
    assert.equal(run(aligned, unalignEdit(aligned, sel(inside))), text);
  }
});

test("ADR 0191 I4: remove alignment in @style body indent=2zw written by the writer changes nothing", () => {
  const text = "@style body indent=2zw\n:::\n段落。\n:::\n";
  assert.equal(unalignEdit(text, sel(text.indexOf("段落"))), null);
  const both = '@style body align="right" indent=2zw\n:::\n段落。\n:::\n';
  assert.equal(unalignEdit(both, sel(both.indexOf("段落"))), null);
});

test("ADR 0191 I4: remove alignment outside any fence changes nothing", () => {
  assert.equal(unalignEdit("段落。\n", sel(1)), null);
});

test("ADR 0191 I4: the labels are left, center and right horizontally, and 天付き, 中央, 地付き vertically", () => {
  assert.deepEqual(alignLabels(false), { left: "左揃え", center: "中央揃え", right: "右揃え" });
  assert.deepEqual(alignLabels(true), { left: "天付き", center: "中央", right: "地付き" });
});

// ---- the character styles of style.toml

// ADR 0191
test("the character styles of style.toml are listed with their lines", () => {
  const toml = [
    "[page.grid]",
    "characters = 40",
    "",
    "[character-styles.emphasis-line]",
    "underline = true",
    "",
    "[character-styles.deleted]",
    'strikethrough = { weight = "0.5pt" }',
    "",
    "[character-styles.wavy.underline]",
    'style = "wavy"',
    "",
    '[character-styles."plain"]',
    'font = "x"',
    "underline = false",
  ].join("\n");
  assert.deepEqual(characterStyles(toml), [
    { name: "emphasis-line", underline: true, strikethrough: false },
    { name: "deleted", underline: false, strikethrough: true },
    { name: "wavy", underline: true, strikethrough: false },
    { name: "plain", underline: false, strikethrough: false },
  ]);
});

// ADR 0191
test("the definition to add has a name not yet used", () => {
  const a = styleAddition("", "strikethrough");
  assert.equal(a.name, "strikethrough");
  assert.equal(a.text, "[character-styles.strikethrough]\nstrikethrough = true\n");
  const b = styleAddition("[character-styles.underline]\nfont = \"x\"", "underline");
  assert.equal(b.name, "underline-2");
  assert.equal(b.text, '[character-styles.underline]\nfont = "x"\n\n[character-styles.underline-2]\nunderline = true\n');
});

// ---- I5: style.toml is written only when the writer confirms

test("ADR 0191 I5: cancelling the confirmation leaves style.toml as it was", async () => {
  const writes: string[] = [];
  let shown = "";
  const name = await addCharacterStyle(
    { read: async () => "[page]\n", write: async (t) => void writes.push(t), confirm: async (added) => ((shown = added), false) },
    "strikethrough",
  );
  assert.equal(name, null);
  assert.deepEqual(writes, []);
  assert.match(shown, /strikethrough = true/);
});

test("ADR 0191 I5: confirming adds the definition and gives its name", async () => {
  const writes: string[] = [];
  const name = await addCharacterStyle({ read: async () => "[page]\n", write: async (t) => void writes.push(t), confirm: async () => true }, "underline");
  assert.equal(name, "underline");
  assert.deepEqual(writes, ["[page]\n\n[character-styles.underline]\nunderline = true\n"]);
});
