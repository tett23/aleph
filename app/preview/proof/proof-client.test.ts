// 「分版」 in its Worker (docs/adr/0325): the order of the requests, the one Worker of a
// webview and what becomes of it when the screen closes, with a fake Worker and a fake clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SPOT_NAMES, inkPdf, onePage, proofProfile, solo, spotsPdf, toggle } from "./fixture.ts";
import { createProofSlot, filesKey, waitText, type ProofFiles, type WorkerEvents } from "./proof-client.ts";
import { createProofHandler, createStopReader, transferOf, type FromWorker, type SeparatedPage, type ToWorker } from "./proof-worker.ts";
import { initialProof, setPaper, type Proof } from "./state.ts";
import { createShemBackend, instantiateProof, type SeparateInput } from "./wasm.ts";

type Sent = Exclude<ToWorker, { type: "open" }>;

/** Workers that record what they are sent and answer only when the test says so. */
const fakes = () => {
  const workers: { sent: ToWorker[]; stops: number[]; terminated: number; events: WorkerEvents }[] = [];
  const clock = { now: 0 };
  let most = 0;
  const live = () => workers.filter((w) => w.terminated === 0).length;
  const slot = createProofSlot({
    now: () => clock.now,
    spawn: (events) => {
      const w = { sent: [] as ToWorker[], stops: [] as number[], terminated: 0, events };
      workers.push(w);
      most = Math.max(most, live());
      return {
        open: (files) => void w.sent.push({ type: "open", ...files, stop: "" }),
        post: (m) => void w.sent.push(m),
        stop: (id) => void w.stops.push(id),
        terminate: () => void w.terminated++,
      };
    },
  });
  const asked = (i = 0): Sent[] => workers[i].sent.filter((m): m is Sent => m.type !== "open");
  const pages = (i = 0) => asked(i).flatMap((m) => (m.type === "separate" ? [m.input.page] : []));
  return { slot, workers, clock, live, most: () => most, asked, pages };
};

const files = (): ProofFiles => ({ wasm: Uint8Array.of(1), pdf: Uint8Array.of(2) });
const input = (page: number): SeparateInput => ({ page, dpi: 144, profile: null });
const keyOf = (page: number) => `${page}/144/intent`;

const pageOf = (page: number): SeparatedPage => ({
  manifest: {
    width: 1, height: 1, page, dpi: 144, pdfSha256: "a".repeat(64), profileSha256: "b".repeat(64),
    plates: ["C", "M", "Y", "K"].map((label) => ({ hex: label, label, detail: label, process: true })),
  },
  planes: [0, 1, 2, 3].map(() => Uint16Array.of(page)),
  approx: null, supportsPaperColor: true, hasMediaWhite: true,
});

/** The answer to the last request a worker was sent. */
const answer = (w: { sent: ToWorker[]; events: WorkerEvents }, mark = 0) => {
  const m = w.sent.at(-1)!;
  assert.notEqual(m.type, "open");
  if (m.type === "separate") w.events.message({ type: "separated", id: m.id, page: pageOf(m.input.page) });
  if (m.type === "confirm") w.events.message({ type: "confirmed", id: m.id, generation: m.proof.generation, frame: { rgba: Uint8Array.of(mark), png: Uint8Array.of(mark) } });
};
const settle = () => new Promise<void>((done) => setImmediate(done));
const noEnd = (text: string) => assert.fail(text);

test("ADR 0325 I1: a Worker that does not answer for 31 seconds leaves the calls returning and the seconds counting", () => {
  const f = fakes();
  const c = f.slot.open("a", files(), noEnd);
  void c.separate(input(0), keyOf(0));
  assert.match(waitText(c.status(), f.clock.now), /^分版しています…（0 秒）/);
  f.clock.now = 31_000;
  assert.match(waitText(c.status(), f.clock.now), /^分版しています…（31 秒）。大きな PDF では数分かかることがあります/);
  void c.confirm(initialProof(4, ""));
  void c.separate(input(1), keyOf(1));
  c.close();
  assert.equal(f.asked().length, 1);
});

