// The soft proof against a real shem.wasm (docs/adr/0243). No release of shem has the
// API of shem ADR 0086 yet, so the tests that need it run only when ALEPH_TEST_SHEM_WASM
// names a shem.wasm built from shem's main branch (scripts/ci/build-wasm.sh there).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createProofController } from "./controller.ts";
import { SPOT_NAMES, proofProfile, spotsPdf } from "./fixture.ts";
import { initialProof, setBlack, setPaper, setSpace, solo, toggle, type Proof } from "./state.ts";
import { createShemBackend, instantiateProof, missingProofExports } from "./wasm.ts";
import { PROOF_UNAVAILABLE } from "./messages.ts";

const path = process.env.ALEPH_TEST_SHEM_WASM ?? "";
const skip = path ? false : "ALEPH_TEST_SHEM_WASM does not name a shem.wasm with the soft-proof API";
const wasm = () => readFileSync(path);

// a module that exports only its memory, like the shem.wasm of a release before shem ADR 0086
const OLD = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 10, 1, 6, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 2, 0);

test("ADR 0243 I1: a shem.wasm without the soft-proof API is refused with what happened and what to do", async () => {
  const exports = (await WebAssembly.instantiate(OLD)).instance.exports;
  assert.ok(missingProofExports(exports).includes("shem_proof_prepare"));
  const r = await instantiateProof(OLD);
  assert.ok("error" in r);
  assert.match(r.error, /分版を表示できません/);
  assert.match(r.error, /shem ADR 0086/);
  assert.equal(PROOF_UNAVAILABLE.length > 0, true);
});

const spotPlate = (names: string[], pdfName: string) => names.indexOf(pdfName.replace("#20", " "));

test("ADR 0243 I1: adr0243_i1_spots shows four spots of one alternate colour one at a time", { skip }, async () => {
  const r = await instantiateProof(wasm());
  assert.ok("exports" in r, "error" in r ? r.error : "");
  const backend = createShemBackend(r.exports, spotsPdf());
  const manifest = backend.separate({ page: 0, dpi: 72, profile: proofProfile() });
  const names = manifest.plates.map((p) => p.label);
  assert.deepEqual(names.slice(4), ["SPOT", "Spot", "Spot ", "spot"], "one row per name, in byte order");
  for (const [square, pdfName] of SPOT_NAMES.entries()) {
    const plate = spotPlate(names, pdfName);
    assert.ok(plate >= 4, pdfName);
    const samples = backend.plane(plate);
    // the plate is full in its own square and empty in the others
    for (let x = 0; x < 40; x++) assert.equal(samples[5 * 40 + x], Math.floor(x / 10) === square ? 65535 : 0, `${pdfName} at ${x}`);
    const frame = backend.confirm(solo(initialProof(manifest.plates.length, manifest.profileSha256), plate));
    const at = (x: number) => [...frame.rgba.subarray((5 * 40 + x) * 4, (5 * 40 + x) * 4 + 3)];
    const blank = at(((square + 1) % 4) * 10 + 5);
    assert.notDeepEqual(at(square * 10 + 5), blank, `${pdfName} shows only in its square`);
  }
});

test("ADR 0243 I1: adr0243_i1_planes separates once while only the display changes", { skip }, async () => {
  const r = await instantiateProof(wasm());
  assert.ok("exports" in r);
  const backend = createShemBackend(r.exports, spotsPdf());
  let separations = 0;
  const counted = { ...backend, separate: (input: Parameters<typeof backend.separate>[0]) => (separations++, backend.separate(input)) };
  const c = createProofController(counted, { schedule: (f) => f() });
  await c.open({ page: 0, dpi: 72, profile: proofProfile() });
  const before = backend.plane(4).slice();
  c.update((p) => toggle(p, 4));
  c.update((p) => setPaper(p, true));
  c.update((p) => setSpace(p, "display-p3"));
  c.update((p) => solo(p, 5));
  await c.open({ page: 0, dpi: 72, profile: proofProfile() });
  assert.equal(separations, 1);
  assert.deepEqual(backend.plane(4), before);
  await c.open({ page: 0, dpi: 36, profile: proofProfile() });
  assert.equal(separations, 2, "a new dpi separates again");
});

test("ADR 0243 A1: adr0243_a1_png saves the bytes of shem's confirmed output for each setting", { skip }, async () => {
  const r = await instantiateProof(wasm());
  const direct = await instantiateProof(wasm());
  assert.ok("exports" in r && "exports" in direct);
  const c = createProofController(createShemBackend(r.exports, spotsPdf()), { schedule: (f) => f() });
  await c.open({ page: 0, dpi: 72, profile: proofProfile() });
  const reference = createShemBackend(direct.exports, spotsPdf());
  reference.separate({ page: 0, dpi: 72, profile: proofProfile() });
  const count = c.state()!.proof.visible.length;
  const settings: Array<(p: Proof) => Proof> = [];
  for (const paper of [false, true]) for (const black of [false, true]) for (const shown of [null, 4, 6]) {
    settings.push((p) => {
      const base = shown === null ? { ...p, visible: p.visible.map(() => true) } : solo(p, shown);
      return setPaper(setBlack(setPaper(base, false), black), paper);
    });
  }
  for (const change of settings) {
    c.update(change);
    const s = c.state()!;
    const saved = c.save();
    assert.ok(saved, "a confirmed frame can be saved");
    const expected = reference.confirm(s.proof).png;
    assert.deepEqual(saved, expected);
    assert.equal(s.proof.visible.length, count);
  }
});
