import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EMET_KEYWORD_LIST } from "./ed/lang.ts";
import {
  buildReplVirtualDoc,
  classifyReplKey,
  createReplLspSession,
  extractDeclaredNames,
  fallbackCompletions,
  filterReplCompletions,
  filterReplDiagnostics,
  formatHoverHtml,
  inputToVirtualPos,
  isStampCurrent,
  offsetToPos,
  posToOffset,
  renderReplHighlightWithDiagnostics,
  REPL_INTERNAL_BINDING,
  REPL_INTERNAL_PREFIX,
  REPL_INTERNAL_SIGNATURE,
  REPL_LSP_SYNC_SETTLE,
  shouldAutoTriggerCompletion,
  shouldWrapExpression,
  virtualToInputPos,
  virtualToInputRange,
  type ReplCompletionItem,
  type ReplDiagnostic,
  type ReplLspBridge,
  type Utf16Pos,
} from "./emet-repl-lsp.ts";
import { createEmetReplController, highlightEmetHtml, type EmetReplBridge } from "./emet-repl.ts";
import { dismissOnOutside } from "./ui/dismiss.ts";

const makeManualScheduler = () => {
  const tasks: { ms: number; run: () => void; cancelled: boolean }[] = [];
  const wait = (ms: number, run: () => void) => {
    const task = { ms, run, cancelled: false };
    tasks.push(task);
    return () => {
      task.cancelled = true;
    };
  };
  const flush = () => {
    const pending = tasks.splice(0);
    for (const t of pending) {
      if (!t.cancelled) t.run();
    }
  };
  return { wait, flush, pendingCount: () => tasks.filter((t) => !t.cancelled).length };
};

const makeMockBridge = (overrides?: Partial<ReplLspBridge>) => {
  const events: string[] = [];
  const syncs: { uri: string; version: number; text: string }[] = [];
  const diagHandlers = new Set<(uri: string, diagnostics: ReplDiagnostic[]) => void>();
  const bridge: ReplLspBridge = {
    start: async (sessionId) => {
      events.push(`start:${sessionId}`);
      return { uri: `file:///cache/emet-repl-lsp/session-${sessionId}.emet`, ready: true };
    },
    sync: (uri, version, text) => {
      events.push(`sync:${uri}:v${version}`);
      syncs.push({ uri, version, text });
    },
    complete: async (_uri, _pos) => {
      events.push("complete");
      return [];
    },
    hover: async (_uri, _pos) => {
      events.push("hover");
      return null;
    },
    close: async (uri) => {
      events.push(`close:${uri}`);
    },
    onDiagnostics: (handler) => {
      diagHandlers.add(handler);
      return () => {
        diagHandlers.delete(handler);
      };
    },
    ...overrides,
  };
  const emitDiagnostics = (uri: string, diags: ReplDiagnostic[]) => {
    for (const h of diagHandlers) h(uri, diags);
  };
  return { bridge, events, syncs, emitDiagnostics, diagListenerCount: () => diagHandlers.size };
};

test("ADR 0316 I1: リセットとクローズで didClose を送り一時ファイルを書かない", async () => {
  const sched = makeManualScheduler();
  const mock = makeMockBridge();
  const session = createReplLspSession(mock.bridge, { wait: sched.wait, syncSettleMs: 0 });

  const started = await session.start("s1");
  assert.equal(started, true);
  assert.equal(session.currentUri(), "file:///cache/emet-repl-lsp/session-s1.emet");
  assert.equal(mock.diagListenerCount(), 1);

  session.sync(["double x = x * 2"], "doub");
  assert.equal(mock.syncs.length, 0); // debounced
  sched.flush();
  assert.equal(mock.syncs.length, 1);
  assert.equal(mock.syncs[0].uri, "file:///cache/emet-repl-lsp/session-s1.emet");

  // Reset closes old URI before starting new URI
  const resetOk = await session.reset("s2");
  assert.equal(resetOk, true);
  assert.equal(session.currentUri(), "file:///cache/emet-repl-lsp/session-s2.emet");
  assert.deepEqual(mock.events, [
    "start:s1",
    "sync:file:///cache/emet-repl-lsp/session-s1.emet:v1",
    "close:file:///cache/emet-repl-lsp/session-s1.emet",
    "start:s2",
  ]);
  assert.equal(mock.diagListenerCount(), 1);

  await session.close();
  assert.equal(session.currentUri(), "");
  assert.equal(session.isReady(), false);
  assert.equal(mock.diagListenerCount(), 0);
  assert.equal(mock.events.at(-1), "close:file:///cache/emet-repl-lsp/session-s2.emet");

  // Controller tracks declarations from backend metadata, not "定義しました" string
  const evalBridge: EmetReplBridge = {
    start: async () => ({ ok: true, golem_version: "golem", prelude_version: "prelude", error: null }),
    reset: async () => ({ ok: true, golem_version: "golem", prelude_version: "prelude", error: null }),
    eval: async (req) =>
      req.input === "\"定義しました\""
        ? { kind: "Value", text: "定義しました", declarations_changed: false, declarations: [] }
        : { kind: "Value", text: "ok", declarations_changed: true, declarations: [req.input] },
    close: async () => {},
  };
  const ctrl = createEmetReplController(evalBridge);
  await ctrl.start();
  await ctrl.submit("\"定義しました\"");
  assert.deepEqual(ctrl.state().declarations, []);
  await ctrl.submit("f x = x");
  assert.deepEqual(ctrl.state().declarations, ["f x = x"]);
  await ctrl.reset();
  assert.deepEqual(ctrl.state().declarations, []);
});