test("ADR 0325 I1: the screen's modules do not import what calls shem.wasm", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const name of ["view.ts", "controller.ts", "gpu.ts", "proof-client.ts"]) {
    const source = readFileSync(join(here, name), "utf8");
    assert.doesNotMatch(source, /instantiateProof|createShemBackend|ProofExports|shem_[a-z]+\(/, name);
  }
});

test("ADR 0325 I2: pages 2 and 3 chosen during page 1 drop its result and ask only for page 3", async () => {
  const f = fakes();
  const c = f.slot.open("a", files(), noEnd);
  const got = [0, 1, 2].map((p) => c.separate(input(p), keyOf(p)));
  assert.deepEqual(f.pages(), [0]);
  answer(f.workers[0]);
  assert.deepEqual(f.pages(), [0, 2]);
  answer(f.workers[0]);
  assert.deepEqual((await Promise.all(got)).map((g) => g?.manifest.page ?? null), [null, null, 2]);
  assert.equal(c.status().kind, "idle");
});

test("ADR 0325 I2: going back to the page being separated asks for nothing new and takes its result", async () => {
  const f = fakes();
  const c = f.slot.open("a", files(), noEnd);
  const first = c.separate(input(1), keyOf(1));
  const other = c.separate(input(2), keyOf(2));
  const back = c.separate(input(1), keyOf(1));
  answer(f.workers[0]);
  assert.deepEqual(f.pages(), [1]);
  assert.equal(await first, null);
  assert.equal(await other, null);
  assert.equal((await back)?.manifest.page, 1);
});

test("ADR 0325 I2: a separation that failed can be asked for again with the same input", async () => {
  const f = fakes();
  const c = onePage(f.slot.open("a", files(), noEnd));
  c.at(0);
  f.workers[0].events.message({ type: "failed", id: f.asked()[0].id, message: "no output intent" });
  await settle();
  assert.equal(c.failure(0), "no output intent");
  c.at(0);
  assert.deepEqual(f.pages(), [0], "the page alone does not ask again");
  await c.condition(null);
  answer(f.workers[0]);
  await settle();
  assert.equal(c.of(0)?.separated.manifest.page, 0);
  assert.deepEqual(f.pages(), [0, 0]);
});

test("ADR 0325 I2, I3: three changes during a confirmation drop its pixels and ask once, for the last generation", async () => {
  const f = fakes();
  const c = onePage(f.slot.open("a", files(), noEnd));
  c.at(0);
  answer(f.workers[0]);
  await settle();
  for (let i = 0; i < 3; i++) c.update((p) => toggle(p, 0));
  assert.equal(f.asked().length, 2, "one request waits for its answer");
  answer(f.workers[0], 1);
  await settle();
  assert.equal(c.save(0), null, "the pixels of an earlier generation are not confirmed");
  assert.equal(f.asked().length, 3);
  answer(f.workers[0], 2);
  await settle();
  assert.deepEqual(f.asked().flatMap((m) => (m.type === "confirm" ? [m.proof.generation] : [])), [1, 4]);
  assert.deepEqual(c.save(0), Uint8Array.of(2));
});

test("ADR 0379 I6: a stopped separation gives null at once, and the next request goes when the Worker has answered", async () => {
  const f = fakes();
  const c = f.slot.open("a", files(), noEnd);
  const first = c.separate(input(0), keyOf(0));
  c.stop();
  c.stop();
  assert.equal(await first, null);
  assert.deepEqual(f.workers[0].stops, [f.asked()[0].id], "asked once");
  const again = c.separate(input(0), keyOf(0));
  assert.deepEqual(f.pages(), [0], "one computation at a time");
  f.workers[0].events.message({ type: "failed", id: f.asked()[0].id, message: "stopped by the host" });
  assert.deepEqual(f.pages(), [0, 0], "what was stopped is not taken over");
  answer(f.workers[0]);
  assert.equal((await again)?.manifest.page, 0);
  c.stop();
  assert.equal(f.workers[0].stops.length, 1, "nothing runs");
});

