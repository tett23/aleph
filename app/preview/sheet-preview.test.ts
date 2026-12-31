// The conditions of the page preview's 「シート」 (docs/adr/0361), on a clock that the tests move.
import assert from "node:assert/strict";
import test from "node:test";
import {
  createBackground, createNumbering, createSheetWaiter, numbersNote, pageKind, pageScopeSwitchHtml, requestSheet, scopeSwitch, sheetNote,
  type ApprovedFont, type ScopeInput, type SheetNumbers, type SheetPdfResult,
} from "./sheet-preview.ts";

const clockAt = (start = 1_000) => {
  let now = start;
  let last = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    clock: {
      now: () => now,
      set: (fn: () => void, ms: number) => { timers.set(++last, { at: now + ms, fn }); return last; },
      clear: (id: number) => void timers.delete(id),
    },
    pass: (ms: number) => {
      const until = now + ms;
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].fn();
      }
      now = until;
    },
  };
};

const background = (ready: () => boolean = () => true) => {
  const time = clockAt();
  const did: string[] = [];
  const runs = createBackground(time.clock, { ready, start: () => did.push("start"), stop: () => did.push("stop") });
  return { ...time, did, runs };
};

test("ADR 0361 I4: two strokes 299 ms apart ask for the sheet once, 300 ms after the last", () => {
  const { clock, pass } = clockAt();
  const waiter = createSheetWaiter(clock);
  let asked = 0;
  const ask = () => { asked++; };
  waiter.edited("/p", ask);
  pass(299);
  waiter.edited("/p", ask);
  pass(299);
  assert.equal(asked, 0);
  assert.equal(waiter.waiting("/p"), true);
  pass(1);
  assert.equal(asked, 1);
  pass(10_000);
  assert.equal(asked, 1);
  waiter.edited("/p", ask);
  waiter.cancel("/p");
  pass(300);
  assert.equal(asked, 1);
});

test("ADR 0361 I1: the whole is not built 59.9 s after the last edit, and once at 60 s", () => {
  const { did, runs, pass } = background();
  runs.edited("/p");
  pass(59_900);
  runs.check("/p");
  assert.deepEqual(did, []);
  pass(100);
  assert.deepEqual(did, ["start"]);
  runs.ended("/p");
  runs.check("/p");
  pass(600_000);
  assert.deepEqual(did, ["start"], "neither a success nor a failure is repeated");
  runs.edited("/p");
  pass(60_000);
  assert.deepEqual(did, ["start", "start"], "until something changes");
});

test("ADR 0361 I1: a book that is only opened counts from when its sheet was shown", () => {
  const { did, runs, pass } = background();
  runs.check("/p");
  pass(59_900);
  assert.deepEqual(did, []);
  pass(100);
  assert.deepEqual(did, ["start"]);
});

test("ADR 0361 I1: with current page numbers or unsaved changes nothing is built until a check finds them otherwise", () => {
  let ready = false;
  const { did, runs, pass } = background(() => ready);
  runs.edited("/p");
  pass(120_000);
  assert.deepEqual(did, []);
  ready = true;
  runs.check("/p");
  assert.deepEqual(did, ["start"]);
});

test("ADR 0361 I2: an edit stops the background build, which starts again after another 60 s", () => {
  const { did, runs, pass } = background();
  runs.edited("/p");
  pass(60_000);
  runs.edited("/p");
  assert.deepEqual(did, ["start", "stop"]);
  runs.edited("/p");
  assert.deepEqual(did, ["start", "stop"], "it is stopped once");
  pass(60_000);
  assert.deepEqual(did, ["start", "stop", "start"]);
});

test("ADR 0361 I2: a background build kept for 「全体」 is not stopped by an edit, and none starts there", () => {
  const { did, runs, pass } = background();
  runs.edited("/p");
  pass(60_000);
  runs.release("/p");
  runs.edited("/p");
  assert.deepEqual(did, ["start"]);
  runs.release("/p");
  pass(120_000);
  assert.deepEqual(did, ["start"]);
});

