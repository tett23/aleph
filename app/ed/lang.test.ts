import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHighlighter, languageOf } from "./lang.ts";
import { textOf } from "./text.ts";

/** Each token of one line as [text, class]. */
const toks = (kind: string, src: string, lineNo = 1) => {
  const doc = textOf(src);
  const h = createHighlighter(languageOf(kind));
  const line = doc.line(lineNo).text;
  return h.tokens(doc, lineNo).map((t) => [line.slice(t.from, t.to), t.cls]);
};

test(".gm: commands, expressions, comments, headings, escapes, from gm.ts", () => {
  assert.deepEqual(toks("gm", "[ruby: 霧|む]は[= x]"), [["[ruby:", "t-cmd"], ["|", "t-cmd"], ["]", "t-cmd"], ["[= x]", "t-expr"]]);
  assert.deepEqual(toks("gm", "# 霧笛"), [["#", "t-mark"], [" 霧笛", "t-heading"]]);
  assert.deepEqual(toks("gm", "a%% c %%\\["), [["%% c %%", "t-comment"], ["\\[", "t-escape"]]);
});

test(".gm: a comment and a code block span lines", () => {
  assert.deepEqual(toks("gm", "本文%% 続く\nまだ %%後", 2), [["まだ %%", "t-comment"]]);
  assert.deepEqual(toks("gm", "```\n[ruby: x|y]\n```", 2), [["[ruby: x|y]", "t-code-block"]]);
  assert.deepEqual(toks("gm", "```\n[ruby: x|y]\n```", 1), [["```", "t-meta"]]);
  assert.deepEqual(toks("gm", "```\n[ruby: x|y]\n```", 3), [["```", "t-meta"]]);
});

test(".emet: keywords, types, strings, numbers, operators, comments over lines", () => {
  assert.deepEqual(toks("emet", 'pub fn f :: Int -> "a" 12 -- c'), [
    ["pub", "t-keyword"], ["fn", "t-keyword"], ["f", "t-var"], ["::", "t-punct"], ["Int", "t-type"], ["->", "t-operator"], ['"a"', "t-string"], ["12", "t-number"], ["-- c", "t-comment"],
  ]);
  assert.deepEqual(toks("emet", "{- a\nb -} x", 2), [["b -}", "t-comment"], ["x", "t-var"]]);
});

test(".md: headings, lists, quotes, code, emphasis, links, fences", () => {
  assert.deepEqual(toks("md", "# 題"), [["# 題", "t-heading"]]);
  assert.deepEqual(toks("md", "- **強** `c` [l](u)"), [["- ", "t-keyword"], ["**強**", "t-strong"], ["`c`", "t-code"], ["[l](u)", "t-link"]]);
  assert.deepEqual(toks("md", "> 引用"), [[">", "t-quote"]]);
  assert.deepEqual(toks("md", "```\n# not\n```", 2), [["# not", "t-code-block"]]);
  assert.deepEqual(toks("md", "```\n# not\n```", 1), [["```", "t-meta"]]);
  assert.deepEqual(toks("md", "```\n# not\n```", 3), [["```", "t-meta"]]);
});

/** Whether a token of any line of `src` is a code block's inside. */
const codeBlockTexts = (kind: string, src: string) =>
  src.split("\n").flatMap((_, i) => toks(kind, src, i + 1)).filter(([, cls]) => cls === "t-code-block").map(([text]) => text);

test("ADR 0148 I1, I2: only the inside of a code block of .gm and Markdown is a code block", () => {
  assert.deepEqual(codeBlockTexts("gm", "本文 `x`\n```\nlet a = 1\n```\n後"), ["let a = 1"]);
  assert.deepEqual(codeBlockTexts("md", "本文 `x`\n```ts\nlet a = 1\n```\n後"), ["let a = 1"]);
});