test("ADR 0379 I6: what a closed screen left behind is stopped when the next screen wants another page", async () => {
  const f = fakes();
  const old = f.slot.open("a", files(), noEnd);
  void old.separate(input(0), keyOf(0));
  old.close();
  assert.deepEqual(f.workers[0].stops, [], "the same page would take it over");
  const c = f.slot.open("a", files(), noEnd);
  const given = c.separate(input(5), keyOf(5));
  assert.equal(f.workers[0].stops.length, 1);
  c.stop();
  assert.equal(await given, null);
  const wanted = c.separate(input(9), keyOf(9));
  answer(f.workers[0]);
  assert.deepEqual(f.pages(), [0, 9], "a request that was stopped before it was sent is never sent");
  answer(f.workers[0]);
  assert.equal((await wanted)?.manifest.page, 9);
});

test("ADR 0379 I6: another PDF stops what the closed screen left behind", () => {
  const f = fakes();
  const old = f.slot.open("a", files(), noEnd);
  void old.separate(input(0), keyOf(0));
  old.close();
  f.slot.open("b", files(), noEnd);
  assert.equal(f.workers[0].stops.length, 1);
  assert.equal(f.workers.length, 1, "the new Worker waits for the answer");
});

test("ADR 0379 I6: a page that was already separated when the stop arrived is dropped", async () => {
  const f = fakes();
  const c = f.slot.open("a", files(), noEnd);
  const first = c.separate(input(0), keyOf(0));
  c.stop();
  const next = c.separate(input(5), keyOf(5));
  answer(f.workers[0]);
  assert.equal(await first, null);
  answer(f.workers[0]);
  assert.equal((await next)?.manifest.page, 5);
});

test("ADR 0379 I6: the Worker reads the URL of its own request, every 100 ms at most and for a twentieth of its time", () => {
  let clock = 0;
  let cost = 1;
  let body = "0";
  const read: string[] = [];
  const stop = createStopReader(() => "stop/7", (url) => { read.push(url); clock += cost; return body; }, () => clock);
  assert.equal(stop(), false);
  assert.equal(stop(), false);
  assert.deepEqual(read, ["stop/7"]);
  clock += 100;
  cost = 50;
  assert.equal(stop(), false);
  clock += 999;
  assert.equal(stop(), false);
  assert.equal(read.length, 2);
  clock += 1;
  body = "1";
  assert.equal(stop(), true);
});

test("ADR 0325 I4: closing while nothing is computed ends the Worker at once, and once", async () => {
  const f = fakes();
  const c = f.slot.open("a", files(), noEnd);
  const got = c.separate(input(0), keyOf(0));
  answer(f.workers[0]);
  await got;
  c.close();
  c.close();
  assert.equal(f.workers[0].terminated, 1);
});

test("ADR 0325 I4, I7: closing during a separation keeps the Worker until the answer, which changes nothing", async () => {
  const f = fakes();
  const c = f.slot.open("a", files(), noEnd);
  const got = c.separate(input(0), keyOf(0));
  c.close();
  assert.equal(await got, null, "the closed screen gets no result");
  assert.equal(f.workers[0].terminated, 0);
  answer(f.workers[0]);
  assert.equal(f.workers[0].terminated, 1);
  assert.equal(f.asked().length, 1);
  f.workers[0].events.message({ type: "stopped", reason: "late" });
  assert.equal(f.workers[0].terminated, 1);
});

test("ADR 0325 I4: closing and opening the same PDF three times keeps one Worker and one separation", async () => {
  const f = fakes();
  let c = f.slot.open("a", files(), noEnd);
  void c.separate(input(0), keyOf(0));
  let got: Promise<SeparatedPage | null> = Promise.resolve(null);
  for (let i = 1; i <= 3; i++) {
    f.clock.now = i * 10_000;
    c.close();
    c = f.slot.open("a", files(), noEnd);
    got = c.separate(input(0), keyOf(0));
  }
  assert.match(waitText(c.status(), f.clock.now), /（30 秒）/, "the seconds go on from the first request");
  answer(f.workers[0]);
  assert.equal((await got)?.manifest.page, 0);
  assert.equal(f.workers.length, 1);
  assert.deepEqual(f.pages(), [0]);
  assert.equal(f.workers[0].terminated, 0);
});

