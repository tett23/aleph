// The ink readout under the pointer in the page preview (docs/adr/0323).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inkPdf } from "./fixture.ts";
import { densityAt, type PlateRole } from "./ink.ts";
import {
  CACHE_LIMIT, OFF, SEPARATING, TRIM_UNMAPPED, hitAt, labelPlace, point, readoutLines, readoutText, receive, setPdf, trimOffset, turnOn, withRoles,
  type Key, type ReadoutState, type Separated,
} from "./readout.ts";
import { createSeparator, type FromWorker, type ToWorker } from "./readout-worker.ts";
import type { LayoutIndex, Rect } from "../layout-map.ts";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const key = (page: number, pdfSha256 = SHA_A, dpi = 200): Key => ({ pdfSha256, page, dpi });

/** A separated page whose plates hold `bytes` bytes in all, without allocating them. */
const sized = (k: Key, bytes: number): Separated => ({
  kind: "ready", key: k, width: 1, height: 1, labels: ["C"], roles: [null], note: "",
  planes: [{ byteLength: bytes, length: bytes / 2 } as unknown as Uint16Array],
});

/** A fake Worker that only counts what it is asked to separate. */
const fakeWorker = () => {
  const asked: Key[] = [];
  return { asked, post: (k: Key | null) => { if (k) asked.push(k); } };
};

const pointAt = (s: ReadoutState, k: Key, worker: ReturnType<typeof fakeWorker>): ReadoutState => {
  const r = point(s, k);
  worker.post(r.request);
  return r.state;
};

test("ADR 0323 I1: while the button is off, 100 pointer moves ask the Worker for no separation", () => {
  const worker = fakeWorker();
  let s: ReadoutState = OFF;
  for (let i = 0; i < 100; i++) s = pointAt(s, key(i % 7), worker);
  assert.equal(worker.asked.length, 0);
  assert.equal(s.on, false);
});

test("ADR 0323 I2: pointing at the same page twice asks for one separation", () => {
  const worker = fakeWorker();
  let s = setPdf(turnOn(), SHA_A);
  s = pointAt(s, key(0), worker);
  s = pointAt(s, key(0), worker);
  assert.equal(worker.asked.length, 1, "asked once while it is being separated");
  s = receive(s, sized(key(0), 8), key(0)).state;
  s = pointAt(s, key(0), worker);
  assert.equal(worker.asked.length, 1, "asked once after it is cached");
  const shown = point(s, key(0)).shown;
  assert.equal(shown?.key.page, 0);
});

test("ADR 0323 I2: a page that brings the total to exactly 128 MiB drops nothing", () => {
  let s = setPdf(turnOn(), SHA_A);
  s = receive(s, sized(key(0), CACHE_LIMIT / 2), key(0)).state;
  const r = receive(s, sized(key(1), CACHE_LIMIT / 2), key(1));
  assert.deepEqual(r.dropped, []);
  assert.ok(r.state.on);
  assert.equal(r.state.cache.bytes, CACHE_LIMIT);
  assert.equal(r.state.cache.entries.length, 2);
});

test("ADR 0323 I2: a page that brings the total 1 byte over 128 MiB drops the page used longest ago", () => {
  let s = setPdf(turnOn(), SHA_A);
  s = receive(s, sized(key(0), 1000), key(0)).state;
  s = receive(s, sized(key(1), 1000), key(1)).state;
  // page 0 is used again, so page 1 is now the one used longest ago
  s = point(s, key(0)).state;
  const r = receive(s, sized(key(2), CACHE_LIMIT - 1999), key(2));
  assert.deepEqual(r.dropped, [key(1)]);
  assert.ok(r.state.on);
  assert.deepEqual(r.state.cache.entries.map((e) => e.key.page), [2, 0]);
  assert.ok(r.state.cache.bytes <= CACHE_LIMIT);
});

test("ADR 0323 I2: a page over 128 MiB by itself is the only page kept", () => {
  let s = setPdf(turnOn(), SHA_A);
  s = receive(s, sized(key(0), 1000), key(0)).state;
  s = receive(s, sized(key(1), 1000), key(1)).state;
  const r = receive(s, sized(key(2), CACHE_LIMIT + 2), key(2));
  assert.ok(r.state.on);
  assert.deepEqual(r.state.cache.entries.map((e) => e.key.page), [2]);
  assert.deepEqual(new Set(r.dropped.map((k) => k.page)), new Set([0, 1]));
});

test("ADR 0323 I2: the page being pointed at is not dropped while others fit the limit", () => {
  let s = setPdf(turnOn(), SHA_A);
  s = receive(s, sized(key(0), CACHE_LIMIT / 2), key(0)).state;
  s = receive(s, sized(key(1), CACHE_LIMIT / 4), key(1)).state;
  // page 0 is the one used longest ago, but the pointer is on it
  const r = receive(s, sized(key(2), CACHE_LIMIT / 2), key(0));
  assert.deepEqual(r.dropped, [key(1)]);
  assert.ok(r.state.on);
  assert.ok(r.state.cache.bytes <= CACHE_LIMIT);
});

