// Tests of the selection dictionary's menu and panel (docs/adr/0256).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CANCELLED, MANY_LINES, MANY_RANGES, NO_WORD, createExternalConfirm, dictionaryEntries, handOverMessage, handedOver, lookupWord, panelModel, runProvider,
  type Calls, type Dictionary, type Lookup, type Panel, type Provider,
} from "./dictionary.ts";
import { contextSelection, isContextMenuKey } from "./ui/context-menu-model.ts";

const JA: Dictionary = { id: "wordnet-ja", version: "1.1", language: "ja", attribution: "日本語ワードネット", source: "https://example.invalid/ja", license: "LICENSE" };

/** A sheet with a selection, and the calls a lookup makes, recorded. */
const sheet = (text: string, from: number, to: number) => {
  const state = { text, revision: 1, selection: { anchor: from, head: to } };
  const opened = { ...state, selection: { ...state.selection } };
  const current = () => state.text === opened.text && state.revision === opened.revision
    && state.selection.anchor === opened.selection.anchor && state.selection.head === opened.selection.head;
  const log: string[] = [];
  let answer: Lookup = { kind: "found", dictionary: JA, senses: [{ lemma: "犬", partOfSpeech: "n", synset: "02084071-n", gloss: "イヌ属の動物", synonyms: ["イヌ", "ドッグ"] }] };
  let confirmed = true;
  const shown: Panel[] = [];
  let pick: ((language: string) => void) | undefined;
  const calls: Calls = {
    lookup: async (word, manual) => { log.push(`lookup ${word} ${manual}`); return answer; },
    open: async (provider, word) => { log.push(`open ${provider} ${word}`); },
    confirm: async message => { log.push(`confirm ${message}`); return confirmed; },
    show: (_word, panel, choose) => { shown.push(panel); pick = choose; },
    say: message => { log.push(`say ${message}`); },
  };
  const target = { selected: text.slice(from, to), current };
  return {
    state, current, log, shown, calls, target,
    answer: (next: Lookup) => { answer = next; },
    decline: () => { confirmed = false; },
    pick: (language: string) => pick?.(language),
  };
};

test("ADR 0256 I1: right-clicking inside the selection keeps it, and outside moves the caret", () => {
  for (const selection of [{ anchor: 2, head: 5 }, { anchor: 5, head: 2 }]) {
    assert.deepEqual(contextSelection(selection, 3), selection);
    assert.deepEqual(contextSelection(selection, 2), selection);
    assert.deepEqual(contextSelection(selection, 5), selection);
    assert.deepEqual(contextSelection(selection, 7), { anchor: 7, head: 7 });
  }
  // the keyboard opens the same menu
  assert.equal(isContextMenuKey({ key: "ContextMenu", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false }), true);
  assert.equal(isContextMenuKey({ key: "F10", shiftKey: true, altKey: false, ctrlKey: false, metaKey: false }), true);
});

test("ADR 0256 I1: the looked-up word is the one range without the white space around it", () => {
  assert.deepEqual(lookupWord("  犬　"), { word: "犬" });
  assert.deepEqual(lookupWord("ice cream"), { word: "ice cream" });
  assert.deepEqual(lookupWord(""), { reason: NO_WORD });
  assert.deepEqual(lookupWord(" \t"), { reason: NO_WORD });
  assert.deepEqual(lookupWord("犬\n猫"), { reason: MANY_LINES });
  assert.deepEqual(lookupWord("犬", 2), { reason: MANY_RANGES });
});

test("ADR 0256 I1: the three dictionaries are disabled, with the reason, for a selection that cannot be looked up", () => {
  const labels = dictionaryEntries("犬", {}).map(e => [e.label, e.disabled]);
  assert.deepEqual(labels, [["同梱辞書", false], ["辞書 by 物書堂", false], ["OS の辞書", false]]);
  for (const [selected, ranges, reason] of [["", 1, NO_WORD], ["犬\n猫", 1, MANY_LINES], ["犬", 2, MANY_RANGES]] as const) {
    assert.deepEqual(dictionaryEntries(selected, {}, ranges).map(e => [e.disabled, e.hint]), [[true, reason], [true, reason], [true, reason]]);
  }
  const missing = dictionaryEntries("犬", { monokakido: { available: false, reason: "辞書 by 物書堂が見つからないので渡せません" }, system: { available: true, reason: null } });
  assert.deepEqual(missing.map(e => [e.provider, e.disabled, e.hint]), [
    ["builtIn", false, undefined], ["monokakido", true, "辞書 by 物書堂が見つからないので渡せません"], ["system", false, undefined],
  ]);
});

test("ADR 0256 I1: looking up in any dictionary leaves the text, the revision and the selection as they were", async () => {
  for (const provider of ["builtIn", "monokakido", "system"] as Provider[]) {
    const s = sheet("これは犬です", 3, 4);
    const before = JSON.stringify(s.state);
    await runProvider(provider, s.target, s.calls);
    assert.equal(JSON.stringify(s.state), before, provider);
    assert.equal(s.current(), true);
  }
});

