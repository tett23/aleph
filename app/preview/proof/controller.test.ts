// Which pages the soft proof asks the Worker for, and what it keeps of them (docs/adr/0379), with
// a client that answers only when the test says so.
import assert from "node:assert/strict";
import test from "node:test";
import { createProofController, type ControllerOptions } from "./controller.ts";
import type { SeparatedPage } from "./proof-worker.ts";
import { onlyPlate, setPaper, type Proof } from "./state.ts";
import type { ConfirmedFrame, SeparateInput } from "./wasm.ts";

const PAPER_ONLY = 3;
/** Every page has C, M, Y and K; all but page 3 a spot too, whose place differs between odd and even pages. */
const namesOf = (page: number) => ["c", "m", "y", "k", ...(page === PAPER_ONLY ? [] : page % 2 ? ["s", "t"] : ["t", "s"])];
const pageOf = (page: number): SeparatedPage => ({
  manifest: {
    width: 1, height: 1, page, dpi: 144, pdfSha256: "a", profileSha256: "b",
    plates: namesOf(page).map((hex) => ({ hex, label: hex, detail: hex, process: true })),
  },
  planes: [], approx: null, supportsPaperColor: true, hasMediaWhite: true,
});

const settle = () => new Promise<void>((done) => setImmediate(done));

const setup = (o: Partial<ControllerOptions> = {}) => {
  const log: string[] = [];
  let most = 0;
  const waiting: { answer: () => void; fail: (reason: string) => void; end: () => void }[] = [];
  const ask = <T>(name: string, value: () => T) => new Promise<T | null>((done, failed) => {
    log.push(name);
    waiting.push({ answer: () => done(value()), fail: (reason) => failed(new Error(reason)), end: () => done(null) });
    most = Math.max(most, waiting.length);
  });
  const c = createProofController({
    separate: ({ page }: SeparateInput) => ask(`separate ${page}`, () => pageOf(page)),
    confirm: (proof: Proof) => ask("confirm", (): ConfirmedFrame => ({ rgba: Uint8Array.of(0), png: Uint8Array.of(proof.generation) })),
    stop: () => { log.push("stop"); waiting.shift()!.end(); },
    close: () => log.push("close"),
  }, { dpi: 144, count: 20, schedule: (run) => run(), ...o });
  const answer = async () => { waiting.shift()!.answer(); await settle(); };
  const all = async () => { await settle(); while (waiting.length) await answer(); };
  const kept = () => Array.from({ length: 20 }, (_, i) => i).filter((i) => c.of(i));
  return { c, log, waiting, answer, all, kept, most: () => most };
};

test("ADR 0379 I2: the pages in view are separated from the middle out, one at a time, and each is confirmed while the Worker has it", async () => {
  const { c, log, all, most } = setup();
  c.show({ first: 4, last: 6, middle: 5 });
  assert.deepEqual(log, ["separate 5"]);
  await all();
  assert.deepEqual(log, ["separate 5", "confirm", "separate 4", "confirm", "separate 6", "confirm", "separate 7", "separate 3"]);
  assert.equal(most(), 1);
});

test("ADR 0379 I6: what runs for a page that was left is stopped, and the page now in view is next", async () => {
  const { c, log, answer, all, kept } = setup();
  c.show({ first: 0, last: 0, middle: 0 });
  c.show({ first: 5, last: 5, middle: 5 });
  assert.deepEqual(log, ["separate 0", "stop"]);
  c.show({ first: 9, last: 9, middle: 9 });
  await settle();
  assert.deepEqual(log, ["separate 0", "stop", "separate 9"], "page 5 was passed over");
  await answer();
  log.length = 0;
  c.show({ first: 15, last: 15, middle: 15 });
  assert.deepEqual(log, ["stop"], "the confirmed pixels of page 9 are not waited for either");
  await all();
  assert.deepEqual(log, ["stop", "separate 15", "confirm", "separate 16", "separate 14"]);
  assert.deepEqual(kept(), [14, 15, 16]);
});

test("ADR 0379 I6: a page separated ahead is stopped when a page in view waits for it, and goes on when none does", async () => {
  const { c, log, answer } = setup();
  c.show({ first: 5, last: 5, middle: 5 });
  await answer();
  await answer();
  assert.deepEqual(log, ["separate 5", "confirm", "separate 6"]);
  c.show({ first: 5, last: 6, middle: 5 });
  assert.equal(log.length, 3, "page 6 came into view while it was separated");
  c.show({ first: 5, last: 5, middle: 5 });
  assert.equal(log.length, 3, "it is beside the view");
  c.show({ first: 7, last: 7, middle: 7 });
  await settle();
  assert.deepEqual(log.slice(3), ["stop", "separate 7"]);
});

test("ADR 0379 I6: a change of the settings stops the page separated ahead, and the middle page is confirmed", async () => {
  const { c, log, answer, all } = setup();
  c.show({ first: 5, last: 5, middle: 5 });
  await answer();
  await answer();
  log.length = 0;
  c.update((p) => setPaper(p, true));
  await all();
  assert.deepEqual(log.slice(0, 3), ["stop", "separate 5", "confirm"]);
  assert.ok(c.save(5));
});