test("ADR 0316 I2: inputToVirtualPos と virtualToInputPos が宣言付きと接頭辞付きとサロゲートペアで往復一致する", () => {
  const decls = ["double :: Int -> Int\ndouble x = x * 2"];
  const input = "f x";
  const doc = buildReplVirtualDoc(decls, input);
  assert.equal(doc.inputStartLine, 4);
  assert.equal(doc.firstLinePrefixLen, REPL_INTERNAL_PREFIX.length);
  assert.equal(doc.internalName, REPL_INTERNAL_BINDING);
  assert.ok(doc.text.includes(`${REPL_INTERNAL_SIGNATURE}\n${REPL_INTERNAL_PREFIX}f x`));

  const vpos = inputToVirtualPos(doc, input, { line: 0, character: 2 });
  assert.deepEqual(vpos, { line: 4, character: REPL_INTERNAL_PREFIX.length + 2 });
  assert.deepEqual(virtualToInputPos(doc, input, vpos!), { line: 0, character: 2 });

  // Prelude line, synthetic signature line, and prefix column return null
  assert.equal(virtualToInputPos(doc, input, { line: 0, character: 0 }), null);
  assert.equal(virtualToInputPos(doc, input, { line: 2, character: 0 }), null);
  assert.equal(virtualToInputPos(doc, input, { line: 3, character: 0 }), null);
  assert.equal(
    virtualToInputPos(doc, input, { line: 4, character: REPL_INTERNAL_PREFIX.length - 1 }),
    null,
  );
  assert.equal(
    virtualToInputRange(doc, input, {
      start: { line: 1, character: 0 },
      end: { line: 4, character: REPL_INTERNAL_PREFIX.length + 1 },
    }),
    null,
  );

  // Surrogate pair round-trip (UTF-16 length of "𠀋" is 2)
  const emojiInput = "\"𠀋a\"\n\"😀b\"";
  const emojiDoc = buildReplVirtualDoc(decls, emojiInput);
  for (let offset = 0; offset <= emojiInput.length; offset++) {
    const pos: Utf16Pos = offsetToPos(emojiInput, offset);
    assert.equal(posToOffset(emojiInput, pos), offset);
    const vp = inputToVirtualPos(emojiDoc, emojiInput, pos);
    assert.ok(vp !== null);
    assert.deepEqual(virtualToInputPos(emojiDoc, emojiInput, vp), pos);
  }

  // Declarations are NOT wrapped; let..in expressions and comparisons ARE wrapped
  assert.equal(shouldWrapExpression("f :: Int -> Int"), false);
  assert.equal(shouldWrapExpression("f x = x + 1"), false);
  assert.equal(shouldWrapExpression("import Prelude"), false);
  assert.equal(shouldWrapExpression("data Color = Red | Blue"), false);
  assert.equal(shouldWrapExpression("a == b"), true);
  assert.equal(shouldWrapExpression("let x = 1 in x + 2"), true);
  assert.equal(shouldWrapExpression("   "), false);
});