test("ADR 0323 I2: a failure is cached by its key, so the same page is not asked again", () => {
  const worker = fakeWorker();
  let s = setPdf(turnOn(), SHA_A);
  s = pointAt(s, key(0), worker);
  s = receive(s, { kind: "failed", key: key(0), message: "失敗" }, key(0)).state;
  s = pointAt(s, key(0), worker);
  assert.equal(worker.asked.length, 1);
  assert.equal(point(s, key(0)).shown?.kind, "failed");
});

const lines = (planes: Uint16Array[], roles: (PlateRole | null)[], labels: string[]) => {
  const d = densityAt(planes, roles, 0);
  const label = (i: number) => labels[i];
  return [
    `C ${d.process[0]}%　M ${d.process[1]}%　Y ${d.process[2]}%　K ${d.process[3]}%　合計 ${d.total}%`,
    ...d.spots.map((p) => `特色 ${label(p.plate)}：${p.percent}%`),
    ...d.finishing.map((p) => `加工 ${label(p.plate)}：${p.percent}%`),
  ];
};
const px = (...values: number[]) => values.map((v) => Uint16Array.of(v));
const CMYK = ["C", "M", "Y", "K"];

test("ADR 0323 I3: the lines of the readout give densityAt's values for the boundary plates", () => {
  const cases: { planes: Uint16Array[]; roles: (PlateRole | null)[]; labels: string[]; first: string; rest?: string[] }[] = [
    { planes: px(0, 0, 0, 0), roles: [null, null, null, null], labels: CMYK, first: "C 0%　M 0%　Y 0%　K 0%　合計 0%" },
    { planes: px(0, 0, 0, 65535), roles: [null, null, null, null], labels: CMYK, first: "C 0%　M 0%　Y 0%　K 100%　合計 100%" },
    { planes: px(26214, 19661, 19661, 65535), roles: [null, null, null, null], labels: CMYK, first: "C 40%　M 30%　Y 30%　K 100%　合計 200%" },
    { planes: px(0, 0, 0, 1), roles: [null, null, null, null], labels: CMYK, first: "C 0%　M 0%　Y 0%　K 0%　合計 0%" },
    {
      planes: px(0, 0, 0, 0, 65535), roles: [null, null, null, null, "spot"], labels: [...CMYK, "DIC 123"],
      first: "C 0%　M 0%　Y 0%　K 0%　合計 0%", rest: ["特色 DIC 123：100%"],
    },
    {
      planes: px(0, 0, 0, 0, 65535), roles: [null, null, null, null, "varnish"], labels: [...CMYK, "Varnish"],
      first: "C 0%　M 0%　Y 0%　K 0%　合計 0%", rest: ["加工 Varnish：100%"],
    },
  ];
  for (const c of cases) {
    const got = readoutLines(c.planes, c.roles, c.labels, 0);
    assert.deepEqual(got, lines(c.planes, c.roles, c.labels));
    assert.equal(got[0], c.first);
    assert.deepEqual(got.slice(1), c.rest ?? []);
  }
});

const rect = (width: number, height: number) => ({ left: 0, top: 0, width, height });
const normal = (natural: number, plates: number) => ({
  rect: rect(natural, 10), natural: { width: natural, height: 10 }, plates: { width: plates, height: 10 }, offset: { kind: "normal" } as const,
});

test("ADR 0323 I4: in the normal view a pixel inside the plates is a Pixel, and one past them is Outside", () => {
  assert.deepEqual(hitAt(normal(100, 100), 0, 0), { kind: "pixel", x: 0, y: 0, index: 0 });
  assert.deepEqual(hitAt(normal(100, 100), 99.5, 0), { kind: "pixel", x: 99, y: 0, index: 99 });
  assert.deepEqual(hitAt(normal(100, 100), 100, 0), { kind: "outside" });
  assert.deepEqual(hitAt(normal(100, 100), 5, 3.5), { kind: "pixel", x: 5, y: 3, index: 305 });
});

test("ADR 0323 I4: in the normal view an image one pixel wider than the plates is Unmapped", () => {
  const hit = hitAt(normal(101, 100), 0, 0);
  assert.equal(hit.kind, "unmapped");
});

test("ADR 0323 I4: the scale of the shown image is taken from its rectangle and its natural size", () => {
  const p = { ...normal(100, 100), rect: { left: 10, top: 20, width: 50, height: 5 } };
  assert.deepEqual(hitAt(p, 10 + 25.25, 20 + 2.5), { kind: "pixel", x: 50, y: 5, index: 550 });
});