test("ADR 0379 I1: only the pages in view and one on each side keep their separation", async () => {
  const { c, log, all, kept } = setup();
  for (const page of [0, 1, 2, 3]) {
    c.show({ first: page, last: page, middle: page });
    await all();
  }
  assert.deepEqual(kept(), [2, 3, 4]);
  c.show({ first: 2, last: 2, middle: 2 });
  assert.equal(log.filter((l) => l === "separate 2").length, 1, "a page kept beside the view is not separated again");
  c.show({ first: 0, last: 0, middle: 0 });
  await all();
  assert.equal(log.filter((l) => l === "separate 0").length, 2);
});

test("ADR 0379 I3: the settings hold on the pages that come later, and the plates go by their names", async () => {
  const { c, all } = setup();
  c.show({ first: 1, last: 2, middle: 1 });
  await all();
  c.update((p) => setPaper(p, true));
  c.choose(() => onlyPlate("s"));
  await all();
  c.show({ first: PAPER_ONLY, last: 4, middle: 4 });
  await all();
  for (const page of [2, 3, 4]) {
    const { visible, paper, black } = c.of(page)!.session.proof;
    assert.deepEqual(namesOf(page).filter((_, i) => visible[i]), page === PAPER_ONLY ? [] : ["s"], `page ${page}`);
    assert.deepEqual([paper, black], [true, true]);
  }
});

test("ADR 0379 I5: after a change, the middle page is confirmed; another stays an approximation until it is in the middle", async () => {
  const { c, log, all } = setup();
  c.show({ first: 4, last: 6, middle: 5 });
  await all();
  log.length = 0;
  c.choose(() => onlyPlate("s"));
  for (const page of [4, 5, 6]) assert.equal(c.save(page), null, "what was confirmed before the change is not saved");
  await all();
  assert.deepEqual(log, ["separate 5", "confirm"]);
  assert.ok(c.save(5));
  assert.equal(c.save(4), null);
  log.length = 0;
  c.show({ first: 4, last: 5, middle: 4 });
  await all();
  assert.deepEqual(log, ["separate 4", "confirm"]);
  assert.ok(c.save(4));
});

test("ADR 0379 I5: without an approximation, every page in view is confirmed after a change", async () => {
  const { c, log, all } = setup({ draw: () => false });
  c.show({ first: 4, last: 5, middle: 4 });
  await all();
  log.length = 0;
  c.update((p) => setPaper(p, true));
  await all();
  assert.deepEqual(log, ["separate 4", "confirm", "separate 5", "confirm"]);
  assert.ok(c.save(4) && c.save(5));
});

test("ADR 0379 I2: a page that failed is not asked for again until the print condition is chosen", async () => {
  const { c, log, waiting, all } = setup();
  c.show({ first: 0, last: 1, middle: 0 });
  waiting.shift()!.fail("no output intent");
  await settle();
  assert.equal(c.failure(0), "no output intent");
  await all();
  c.show({ first: 0, last: 1, middle: 0 });
  assert.deepEqual(log, ["separate 0", "separate 1", "confirm", "separate 2"]);
  await c.condition(Uint8Array.of(1));
  assert.equal(c.failure(0), null);
  assert.equal(c.of(1), null, "another print condition drops every page");
  await all();
  assert.deepEqual(log.slice(4), ["separate 0", "confirm", "separate 1", "confirm", "separate 2"]);
});

test("ADR 0379 I2: a print condition chosen during a separation stops it", async () => {
  const { c, log, answer, kept } = setup();
  c.show({ first: 0, last: 0, middle: 0 });
  await c.condition(Uint8Array.of(1));
  await settle();
  assert.deepEqual(log, ["separate 0", "stop", "separate 0"]);
  await answer();
  assert.deepEqual(kept(), [0]);
});

test("ADR 0379 I2: a Worker that ended, or a closed screen, is asked for nothing more", async () => {
  const ended = setup();
  ended.c.show({ first: 0, last: 1, middle: 0 });
  ended.waiting.shift()!.end();
  await settle();
  assert.deepEqual(ended.log, ["separate 0"]);
  const closed = setup();
  closed.c.show({ first: 0, last: 1, middle: 0 });
  closed.c.close();
  await closed.answer();
  assert.deepEqual(closed.log, ["separate 0", "close"]);
});

test("ADR 0379 I1, I2: after the pages in view, the one that comes next and the one on the other side are separated ahead, and not confirmed", async () => {
  const { c, log, all, kept } = setup();
  c.show({ first: 5, last: 5, middle: 5 });
  await all();
  assert.deepEqual(log, ["separate 5", "confirm", "separate 6", "separate 4"]);
  assert.deepEqual(kept(), [4, 5, 6]);
  log.length = 0;
  c.show({ first: 6, last: 6, middle: 6 });
  assert.ok(c.of(6), "the page that comes next is there at once");
  await all();
  assert.deepEqual(log, ["separate 6", "confirm", "separate 7"], "the page before is kept");
  log.length = 0;
  c.show({ first: 7, last: 7, middle: 7 });
  await all();
  assert.deepEqual(log, ["confirm", "separate 8"], "the Worker has the page that came next");
  log.length = 0;
  c.show({ first: 6, last: 6, middle: 6 });
  await all();
  assert.deepEqual(log, ["separate 5"], "toward the start of the book");
});

test("ADR 0379 I2: at the ends of the book, no page is separated ahead", async () => {
  const { c, log, all } = setup({ count: 1 });
  c.show({ first: 0, last: 0, middle: 0 });
  await all();
  assert.deepEqual(log, ["separate 0", "confirm"]);
});
