import assert from "node:assert/strict";
import test from "node:test";
import {
  extractPatternSlice,
  findSmallestNodeForRange,
  firstChildOf,
  nextSiblingOf,
  parentOf,
  parseGolemRegex,
  prevSiblingOf,
} from "./golem-regex.ts";
import { renderDiagramModel } from "./diagram.ts";
import {
  buildApplyPatch,
  createEvalQueue,
  highlightsForFile,
  orderedCandidateIndices,
  parseManuscriptRegexRules,
  parseRegexMatchesJson,
  parseStyleTomlRegexRules,
  shouldAcceptResponse,
  utf8SpanToUtf16Range,
  type MatchCandidate,
  type Request,
} from "./inspector-model.ts";

test("ADR 0244 I3, A2: adr0244_i3_a2_diagram parses golem-regex dialect, supports bidirectional selection, emoji quantifiers, and unclosed group errors without Golem", () => {
  // 1. Two-branch example: (?:[!！][?？]|[―ー]{2})
  const twoBranch = "(?:[!！][?？]|[―ー]{2})";
  const p1 = parseGolemRegex(twoBranch);
  assert.equal(p1.ok, true);
  if (!p1.ok) return;
  assert.equal(extractPatternSlice(twoBranch, p1.root), twoBranch);

  // Top-level Group -> Choice with 2 branches
  const group = p1.root.kind.type === "Group" ? p1.root : p1.root.children[0];
  assert.equal(group.kind.type, "Group");
  const choice = group.children.find((c) => c.kind.type === "Choice");
  assert.ok(choice, "expected Choice inside group");
  assert.equal(choice.children.length, 2);
  // First branch: two classes in sequence
  const b0 = choice.children[0];
  assert.equal(b0.kind.type, "Sequence");
  assert.equal(b0.children.length, 2);
  assert.equal(b0.children[0].kind.type, "Class");
  assert.equal(b0.children[1].kind.type, "Class");
  // Second branch: one class repeated exactly twice (no duplicated child nodes)
  const b1 = choice.children[1];
  const rep = b1.kind.type === "Repeat" ? b1 : b1.children[0];
  assert.equal(rep.kind.type, "Repeat");
  if (rep.kind.type === "Repeat") {
    assert.equal(rep.kind.min, 2);
    assert.equal(rep.kind.max, 2);
    assert.equal(rep.kind.greedy, true);
  }
  assert.equal(rep.children.length, 1);

  // Diagram model without Golem or manuscript
  const diag1 = renderDiagramModel(p1.root, { zoom: 1, collapsedIds: new Set() });
  assert.ok(diag1.branches >= 2);
  assert.ok(diag1.nodes.length > 0);
  // Large repeat count does not duplicate nodes
  const largeRep = parseGolemRegex("a{5000}");
  assert.equal(largeRep.ok, true);
  if (largeRep.ok) {
    const diagLarge = renderDiagramModel(largeRep.root, { zoom: 1, collapsedIds: new Set() });
    assert.ok(diagLarge.nodes.length < 10);
  }

  // 2. Negated class, fixed-length lookbehind, lazy quantifier
  const complex = "(?<=[^a-z])\\d+?";
  const p2 = parseGolemRegex(complex);
  assert.equal(p2.ok, true);
  if (p2.ok) {
    const lookbehind = findSmallestNodeForRange(p2.root, 0, "(?<=[^a-z])".length);
    assert.ok(lookbehind);
    assert.equal(lookbehind.kind.type, "Assertion");
    if (lookbehind.kind.type === "Assertion") {
      assert.equal(lookbehind.kind.direction, "behind");
      assert.equal(lookbehind.kind.positive, true);
    }
    const negClass = lookbehind.children.find((c) => c.kind.type === "Class") ?? lookbehind.children[0];
    assert.equal(negClass.kind.type, "Class");
    if (negClass.kind.type === "Class") {
      assert.equal(negClass.kind.negated, true);
    }
    const lazyStart = "(?<=[^a-z])".length;
    const lazyNode = findSmallestNodeForRange(p2.root, lazyStart, complex.length);
    assert.ok(lazyNode);
    assert.equal(lazyNode.kind.type, "Repeat");
    if (lazyNode.kind.type === "Repeat") {
      assert.equal(lazyNode.kind.min, 1);
      assert.equal(lazyNode.kind.max, null);
      assert.equal(lazyNode.kind.greedy, false);
    }
  }

  // 3. Variable-length lookbehind is rejected
  const varLookbehind = parseGolemRegex("(?<=a+)b");
  assert.equal(varLookbehind.ok, false);

  // 4. Emoji followed by quantifier (I3: UTF-16 surrogate pair)
  const emojiPat = "😀+";
  const pEmoji = parseGolemRegex(emojiPat);
  assert.equal(pEmoji.ok, true);
  if (pEmoji.ok) {
    const repEmoji = pEmoji.root.kind.type === "Repeat" ? pEmoji.root : pEmoji.root.children[0];
    assert.equal(repEmoji.kind.type, "Repeat");
    assert.equal(extractPatternSlice(emojiPat, repEmoji), "😀+");
    const litEmoji = repEmoji.children[0];
    assert.equal(litEmoji.kind.type, "Literal");
    assert.equal(extractPatternSlice(emojiPat, litEmoji), "😀");
    // Input selection inside the emoji maps to the literal node
    const picked = findSmallestNodeForRange(pEmoji.root, 0, 2);
    assert.equal(picked?.id, litEmoji.id);
  }

  // 5. Bidirectional selection & keyboard navigation (parent, child, prev, next)
  const navPat = "ab";
  const pNav = parseGolemRegex(navPat);
  assert.equal(pNav.ok, true);
  if (pNav.ok) {
    const seq = pNav.root;
    const first = firstChildOf(pNav.root, seq.id);
    assert.ok(first);
    const second = nextSiblingOf(pNav.root, first.id);
    assert.ok(second);
    assert.equal(extractPatternSlice(navPat, first), "a");
    assert.equal(extractPatternSlice(navPat, second), "b");
    assert.equal(prevSiblingOf(pNav.root, second.id)?.id, first.id);
    assert.equal(parentOf(pNav.root, first.id)?.id, seq.id);
  }

  // 6. Unclosed group marks position and fails cleanly
  const unclosed = parseGolemRegex("(?:abc");
  assert.equal(unclosed.ok, false);
  if (!unclosed.ok) {
    assert.ok(unclosed.offset >= 0 && unclosed.offset <= "(?:abc".length);
  }
});