test("ADR 0361 I3: the note says what of the pages is provisional", () => {
  assert.equal(sheetNote(null), "");
  assert.equal(sheetNote({ pageNumbers: "current", position: "current" }), "");
  assert.equal(sheetNote({ pageNumbers: "provisional", position: "current" }), "ページ番号は前の全体の組版のものです");
  assert.equal(sheetNote({ pageNumbers: "current", position: "provisional" }), "ページの始まりの位置は仮です");
  assert.equal(sheetNote({ pageNumbers: "none", position: "provisional" }), "ページ番号はまだ決まっていません。ページの始まりの位置は仮です");
});

test("ADR 0372 I1, I2, I8: the band is by `numbers` and the failure alone, and the note of the head by the other two alone", () => {
  const FIRST = {
    provisional: "章や図などの番号は仮です。前に組んだときの番号を使い、まだ決まらない番号は「?」にしています。",
    none: "章や図などの番号は仮です。まだ決まらない番号は「?」にしています。",
  };
  const PAGES = { current: "", provisional: "ページ番号は前の全体の組版のものです", none: "ページ番号はまだ決まっていません" };
  for (const refreshFailed of [false, true]) {
    const second = refreshFailed ? "組みなおせなかったので、仮のままです。" : "番号が決まると、自動で組みなおします。";
    for (const numbers of [undefined, "current", "provisional", "none"] as const) {
      for (const pageNumbers of ["current", "provisional", "none"] as const) {
        for (const position of ["current", "provisional"] as const) {
          const shown: SheetNumbers = { ...(numbers ? { numbers } : {}), pageNumbers, position };
          assert.equal(numbersNote(shown, refreshFailed), !numbers || numbers === "current" ? "" : FIRST[numbers] + second);
          assert.equal(sheetNote(shown), [PAGES[pageNumbers], position === "provisional" ? "ページの始まりの位置は仮です" : ""].filter(Boolean).join("。"));
        }
      }
    }
    assert.equal(numbersNote(null, refreshFailed), "");
    assert.equal(numbersNote(undefined, refreshFailed), "");
  }
});

test("ADR 0372 I3, I5: a mark is made while the sheet is asked for or its numbers are provisional, and the next request takes it", () => {
  const marks = createNumbering();
  assert.equal(marks.settled("/p"), false, "no sheet was asked for");
  marks.asked("/p");
  assert.equal(marks.settled("/p"), true);
  assert.equal(marks.owed("/p"), true);
  assert.equal(marks.owed("/q"), false);
  marks.answered("/p", "provisional");
  assert.equal(marks.owed("/p"), true, "the answer came from before the numbers were known");
  marks.asked("/p");
  assert.equal(marks.owed("/p"), false);
  marks.answered("/p", "current");
  assert.equal(marks.settled("/p"), false);
  assert.equal(marks.owed("/p"), false);
  marks.asked("/p");
  marks.settled("/p");
  marks.answered("/p", undefined);
  assert.equal(marks.owed("/p"), false, "an answer without `numbers` is current");
});

test("ADR 0372 I1: a failure keeps the numbers provisional for good only when no notification is waited for", () => {
  const marks = createNumbering();
  marks.asked("/p");
  marks.answered("/p", "none");
  assert.equal(marks.current("/p"), false);
  marks.asked("/p");
  marks.failed("/p");
  assert.equal(marks.refreshFailed("/p"), false, "the numbers are still waited for");
  marks.settled("/p");
  marks.asked("/p");
  assert.equal(marks.refreshFailed("/p"), false);
  marks.failed("/p");
  assert.equal(marks.refreshFailed("/p"), true);
  assert.equal(marks.owed("/p"), false);
  marks.asked("/p");
  assert.equal(marks.refreshFailed("/p"), false, "it is composed again");
  marks.failed("/p");
  assert.equal(marks.refreshFailed("/p"), true);
  marks.asked("/p");
  marks.answered("/p", "current");
  assert.equal(marks.current("/p"), true);
  assert.equal(marks.refreshFailed("/p"), false);
});

const input = (over: Partial<ScopeInput> = {}): ScopeInput =>
  ({ composeMode: "final", scope: "sheet", supported: true, ownSheet: true, noSheetYet: false, pdfTarget: "pdf", ...over });

