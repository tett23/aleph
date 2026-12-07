// Finding variant characters (docs/adr/0192): what one character is, the edit a
// candidate makes, and what the panel shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyVariant, CANNOT_SET, NONE_FOUND, NOT_ONE, oneCharacter, panelModel, startVariants, type Candidate } from "./variants.ts";

const KUDZU = "葛";
const E0100 = String.fromCodePoint(0xE0100);
const E0101 = String.fromCodePoint(0xE0101);

test("ADR 0192 I4: one character is a base and at most one selector", () => {
  assert.deepEqual(oneCharacter(KUDZU), { base: KUDZU, selector: null });
  assert.deepEqual(oneCharacter(KUDZU + E0100), { base: KUDZU, selector: E0100 });
  assert.deepEqual(oneCharacter("𠀋"), { base: "𠀋", selector: null }, "a character beyond the BMP");
  assert.deepEqual(oneCharacter("葛︀"), { base: KUDZU, selector: "︀" });
  assert.equal(oneCharacter(""), null);
  assert.equal(oneCharacter("葛城"), null);
  assert.equal(oneCharacter(KUDZU + E0100 + E0101), null, "two selectors");
  assert.equal(oneCharacter(E0100), null, "a selector alone");
});

test("ADR 0192 I4: the panel does not open without one character", () => {
  assert.deepEqual(startVariants("葛城"), { message: NOT_ONE });
  assert.deepEqual(startVariants(""), { message: NOT_ONE });
  assert.deepEqual(startVariants(KUDZU), { one: { base: KUDZU, selector: null } });
});

const ivd = (selector: number, renderable: boolean | null = true): Candidate => ({ kind: "ivd", selector, renderable });
const unihan = (char: string, renderable: boolean | null = true): Candidate => ({ kind: "unihan", char: char.codePointAt(0)!, renderable });

test("ADR 0192 I1, I2: an IVD candidate replaces the character with the base and its selector", () => {
  const text = "朝の葛" + E0100 + "の葉";
  const from = 2, to = 2 + (KUDZU + E0100).length;
  const one = oneCharacter(text.slice(from, to))!;
  const after = applyVariant(text, { from, to }, one, ivd(0xE0101));
  assert.equal(after, "朝の葛" + E0101 + "の葉");
  const replaced = [...after.slice(from, after.length - 2)].map(c => c.codePointAt(0));
  assert.deepEqual(replaced, [0x845B, 0xE0101], "the base and one new selector, in this order");
});

test("ADR 0192 I1, I2: a Unihan candidate replaces the character, selector and all, with another character", () => {
  const text = "葛" + E0100 + "と龍";
  const one = oneCharacter(text.slice(0, 3))!;
  assert.equal(applyVariant(text, { from: 0, to: 3 }, one, unihan("竜")), "竜と龍");
  const plain = "の龍の";
  assert.equal(applyVariant(plain, { from: 1, to: 2 }, oneCharacter("龍")!, unihan("竜")), "の竜の");
});

test("ADR 0192 I5: no candidates says none were found", () => {
  assert.deepEqual(panelModel(oneCharacter("あ")!, []), { message: NONE_FOUND });
});

test("ADR 0192 I3, I5: every candidate is listed; only those the font cannot set are faint", () => {
  const one = oneCharacter(KUDZU)!;
  const model = panelModel(one, [ivd(0xE0100), ivd(0xE0103, false), unihan("竜", false), unihan("龍")]);
  assert.ok("items" in model);
  assert.deepEqual(model.items.map(i => [i.text, i.faint, i.note]), [
    [KUDZU + E0100, false, ""],
    [KUDZU + String.fromCodePoint(0xE0103), true, CANNOT_SET],
    ["竜", true, CANNOT_SET],
    ["龍", false, ""],
  ]);
  assert.deepEqual(model.items.map(i => i.label), ["U+845B U+E0100", "U+845B U+E0103", "U+7ADC", "U+9F8D"]);
});

test("ADR 0192 I3: without a specimen font nothing is faint", () => {
  const model = panelModel(oneCharacter(KUDZU)!, [ivd(0xE0100, null), unihan("竜", null)]);
  assert.ok("items" in model);
  assert.deepEqual(model.items.map(i => i.faint), [false, false]);
});