test("ADR 0148 I2: inline code, fence marks, text and Emet are not a code block", () => {
  assert.deepEqual(codeBlockTexts("md", "本文 `inline` と **強**"), []);
  assert.deepEqual(codeBlockTexts("md", "```\n```"), [], "the fence marks alone");
  assert.deepEqual(codeBlockTexts("gm", "[ruby: 霧|む]と本文"), []);
  assert.deepEqual(codeBlockTexts("emet", "pub fn f :: Int -> Int\n```\nx\n```"), []);
  assert.deepEqual(codeBlockTexts("toml", 'a = """\nx\n"""'), []);
});

test(".toml: tables, keys, strings, numbers, booleans, comments, multi-line strings", () => {
  assert.deepEqual(toml('[page.grid]'), [["[page.grid]", "t-heading"]]);
  assert.deepEqual(toml('size = "A6" # c'), [["size", "t-attr"], ["=", "t-operator"], ['"A6"', "t-string"], ["# c", "t-comment"]]);
  assert.deepEqual(toml("lines = 16\non = true", 2), [["on", "t-attr"], ["=", "t-operator"], ["true", "t-keyword"]]);
  assert.deepEqual(toml('a = """\nx\n"""', 2), [["x", "t-string"]]);
});
function toml(src: string, n = 1) {
  return toks("toml", src, n);
}
/** The texts of one line's tokens of class `cls`. */
const tomlOf = (cls: string, src: string, n = 1) => toml(src, n).filter(([, c]) => c === cls).map(([t]) => t);

test("ADR 0219 I1: every string in an array after = is a value, nested too", () => {
  assert.deepEqual(toml('chapters = ["resume.gm", "data.gm"]'), [["chapters", "t-attr"], ["=", "t-operator"], ['"resume.gm"', "t-string"], ['"data.gm"', "t-string"]]);
  assert.deepEqual(toml("a = []"), [["a", "t-attr"], ["=", "t-operator"]]);
  assert.deepEqual(tomlOf("t-string", 'a = ["x"]'), ['"x"']);
  assert.deepEqual(tomlOf("t-string", 'a = [["x", "y"], ["z"]]'), ['"x"', '"y"', '"z"']);
  assert.deepEqual(tomlOf("t-attr", 'a = [["x", "y"], ["z"]]'), ["a"]);
});

test("ADR 0219 I2: names after a comma in an inline table are keys, strings after = are values", () => {
  assert.deepEqual(tomlOf("t-attr", 't = { a = "x", b = "y" }'), ["t", "a", "b"]);
  assert.deepEqual(tomlOf("t-string", 't = { a = "x", b = "y" }'), ['"x"', '"y"']);
  assert.deepEqual(tomlOf("t-string", 't = { a = ["x", "y"], b = 1 }'), ['"x"', '"y"']);
  assert.deepEqual(tomlOf("t-attr", 't = { a = ["x", "y"], b = 1 }'), ["t", "a", "b"]);
  assert.deepEqual(tomlOf("t-attr", 't = { a = { b = "x" }, c = "y" }'), ["t", "a", "b", "c"]);
  assert.deepEqual(tomlOf("t-string", 't = { a = { b = "x" }, c = "y" }'), ['"x"', '"y"']);
});

test("ADR 0219 I3: indented lines of a multi-line array are values, never headings", () => {
  const src = 'chapters = [\n  "a.gm",\n  [1, 2],\n  true,\n]';
  assert.deepEqual(toml(src, 2), [['"a.gm"', "t-string"]]);
  assert.deepEqual(toml(src, 3), [["1", "t-number"], ["2", "t-number"]]);
  assert.deepEqual(toml(src, 4), [["true", "t-keyword"]]);
});

test("ADR 0219 I4: an unindented table heading is a heading, open brackets or not, and the next line reads keys", () => {
  assert.deepEqual(toml("[page.grid]"), [["[page.grid]", "t-heading"]]);
  const src = 'chapters = [\n[page.grid]\ntitle = "x"';
  assert.deepEqual(toml(src, 2), [["[page.grid]", "t-heading"]]);
  assert.deepEqual(toml(src, 3), [["title", "t-attr"], ["=", "t-operator"], ['"x"', "t-string"]]);
});

