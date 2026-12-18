import assert from "node:assert/strict";
import test from "node:test";
import {
  createEmetReplController,
  formatHistoryEntry,
  formatInputLines,
  highlightEmetHtml,
  isComposingKeyEvent,
  shouldNavigateHistory,
  syncReplOverlay,
  syncReplScroll,
  type EmetReplBridge,
  type EmetReplRequest,
  type EmetReplResponse,
  type EmetReplStartStatus,
} from "./emet-repl.ts";

const makeFakeBridge = (opts?: {
  startStatus?: EmetReplStartStatus;
  evalFn?: (req: EmetReplRequest) => EmetReplResponse;
}) => {
  const calls: EmetReplRequest[] = [];
  let resets = 0;
  const bridge: EmetReplBridge = {
    start: async () =>
      opts?.startStatus ?? {
        ok: true,
        golem_version: "golem 0.1.0-rc4",
        prelude_version: "GolemPrelude 0.1.0-rc4",
        error: null,
      },
    reset: async () => {
      resets += 1;
      return (
        opts?.startStatus ?? {
          ok: true,
          golem_version: "golem 0.1.0-rc4",
          prelude_version: "GolemPrelude 0.1.0-rc4",
          error: null,
        }
      );
    },
    eval: async (req) => {
      calls.push(req);
      return opts?.evalFn ? opts.evalFn(req) : { kind: "Value", text: req.input };
    },
    close: async () => {},
  };
  return { bridge, calls, getResets: () => resets };
};

test("ADR 0068 I1, I2, I3, I4, I5, I6: controller handles blank, eval, continue, diagnostic, cancel, and multiline history", async () => {
  const { bridge, calls } = makeFakeBridge({
    evalFn: (req) => {
      if (req.input === "1 + 2") return { kind: "Value", text: "3" };
      if (req.input === "double :: Int -> Int") return { kind: "Continue" };
      if (req.input === "double :: Int -> Int\ndouble x = x * 2") {
        return { kind: "Value", text: "定義しました" };
      }
      if (req.input === "bad +") return { kind: "Diagnostic", text: "E01100 [4,5): 構文の誤りです" };
      if (req.input === "double 21") return { kind: "Value", text: "42" };
      return { kind: "Diagnostic", text: `unknown: ${req.input}` };
    },
  });

  const ctrl = createEmetReplController(bridge);
  await ctrl.start();
  assert.equal(ctrl.state().status, "ready");
  assert.equal(ctrl.state().golemVersion, "golem 0.1.0-rc4");
  assert.equal(ctrl.state().preludeVersion, "GolemPrelude 0.1.0-rc4");

  // I1: blank / whitespace-only input does not call backend or add history
  await ctrl.submit("   \n\t ");
  assert.equal(calls.length, 0);
  assert.equal(ctrl.state().history.length, 0);

  // I2: single-line expression
  await ctrl.submit("1 + 2");
  assert.equal(calls.length, 1);
  assert.equal(ctrl.state().history.length, 1);
  assert.deepEqual(ctrl.state().history[0], {
    input: "1 + 2",
    result: { kind: "Value", text: "3" },
  });
  assert.equal(ctrl.state().continuing, false);
  assert.equal(ctrl.state().input, "");

  // I4: incomplete line -> Continue, keeps input with newline, then second line completes -> 1 committed entry
  await ctrl.submit("double :: Int -> Int");
  assert.equal(ctrl.state().continuing, true);
  assert.equal(ctrl.state().input, "double :: Int -> Int\n");
  assert.equal(ctrl.state().history.length, 1);

  await ctrl.submit("double :: Int -> Int\ndouble x = x * 2");
  assert.equal(ctrl.state().continuing, false);
  assert.equal(ctrl.state().input, "");
  assert.equal(ctrl.state().history.length, 2);
  assert.deepEqual(ctrl.state().history[1], {
    input: "double :: Int -> Int\ndouble x = x * 2",
    result: { kind: "Value", text: "定義しました" },
  });

  // I5: Ctrl+C cancels current multi-line input without changing history
  await ctrl.submit("double :: Int -> Int");
  assert.equal(ctrl.state().continuing, true);
  ctrl.cancel();
  assert.equal(ctrl.state().continuing, false);
  assert.equal(ctrl.state().input, "");
  assert.equal(ctrl.state().history.length, 2);

  // I3: diagnostic error adds diagnostic entry, subsequent expression still works
  await ctrl.submit("bad +");
  assert.equal(ctrl.state().history.length, 3);
  assert.equal(ctrl.state().history[2].result.kind, "Diagnostic");

  await ctrl.submit("double 21");
  assert.equal(ctrl.state().history.length, 4);
  assert.deepEqual(ctrl.state().history[3], {
    input: "double 21",
    result: { kind: "Value", text: "42" },
  });

  // I6: ArrowUp navigates history and restores multi-line input with newlines intact, without evaluating
  const beforeCalls = calls.length;
  assert.equal(ctrl.navigateHistory("up"), true);
  assert.equal(ctrl.state().input, "double 21");
  assert.equal(ctrl.navigateHistory("up"), true);
  assert.equal(ctrl.state().input, "bad +");
  assert.equal(ctrl.navigateHistory("up"), true);
  assert.equal(ctrl.state().input, "double :: Int -> Int\ndouble x = x * 2");
  assert.equal(calls.length, beforeCalls);

  // ArrowDown returns toward draft
  assert.equal(ctrl.navigateHistory("down"), true);
  assert.equal(ctrl.state().input, "bad +");
  assert.equal(ctrl.navigateHistory("down"), true);
  assert.equal(ctrl.state().input, "double 21");
  assert.equal(ctrl.navigateHistory("down"), true);
  assert.equal(ctrl.state().input, "");
});