// 3 mm inside a page, in points times 65536
const MM3 = Math.round((3 / 25.4) * 72 * 65536);
const box = (w: number, h: number, inset: number): Rect => [inset, inset, w - inset, h - inset];
const map = (pages: { mediaBox: Rect; trimBox: Rect }[]): LayoutIndex => ({
  id: 1, pdfSha256: SHA_A, mode: "final", inputs: [], firstBodyRuns: [], firstRun: null,
  pages: pages.map((p) => ({ ...p, writingMode: "vertical", columnRects: [], firstRunByColumn: [], starts: [], pageStart: null, folds: { x: [], y: [] }, firstFileByColumn: [] })),
});

test("ADR 0323 I4: in the trimmed view at 200 dpi, a trim box 3 mm inside moves tx = 0.5 to x = 24", () => {
  const W = 148 * 72 * 65536 / 25.4;
  const H = 210 * 72 * 65536 / 25.4;
  const media = box(Math.round(W) + 2 * MM3, Math.round(H) + 2 * MM3, 0);
  const trim = box(Math.round(W) + 2 * MM3, Math.round(H) + 2 * MM3, MM3);
  const offset = trimOffset(map([{ mediaBox: media, trimBox: trim }]), 0, 200);
  assert.equal(offset.kind, "trim");
  if (offset.kind !== "trim") return;
  assert.ok(Math.abs(offset.x - 23.622) < 0.001, String(offset.x));
  const plates = { width: 1213, height: 1701 };
  const hit = hitAt({ rect: rect(1166, 1654), natural: { width: 1166, height: 1654 }, plates, offset }, 0.5, 0.5);
  assert.equal(hit.kind, "pixel");
  if (hit.kind === "pixel") assert.equal(hit.x, 24);
});

test("ADR 0323 I4: in the trimmed view, no layout map, no page, or a pixel past the plates is Unmapped", () => {
  const none = trimOffset(null, 0, 200);
  assert.deepEqual(none, { kind: "unmapped", reason: TRIM_UNMAPPED });
  assert.equal(hitAt({ ...normal(100, 100), offset: none }, 1, 1).kind, "unmapped");
  const media = box(100 * 65536, 100 * 65536, 0);
  assert.equal(trimOffset(map([{ mediaBox: media, trimBox: media }]), 1, 72).kind, "unmapped");
  const past = hitAt({ ...normal(100, 100), offset: { kind: "trim", x: 10, y: 0 } }, 95, 0);
  assert.equal(past.kind, "unmapped");
});

test("ADR 0323 I5: after the PDF's SHA-256 changes, the old PDF's pages are dropped and the pointed page is asked again", () => {
  const worker = fakeWorker();
  let s = setPdf(turnOn(), SHA_A);
  s = pointAt(s, key(0), worker);
  s = receive(s, sized(key(0), 100), key(0)).state;
  s = receive(s, sized(key(1), 100), key(0)).state;
  s = setPdf(s, SHA_B);
  assert.ok(s.on);
  assert.deepEqual(s.cache.entries, []);
  assert.equal(s.cache.bytes, 0);
  s = pointAt(s, key(0, SHA_B), worker);
  assert.deepEqual(worker.asked, [key(0), key(0, SHA_B)]);
});

test("ADR 0323 I5: a result for the old PDF's key that comes after the PDF changed is not cached", () => {
  const worker = fakeWorker();
  let s = setPdf(turnOn(), SHA_A);
  s = pointAt(s, key(0), worker);
  s = setPdf(s, SHA_B);
  const r = receive(s, sized(key(0), 100), key(0, SHA_B));
  assert.equal(r.accepted, false);
  assert.ok(r.state.on);
  assert.deepEqual(r.state.cache.entries, []);
  assert.equal(point(r.state, key(0)).shown, null);
});

test("ADR 0323 I5: a result that comes after the button is turned off is not cached", () => {
  let s = setPdf(turnOn(), SHA_A);
  s = point(s, key(0)).state;
  const r = receive(OFF, sized(key(0), 100), key(0));
  assert.equal(r.accepted, false);
  assert.equal(r.state.on, false);
  assert.ok(s.on);
});

// ADR 0323: the label sits right below the pointer, and moves left or up to stay in the pane
test("the label of the readout stays inside the pane", () => {
  const pane = { left: 0, top: 0, width: 300, height: 200 };
  assert.deepEqual(labelPlace({ x: 10, y: 10 }, { width: 100, height: 40 }, pane), { left: 22, top: 22 });
  assert.deepEqual(labelPlace({ x: 250, y: 10 }, { width: 100, height: 40 }, pane), { left: 138, top: 22 });
  assert.deepEqual(labelPlace({ x: 250, y: 190 }, { width: 100, height: 40 }, pane), { left: 138, top: 138 });
  assert.deepEqual(labelPlace({ x: 5, y: 5 }, { width: 400, height: 40 }, pane), { left: 0, top: 17 });
});