test("ADR 0219 I5: the line after a closed array reads keys", () => {
  assert.deepEqual(toml('a = [\n  "x",\n]\ntitle = "x"', 4), [["title", "t-attr"], ["=", "t-operator"], ['"x"', "t-string"]]);
});

test("ADR 0219 I6: an unpaired closing bracket leaves the next line alone", () => {
  assert.deepEqual(toml('a = "x"]\nb = 1', 2), [["b", "t-attr"], ["=", "t-operator"], ["1", "t-number"]]);
  assert.deepEqual(toml("t = { [x] = 1 }\nb = 1", 2), [["b", "t-attr"], ["=", "t-operator"], ["1", "t-number"]]);
});

test("XML (svg): tags, attributes, strings, comments over lines", () => {
  assert.deepEqual(toks("svg", '<rect x="1"/>'), [["<rect", "t-tag"], ["x", "t-attr"], ["=", "t-operator"], ['"1"', "t-string"], ["/>", "t-tag"]]);
  assert.deepEqual(toks("svg", "<!-- a\nb --><g>", 2), [["b -->", "t-comment"], ["<g>", "t-tag"]]);
});

test("Mermaid: diagram keyword, arrows, labels, comments", () => {
  assert.deepEqual(toks("mmd", "graph TD"), [["graph", "t-keyword"]]);
  assert.deepEqual(toks("mmd", "A[灯台] --> B %% c"), [["[灯台]", "t-string"], ["-->", "t-operator"], ["%% c", "t-comment"]]);
});

test("unknown kinds have no tokens", () => {
  assert.deepEqual(toks("txt", "[ruby: x|y]"), []);
});

test("a change re-reads from the changed line until the line state is the same as before", () => {
  const h = createHighlighter(languageOf("gm"));
  const a = textOf("一\n二\n三\n四");
  h.tokens(a, 4);
  assert.equal(h.stats().read, 4);
  // a change in line 2 that does not change its end state: only line 2 is read again
  const b = textOf("一\n二二\n三\n四");
  h.changed(2);
  h.tokens(b, 4);
  assert.equal(h.stats().read, 5);
  // opening a comment in line 1 changes every later state
  const c = textOf("一%%\n二二\n三\n四");
  h.changed(1);
  h.tokens(c, 4);
  assert.equal(h.stats().read, 9);
  assert.deepEqual(h.tokens(c, 3).map((t) => t.cls), ["t-comment"]);
});

test("lines added or removed by a change: states after them shift with them", () => {
  const h = createHighlighter(languageOf("gm"));
  const a = textOf("一\n%%\n三\n四");
  h.tokens(a, 4);
  // two lines inserted after line 1: line 2 onward moves down, the comment stays on its line
  const b = textOf("一\n甲\n乙\n%%\n三\n四");
  h.changed(2, 0, 2);
  assert.deepEqual(h.tokens(b, 4).map((t) => t.cls), ["t-comment"]);
  assert.deepEqual(h.tokens(b, 2), []);
  // the comment line removed: nothing is a comment any more
  const c = textOf("一\n甲\n乙\n三\n四");
  h.changed(4, 1, 0);
  assert.deepEqual(h.tokens(c, 4), []);
  assert.deepEqual(h.tokens(c, 5), []);
});

/** The tokens without the punctuation (that has a test of its own). */
const vals = (kind: string, src: string, lineNo = 1) => toks(kind, src, lineNo).filter(([, c]) => c !== "t-punct");