test("ADR 0361 I5: 「シート」 is refused with a reason where a sheet cannot be built, and the whole is shown", () => {
  assert.deepEqual(scopeSwitch(input()), { shown: "sheet", refused: null });
  assert.deepEqual(scopeSwitch(input({ scope: "all" })), { shown: "all", refused: null });
  assert.deepEqual(scopeSwitch(input({ supported: null })), { shown: "sheet", refused: null }, "the server has not answered yet");
  for (const [over, says] of [
    [{ supported: false }, /Golem を新しくする/],
    [{ supported: "down" }, /言語サーバーが動いていません/],
    [{ pdfTarget: "pdf:print" }, /標準 PDF/],
    [{ ownSheet: false }, /プロジェクト/],
    [{ composeMode: "galley" }, /本組/],
  ] as const) {
    const now = scopeSwitch(input(over));
    assert.equal(now.shown, "all");
    assert.match(now.refused ?? "", says);
  }
  assert.equal(pageKind(input()), "sheet");
  assert.equal(pageKind(input({ supported: false })), "final");
  assert.equal(pageKind(input({ composeMode: "galley" })), "galley");
});

test("ADR 0362 I1, I2, I3: what is shown first, by the choice remembered, Golem, the output and the open file", () => {
  const shown = (over: Partial<ScopeInput>) => scopeSwitch(input(over)).shown;
  assert.equal(shown({ scope: null }), "sheet");
  assert.equal(shown({ scope: null, supported: false }), "all");
  assert.equal(shown({ scope: null, supported: "down" }), "all");
  assert.equal(shown({ scope: null, supported: null }), "sheet", "a server that starts is waited for");
  assert.equal(shown({ scope: null, pdfTarget: "pdf:print" }), "all");
  assert.equal(shown({ scope: null, noSheetYet: true }), "all");
  assert.match(scopeSwitch(input({ scope: null, noSheetYet: true })).refused ?? "", /シートを開く/);
  assert.equal(shown({ scope: "all" }), "all");
  assert.equal(shown({ scope: "sheet", supported: false }), "all", "as far as a sheet can be built");
  assert.equal(shown({ scope: "sheet" }), "sheet");
});

test("ADR 0361 I5: the switch is two buttons, and the refused one is disabled with its reason", () => {
  const html = pageScopeSwitchHtml({ shown: "all", refused: 'a "reason"' });
  assert.match(html, /data-page-scope="all" aria-pressed="true"[^>]*>全体</);
  assert.match(html, /data-page-scope="sheet" aria-pressed="false"[^>]*disabled[^>]*>シート</);
  assert.match(html, /title="a &quot;reason&quot;"/);
  assert.doesNotMatch(pageScopeSwitchHtml({ shown: "sheet", refused: null }), /disabled/);
});

const font = (sha256: string): ApprovedFont => ({ sha256, face: 0 });
const BUILT: SheetPdfResult = {
  kind: "built", pdf: "/o/sheet.pdf", layoutMap: "/o/layout-map.json", firstPage: { physical: 3, shown: "3" }, pageNumbers: "current", position: "current",
};
const golem = (used: string[]) => {
  const sent: string[][] = [];
  return {
    sent,
    request: async (approved: ApprovedFont[]): Promise<SheetPdfResult> => {
      sent.push(approved.map((one) => one.sha256));
      const missing = used.filter((sha256) => !approved.some((one) => one.sha256 === sha256));
      return missing.length ? { kind: "font-approval", fonts: missing.map(font) } : BUILT;
    },
  };
};

test("ADR 0361 I7: the fonts golem asks for are checked, and the request is sent again with them", async () => {
  const { sent, request } = golem(["a", "b"]);
  const checked: unknown[] = [];
  const built = await requestSheet({
    approved: async () => [font("a")], request,
    approve: async (fonts) => { checked.push(fonts); return [font("a"), font("b")]; },
  });
  assert.equal(built, BUILT);
  assert.deepEqual(sent, [["a"], ["a", "b"]]);
  assert.deepEqual(checked, [[font("b")]]);
});

test("ADR 0361 I7: a font that may not be used stops the build with its reason", async () => {
  const { sent, request } = golem(["a"]);
  await assert.rejects(requestSheet({ approved: async () => [], request, approve: async () => { throw new Error("使えません"); } }), /使えません/);
  assert.equal(sent.length, 1);
});

test("ADR 0361 I7: a golem that asks again for the fonts approved is not asked for ever", async () => {
  const { sent, request } = golem(["a"]);
  await assert.rejects(requestSheet({ approved: async () => [], request, approve: async () => [] }), /許可/);
  assert.equal(sent.length, 3);
});