test("ADR 0325 I4, I7: a different PDF waits for the old answer, then starts the only Worker", async () => {
  const f = fakes();
  const old = f.slot.open("a", files(), noEnd);
  void old.separate(input(0), keyOf(0));
  old.close();
  const c = f.slot.open("b", files(), noEnd);
  const taken: (SeparatedPage | null)[] = [];
  void c.separate(input(0), keyOf(0)).then((r) => taken.push(r));
  f.clock.now = 12_000;
  assert.equal(waitText(c.status(), f.clock.now), "前の分版の計算が終わるのを待っています…（12 秒）。終わると、この PDF の分版を始めます");
  assert.equal(f.workers.length, 1);
  answer(f.workers[0]);
  await settle();
  assert.equal(taken.length, 0, "the old PDF's result is not taken");
  assert.equal(f.workers[0].terminated, 1);
  assert.equal(f.workers.length, 2);
  assert.equal(f.most(), 1);
  assert.match(waitText(c.status(), f.clock.now), /^分版しています…（0 秒）/);
  answer(f.workers[1]);
  await settle();
  assert.deepEqual(taken.map((r) => r?.manifest.page), [0]);
});

test("ADR 0325 I4: closing while waiting for the old PDF starts no Worker and leaves none", () => {
  const f = fakes();
  const old = f.slot.open("a", files(), noEnd);
  void old.separate(input(0), keyOf(0));
  old.close();
  const c = f.slot.open("b", files(), noEnd);
  void c.separate(input(0), keyOf(0));
  c.close();
  answer(f.workers[0]);
  assert.equal(f.workers.length, 1);
  assert.equal(f.live(), 0);
});

test("ADR 0325 I3, I7: a confirmation of the closed screen is not taken by the one opened after it", async () => {
  const f = fakes();
  const first = onePage(f.slot.open("a", files(), noEnd));
  first.at(0);
  answer(f.workers[0]);
  await settle();
  assert.equal(f.asked().at(-1)?.type, "confirm");
  first.close();
  const second = onePage(f.slot.open("a", files(), noEnd));
  second.at(0);
  answer(f.workers[0], 1);
  await settle();
  assert.equal(second.of(0), null);
  answer(f.workers[0]);
  await settle();
  assert.equal(second.save(0), null, "generation 1 of the closed screen does not confirm this one's");
  answer(f.workers[0], 2);
  await settle();
  assert.deepEqual(second.save(0), Uint8Array.of(2));
});

test("ADR 0325 I6: a Worker that stops ends the wait with the reason and the next step, on the first and a later page", async () => {
  for (const earlier of [0, 1]) for (const how of ["message", "event"] as const) {
    const f = fakes();
    const ends: string[] = [];
    const c = f.slot.open("a", files(), (text) => ends.push(text));
    if (earlier) { void c.separate(input(0), keyOf(0)); answer(f.workers[0]); }
    const got = c.separate(input(1), keyOf(1));
    if (how === "message") f.workers[0].events.message({ type: "stopped", reason: "unreachable" });
    else f.workers[0].events.fail("unreachable");
    assert.equal(await got, null);
    assert.equal(c.status().kind, "idle");
    assert.deepEqual(ends, ["error[A03063]: 分版の処理が途中で止まったため、分版を表示できません。「通常表示に戻る」を押してから、もう一度「分版」を押してください（unreachable）"]);
    c.close();
    assert.equal(f.workers[0].terminated, 1);
    f.slot.open("a", files(), noEnd);
    assert.equal(f.workers.length, 2, "opening again starts a new Worker");
  }
});

test("ADR 0325 I6: a shem.wasm that cannot be used ends the wait with its own text", async () => {
  const f = fakes();
  const ends: string[] = [];
  const c = f.slot.open("a", files(), (text) => ends.push(text));
  const got = c.separate(input(0), keyOf(0));
  f.workers[0].events.message({ type: "unusable", message: "足りない関数" });
  assert.equal(await got, null);
  assert.deepEqual(ends, ["足りない関数"]);
  assert.equal(f.live(), 0);
});

