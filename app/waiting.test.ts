import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createWaitPlace, markWriter, waitMark, type Behind, type WaitMark, type WaitStage } from "./waiting.ts";
import { handClock, markRegion } from "./waiting-fixture.ts";

/** A place whose marks are kept in the order they were drawn. */
const waiting = () => {
  const hand = handClock();
  const drawn: (WaitMark | null)[] = [];
  const place = createWaitPlace(hand.clock, (mark) => void drawn.push(mark));
  return { ...hand, drawn, place, shown: () => drawn.at(-1) ?? null };
};

for (const end of [300, 499, 500]) {
  test(`ADR 0354 I1, I3: a wait that ends after ${end} ms never shows a mark`, () => {
    const w = waiting();
    const wait = w.place.begin("compose", "none");
    w.to(end);
    wait.end();
    w.to(60_000);
    assert.deepEqual(w.drawn, []);
    assert.equal(w.waiting(), 0);
  });
}

test("ADR 0354 I1, I2: a wait not ended at 501 ms shows a mark without seconds", () => {
  const w = waiting();
  w.place.begin("compose", "none");
  w.to(500);
  assert.equal(w.shown(), null);
  w.to(501);
  assert.deepEqual(w.shown(), { text: "組んでいます…", seconds: null });
});

test("ADR 0354 I2: 999 ms has no seconds, and 1000 ms is 1 second", () => {
  const w = waiting();
  w.place.begin("compose", "none");
  w.to(999);
  assert.equal(w.shown()?.seconds, null);
  w.to(1000);
  assert.equal(w.shown()?.seconds, 1);
  w.to(12_999);
  assert.equal(w.shown()?.seconds, 12);
});

test("ADR 0354 I2: a clock that calls late, at 3200 ms and then at 5100 ms, gives 3 and then 5 seconds", () => {
  const w = waiting();
  w.place.begin("compose", "none");
  w.jump(3200);
  w.jump(5100);
  assert.deepEqual(w.drawn.map((mark) => mark?.seconds), [3, 5]);
});

test("ADR 0354 I3: a mark goes when its wait ends after 12 seconds, and does not come again", () => {
  const w = waiting();
  const wait = w.place.begin("compose", "none");
  w.to(12_000);
  wait.end();
  assert.equal(w.shown(), null);
  const count = w.drawn.length;
  wait.stage("draw");
  w.to(60_000);
  assert.equal(w.drawn.length, count);
});

test("ADR 0354 I3: a closed place shows nothing, neither for the wait it had nor for a later one", () => {
  const w = waiting();
  const wait = w.place.begin("compose", "none");
  w.to(2000);
  w.place.close();
  assert.equal(w.shown(), null);
  const count = w.drawn.length;
  wait.stage("draw");
  wait.end();
  w.place.begin("compose", "none");
  w.to(60_000);
  assert.equal(w.drawn.length, count);
  assert.equal(w.waiting(), 0);
});

test("ADR 0354 I3: a wait begun after another one ended counts its own 500 ms", () => {
  const w = waiting();
  w.place.begin("compose", "none").end();
  w.place.begin("compose", "none");
  w.to(700);
  w.place.begin("compose", "none").end();
  w.place.begin("compose", "none");
  w.to(1200);
  assert.equal(w.shown(), null);
  w.to(1201);
  assert.notEqual(w.shown(), null);
});

test("ADR 0354 I1, I4: a request replaced at 300 ms, before its mark, shows one 500 ms after the new request", () => {
  const w = waiting();
  w.place.begin("compose", "older");
  w.to(300);
  w.place.begin("compose", "older");
  w.to(800);
  assert.deepEqual(w.drawn, []);
  w.to(801);
  assert.deepEqual(w.shown(), { text: "前の版です。組んでいます…", seconds: null });
});

test("ADR 0354 I2, I4: a request replaced at 12 seconds keeps the mark, whose seconds go and come again from 1", () => {
  const w = waiting();
  w.place.begin("compose", "older");
  w.to(12_000);
  w.drawn.length = 0;
  w.place.begin("compose", "older");
  w.to(14_000);
  assert.deepEqual(w.drawn.map((mark) => mark && mark.seconds), [null, 1, 2]);
  assert.ok(w.drawn.every((mark) => mark?.text === "前の版です。組んでいます…"));
});

test("ADR 0354 I4: the stage and the end of a request that was replaced change nothing", () => {
  const w = waiting();
  const old = w.place.begin("compose", "older");
  w.to(2000);
  w.place.begin("queue", "older");
  w.to(3000);
  const count = w.drawn.length;
  old.stage("draw");
  old.end();
  assert.equal(w.drawn.length, count);
  assert.deepEqual(w.shown(), { text: "前の版です。ほかの組版が終わるのを待っています…", seconds: 1 });
});