const hexOf = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, "0")).join("");
/** The page of a PDF with one full plate after C, M, Y and K for each role, read with its plates.json. */
const finished = (version: number, roles: string[], material: string | null = null): Extract<Separated, { kind: "ready" }> => {
  const labels = [...CMYK, ...roles.map((role) => `P ${role}`)];
  const text = JSON.stringify({
    version, pdfSha256: SHA_A,
    plates: roles.map((role) => ({ name: `P ${role}`, role, cmyk: [0, 0, 0, 0], maxUm: null, ...(version === 2 ? { material } : {}) })),
  });
  const s = withRoles({
    kind: "ready", key: key(0), width: 1, height: 1, labels, hexes: labels.map(hexOf), planes: labels.map((_, i) => Uint16Array.of(i < 4 ? 0 : 65535)),
  }, text);
  assert.ok(s.kind === "ready");
  return s;
};
const textOf = (s: Separated) => readoutText(s, { kind: "pixel", x: 0, y: 0, index: 0 })!.split("\n");

test("ADR 0367 I2, I3: the label parts spots, finishing plates and unknown roles in each version", () => {
  const nine = ["spot", "white", "varnish", "op-varnish", "high-uv", "emboss", "pseudo-emboss", "foil", "height"];
  const four = ["deboss", "cut", "crease", "perforate"];
  for (const [version, known] of [[1, nine], [2, [...nine, ...four]]] as const) {
    const lines = textOf(finished(version, [...nine, ...four, "laser"]));
    for (const role of [...nine, ...four, "laser"]) {
      const kind = !(known as string[]).includes(role) ? "用途不明" : role === "spot" || role === "white" ? "特色" : "加工";
      assert.ok(lines.includes(`${kind} P ${role}：100%`), `${version} ${role}: ${lines.join("|")}`);
    }
    assert.ok(lines.some((line) => line === "warning[A03225]: plates.json の用途「laser」を、この Aleph は知りません。Aleph を新しくしてください"));
  }
});

test("ADR 0367 A1: foil, deboss and cut are three finishing lines of the label", () => {
  assert.deepEqual(textOf(finished(2, ["foil", "deboss", "cut"], "ツヤ消し金 No.8")).slice(1), ["加工 P foil：100%", "加工 P deboss：100%", "加工 P cut：100%"]);
});

test("ADR 0367 I4: material changes no line of the densities", () => {
  assert.deepEqual(textOf(finished(2, ["foil", "spot"], "<b>金</b>")), textOf(finished(2, ["foil", "spot"], null)));
});

test("ADR 0367 I6: a plates.json of version 3 leaves the plates as spots with the reason at the end", () => {
  assert.deepEqual(textOf(finished(3, ["foil"])).slice(1), ["特色 P foil：100%", "error[A03071]: plates.json の version 3 を、この Aleph は読めません。Aleph を新しくしてください"]);
});

// ADR 0323: what the pointer shows while a page is being separated
test("an unseparated page shows that it is being separated", () => {
  assert.match(SEPARATING, /分版しています/);
});

const defaultWasmPath = join(dirname(fileURLToPath(import.meta.url)), "../../../src-tauri/resources/shem.wasm");
const wasmPath = process.env.ALEPH_TEST_SHEM_WASM || (existsSync(defaultWasmPath) ? defaultWasmPath : "");

test("ADR 0323 A1: the Worker's path separates the test PDF by its output intent and the readout reads K only and rich black", async () => {
  assert.ok(wasmPath, "ALEPH_TEST_SHEM_WASM or src-tauri/resources/shem.wasm is required");
  const separate = createSeparator();
  const pdf = inkPdf();
  const open: ToWorker = { type: "open", wasm: new Uint8Array(readFileSync(wasmPath)), pdf, pdfSha256: SHA_A };
  assert.equal(await separate(open), null);
  const out: FromWorker | null = await separate({ type: "separate", key: { pdfSha256: SHA_A, page: 0, dpi: 72 } });
  assert.ok(out && out.type === "separated", JSON.stringify(out));
  const r = out.result;
  assert.equal(r.kind, "ready", r.kind === "failed" ? r.message : "");
  if (r.kind !== "ready") return;
  assert.deepEqual([r.width, r.height], [20, 10]);
  assert.deepEqual(r.labels, CMYK);
  const at = (x: number, y: number) => readoutLines(r.planes, [null, null, null, null], r.labels, y * r.width + x)[0];
  assert.equal(at(5, 5), "C 0%　M 0%　Y 0%　K 100%　合計 100%");
  assert.equal(at(15, 5), "C 40%　M 30%　Y 30%　K 100%　合計 200%");
});
