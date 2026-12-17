import assert from "node:assert/strict";
import test from "node:test";
import { definitionChoice, definitionExcerpt, highlightTextLines, hoverDefinitions, takesMetaPress } from "./symbol-hover.ts";
import { createMetaPointer } from "../editor/canvas-trial/meta-pointer.ts";
import { uriOf } from "./protocol.ts";

const root = "/workspace/book-filters";
const book = `${root}/fn/book.emet`;
const lib = `${root}/fn/lib.emet`;
const range = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } });
const link = (path: string, line: number, from: number, to: number) =>
  ({ targetUri: uriOf(path), targetRange: range(line, from, to), targetSelectionRange: range(line, from, to) });
const at = (path: string, line: number, character: number) => ({ path, position: { line, character } });

test("ADR 0277 I1: an empty definition reply shows no definition row", () => {
  assert.deepEqual(hoverDefinitions(root, null, at(book, 12, 49)), []);
  assert.deepEqual(hoverDefinitions(root, [], at(book, 12, 49)), []);
});

test("ADR 0277 I1: definitions outside the project or in no text file show no row", () => {
  const reply = [link("/elsewhere/lib.emet", 17, 4, 9), link(`${root}/cover.png`, 0, 0, 1), { targetUri: "https://example.com/x.emet", targetSelectionRange: range(0, 0, 1) }];
  assert.deepEqual(hoverDefinitions(root, reply, at(book, 12, 49)), []);
});

test("ADR 0277 I1: one definition in the project gives one row with its relative path and 1-based line", () => {
  assert.deepEqual(hoverDefinitions(root, [link(lib, 17, 4, 9)], at(book, 12, 49)), [
    { path: lib, line: 17, character: 4, label: "fn/lib.emet:18" },
  ]);
  // a Location in place of a LocationLink
  assert.deepEqual(hoverDefinitions(root, { uri: uriOf(lib), range: range(17, 4, 9) }, at(book, 12, 49)), [
    { path: lib, line: 17, character: 4, label: "fn/lib.emet:18" },
  ]);
});

test("ADR 0277 I2: a definition at the pointer itself (an equation's argument) shows no row", () => {
  assert.deepEqual(hoverDefinitions(root, [link(lib, 9, 4, 8)], at(lib, 9, 4)), []);
  // both ends of the name count as in it
  assert.deepEqual(hoverDefinitions(root, [link(lib, 9, 4, 8)], at(lib, 9, 8)), []);
  // the same range in another file is a definition elsewhere
  assert.equal(hoverDefinitions(root, [link(lib, 9, 4, 8)], at(book, 9, 4)).length, 1);
});

test("ADR 0277 I2: of two definitions, the one at the pointer is left out", () => {
  assert.deepEqual(hoverDefinitions(root, [link(lib, 9, 4, 8), link(lib, 17, 4, 9)], at(lib, 9, 5)).map((d) => d.label), ["fn/lib.emet:18"]);
});

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n");

test("ADR 0277 I3: a definition followed by an empty line gives one line, not cut", () => {
  assert.deepEqual(definitionExcerpt("a\nsig :: Int\n\nnext", 1), { lines: ["sig :: Int"], truncated: false });
});

test("ADR 0277 I3: eight lines up to the empty line are all shown, not cut", () => {
  assert.deepEqual(definitionExcerpt(`${lines(8)}\n\nrest`, 0), { lines: lines(8).split("\n"), truncated: false });
});

test("ADR 0277 I3: nine lines up to the empty line show the first eight, cut", () => {
  assert.deepEqual(definitionExcerpt(`${lines(9)}\n\nrest`, 0), { lines: lines(8).split("\n"), truncated: true });
  // without an empty line, up to the end of the file
  assert.deepEqual(definitionExcerpt(lines(9), 0), { lines: lines(8).split("\n"), truncated: true });
});

test("ADR 0277 I3: a definition on the last line gives that line alone", () => {
  assert.deepEqual(definitionExcerpt("a\n\nlast", 2), { lines: ["last"], truncated: false });
  assert.deepEqual(definitionExcerpt("a\nlast\n", 1), { lines: ["last"], truncated: false });
});

test("ADR 0277 I3: the signature and the equation of a declaration, and no line past the file", () => {
  const source = "pairs :: String -> List (String, String)\npairs text = zip (words text) (tail (words text))\n\nother = 1";
  assert.deepEqual(definitionExcerpt(source, 0), { lines: source.split("\n").slice(0, 2), truncated: false });
  // CRLF ends no line in the excerpt
  assert.deepEqual(definitionExcerpt("a :: Int\r\na = 1\r\n\r\nb", 0), { lines: ["a :: Int", "a = 1"], truncated: false });
  assert.equal(definitionExcerpt("a", 3), null);
});