test("ADR 0325 I4: the same path with other bytes, or another shem.wasm, is another PDF", async () => {
  const a = await filesKey(files());
  assert.equal(a, await filesKey(files()));
  assert.notEqual(a, await filesKey({ ...files(), pdf: Uint8Array.of(3) }));
  assert.notEqual(a, await filesKey({ ...files(), wasm: Uint8Array.of(3) }));
});

const bundled = join(dirname(fileURLToPath(import.meta.url)), "../../../src-tauri/resources/shem.wasm");
const wasmBytes = () => new Uint8Array(readFileSync(process.env.ALEPH_TEST_SHEM_WASM || (existsSync(bundled) ? bundled : assert.fail("ALEPH_TEST_SHEM_WASM or src-tauri/resources/shem.wasm is required"))));

test("ADR 0325 I5: the plates, the pixels and the PNG through the Worker are the bytes of a direct call", async () => {
  for (const [pdf, plates, profile] of [[inkPdf, 4, null], [spotsPdf, 4 + SPOT_NAMES.length, proofProfile()]] as const) {
    const r = await instantiateProof(wasmBytes());
    assert.ok("exports" in r);
    const direct = createShemBackend(r.exports, pdf());
    const manifest = direct.separate({ page: 0, dpi: 72, profile });
    assert.equal(manifest.plates.length, plates);
    const handle = createProofHandler();
    // as the messages arrive: cloned, with the buffers moved
    const send = async (msg: ToWorker): Promise<FromWorker | null> => {
      const out = await handle(structuredClone(msg, { transfer: transferOf(msg) }));
      return out && structuredClone(out, { transfer: transferOf(out) });
    };
    assert.equal(await send({ type: "open", wasm: wasmBytes(), pdf: pdf(), stop: "" }), null);
    const s = await send({ type: "separate", id: 1, input: { page: 0, dpi: 72, profile } });
    assert.ok(s?.type === "separated", JSON.stringify(s));
    assert.equal(s.id, 1);
    assert.deepEqual(s.page.manifest, manifest);
    assert.deepEqual(s.page.planes, manifest.plates.map((_, i) => direct.plane(i)));
    assert.deepEqual(s.page.approx, direct.approximation());
    assert.ok(s.page.approx && s.page.approx.length > 0);
    assert.equal(s.page.hasMediaWhite, direct.hasMediaWhite());
    assert.equal(s.page.supportsPaperColor, direct.supportsPaperColor());
    const base = initialProof(plates, manifest.profileSha256);
    const settings: Proof[] = [base, solo(base, 3), setPaper(base, true)];
    for (const [i, proof] of settings.entries()) {
      const c = await send({ type: "confirm", id: 2 + i, proof });
      assert.ok(c?.type === "confirmed", JSON.stringify(c));
      assert.deepEqual(c.frame, direct.confirm(proof));
      assert.equal(c.generation, proof.generation);
    }
  }
});

test("ADR 0325 I6: bytes that are not WebAssembly are unusable, and a trap stops the Worker", async () => {
  const handle = createProofHandler();
  const out = await handle({ type: "open", wasm: Uint8Array.of(1), pdf: Uint8Array.of(1), stop: "" });
  assert.equal(out?.type, "unusable");
  assert.equal(await handle({ type: "separate", id: 1, input: input(0) }), null);
  const trapping = createProofHandler(async () => ({
    backend: () => ({ separate: () => { throw new WebAssembly.RuntimeError("unreachable"); } }) as never,
  }));
  await trapping({ type: "open", wasm: Uint8Array.of(1), pdf: Uint8Array.of(1), stop: "" });
  assert.deepEqual(await trapping({ type: "separate", id: 1, input: input(0) }), { type: "stopped", reason: "unreachable" });
  const failing = createProofHandler(async () => ({
    backend: () => ({ separate: () => { throw new Error("no output intent"); } }) as never,
  }));
  await failing({ type: "open", wasm: Uint8Array.of(1), pdf: Uint8Array.of(1), stop: "" });
  assert.deepEqual(await failing({ type: "separate", id: 1, input: input(0) }), { type: "failed", id: 1, message: "no output intent" });
});