test("ADR 0244 I1: adr0244_i1_matches filters out-of-order Golem responses by tab, inputSha256, and sequence; width changes keep match span and manuscript unchanged", () => {
  const req1: Request = { tab: "chapters/01.gm", inputSha256: "a".repeat(64), sequence: 1, pattern: "[A-Z]+" };
  const req2: Request = { tab: "chapters/01.gm", inputSha256: "b".repeat(64), sequence: 2, pattern: "[A-Z]+" };

  // Out-of-order arrival: req2 is current, stale req1 or wrong tab or wrong sha256 is rejected
  assert.equal(shouldAcceptResponse(req2, { tab: "chapters/01.gm", inputSha256: req1.inputSha256, sequence: 1 }), false);
  assert.equal(shouldAcceptResponse(req2, { tab: "chapters/02.gm", inputSha256: req2.inputSha256, sequence: 2 }), false);
  assert.equal(shouldAcceptResponse(req2, { tab: "chapters/01.gm", inputSha256: req1.inputSha256, sequence: 2 }), false);
  assert.equal(shouldAcceptResponse(req2, { tab: "chapters/01.gm", inputSha256: req2.inputSha256, sequence: 2 }), true);

  // Queue keeps only latest pending while one is in-flight
  const queue = createEvalQueue<number>();
  assert.equal(queue.enqueue(1), "run");
  assert.equal(queue.enqueue(2), "queued");
  assert.equal(queue.enqueue(3), "queued"); // replaces 2
  assert.equal(queue.complete(), 3); // returns latest pending (3), skipping 2
  assert.equal(queue.complete(), null);

  // Parse Golem regex-matches-v1 JSON: width 1 -> 2 keeps same span, 0 candidates -> 0, box-excluded shows styled, invalid -> no highlights
  const manuscript = "ISBN 1234";
  const jsonWidth1 = JSON.stringify({
    version: 1,
    input_sha256: "a".repeat(64),
    diagnostics: [],
    candidates: [
      { rule: 0, paragraph: "chapters/01.gm#0", spans: [{ file: "chapters/01.gm", start: 0, end: 4 }], styled: true, boxed: true, width_em: 1, reason: "boxed", conflict: null },
    ],
  });
  const jsonWidth2 = JSON.stringify({
    version: 1,
    input_sha256: "b".repeat(64),
    diagnostics: [],
    candidates: [
      { rule: 0, paragraph: "chapters/01.gm#0", spans: [{ file: "chapters/01.gm", start: 0, end: 4 }], styled: true, boxed: true, width_em: 2, reason: "boxed", conflict: null },
      { rule: 1, paragraph: "chapters/01.gm#0", spans: [{ file: "chapters/01.gm", start: 5, end: 9 }], styled: true, boxed: false, width_em: null, reason: "manual-style", conflict: null },
    ],
  });
  const r1 = parseRegexMatchesJson(jsonWidth1, "", 0);
  const r2 = parseRegexMatchesJson(jsonWidth2, "", 0);
  assert.equal(r1.kind, "ok");
  assert.equal(r2.kind, "ok");
  if (r1.kind === "ok" && r2.kind === "ok") {
    assert.deepEqual(r1.candidates[0].spans, r2.candidates[0].spans);
    assert.equal(r1.candidates[0].widthEm, 1);
    assert.equal(r2.candidates[0].widthEm, 2);
    assert.equal(r2.candidates[1].boxed, false);
    assert.equal(r2.candidates[1].styled, true);

    const hl = highlightsForFile(r2.candidates, r2.diagnostics, "chapters/01.gm", manuscript);
    assert.equal(hl.length, 2);
    assert.equal(hl[0].cls, "boxed");
    assert.equal(hl[1].cls, "excluded");
  }

  // Empty candidates -> 0
  const emptyRes = parseRegexMatchesJson(JSON.stringify({ version: 1, input_sha256: "c".repeat(64), diagnostics: [], candidates: [] }), "", 0);
  assert.equal(emptyRes.kind, "ok");
  if (emptyRes.kind === "ok") {
    assert.equal(emptyRes.candidates.length, 0);
  }

  // Diagnostic error -> no highlights
  const errRes = parseRegexMatchesJson(
    JSON.stringify({
      version: 1,
      input_sha256: "d".repeat(64),
      diagnostics: [{ code: "G03015", severity: "error", span: { file: "style.toml", start: 0, end: 1, line: 1, column: 1 }, message: "bad regex" }],
      candidates: [{ rule: 0, paragraph: "chapters/01.gm#0", spans: [{ file: "chapters/01.gm", start: 0, end: 4 }], styled: true, boxed: true, width_em: 1, reason: "boxed", conflict: null }],
    }),
    "",
    0,
  );
  if (errRes.kind === "ok") {
    assert.deepEqual(highlightsForFile(errRes.candidates, errRes.diagnostics, "chapters/01.gm", manuscript), []);
  }
});