test("ADR 0282 I1, I4: emet excerpt highlights tokens, preserves text and escapes nothing here", () => {
  const source = "pub pairs :: String -> List (String, String)\npairs <x> & y = x\n\nnext = 1";
  const excerpt = definitionExcerpt(source, 0, "emet");
  assert.ok(excerpt?.highlightedLines);
  assert.equal(excerpt.highlightedLines.length, 2);
  assert.equal(excerpt.highlightedLines[0].map((s) => s.text).join(""), "pub pairs :: String -> List (String, String)");
  assert.equal(excerpt.highlightedLines[1].map((s) => s.text).join(""), "pairs <x> & y = x");
  assert.ok(excerpt.highlightedLines[0].some((s) => s.className?.startsWith("t-")));
});

test("ADR 0282 I2: unknown or txt language keeps plain spans without token classes", () => {
  const source = "pub pairs :: String -> Int\n";
  for (const kind of ["txt", "", "unknown"]) {
    const excerpt = definitionExcerpt(source, 0, kind);
    assert.deepEqual(excerpt?.highlightedLines, [[{ text: "pub pairs :: String -> Int" }]]);
  }
});

test("ADR 0282 I3: state from lines before the definition is carried into the excerpt", () => {
  const source = "{-\ncomment before\n-}\npub x :: Int\nx = 1";
  const inComment = "{-\ncomment\npub x :: Int\n-}";
  const inside = definitionExcerpt(inComment, 2, "emet");
  assert.ok(inside?.highlightedLines?.[0].every((s) => s.className === "t-comment"));
  const outside = definitionExcerpt(source, 3, "emet");
  assert.ok(outside?.highlightedLines?.[0].some((s) => s.className === "t-keyword"));
});

test("ADR 0282 I4: truncated excerpt highlights only the first 8 lines", () => {
  const source = Array.from({ length: 9 }, (_, i) => `f${i} :: Int`).join("\n");
  const excerpt = definitionExcerpt(source, 0, "emet");
  assert.equal(excerpt?.truncated, true);
  assert.equal(excerpt?.highlightedLines?.length, 8);
});

test("ADR 0282 I5: highlightTextLines highlights emet hover signatures without losing characters", () => {
  const line = "pairs :: String -> List (String, String)";
  const rows = highlightTextLines(line, "emet");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].map((s) => s.text).join(""), line);
  assert.ok(rows[0].some((s) => s.className?.startsWith("t-")));
});

const pairs = "  xs = pairs text -> y  ";
const p = pairs.indexOf("pairs");

test("ADR 0277 I4: a ⌘-press before the p of pairs is taken", () => {
  assert.equal(takesMetaPress(pairs, p), true);
});

test("ADR 0277 I4: a ⌘-press after the s of pairs is taken", () => {
  assert.equal(takesMetaPress(pairs, p + "pairs".length), true);
});

test("ADR 0277 I4: a ⌘-press on a space between words is not taken", () => {
  assert.equal(takesMetaPress("a  b", 2), false);
});

test("ADR 0277 I4: a ⌘-press at the end of a line ending in spaces is not taken", () => {
  assert.equal(takesMetaPress(`${pairs}\nnext`, pairs.length), false);
});

test("ADR 0277 I4: a ⌘-press on -> is not taken", () => {
  const arrow = pairs.indexOf("->");
  assert.equal(takesMetaPress(pairs, arrow), false);
  assert.equal(takesMetaPress(pairs, arrow + 1), false);
});

test("ADR 0277 I4: names in Japanese, with marks and hyphens, on any line", () => {
  const text = "@style-def character em\n本文[style em: 強調]。";
  assert.equal(takesMetaPress(text, text.indexOf("em:") + 1), true);
  assert.equal(takesMetaPress(text, text.indexOf("style-def") + 6), true);
  assert.equal(takesMetaPress(text, text.indexOf("。") + 1), false);
});

test("ADR 0277 I4, ADR 0231 I3: a ⌘-press taken on a name starts no selection; one off the name does", () => {
  const log: string[] = [];
  const gate = createMetaPointer(() => (pos) => takesMetaPress(pairs, pos));
  const pointerdown = (pos: number) => { if (!gate.down({ button: 0, metaKey: true }, () => pos)) log.push(`start ${pos}`); };
  const click = (pos: number) => { if (!gate.click()) log.push(`click ${pos}`); };
  pointerdown(p + 2);
  click(p + 2);
  assert.deepEqual(log, []);
  pointerdown(0);
  click(0);
  assert.deepEqual(log, ["start 0", "click 0"]);
});

test("ADR 0277 I5: no definition opens nothing, one opens it, two ask with a list", () => {
  assert.deepEqual(definitionChoice([]), { kind: "none" });
  assert.deepEqual(definitionChoice(["a"]), { kind: "open", target: "a" });
  assert.deepEqual(definitionChoice(["a", "b"]), { kind: "list", targets: ["a", "b"] });
});
