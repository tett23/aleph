import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_PLATES, contextLost, initialProof, onlyPlate, platesShown, receive, saveable, separationKey, setBlack, setPaper, setPaperColor, setSpace, showPlates,
  startSession, togglePlate,
} from "./state.ts";
import { showAll, solo, toggle } from "./fixture.ts";

const key = { pdfSha256: "a".repeat(64), page: 0, dpi: 144, profileSha256: "b".repeat(64) };

test("ADR 0243 I1: the separation key holds only the PDF, the page, the dpi and the print condition", () => {
  const session = startSession(key, 6);
  const changed = [toggle, solo].reduce((p, f) => f(p, 2), session.proof);
  const shown = setSpace(setPaper(showAll(changed), true), "display-p3");
  assert.equal(separationKey(key), session.key);
  assert.notEqual(shown.generation, session.proof.generation);
  assert.equal(separationKey({ ...key, dpi: 145 }) === session.key, false);
  assert.equal(separationKey({ ...key, profileSha256: "c".repeat(64) }) === session.key, false);
});

test("ADR 0243 I1: the first display shows every plate in sRGB with paper white and black ink off", () => {
  const proof = initialProof(5, "b".repeat(64));
  assert.deepEqual(proof.visible, [true, true, true, true, true]);
  assert.equal(proof.space, "srgb");
  assert.equal(proof.paper, false);
  assert.equal(proof.black, false);
  assert.equal(proof.finish, false);
  assert.equal(proof.limitPercent, null);
});

test("ADR 0243 I1: hiding every plate leaves only the paper", () => {
  const all = [0, 1, 2, 3].reduce((p, i) => toggle(p, i), initialProof(4, ""));
  assert.deepEqual(all.visible, [false, false, false, false]);
  assert.deepEqual(showAll(all).visible, [true, true, true, true]);
  assert.deepEqual(solo(all, 2).visible, [false, false, true, false]);
});

test("ADR 0243 I1: paper white fixes black ink on, and turning it off restores the earlier choice", () => {
  const off = initialProof(4, "");
  const paper = setPaper(off, true);
  assert.equal(paper.black, true);
  assert.equal(setBlack(paper, false).black, true, "black ink stays on under paper white");
  assert.equal(setPaper(paper, false).black, false);
  const blackFirst = setPaper(setPaper(setBlack(off, true), true), false);
  assert.equal(blackFirst.black, true);
});

test("ADR 0243 I1: hiding a white-ink plate does not change paper white", () => {
  const paper = setPaper(initialProof(5, ""), true);
  const hidden = toggle(paper, 4);
  assert.equal(hidden.paper, true);
  assert.equal(hidden.black, true);
});

test("ADR 0243 I2: adr0243_i2_stale ignores a confirmation of an earlier generation", () => {
  let s = startSession(key, 4);
  const first = s.proof.generation;
  s = { ...s, proof: toggle(s.proof, 0) };
  const second = s.proof.generation;
  // notifications in reverse order: the newer one first, then the older one
  s = receive(s, { kind: "confirmed", generation: second, bytes: Uint8Array.of(2) });
  s = receive(s, { kind: "confirmed", generation: first, bytes: Uint8Array.of(1) });
  assert.deepEqual(saveable(s), Uint8Array.of(2));
  // a confirmation that arrives after the display moved on cannot be saved
  s = { ...s, proof: toggle(s.proof, 0) };
  s = receive(s, { kind: "confirmed", generation: second, bytes: Uint8Array.of(2) });
  assert.equal(saveable(s), null);
});

test("ADR 0243 I2: an approximate preview and a failure cannot be saved", () => {
  let s = startSession(key, 4);
  assert.equal(saveable(s), null);
  s = receive(s, { kind: "failed", generation: s.proof.generation, message: "x" });
  assert.equal(saveable(s), null);
  assert.equal(s.pixels.kind, "failed");
});

test("ADR 0243 I2: a lost GPU context drops the confirmed frame and asks for a redraw", () => {
  let s = startSession(key, 4);
  s = receive(s, { kind: "confirmed", generation: s.proof.generation, bytes: Uint8Array.of(9) });
  assert.ok(saveable(s));
  const lost = contextLost(s);
  assert.equal(saveable(lost), null);
  assert.ok(lost.proof.generation > s.proof.generation);
  assert.equal(lost.pixels.kind, "preview");
  // the old generation's confirmation is stale after the loss
  assert.equal(saveable(receive(lost, { kind: "confirmed", generation: s.proof.generation, bytes: Uint8Array.of(9) })), null);
});

test("ADR 0284 I1: changing paperColorXyzD50 advances generation without changing separationKey", () => {
  const session = startSession(key, 4);
  assert.equal(session.proof.paperColorXyzD50, null);
  const withColor = setPaperColor(session.proof, [0.95, 0.92, 0.72]);
  assert.ok(withColor.generation > session.proof.generation);
  assert.ok(withColor.paperColorXyzD50 !== null);
  assert.ok(Math.abs(withColor.paperColorXyzD50[0] - 0.95) < 1e-9);
  assert.ok(Math.abs(withColor.paperColorXyzD50[1] - 0.92) < 1e-9);
  assert.ok(Math.abs(withColor.paperColorXyzD50[2] - 0.72) < 1e-9);
  assert.equal(separationKey(key), session.key);
  // setting the same color keeps the generation
  assert.equal(setPaperColor(withColor, [0.95, 0.92, 0.72]).generation, withColor.generation);
  // resetting to null advances generation
  const cleared = setPaperColor(withColor, null);
  assert.ok(cleared.generation > withColor.generation);
  assert.equal(cleared.paperColorXyzD50, null);
});

const named = (...names: string[]) => names.map((hex) => ({ hex }));

test("ADR 0379 I3: a plate alone stays alone on a page with other plates, and leaves the paper on a page without it", () => {
  const alone = onlyPlate("s");
  assert.deepEqual(platesShown(alone, named("c", "m", "s")), [false, false, true]);
  assert.deepEqual(platesShown(alone, named("s", "c")), [true, false]);
  assert.deepEqual(platesShown(alone, named("c", "m")), [false, false]);
  assert.deepEqual(platesShown(togglePlate(alone, "c"), named("c", "m", "s")), [true, false, true]);
  assert.deepEqual(platesShown(ALL_PLATES, named("c", "m", "s")), [true, true, true]);
});

test("ADR 0379 I3: a hidden plate is hidden by its name wherever it is, and the plates not seen before are shown", () => {
  const hidden = togglePlate(ALL_PLATES, "s");
  assert.deepEqual(platesShown(hidden, named("c", "s", "t")), [true, false, true]);
  assert.deepEqual(platesShown(hidden, named("s", "u")), [false, true]);
  assert.deepEqual(platesShown(togglePlate(hidden, "s"), named("c", "s")), [true, true]);
});

test("ADR 0379 I3: plates shown as they were keep the generation", () => {
  const proof = initialProof(2, "");
  assert.equal(showPlates(proof, [true, true]), proof);
  assert.equal(showPlates(proof, [true, false]).generation, proof.generation + 1);
});