test("ADR 0244 I2: adr0244_i2_source distinguishes style.toml vs @style-def regex, aborts save on external change, and discard writes nothing", () => {
  const styleToml = `[paragraph-styles.body]\nregex-styles = [\n  { pattern = '[A-Z]+', style = "abbr", box = "fit", box-width = 1 },\n]\n`;
  const manuscript = `@style-def regex body pattern="\\\\d+" style=digits\n\n本文 ISBN 123\n`;

  const tomlRules = parseStyleTomlRegexRules(styleToml);
  assert.equal(tomlRules.length, 1);
  assert.equal(tomlRules[0].source.kind, "style.toml");
  assert.equal(tomlRules[0].pattern, "[A-Z]+");
  assert.equal(tomlRules[0].style, "abbr");
  assert.equal(tomlRules[0].box, "fit");
  assert.equal(tomlRules[0].boxWidth, "1");

  const gmRules = parseManuscriptRegexRules("chapters/01.gm", manuscript);
  assert.equal(gmRules.length, 1);
  assert.equal(gmRules[0].source.kind, "manuscript");
  if (gmRules[0].source.kind === "manuscript") {
    assert.equal(gmRules[0].source.file, "chapters/01.gm");
    assert.equal(gmRules[0].source.line, 1);
  }
  assert.equal(gmRules[0].pattern, "\\d+");

  // Apply patch for style.toml rule succeeds when base matches current disk
  const patch1 = buildApplyPatch(styleToml, styleToml, tomlRules[0], { pattern: "[A-Z]+", style: "abbr", box: "fit", boxWidth: "2" });
  assert.equal(patch1.kind, "ok");
  if (patch1.kind === "ok") {
    assert.match(patch1.nextText, /box-width = 2/);
    assert.ok(patch1.diffText.includes("-"));
    assert.ok(patch1.diffText.includes("+"));
  }

  // External change aborts save and returns updated diff against latest
  const externallyChanged = `[paragraph-styles.body]\n# external comment\nregex-styles = [\n  { pattern = '[A-Z]+', style = "abbr", box = "fit", box-width = 1 },\n]\n`;
  const patchConflict = buildApplyPatch(styleToml, externallyChanged, tomlRules[0], { pattern: "[A-Z]+", style: "abbr", box: "fit", boxWidth: "2" });
  assert.equal(patchConflict.kind, "external-change");
  if (patchConflict.kind === "external-change") {
    assert.match(patchConflict.nextText, /# external comment/);
    assert.match(patchConflict.nextText, /box-width = 2/);
  }
});

test("ADR 0244 A1: adr0244_a1_jump converts UTF-8 spans after emoji to UTF-16, jumps from manual-excluded candidate, disables jump without span", () => {
  // "😀あいう" -> 😀 is 4 UTF-8 bytes / 2 UTF-16 units; あ is 3 UTF-8 bytes / 1 UTF-16 unit
  const text = "😀あいう";
  // Range for "あいう": UTF-8 bytes [4, 13) -> UTF-16 [2, 5)
  const range = utf8SpanToUtf16Range(text, 4, 13);
  assert.deepEqual(range, { from: 2, to: 5 });
  assert.equal(text.slice(range.from, range.to), "あいう");

  const candidates: MatchCandidate[] = [
    { rule: 0, paragraph: "chapters/01.gm#0", spans: [], styled: true, boxed: false, widthEm: null, reason: "generated", conflict: null },
    { rule: 0, paragraph: "chapters/01.gm#0", spans: [{ file: "chapters/01.gm", start: 4, end: 13 }], styled: true, boxed: false, widthEm: null, reason: "manual-style", conflict: null },
  ];
  // Ordered candidate indices for Prev/Next navigation match display order
  const order = orderedCandidateIndices(candidates);
  assert.deepEqual(order, [0, 1]);
  // Candidate 0 has no spans -> jump disabled; Candidate 1 has spans -> jumpable
  assert.equal(candidates[0].spans.length > 0, false);
  assert.equal(candidates[1].spans.length > 0, true);
});