test("ADR 0316 I3: revision、selectionSeq、sessionEpoch、requestSeq の不一致および IME 変換中の応答を破棄する", async () => {
  const base = { sessionEpoch: 1, revision: 2, selectionSeq: 3, requestSeq: 4 };
  assert.equal(isStampCurrent(base, base, false), true);
  assert.equal(isStampCurrent(base, base, true), false);
  assert.equal(isStampCurrent(base, { ...base, sessionEpoch: 2 }, false), false);
  assert.equal(isStampCurrent(base, { ...base, revision: 3 }, false), false);
  assert.equal(isStampCurrent(base, { ...base, selectionSeq: 4 }, false), false);
  assert.equal(isStampCurrent(base, { ...base, requestSeq: 5 }, false), false);

  let composing = false;
  let resolveComplete!: (items: ReplCompletionItem[]) => void;
  const sched = makeManualScheduler();
  const mock = makeMockBridge({
    complete: () =>
      new Promise<ReplCompletionItem[]>((resolve) => {
        resolveComplete = resolve;
      }),
  });
  const session = createReplLspSession(mock.bridge, {
    wait: sched.wait,
    isComposing: () => composing,
    syncSettleMs: 0,
  });
  await session.start("s1");

  const received: ReplCompletionItem[][] = [];
  session.requestCompletion([], "ma", 2, true, (items) => received.push(items));
  sched.flush();
  // Change input before response resolves -> stale revision
  session.sync([], "map");
  resolveComplete([{ label: "map", source: "lsp" }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(received.length, 0);

  // Selection change before response resolves -> stale selectionSeq
  session.requestCompletion([], "map", 3, true, (items) => received.push(items));
  sched.flush();
  session.setSelection();
  resolveComplete([{ label: "map", source: "lsp" }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(received.length, 0);

  // IME composing when response resolves -> dropped
  session.requestCompletion([], "map", 3, true, (items) => received.push(items));
  sched.flush();
  composing = true;
  resolveComplete([{ label: "map", source: "lsp" }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(received.length, 0);

  // Current stamp & not composing -> delivered
  composing = false;
  session.requestCompletion([], "map", 3, true, (items) => received.push(items));
  sched.flush();
  resolveComplete([{ label: "map", source: "lsp" }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(received.length, 1);
  assert.deepEqual(received[0].map((i) => i.label), ["map"]);
});

test("ADR 0316 I4: 内部束縛名 __aleph_repl_input__ を補完候補から除外する", async () => {
  const filtered = filterReplCompletions(
    [
      { label: REPL_INTERNAL_BINDING, source: "lsp" },
      { label: "map", source: "lsp" },
      { label: "maybe", source: "lsp" },
      { label: "map", source: "local" },
    ],
    "",
  );
  assert.deepEqual(filtered.map((i) => i.label), ["map", "maybe"]);

  const sched = makeManualScheduler();
  const mock = makeMockBridge({
    complete: async () => [
      { label: REPL_INTERNAL_BINDING, source: "lsp" },
      { label: "map", source: "lsp" },
    ],
  });
  const session = createReplLspSession(mock.bridge, { wait: sched.wait, syncSettleMs: 0 });
  await session.start("s1");
  let got: ReplCompletionItem[] = [];
  session.requestCompletion([], "m", 1, true, (items) => {
    got = items;
  });
  sched.flush();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(got.map((i) => i.label), ["map"]);
});

test("ADR 0316 I5: ポップアップ表示中の ArrowUp、ArrowDown、Enter、Tab は履歴移動と送信を抑止する", () => {
  const always = () => true;
  assert.equal(classifyReplKey({ key: "ArrowUp" }, false, true, always), "popup-up");
  assert.equal(classifyReplKey({ key: "ArrowDown" }, false, true, always), "popup-down");
  assert.equal(classifyReplKey({ key: "Enter" }, false, true, always), "popup-accept");
  assert.equal(classifyReplKey({ key: "Tab" }, false, true, always), "popup-accept");
  assert.equal(
    classifyReplKey({ key: "Enter", shiftKey: true }, false, true, always),
    "popup-close-newline",
  );
  assert.equal(classifyReplKey({ key: "Escape" }, false, true, always), "popup-close");
  assert.equal(
    classifyReplKey({ key: "c", ctrlKey: true }, false, true, always),
    "cancel",
  );

  // Popup closed restores history and submit
  assert.equal(classifyReplKey({ key: "ArrowUp" }, false, false, always), "history-up");
  assert.equal(classifyReplKey({ key: "ArrowDown" }, false, false, always), "history-down");
  assert.equal(classifyReplKey({ key: "ArrowUp" }, false, false, () => false), "ignore");
  assert.equal(classifyReplKey({ key: "Enter" }, false, false, always), "submit");
  assert.equal(classifyReplKey({ key: "Tab" }, false, false, always), "ignore");
  assert.equal(
    classifyReplKey({ key: " ", ctrlKey: true }, false, false, always),
    "popup-trigger",
  );
  assert.equal(
    classifyReplKey({ key: "h", altKey: true }, false, false, always),
    "hover-trigger",
  );
});

test("ADR 0316 I6: IME 変換中のキーイベントは補完の発火、移動、確定、閉じを行わない", () => {
  const always = () => true;
  for (const key of [
    { key: "Enter", isComposing: true },
    { key: "Escape", isComposing: true },
    { key: "ArrowUp", isComposing: true },
    { key: "ArrowDown", isComposing: true },
    { key: "Tab", isComposing: true },
    { key: " ", ctrlKey: true, isComposing: true },
    { key: "Enter", keyCode: 229 },
    { key: "Escape", keyCode: 229 },
  ]) {
    assert.equal(classifyReplKey(key, false, true, always), "ignore");
    assert.equal(classifyReplKey(key, false, false, always), "ignore");
  }
  assert.equal(classifyReplKey({ key: "Enter" }, true, true, always), "ignore");

  // Auto-trigger rules
  assert.equal(shouldAutoTriggerCompletion("ma", 2), true);
  assert.equal(shouldAutoTriggerCompletion("Foo.", 4), true);
  assert.equal(shouldAutoTriggerCompletion("f ::", 4), true);
  assert.equal(shouldAutoTriggerCompletion("f :", 3), false);
  assert.equal(shouldAutoTriggerCompletion("ma ", 3), false);
});

test("ADR 0316 I7: 候補行 min-height が 24px 以上で dismissOnOutside により閉じ解除後に反応しない", () => {
  const css = readFileSync(new URL("./style.css", import.meta.url), "utf8");
  const match = css.match(/\.er-complete-item\s*\{[^}]*min-height:\s*(\d+)px/);
  assert.ok(match, "expected .er-complete-item to specify min-height in px");
  assert.ok(Number(match[1]) >= 24, `expected min-height >= 24px, got ${match[1]}px`);

  // Minimal DOM stub for dismissOnOutside lifecycle verification
  const makeTarget = () => {
    const map = new Map<string, Set<{ fn: EventListener; capture: boolean }>>();
    return {
      addEventListener(type: string, fn: EventListener, capture = false) {
        let set = map.get(type);
        if (!set) {
          set = new Set();
          map.set(type, set);
        }
        set.add({ fn, capture: Boolean(capture) });
      },
      removeEventListener(type: string, fn: EventListener, capture = false) {
        const set = map.get(type);
        if (!set) return;
        for (const entry of set) {
          if (entry.fn === fn && entry.capture === Boolean(capture)) {
            set.delete(entry);
          }
        }
      },
      emit(type: string, event: unknown) {
        for (const entry of [...(map.get(type) ?? [])]) {
          entry.fn(event as Event);
        }
      },
      listenerCount(type: string) {
        return map.get(type)?.size ?? 0;
      },
    };
  };

  const prevDoc = (globalThis as { document?: unknown }).document;
  const prevWin = (globalThis as { window?: unknown }).window;
  const fakeDoc = makeTarget();
  const fakeWin = makeTarget();
  const insideNode = { contains: (n: unknown) => n === insideNode } as unknown as Node;
  const anchorNode = { contains: (n: unknown) => n === anchorNode } as unknown as Node;
  const outsideNode = {};

  (globalThis as { document?: unknown }).document = fakeDoc;
  (globalThis as { window?: unknown }).window = fakeWin;
  try {
    const reasons: string[] = [];
    const dispose = dismissOnOutside({
      inside: [insideNode],
      anchor: anchorNode,
      onDismiss: (reason) => reasons.push(reason),
    });

    // Clicking inside popup or anchor does not dismiss
    fakeDoc.emit("pointerdown", { button: 0, target: insideNode });
    fakeDoc.emit("pointerdown", { button: 0, target: anchorNode });
    assert.deepEqual(reasons, []);

    // Outside press dismisses
    fakeDoc.emit("pointerdown", { button: 0, target: outsideNode });
    assert.deepEqual(reasons, ["outside"]);

    // Window blur dismisses
    fakeWin.emit("blur", {});
    assert.deepEqual(reasons, ["outside", "blur"]);

    // Composing Escape does NOT dismiss
    fakeWin.emit("keydown", {
      key: "Escape",
      isComposing: true,
      keyCode: 229,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
    assert.deepEqual(reasons, ["outside", "blur"]);

    // Non-composing Escape dismisses
    fakeWin.emit("keydown", {
      key: "Escape",
      isComposing: false,
      keyCode: 27,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
    assert.deepEqual(reasons, ["outside", "blur", "escape"]);

    // Dispose removes all listeners cleanly
    dispose();
    assert.equal(fakeDoc.listenerCount("pointerdown"), 0);
    assert.equal(fakeDoc.listenerCount("mouseup"), 0);
    assert.equal(fakeWin.listenerCount("blur"), 0);
    assert.equal(fakeWin.listenerCount("keydown"), 0);
    fakeDoc.emit("pointerdown", { button: 0, target: outsideNode });
    assert.deepEqual(reasons, ["outside", "blur", "escape"]);
  } finally {
    (globalThis as { document?: unknown }).document = prevDoc;
    (globalThis as { window?: unknown }).window = prevWin;
  }
});

test("ADR 0316 I8: 別 URI の診断を破棄し診断とホバー文字列を HTML エスケープする", async () => {
  const decls = ["double :: Int -> Int\ndouble x = x * 2"];
  const input = "<bad>";
  const doc = buildReplVirtualDoc(decls, input);
  const expectedUri = "file:///cache/emet-repl-lsp/session-1.emet";
  const manifestUri = "file:///cache/emet-repl-lsp/manifest.toml";

  const manifestDiags: ReplDiagnostic[] = [
    {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      severity: 1,
      message: "manifest.toml がありません",
      code: "G03016",
    },
  ];
  assert.deepEqual(filterReplDiagnostics(expectedUri, manifestUri, manifestDiags, doc, input), []);

  // Out-of-range prelude diagnostic is dropped; in-range diagnostic is mapped back
  const mixedDiags: ReplDiagnostic[] = [
    {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } },
      severity: 1,
      message: "in prelude",
    },
    {
      range: {
        start: { line: doc.inputStartLine, character: doc.firstLinePrefixLen },
        end: { line: doc.inputStartLine, character: doc.firstLinePrefixLen + 5 },
      },
      severity: 1,
      message: "<script>alert(1)</script>",
    },
  ];
  const mapped = filterReplDiagnostics(expectedUri, expectedUri, mixedDiags, doc, input);
  assert.equal(mapped.length, 1);
  assert.deepEqual(mapped[0].range, {
    start: { line: 0, character: 0 },
    end: { line: 0, character: 5 },
  });

  const diagHtml = renderReplHighlightWithDiagnostics(input, mapped, highlightEmetHtml);
  assert.equal(diagHtml.includes("<script>"), false);
  assert.equal(diagHtml.includes("<bad>"), false);
  assert.match(diagHtml, /class="er-diag-mark er-diag-sev-1"/);
  assert.match(diagHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(diagHtml, /&lt;<\/span><span class="t-var">bad<\/span><span class="t-operator">&gt;/);

  const hoverHtml = formatHoverHtml("`double :: Int -> Int` <script>x</script>", highlightEmetHtml);
  assert.equal(hoverHtml.includes("<script>"), false);
  assert.match(hoverHtml, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(hoverHtml, /class="er-hover-code"/);

  // Through createReplLspSession: manifest URI notifications are ignored
  const sched = makeManualScheduler();
  const received: ReplDiagnostic[][] = [];
  const mock = makeMockBridge();
  const session = createReplLspSession(mock.bridge, {
    wait: sched.wait,
    onDiagnostics: (diags) => received.push(diags),
  });
  await session.start("1");
  session.sync(decls, input);
  sched.flush();
  mock.emitDiagnostics(manifestUri, manifestDiags);
  assert.equal(received.length, 0);
  mock.emitDiagnostics(session.currentUri(), mixedDiags);
  assert.equal(received.length, 1);
  assert.equal(received[0].length, 1);
});

test("ADR 0316 I9: LSP 利用不可時に EMET_KEYWORDS のフォールバック補完を返し入力を止めない", async () => {
  const decls = [
    "double :: Int -> Int\ndouble x = x * 2",
    "data Color = Red | Blue",
  ];
  assert.deepEqual(extractDeclaredNames(decls), ["double", "Color", "Red", "Blue"]);
  assert.ok(EMET_KEYWORD_LIST.includes("import"));

  const kw = fallbackCompletions(decls, "im");
  assert.deepEqual(kw, [{ label: "import", source: "keyword" }]);
  const local = fallbackCompletions(decls, "do");
  assert.deepEqual(local, [{ label: "double", source: "local" }]);

  // When bridge.start fails, session falls back to EMET_KEYWORDS + declared names
  const sched = makeManualScheduler();
  const failing = makeMockBridge({
    start: async () => {
      throw new Error("golem not found");
    },
  });
  const session = createReplLspSession(failing.bridge, { wait: sched.wait });
  const ok = await session.start("s-fail");
  assert.equal(ok, false);
  let items: ReplCompletionItem[] = [];
  session.requestCompletion(decls, "im", 2, true, (res) => {
    items = res;
  });
  sched.flush();
  assert.deepEqual(items, [{ label: "import", source: "keyword" }]);

  // When bridge.complete throws/times out, session still falls back cleanly
  const timeoutBridge = makeMockBridge({
    complete: async () => {
      throw new Error("textDocument/completion: timeout");
    },
  });
  const session2 = createReplLspSession(timeoutBridge.bridge, {
    wait: sched.wait,
    syncSettleMs: 0,
  });
  await session2.start("s-timeout");
  let items2: ReplCompletionItem[] = [];
  session2.requestCompletion(decls, "im", 2, true, (res) => {
    items2 = res;
  });
  sched.flush();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(items2, [{ label: "import", source: "keyword" }]);
});

test("ADR 0316 I2, I3: ホバーは宣言更新後の仮想文書を同期し、didChange 後の settle 待機を挟んで呼ばれる", async () => {
  const waits: number[] = [];
  const tasks: { ms: number; run: () => void; cancelled: boolean }[] = [];
  const wait = (ms: number, run: () => void) => {
    waits.push(ms);
    const task = { ms, run, cancelled: false };
    tasks.push(task);
    return () => {
      task.cancelled = true;
    };
  };
  const flushOne = () => {
    const t = tasks.shift();
    if (t && !t.cancelled) t.run();
  };
  let clock = 1000;
  let hoverCalls = 0;
  const mock = makeMockBridge({
    hover: async () => {
      hoverCalls += 1;
      return "`f :: Nat -> Nat -> Nat`";
    },
  });
  const session = createReplLspSession(mock.bridge, {
    wait,
    now: () => clock,
  });
  await session.start("s-hover");

  let result: string | null = null;
  session.requestHover(["f :: Nat -> Nat -> Nat\nf a b = a + b"], "f 1 2", 0, 0, (c) => {
    result = c;
  });
  // First timer: request delay (0ms) -> calls flushSync() -> schedules settle wait
  flushOne();
  assert.equal(mock.syncs.length, 1);
  assert.ok(mock.syncs[0].text.includes("f :: Nat -> Nat -> Nat"));
  assert.ok(mock.syncs[0].text.includes(`${REPL_INTERNAL_SIGNATURE}\n${REPL_INTERNAL_PREFIX}f 1 2`));
  assert.equal(hoverCalls, 0);
  assert.equal(waits.at(-1), REPL_LSP_SYNC_SETTLE);

  // Advance clock past settle delay and flush -> calls bridge.hover
  clock += REPL_LSP_SYNC_SETTLE;
  flushOne();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(hoverCalls, 1);
  assert.equal(result, "`f :: Nat -> Nat -> Nat`");

  // New declaration without calling sync() explicitly must still re-sync because text changed
  session.requestHover(
    ["f :: Nat -> Nat -> Nat\nf a b = a + b", "g :: Nat -> Nat\ng x = x"],
    "f 1 2",
    0,
    0,
    () => {},
  );
  flushOne();
  assert.equal(mock.syncs.length, 2);
  assert.ok(mock.syncs[1].text.includes("g :: Nat -> Nat"));
});