test("ADR 0354 I2, I5: waiting for another build, then composing, changes the words and not the seconds", () => {
  const w = waiting();
  const wait = w.place.begin("queue", "none");
  w.to(3400);
  assert.deepEqual(w.shown(), { text: "ほかの組版が終わるのを待っています…", seconds: 3 });
  wait.stage("compose");
  assert.deepEqual(w.shown(), { text: "組んでいます…", seconds: 3 });
  w.to(4000);
  assert.deepEqual(w.shown(), { text: "組んでいます…", seconds: 4 });
});

test("ADR 0354 I1, I2: a wait told by another window goes on from the time it has taken", () => {
  const w = waiting();
  w.to(100);
  w.place.begin("compose", "none", 12_300);
  assert.deepEqual(w.shown(), { text: "組んでいます…", seconds: 12 });
  w.to(799);
  assert.equal(w.shown()?.seconds, 12);
  w.to(800);
  assert.equal(w.shown()?.seconds, 13);
});

test("ADR 0354 I5: the words are those of the stage and of what is seen, for every pair", () => {
  const stages: Record<WaitStage, string> = {
    queue: "ほかの組版が終わるのを待っています…", compose: "組んでいます…", draw: "ページを描いています…",
    load: "読み込んでいます…", build: "ビルドしています…", galleyPdf: "ゲラ PDF を書き出しています…",
    // docs/adr/0374
    import: "原稿に変換しています…", importFree: "上限を外して変換しています…", importSave: "保存の前に、もう一度変換して確かめています…",
  };
  const behinds: Record<Behind, string> = { none: "", older: "前の版です。", other: "切り替える前の表示です。" };
  for (const [stage, words] of Object.entries(stages) as [WaitStage, string][])
    for (const [behind, before] of Object.entries(behinds) as [Behind, string][])
      for (const seconds of [null, 12]) {
        const mark = waitMark({ since: 0, stage, behind, marked: false }, (seconds ?? 0.6) * 1000);
        assert.deepEqual(mark, { text: before + words, seconds });
      }
});

test("ADR 0354 I7: what is read aloud is written when the mark comes, changes its words and goes, not each second", () => {
  const hand = handClock();
  const region = markRegion();
  const place = createWaitPlace(hand.clock, markWriter(region as unknown as HTMLElement));
  const wait = place.begin("queue", "older");
  hand.to(501);
  assert.equal(region.writes, 1);
  hand.to(9000);
  assert.equal(region.writes, 1);
  assert.equal(region.seen(), "前の版です。ほかの組版が終わるのを待っています…　9 秒");
  assert.equal(region.read(), "前の版です。ほかの組版が終わるのを待っています…");
  assert.match(region.innerHTML, /<span data-wait-seconds aria-hidden="true">/);
  wait.stage("compose");
  hand.to(12_000);
  assert.equal(region.writes, 2);
  assert.equal(region.seen(), "前の版です。組んでいます…　12 秒");
  wait.end();
  assert.equal(region.writes, 3);
  assert.equal(region.seen(), null);
});

const css = readFileSync(new URL("./style.css", import.meta.url), "utf8");
/** The declarations of the rules with exactly this selector, outside the media queries. */
const rules = (selector: string, source = css) =>
  [...source.matchAll(/(?:^|\})\s*([^{}]+)\{([^{}]*)\}/gm)].filter(([, name]) => name.replace(/\/\*[\s\S]*?\*\//g, "").trim() === selector).map(([, , body]) => body).join(";");
const declared = (selector: string, name: string, source = css) =>
  new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([^;]+)`).exec(rules(selector, source))?.[1].trim();

test("ADR 0354 I10: the mark is in --text and not faint, in the status bar too", () => {
  assert.equal(declared(".wait-mark", "color"), "var(--text)");
  assert.equal(declared(".status-bar .chk.wait-mark", "color"), "var(--text)");
  // nothing makes a mark, or what holds it, faint
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (/\.wait-/.test(selector)) assert.doesNotMatch(body, /opacity|filter/, selector);
});

test("ADR 0354 I10: with prefers-reduced-motion: reduce the mark does not turn", () => {
  assert.match(declared(".wait-mark > i", "animation") ?? "", /infinite/);
  const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?\})\s*\}/g)].map(([, body]) => body).join("\n");
  assert.match(reduced, /\.wait-mark > i \{ animation: none; \}/);
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (/\.wait-/.test(selector) && !/\.wait-mark > i/.test(selector)) assert.doesNotMatch(body, /animation|transition/, selector);
});

test("ADR 0354 I6: the mark over a region takes no pointer and stays out of its scroll", () => {
  assert.equal(declared(".wait-over", "pointer-events"), "none");
  assert.equal(declared(".wait-over", "position"), "absolute");
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (/\.wait-over/.test(selector)) assert.doesNotMatch(body, /pointer-events: (?!none)/, selector);
});
