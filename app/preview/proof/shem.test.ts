// The soft proof against a real shem.wasm (docs/adr/0243): uses ALEPH_TEST_SHEM_WASM
// when set, or the bundled src-tauri/resources/shem.wasm from tools.versions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createProofController } from "./controller.ts";
import { SPOT_NAMES, proofProfile, spotsPdf } from "./fixture.ts";
import { initialProof, setBlack, setPaper, setPaperColor, setSpace, solo, toggle, type Proof } from "./state.ts";
import { createShemBackend, hasPaperProofExtension, instantiateProof, missingProofExports, type Backend, type ProofExports } from "./wasm.ts";
import { PAPER_COLOR_UNAVAILABLE, PROOF_UNAVAILABLE } from "./messages.ts";

const defaultWasmPath = join(dirname(fileURLToPath(import.meta.url)), "../../../src-tauri/resources/shem.wasm");
const path = process.env.ALEPH_TEST_SHEM_WASM || (existsSync(defaultWasmPath) ? defaultWasmPath : "");
const wasm = () => {
  assert.ok(path, "ALEPH_TEST_SHEM_WASM or src-tauri/resources/shem.wasm is required");
  return readFileSync(path);
};

/** `backend` answering as the Worker does (docs/adr/0325), and the wait for its answers. */
const later = (backend: Backend) => ({
  separate: async (input: Parameters<Backend["separate"]>[0]) => {
    const manifest = backend.separate(input);
    return { manifest, planes: [], approx: null, supportsPaperColor: backend.supportsPaperColor(), hasMediaWhite: backend.hasMediaWhite() };
  },
  confirm: async (proof: Proof) => backend.confirm(proof),
  close: () => backend.close(),
});
const settle = () => new Promise<void>((done) => setImmediate(done));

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