test("JSON: keys, values, numbers, literals; an open string runs to the end of the line", () => {
  assert.deepEqual(vals("json", `{"a": "b", "n": -1.5e3, "t": [true, null]}`), [
    [`"a"`, "t-attr"],
    [`"b"`, "t-string"],
    [`"n"`, "t-attr"],
    ["-1.5e3", "t-number"],
    [`"t"`, "t-attr"],
    ["true", "t-keyword"],
    ["null", "t-keyword"],
  ]);
  assert.deepEqual(vals("json", `["x\\"y", "z`), [
    [`"x\\"y"`, "t-string"],
    [`"z`, "t-string"],
  ]);
});

test("JSONC: line comments, and a block comment carried to the next line", () => {
  assert.deepEqual(vals("jsonc", `"a": 1 // note`), [
    [`"a"`, "t-attr"],
    ["1", "t-number"],
    ["// note", "t-comment"],
  ]);
  const src = `/* open\nstill */ "k": 2`;
  assert.deepEqual(vals("jsonc", src, 1), [["/* open", "t-comment"]]);
  assert.deepEqual(vals("jsonc", src, 2), [
    ["still */", "t-comment"],
    [`"k"`, "t-attr"],
    ["2", "t-number"],
  ]);
});

test("JSON5: bare keys, single quotes, hex, Infinity, and a string continued with a backslash", () => {
  assert.deepEqual(vals("json5", `{key: 'v', n: 0x1F, i: -Infinity, d: .5}`), [
    ["key", "t-attr"],
    ["'v'", "t-string"],
    ["n", "t-attr"],
    ["0x1F", "t-number"],
    ["i", "t-attr"],
    ["-Infinity", "t-number"],
    ["d", "t-attr"],
    [".5", "t-number"],
  ]);
  const src = `a: 'one \\\ntwo', b: 1`;
  assert.deepEqual(vals("json5", src, 1), [
    ["a", "t-attr"],
    ["'one \\", "t-string"],
  ]);
  assert.deepEqual(vals("json5", src, 2), [
    ["two'", "t-string"],
    ["b", "t-attr"],
    ["1", "t-number"],
  ]);
});

test("JSON Lines: each line read as JSON", () => {
  assert.deepEqual(vals("jsonl", `{"a": 1}\n["b"]`, 2), [[`"b"`, "t-string"]]);
});

// ADR 0027
test(".md: wikilinks, with their marks apart from the target", () => {
  assert.deepEqual(toks("md", "見て[[人物#家族|父]]だ"), [["[[", "t-mark"], ["人物", "t-wikilink"], ["#", "t-mark"], ["家族", "t-wikilink"], ["|", "t-mark"], ["父", "t-wikilink"], ["]]", "t-mark"]]);
  assert.deepEqual(toks("md", "`[[a]]`"), [["`[[a]]`", "t-code"]]);
});

// ADR 0029
test(".md: an embed's leading ! is a mark", () => {
  assert.deepEqual(toks("md", "![[人物]]"), [["![[", "t-mark"], ["人物", "t-wikilink"], ["]]", "t-mark"]]);
});

// ADR 0035
test(".md: strikethrough, task marks, autolinks", () => {
  // the list mark and the task mark are one keyword token (same class, side by side)
  assert.deepEqual(toks("md", "- [x] ~~a~~ https://x.y"), [["- [x]", "t-keyword"], ["~~a~~", "t-del"], ["https://x.y", "t-link"]]);
});

// ADR 0021
test("JSON: the punctuation is a token of its own; JSON5's NaN and 8. are numbers", () => {
  assert.deepEqual(toks("json", '{"a": [1, 2]}'), [["{", "t-punct"], ['"a"', "t-attr"], [":", "t-punct"], ["[", "t-punct"], ["1", "t-number"], [",", "t-punct"], ["2", "t-number"], ["]}", "t-punct"]]);
  assert.deepEqual(toks("json5", "[NaN, 8.]").filter(([, c]) => c === "t-number").map(([t]) => t), ["NaN", "8."]);
});

// ADR 0035
test(".md: autolinks in angle brackets and www.", () => {
  assert.deepEqual(toks("md", "<https://x.y> www.x.y"), [["<https://x.y>", "t-link"], ["www.x.y", "t-link"]]);
});