test("ADR 0256 I1: a change of the revision or the selection after the menu opened cancels the lookup", async () => {
  const revised = sheet("これは犬です", 3, 4);
  revised.state.revision = 2;
  await runProvider("builtIn", revised.target, revised.calls);
  assert.deepEqual(revised.log, [`say ${CANCELLED}`]);
  assert.equal(revised.shown.length, 0);

  // the selection moves while the lookup is on its way: its result is dropped
  const moved = sheet("これは犬です", 3, 4);
  moved.calls.lookup = async () => { moved.state.selection.head = 5; return { kind: "notFound", dictionary: JA }; };
  await runProvider("builtIn", moved.target, moved.calls);
  assert.equal(moved.shown.length, 0);
  assert.deepEqual(moved.log, [`say ${CANCELLED}`]);

  // the selection moves while the person reads the notice: nothing leaves Aleph
  const external = sheet("これは犬です", 3, 4);
  external.calls.confirm = async () => { external.state.selection.anchor = 0; return true; };
  await runProvider("monokakido", external.target, external.calls);
  assert.deepEqual(external.log, [`say ${CANCELLED}`]);
});

test("ADR 0256 I2: an external dictionary gets the word once, after the notice, and a declined notice sends nothing", async () => {
  for (const provider of ["monokakido", "system"] as const) {
    const s = sheet("a dog barks", 1, 6);
    await runProvider(provider, s.target, s.calls);
    assert.deepEqual(s.log, [`confirm ${handOverMessage(provider, "dog")}`, `open ${provider} dog`, `say ${handedOver(provider)}`]);
    const declined = sheet("a dog barks", 1, 6);
    declined.decline();
    await runProvider(provider, declined.target, declined.calls);
    assert.deepEqual(declined.log.filter(l => l.startsWith("open")), []);
  }
  const bundled = sheet("a dog barks", 2, 5);
  await runProvider("builtIn", bundled.target, bundled.calls);
  assert.deepEqual(bundled.log, ["lookup dog null"]);
});

test("ADR 0256 I2: a word not in the bundled dictionary is not found, which differs from a dictionary that could not be read", () => {
  const none = panelModel("猫", { kind: "notFound", dictionary: JA });
  assert.equal(none.message, "日本語（ja）の同梱辞書に「猫」はありません");
  assert.match(none.source ?? "", /日本語ワードネット/);
  const failed = panelModel("猫", { kind: "loadFailed", reason: "索引の SHA-256 が dictionary.toml と違います" });
  assert.match(failed.message ?? "", /^error\[A13001\]: 同梱辞書を読み込めませんでした。/);
  assert.equal(failed.source, undefined);
});

test("ADR 0256 I3: every sense is shown in the order the index gives, with its source", () => {
  const panel = panelModel("犬", {
    kind: "found", dictionary: JA, senses: [
      { lemma: "犬", partOfSpeech: "n", synset: "02084071-n", gloss: "イヌ属の動物", synonyms: ["イヌ", "ドッグ"] },
      { lemma: "犬", partOfSpeech: "n", synset: "10641755-n", gloss: "秘密諜報部員", synonyms: ["スパイ"] },
      { lemma: "犬", partOfSpeech: "v", synset: "01950128-v", gloss: "", synonyms: [] },
    ],
  });
  assert.deepEqual(panel.rows.map(r => [r.part, r.gloss, r.synonyms]), [
    ["名詞", "イヌ属の動物", "イヌ、ドッグ"], ["名詞", "秘密諜報部員", "スパイ"], ["動詞", "（語義なし）", ""],
  ]);
  assert.equal(panel.source, "出典: 日本語ワードネット（wordnet-ja 1.1、https://example.invalid/ja）");
});

test("ADR 0256 I2: external dictionary consent is remembered per provider after approval", async () => {
  const saved = new Map<string, string>();
  const store = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); },
  };
  let answer = false;
  let prompts = 0;
  const confirm = createExternalConfirm(async () => { prompts += 1; return answer; }, store);
  assert.equal(await confirm("system", "notice"), false);
  assert.equal(prompts, 1);
  answer = true;
  assert.equal(await confirm("system", "notice"), true);
  assert.equal(prompts, 2);
  assert.equal(await confirm("system", "notice"), true);
  assert.equal(prompts, 2);
  assert.equal(await confirm("monokakido", "notice"), true);
  assert.equal(prompts, 3);
});

// ADR 0256: a page of no origin, such as a fixture page in a WKWebView, throws on reading
// localStorage; the consent then asks each time instead of stopping the module from loading
test("external dictionary consent asks each time where reading localStorage throws", async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("SecurityError"); } });
  try {
    let prompts = 0;
    const confirm = createExternalConfirm(async () => { prompts += 1; return true; });
    assert.equal(await confirm("system", "notice"), true);
    assert.equal(await confirm("system", "notice"), true);
    assert.equal(prompts, 2);
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

// ADR 0256: without a language the person picks one, and an unsupported one is named
test("a lookup without a language asks for one and looks up again in the language picked", async () => {
  const s = sheet("犬", 0, 1);
  s.answer({ kind: "ask", languages: ["en", "ja"] });
  await runProvider("builtIn", s.target, s.calls);
  assert.deepEqual(s.shown[0].languages, ["en", "ja"]);
  s.answer({ kind: "notFound", dictionary: JA });
  s.pick("ja");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(s.log, ["lookup 犬 null", "lookup 犬 ja"]);
  const unsupported = panelModel("Hund", { kind: "unsupported", language: "de", languages: ["en", "ja"] });
  assert.equal(unsupported.message, "de の同梱辞書はありません。別の言語を選んでください");
  assert.deepEqual(unsupported.languages, ["en", "ja"]);
});