test("ADR 0068 I4: IME composition Enter and multiline ArrowUp/ArrowDown boundaries", () => {
  assert.equal(isComposingKeyEvent({ isComposing: true, keyCode: 13 }, false), true);
  assert.equal(isComposingKeyEvent({ isComposing: false, keyCode: 229 }, false), true);
  assert.equal(isComposingKeyEvent({ isComposing: false, keyCode: 13 }, true), true);
  assert.equal(isComposingKeyEvent({ isComposing: false, keyCode: 13 }, false), false);

  // Multi-line cursor movement vs history navigation
  const twoLines = "line1\nline2";
  // Cursor on line 1 -> ArrowUp navigates history, ArrowDown moves to line 2
  assert.equal(shouldNavigateHistory("ArrowUp", twoLines, 2, 2), true);
  assert.equal(shouldNavigateHistory("ArrowDown", twoLines, 2, 2), false);
  // Cursor on line 2 -> ArrowUp moves to line 1, ArrowDown navigates history
  assert.equal(shouldNavigateHistory("ArrowUp", twoLines, 8, 8), false);
  assert.equal(shouldNavigateHistory("ArrowDown", twoLines, 8, 8), true);
});

test("ADR 0068 I2: unavailable startup blocks input and allows retry", async () => {
  let attempt = 0;
  const { bridge } = makeFakeBridge({
    startStatus: undefined,
  });
  bridge.start = async () => {
    attempt += 1;
    if (attempt === 1) {
      return {
        ok: false,
        golem_version: "",
        prelude_version: "",
        error: "GolemPrelude が読み込めません",
      };
    }
    return {
      ok: true,
      golem_version: "golem 0.1.0-rc4",
      prelude_version: "GolemPrelude 0.1.0-rc4",
      error: null,
    };
  };

  const ctrl = createEmetReplController(bridge);
  await ctrl.start();
  assert.equal(ctrl.state().status, "unavailable");
  assert.equal(ctrl.state().unavailableReason, "GolemPrelude が読み込めません");

  // Input is blocked while unavailable
  await ctrl.submit("1 + 2");
  assert.equal(ctrl.state().history.length, 0);

  // Retry succeeds
  await ctrl.start();
  assert.equal(ctrl.state().status, "ready");
  assert.equal(ctrl.state().unavailableReason, null);
});

const stripTagsAndUnescape = (html: string): string =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