test("ADR 0243 I1: adr0243_i1_spots shows four spots of one alternate colour one at a time", async () => {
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

test("ADR 0243 I1: adr0243_i1_planes separates once while only the display changes", async () => {
  const r = await instantiateProof(wasm());
  assert.ok("exports" in r);
  const backend = createShemBackend(r.exports, spotsPdf());
  let separations = 0;
  const counted = { ...backend, separate: (input: Parameters<typeof backend.separate>[0]) => (separations++, backend.separate(input)) };
  const c = createProofController(later(counted), { schedule: (f) => f() });
  await c.open({ page: 0, dpi: 72, profile: proofProfile() });
  const before = backend.plane(4).slice();
  c.update((p) => toggle(p, 4));
  c.update((p) => setPaper(p, true));
  c.update((p) => setSpace(p, "display-p3"));
  c.update((p) => solo(p, 5));
  await settle();
  await c.open({ page: 0, dpi: 72, profile: proofProfile() });
  assert.equal(separations, 1);
  assert.deepEqual(backend.plane(4), before);
  await c.open({ page: 0, dpi: 36, profile: proofProfile() });
  assert.equal(separations, 2, "a new dpi separates again");
});

test("ADR 0243 A1: adr0243_a1_png saves the bytes of shem's confirmed output for each setting", async () => {
  const r = await instantiateProof(wasm());
  const direct = await instantiateProof(wasm());
  assert.ok("exports" in r && "exports" in direct);
  const c = createProofController(later(createShemBackend(r.exports, spotsPdf())), { schedule: (f) => f() });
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
    await settle();
    const s = c.state()!;
    const saved = c.save();
    assert.ok(saved, "a confirmed frame can be saved");
    const expected = reference.confirm(s.proof).png;
    assert.deepEqual(saved, expected);
    assert.equal(s.proof.visible.length, count);
  }
});

const createMockExports = (withPaperExt: boolean, hasMediaWhite = 1): ProofExports & {
  getLastRender: () => { flags: number; xyz: number[] | null };
  getPrepareCalls: () => number;
} => {
  const memory = new WebAssembly.Memory({ initial: 4 });
  const encoder = new TextEncoder();
  const manifestBytes = encoder.encode(JSON.stringify({
    width: 2,
    height: 2,
    page: 0,
    dpi: 72,
    pdfSha256: "a".repeat(64),
    profileSha256: "b".repeat(64),
    plates: ["4379616e", "4d6167656e7461", "59656c6c6f77", "426c61636b"],
  }));
  let nextPtr = 1024;
  const rgbaOffset = 64;
  const pngOffset = 128;
  const manifestOffset = 256;
  new Uint8Array(memory.buffer, manifestOffset, manifestBytes.length).set(manifestBytes);
  const state = {
    lastRender: { flags: 0, xyz: null as number[] | null },
    prepareCalls: 0,
  };
  const base: ProofExports = {
    memory,
    shem_alloc: (len) => {
      const ptr = nextPtr;
      nextPtr += Math.max(len, 8);
      return ptr;
    },
    shem_free: () => {},
    shem_open: () => 1,
    shem_close: () => {},
    shem_error_ptr: () => 0,
    shem_error_len: () => 0,
    shem_proof_prepare: () => {
      state.prepareCalls++;
      return 1;
    },
    shem_proof_manifest_ptr: () => manifestOffset,
    shem_proof_manifest_len: () => manifestBytes.length,
    shem_proof_plane_ptr: () => 0,
    shem_proof_render: (_doc, _ptr, _len, flags) => {
      state.lastRender = { flags, xyz: null };
      new Uint8Array(memory.buffer, rgbaOffset, 16).fill(flags);
      return 1;
    },
    shem_proof_encode: (_doc, _gen) => {
      const tag = state.lastRender.xyz ? Math.round(state.lastRender.xyz[0] * 100) : state.lastRender.flags;
      new Uint8Array(memory.buffer, pngOffset, 8).set([0x89, 0x50, 0x4e, 0x47, tag & 0xff, 0, 0, 0]);
      return 1;
    },
    shem_proof_bytes_ptr: (_doc, _gen, png) => (png ? pngOffset : rgbaOffset),
    shem_proof_bytes_len: (_doc, _gen, png) => (png ? 8 : 16),
    shem_proof_approx_prepare: () => 1,
    shem_proof_approx_ptr: () => 0,
    shem_proof_approx_len: () => 0,
  };
  if (withPaperExt) {
    base.shem_proof_has_media_white = () => hasMediaWhite;
    base.shem_proof_render_paper_xyz = (_doc, _ptr, _len, flags, _space, xyzPtr) => {
      const view = new DataView(memory.buffer, xyzPtr, 24);
      const readQ32 = (i: number) => Number(view.getBigInt64(i * 8, true)) / 2 ** 32;
      const xyz = [readQ32(0), readQ32(1), readQ32(2)];
      state.lastRender = { flags, xyz };
      new Uint8Array(memory.buffer, rgbaOffset, 16).fill(Math.round(xyz[0] * 100) & 0xff);
      return 2;
    };
  }
  return Object.assign(base, {
    getLastRender: () => state.lastRender,
    getPrepareCalls: () => state.prepareCalls,
  });
};

test("ADR 0284 I1, I2: older shem.wasm without paper extension still runs and disables explicit paper white with reason", () => {
  const oldExports = createMockExports(false);
  assert.equal(hasPaperProofExtension(oldExports), false);
  assert.match(PAPER_COLOR_UNAVAILABLE, /shem ADR 0110/);
  const backend = createShemBackend(oldExports, Uint8Array.of(1, 2, 3));
  assert.equal(backend.supportsPaperColor(), false);
  const manifest = backend.separate({ page: 0, dpi: 72, profile: null });
  const ok = backend.confirm(setPaper(initialProof(manifest.plates.length, manifest.profileSha256), true));
  assert.equal(ok.rgba[0], 3);
  assert.throws(
    () => backend.confirm(setPaperColor(setPaper(initialProof(manifest.plates.length, manifest.profileSha256), true), [0.95, 0.92, 0.72])),
    /shem ADR 0110/,
  );
});

test("ADR 0284 I1: 用紙色の変更で分版を再利用する", async () => {
  const ex = createMockExports(true);
  assert.equal(hasPaperProofExtension(ex), true);
  const backend = createShemBackend(ex, Uint8Array.of(1, 2, 3));
  let separateCalls = 0;
  const counted = {
    ...backend,
    separate: (input: Parameters<typeof backend.separate>[0]) => {
      separateCalls++;
      return backend.separate(input);
    },
  };
  const c = createProofController(later(counted), { schedule: (f) => f() });
  const profile = Uint8Array.of(10, 20, 30);
  await c.open({ page: 0, dpi: 72, profile });
  const keyBefore = c.key();
  assert.equal(separateCalls, 1);
  assert.equal(ex.getPrepareCalls(), 1);

  c.update((p) => setPaper(p, true));
  c.update((p) => setPaperColor(p, [0.95, 0.92, 0.72]));
  assert.equal(separateCalls, 1);
  assert.equal(ex.getPrepareCalls(), 1);
  assert.equal(c.key(), keyBefore);
  await settle();
  assert.ok(c.save());

  c.update((p) => setPaperColor(p, null));
  await settle();
  assert.equal(separateCalls, 1);
  assert.equal(ex.getPrepareCalls(), 1);
  assert.equal(c.key(), keyBefore);
});

test("ADR 0284 I1: shem_proof_has_media_white == 0 falls back to no-paper-white mode unless explicit color is set", () => {
  const ex = createMockExports(true, 0);
  const backend = createShemBackend(ex, Uint8Array.of(1, 2, 3));
  const manifest = backend.separate({ page: 0, dpi: 72, profile: null });
  assert.equal(backend.hasMediaWhite(), false);
  const proof = setPaper(initialProof(manifest.plates.length, manifest.profileSha256), true);
  backend.confirm(proof);
  // paper bit (1) is dropped because media white is missing, black bit (2) remains
  assert.equal(ex.getLastRender().flags, 2);
  assert.equal(ex.getLastRender().xyz, null);
});

test("ADR 0284 I2: 明示の紙白 XYZ が確定 PNG に反映される", async () => {
  // Mock check
  const ex = createMockExports(true);
  const backend = createShemBackend(ex, Uint8Array.of(1, 2, 3));
  const c = createProofController(later(backend), { schedule: (f) => f() });
  await c.open({ page: 0, dpi: 72, profile: null });
  const cream: [number, number, number] = [0.95, 0.92, 0.72];
  c.update((p) => setPaperColor(setPaper(p, true), cream));
  await settle();
  const saved = c.save();
  assert.ok(saved);
  assert.deepEqual(ex.getLastRender().xyz, [
    Math.round(cream[0] * 2 ** 32) / 2 ** 32,
    Math.round(cream[1] * 2 ** 32) / 2 ** 32,
    Math.round(cream[2] * 2 ** 32) / 2 ** 32,
  ]);
  assert.equal(ex.getLastRender().flags, 3);

  // Real shem.wasm check
  const r = await instantiateProof(wasm());
  const direct = await instantiateProof(wasm());
  assert.ok("exports" in r && "exports" in direct);
  const realBackend = createShemBackend(r.exports, spotsPdf());
  const rc = createProofController(later(realBackend), { schedule: (f) => f() });
  await rc.open({ page: 0, dpi: 72, profile: proofProfile() });
  if (realBackend.supportsPaperColor()) {
    rc.update((p) => setPaperColor(setPaper(p, true), cream));
    await settle();
    const pngBytes = rc.save();
    assert.ok(pngBytes);

    const dEx = direct.exports;
    const dBackend = createShemBackend(dEx, spotsPdf());
    dBackend.separate({ page: 0, dpi: 72, profile: proofProfile() });
    const directPng = dBackend.confirm(setPaperColor(setPaper(initialProof(rc.manifest()!.plates.length, rc.manifest()!.profileSha256), true), cream)).png;
    assert.deepEqual(pngBytes, directPng);
  }
});