test("ADR 0241 I1, I3: only URL values are ranged and syntax tokens stay intact", () => {
  const ranges = (kind: string, source: string, line = 1) => {
    const doc = textOf(source);
    const text = doc.line(line).text;
    return createHighlighter(languageOf(kind)).urls(doc, line).map(({ from, to }) => text.slice(from, to));
  };
  assert.deepEqual(ranges("txt", "参照 https://example.com/a?q=b#c。 www.example.org/a(b)."),
    ["https://example.com/a?q=b#c", "www.example.org/a(b)"]);
  assert.deepEqual(ranges("md", '# [参照](chapter.md) ![www.example.org](<images/a b.png> "title") <https://example.com>'),
    ["chapter.md", "images/a b.png", "https://example.com"]);
  assert.deepEqual(ranges("md", '[参照]: chapter.md "見出し"'), ["chapter.md"]);
  assert.deepEqual(ranges("md", "# ``https://code.example`` **www.prose.example**"), ["www.prose.example"]);
  assert.deepEqual(ranges("md", "```\nhttps://code.example\n```", 2), []);
  assert.deepEqual(ranges("gm", '[style url: https://example.com] [link "https://example.org": 参照]'),
    ["https://example.com", "https://example.org"]);
  assert.deepEqual(ranges("gm", '[link "chapter.gm": 参照] [= "https://code.example"]'), ["chapter.gm"]);
  assert.deepEqual(ranges("gm", '```\n[link "https://code.example": コード]\n```', 2), []);
  assert.deepEqual(ranges("txt", "参照 https://例.jp/資料、https://example.com/資料。"),
    ["https://例.jp/資料", "https://example.com/資料"]);
  assert.deepEqual(ranges("gm", '[style url: chapter.md] [style url: https://例.jp/資料]'),
    ["chapter.md", "https://例.jp/資料"]);
  assert.deepEqual(ranges("emet", '"https://code.example"'), []);
  assert.deepEqual(toks("md", "[参照](chapter.md)"), [["[参照](chapter.md)", "t-link"]]);
  assert.deepEqual(toks("gm", '[link "chapter.gm": 参照]'), [['[link "chapter.gm":', "t-cmd"], ["]", "t-cmd"]]);
});

test("ADR 0290 I1, I2: new Emet keywords are highlighted as t-keyword while prefixed identifiers stay t-var", () => {
  const newKeywords = [
    "newtype", "deriving", "via", "with", "forall", "class", "instance",
    "default", "effect", "perform", "handle", "resume", "assume", "lazy",
  ];
  const existingKeywords = [
    "pub", "inline", "block", "filter", "fn", "import", "as", "where",
    "case", "of", "let", "in", "if", "then", "else", "data", "type", "otherwise",
  ];
  for (const kw of [...newKeywords, ...existingKeywords]) {
    assert.deepEqual(toks("emet", kw), [[kw, "t-keyword"]], `keyword: ${kw}`);
  }
  assert.deepEqual(
    toks("emet", "newtype T = T Int deriving (Eq) via Int").filter(([, c]) => c === "t-keyword").map(([t]) => t),
    ["newtype", "deriving", "via"],
  );
  assert.deepEqual(
    toks("emet", "forall a. effect E where handle x with resume").filter(([, c]) => c === "t-keyword").map(([t]) => t),
    ["forall", "effect", "where", "handle", "with", "resume"],
  );
  assert.deepEqual(
    toks("emet", "newtypeFoo withValue newtypeName without lazily"),
    [
      ["newtypeFoo", "t-var"],
      ["withValue", "t-var"],
      ["newtypeName", "t-var"],
      ["without", "t-var"],
      ["lazily", "t-var"],
    ],
  );
});

type EmetHighlightSnapshot = {
  sourceRepo: "tett23/emet";
  sourceRev: string;
  rules: Record<string, {
    scope: string;
    sample: string;
    expectedClass: string;
  }>;
  keywords: string[];
};