test("ADR 0307 I1: highlightEmetHtml highlights Emet tokens and escapes HTML without altering text", () => {
  const sig = "f :: Int -> Int";
  const sigHtml = highlightEmetHtml(sig);
  assert.match(sigHtml, /class="t-/);
  assert.equal(stripTagsAndUnescape(sigHtml), sig);

  const xss = "\"<script>alert(1)</script>\" & x";
  const xssHtml = highlightEmetHtml(xss);
  assert.equal(xssHtml.includes("<script>"), false);
  assert.match(xssHtml, /&lt;script&gt;/);
  assert.match(xssHtml, /class="t-string"/);
  assert.equal(stripTagsAndUnescape(xssHtml), xss);

  const valueHtml = formatHistoryEntry({
    input: "1 + 2",
    result: { kind: "Value", text: "3" },
  });
  assert.match(valueHtml, /class="er-val"/);
  assert.match(valueHtml, /=&gt; <span class="t-number">3<\/span>/);

  const diagHtml = formatHistoryEntry({
    input: "bad <x>",
    result: { kind: "Diagnostic", text: "E01100: <bad>" },
  });
  assert.match(diagHtml, /class="er-diag">E01100: &lt;bad&gt;<\/div>/);
  assert.equal(diagHtml.includes('class="er-diag"><span'), false);
});

test("ADR 0307 I2: overlay syncs backdrop content and scroll without disturbing IME or caret", () => {
  const backdrop = { innerHTML: "", scrollTop: 0, scrollLeft: 0 };
  const input = { value: "let x = 42\n", scrollTop: 18, scrollLeft: 6 };
  syncReplOverlay(input, backdrop);
  assert.match(backdrop.innerHTML, /class="t-keyword"/);
  assert.match(backdrop.innerHTML, /class="t-number"/);
  assert.equal(backdrop.innerHTML.endsWith("\n "), true);
  assert.equal(backdrop.scrollTop, 18);
  assert.equal(backdrop.scrollLeft, 6);

  input.scrollTop = 42;
  input.scrollLeft = 12;
  syncReplScroll(input, backdrop);
  assert.equal(backdrop.scrollTop, 42);
  assert.equal(backdrop.scrollLeft, 12);

  // IME composition guard remains intact
  assert.equal(isComposingKeyEvent({ isComposing: true, keyCode: 13 }, false), true);
  assert.equal(isComposingKeyEvent({ isComposing: false, keyCode: 229 }, false), true);
});

test("ADR 0307 A1: multiline Emet input renders highlighted lines with REPL gutters", () => {
  const html = formatInputLines("double :: Int -> Int\ndouble x = x * 2");
  assert.match(html, /class="er-gutter">emet&gt;<\/span>/);
  assert.match(html, /class="er-gutter">\.\.\.\.&gt;<\/span>/);
  assert.match(html, /class="t-number">2<\/span>/);
});

test("ADR 0308 I1: input history is capped at 20000 entries dropping oldest", async () => {
  const initialHistory = Array.from({ length: 20_005 }, (_, i) => `expr_${i}`);
  const { bridge } = makeFakeBridge({
    startStatus: {
      ok: true,
      golem_version: "golem 0.1.0-rc4",
      prelude_version: "GolemPrelude 0.1.0-rc4",
      error: null,
      history: initialHistory,
    },
  });

  const ctrl = createEmetReplController(bridge);
  await ctrl.start();
  assert.equal(ctrl.state().inputHistory.length, 20_000);
  assert.equal(ctrl.state().inputHistory[0], "expr_5");
  assert.equal(ctrl.state().inputHistory[19_999], "expr_20004");

  await ctrl.submit("expr_20005");
  assert.equal(ctrl.state().inputHistory.length, 20_000);
  assert.equal(ctrl.state().inputHistory[0], "expr_6");
  assert.equal(ctrl.state().inputHistory[19_999], "expr_20005");
});

test("ADR 0308 I2, A1: initial persisted multiline history is recalled via ArrowUp and survives reset", async () => {
  const multiline = "double :: Int -> Int\ndouble x = x * 2";
  const { bridge, getResets } = makeFakeBridge({
    startStatus: {
      ok: true,
      golem_version: "golem 0.1.0-rc4",
      prelude_version: "GolemPrelude 0.1.0-rc4",
      error: null,
      history: ["1 + 2", multiline],
    },
  });

  const ctrl = createEmetReplController(bridge);
  await ctrl.start();
  assert.equal(ctrl.state().history.length, 0);
  assert.equal(ctrl.navigateHistory("up"), true);
  assert.equal(ctrl.state().input, multiline);
  assert.equal(ctrl.navigateHistory("up"), true);
  assert.equal(ctrl.state().input, "1 + 2");

  await ctrl.submit("3 + 4");
  assert.equal(ctrl.state().history.length, 1);

  await ctrl.reset();
  assert.equal(getResets(), 1);
  assert.equal(ctrl.state().history.length, 0);
  assert.equal(ctrl.navigateHistory("up"), true);
  assert.equal(ctrl.state().input, "3 + 4");
  assert.equal(ctrl.navigateHistory("up"), true);
  assert.equal(ctrl.state().input, multiline);
});

test("ADR 0308 I3: missing or empty persisted history does not block REPL evaluation", async () => {
  const { bridge } = makeFakeBridge({
    startStatus: {
      ok: true,
      golem_version: "golem 0.1.0-rc4",
      prelude_version: "GolemPrelude 0.1.0-rc4",
      error: null,
    },
    evalFn: (req) => ({ kind: "Value", text: `ok:${req.input}` }),
  });

  const ctrl = createEmetReplController(bridge);
  await ctrl.start();
  assert.equal(ctrl.state().status, "ready");
  assert.equal(ctrl.navigateHistory("up"), false);

  await ctrl.submit("1 + 2");
  assert.equal(ctrl.state().history.length, 1);
  assert.deepEqual(ctrl.state().history[0], {
    input: "1 + 2",
    result: { kind: "Value", text: "ok:1 + 2" },
  });
  assert.equal(ctrl.navigateHistory("up"), true);
  assert.equal(ctrl.state().input, "1 + 2");
});
