import test from "node:test";
import assert from "node:assert/strict";
import {
  applyEditsToAnchor,
  byteToLineCol,
  createAnchor,
  relocateAnchor,
  utf16ToUtf8Range,
  utf8ToUtf16Range,
} from "./anchor.ts";
import { sha256HexSync } from "./jcs.ts";

const hash = (s: string) => sha256HexSync(new TextEncoder().encode(s));

test("ADR 0246 I1: adr0246_i1_anchor handles emoji, combining characters, interior edits, and boundary rules", () => {
  // Emoji + combining character (e + U+0301)
  const text = "まえ🎨か\u0301きくけこあと";
  const exact = "🎨か\u0301き";
  const u16Start = text.indexOf(exact);
  const u16End = u16Start + exact.length;
  const byteRange = utf16ToUtf8Range(text, u16Start, u16End);
  const anchor = createAnchor(text, hash(text), byteRange, [{ kind: "Paragraph", index: 0 }], [byteRange[0], byteRange[1]]);
  assert.equal(anchor.exact, exact);
  assert.equal(anchor.state, "confirmed");
  assert.deepEqual(utf8ToUtf16Range(text, anchor.byte_range[0], anchor.byte_range[1]), [u16Start, u16End]);

  // 1. Insert 1 char before start -> shifts preserving exact
  const insBefore = "あ";
  const textAfterBefore = insBefore + text;
  const aBefore = applyEditsToAnchor(
    anchor,
    [{ start: 0, end: 0, insert: insBefore }],
    hash(textAfterBefore),
    textAfterBefore,
  );
  assert.equal(aBefore.state, "confirmed");
  assert.equal(aBefore.exact, exact);
  const [s1, e1] = aBefore.byte_range;
  assert.equal(new TextDecoder().decode(new TextEncoder().encode(textAfterBefore).slice(s1, e1)), exact);

  // 2. Insert newline at end -> range unchanged
  const textAfterEnd = text.slice(0, u16End) + "\n" + text.slice(u16End);
  const aEnd = applyEditsToAnchor(
    anchor,
    [{ start: byteRange[1], end: byteRange[1], insert: "\n" }],
    hash(textAfterEnd),
    textAfterEnd,
  );
  assert.deepEqual(aEnd.byte_range, byteRange);
  assert.equal(aEnd.state, "confirmed");

  // 3. Insert 3 bytes inside -> end grows by 3 bytes
  const innerPos = utf16ToUtf8Range(text, u16Start + 2, u16Start + 2)[0];
  const textInner = text.slice(0, u16Start + 2) + "あ" + text.slice(u16Start + 2);
  const aInner = applyEditsToAnchor(
    anchor,
    [{ start: innerPos, end: innerPos, insert: "あ" }],
    hash(textInner),
    textInner,
  );
  assert.equal(aInner.byte_range[0], byteRange[0]);
  assert.equal(aInner.byte_range[1], byteRange[1] + 3);
  assert.equal(aInner.state, "confirmed");

  // 4. Full deletion -> orphaned pin at [p, p]
  const textDeleted = text.slice(0, u16Start) + text.slice(u16End);
  const aDeleted = applyEditsToAnchor(
    anchor,
    [{ start: byteRange[0], end: byteRange[1], insert: "" }],
    hash(textDeleted),
    textDeleted,
  );
  assert.equal(aDeleted.state, "orphaned");
  assert.deepEqual(aDeleted.byte_range, [byteRange[0], byteRange[0]]);
});

test("ADR 0246 I1: adr0246_i1_anchor keeps duplicated quotes pending and handles same-name heading insertion", () => {
  const original = "# 見出し\n\nここは大事な一文です。\n";
  const exact = "大事な一文";
  const br = utf16ToUtf8Range(original, original.indexOf(exact), original.indexOf(exact) + exact.length);
  const anchor = createAnchor(original, hash(original), br, [{ kind: "Paragraph", index: 1 }], [0, br[1] - br[0]]);

  // Duplicated paragraph -> 2 matches -> stays pending, never auto-confirmed
  const duplicated = "# 見出し\n\nここは大事な一文です。\n\nここは大事な一文です。\n";
  const relDup = relocateAnchor(anchor, "open", duplicated, hash(duplicated));
  assert.notEqual(relDup.anchor.state, "confirmed");
  assert.equal(relDup.anchor.state, "pending");

  // Same-name heading inserted before, quote still unique -> finds unique match
  const withSameHeading = "# 見出し\n\n別の文。\n\n# 見出し\n\nここは大事な一文です。\n";
  const relHeading = relocateAnchor(anchor, "open", withSameHeading, hash(withSameHeading));
  assert.equal(relHeading.anchor.exact, exact);
  assert.equal(
    new TextDecoder().decode(new TextEncoder().encode(withSameHeading).slice(relHeading.anchor.byte_range[0], relHeading.anchor.byte_range[1])),
    exact,
  );

  // Disappeared quote -> missing
  const disappeared = "# 見出し\n\nまったく別の文章に書き換わりました。\n";
  const relMissing = relocateAnchor(anchor, "open", disappeared, hash(disappeared));
  assert.equal(relMissing.anchor.state, "missing");
});

test("ADR 0246 I1: byteToLineCol treats CRLF as one newline and uses 0-based UTF-16 columns", () => {
  const crlf = "ab\r\n🎨cd";
  const pos = utf16ToUtf8Range(crlf, 4, 6)[0]; // after 🎨 (2 UTF-16 units)
  // 'c' is at byte after \r\n (4) + 🎨 (4) = 8, line 1, col 2 (UTF-16)
  assert.deepEqual(byteToLineCol(crlf, 8), { line: 1, column: 2 });
  assert.equal(pos, 4);
});