const EMET_SHADOWED_RULES = new Set(["RowOpen", "RowClose"]);

const verifyEmetSnapshot = (snapshot: EmetHighlightSnapshot) => {
  for (const [name, rule] of Object.entries(snapshot.rules)) {
    if (EMET_SHADOWED_RULES.has(name)) continue;
    assert.ok(rule.sample.length > 0, `Rule ${name} is missing a representative sample`);
    assert.ok(rule.expectedClass.length > 0, `Rule ${name} (${rule.scope}) has no mapped Aleph class`);
    assert.deepEqual(
      toks("emet", rule.sample),
      [[rule.sample, rule.expectedClass]],
      `Rule ${name} (${rule.scope}) mismatch for sample ${JSON.stringify(rule.sample)}`,
    );
  }
  for (const kw of snapshot.keywords) {
    assert.deepEqual(toks("emet", kw), [[kw, "t-keyword"]], `Snapshot keyword: ${kw}`);
    assert.deepEqual(toks("emet", `${kw}'`), [[`${kw}'`, "t-var"]], `Snapshot keyword with prime: ${kw}'`);
    assert.deepEqual(toks("emet", `${kw}x`), [[`${kw}x`, "t-var"]], `Snapshot keyword prefix: ${kw}x`);
  }
};

test("ADR 0292 I1, I2, I3: emet tokenizer matches upstream categories, symbol literals, and identifier boundaries", () => {
  assert.deepEqual(toks("emet", `:sym :"quoted" 'a' ()`), [
    [":sym", "t-constant"],
    [':"quoted"', "t-string"],
    ["'a'", "t-string"],
    ["()", "t-constant"],
  ]);
  assert.deepEqual(toks("emet", "x := a ** b ++ [1e-3, 2]"), [
    ["x", "t-var"],
    [":=", "t-operator"],
    ["a", "t-var"],
    ["**", "t-operator"],
    ["b", "t-var"],
    ["++", "t-operator"],
    ["[", "t-punct"],
    ["1e-3", "t-number"],
    [",", "t-punct"],
    ["2", "t-number"],
    ["]", "t-punct"],
  ]);
  assert.deepEqual(toks("emet", "for while type' via' forEach"), [
    ["for", "t-keyword"],
    ["while", "t-keyword"],
    ["type'", "t-var"],
    ["via'", "t-var"],
    ["forEach", "t-var"],
  ]);
  assert.deepEqual(toks("emet", "f :: Int -> Int"), [
    ["f", "t-var"],
    ["::", "t-punct"],
    ["Int", "t-type"],
    ["->", "t-operator"],
    ["Int", "t-type"],
  ]);
  assert.deepEqual(toks("emet", "% @ ? \\ . ( ) { } : ;"), [
    ["%", "t-operator"],
    ["@", "t-operator"],
    ["?", "t-operator"],
    ["\\", "t-operator"],
    [".", "t-operator"],
    ["(", "t-punct"],
    [")", "t-punct"],
    ["{", "t-punct"],
    ["}", "t-punct"],
    [":", "t-punct"],
    [";", "t-punct"],
  ]);
});

test("ADR 0292 I4: emet tokenizer matches all upstream snapshot rules and keywords and rejects unmapped diffs", () => {
  const snapshot = JSON.parse(
    readFileSync(new URL("./emet-highlight.json", import.meta.url), "utf8"),
  ) as EmetHighlightSnapshot;
  assert.equal(snapshot.sourceRepo, "tett23/emet");
  assert.ok(snapshot.sourceRev.length > 0);
  verifyEmetSnapshot(snapshot);

  const withUnmapped: EmetHighlightSnapshot = {
    ...snapshot,
    rules: {
      ...snapshot.rules,
      UnmappedRule: { scope: "keyword.other.emet", sample: "???", expectedClass: "t-keyword" },
    },
  };
  assert.throws(() => verifyEmetSnapshot(withUnmapped));
});
