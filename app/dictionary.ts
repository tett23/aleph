// The selection dictionary (docs/adr/0256): what the context menu offers for
// the selected text, and what the panel shows of a lookup. The lookups and
// the calls of the external dictionaries are on the Rust side.
import { withCause } from "./messages.ts";

export type Provider = "builtIn" | "monokakido" | "system";
export type External = Exclude<Provider, "builtIn">;

export const PROVIDERS: readonly { provider: Provider; label: string }[] = [
  { provider: "builtIn", label: "同梱辞書" },
  { provider: "monokakido", label: "辞書 by 物書堂" },
  { provider: "system", label: "OS の辞書" },
];

export const NO_WORD = "語を選んでください";
export const MANY_RANGES = "複数の範囲を選んでいるので引けません"; // ADR 0189: not an error text
export const MANY_LINES = "改行を含む選択は引けません"; // ADR 0189: not an error text
export const CANCELLED = "メニューを開いた後に原稿か選択が変わったので、辞書を引くのをやめました";

/** The word a selection looks up: the one range without the white space around it (I1). */
export const lookupWord = (text: string, ranges = 1): { word: string } | { reason: string } => {
  if (ranges > 1) return { reason: MANY_RANGES };
  const word = text.trim();
  if (!word) return { reason: NO_WORD };
  if (/[\n\r]|\p{Zl}|\p{Zp}/u.test(word)) return { reason: MANY_LINES };
  return { word };
};

export type Availability = { available: boolean; reason: string | null };
export type Status = Partial<Record<External, Availability>>;

export type Entry = { provider: Provider; label: string; disabled: boolean; hint?: string };

/** The three items of 「辞書を引く」, disabled with the reason where they cannot be used. */
export const dictionaryEntries = (selected: string, status: Status, ranges = 1): Entry[] => {
  const word = lookupWord(selected, ranges);
  return PROVIDERS.map(({ provider, label }) => {
    if ("reason" in word) return { provider, label, disabled: true, hint: word.reason };
    const state = provider === "builtIn" ? undefined : status[provider];
    return state && !state.available
      ? { provider, label, disabled: true, hint: state.reason ?? "使えません" } // ADR 0189: not an error text
      : { provider, label, disabled: false };
  });
};

/** What is said before the word leaves Aleph. */
export const handOverMessage = (provider: External, word: string) =>
  `「${word}」を${provider === "monokakido" ? "辞書 by 物書堂（別のアプリ）" : "OS の辞書"}に渡します。`
  + "渡した後の履歴や通信は Aleph では制御できません。";

export type ConsentStore = Pick<Storage, "getItem" | "setItem">;

const consentKey = (provider: External) => `aleph.dictionary.consent.${provider}`;

/** The page's localStorage, or null where there is none or reading it throws (a page of no origin). */
const pageStorage = (): ConsentStore | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

/** Remembers per-provider consent so the external hand-over dialog is not repeated. */
export const createExternalConfirm = (
  confirm: (message: string) => Promise<boolean>,
  storage: ConsentStore | null | undefined = pageStorage(),
): ((provider: External, message: string) => Promise<boolean>) => async (provider, message) => {
  try {
    if (storage?.getItem(consentKey(provider)) === "1") return true;
  } catch { /* ignore unavailable storage */ }
  const ok = await confirm(message);
  if (ok) {
    try { storage?.setItem(consentKey(provider), "1"); } catch { /* ignore unavailable storage */ }
  }
  return ok;
};

/** What is said after the external dictionary was called: the launch, not the result of its search. */
export const handedOver = (provider: External) => provider === "monokakido"
  ? "辞書 by 物書堂を開きました。検索の結果は辞書 by 物書堂で確かめてください"
  : "OS の辞書に渡しました。検索の結果は OS の辞書の表示で確かめてください";

export type Dictionary = { id: string; version: string; language: string; attribution: string; source: string; license: string };
export type Sense = { lemma: string; partOfSpeech: string; synset: string; gloss: string; synonyms: string[] };
export type Lookup =
  | { kind: "found"; dictionary: Dictionary; senses: Sense[] }
  | { kind: "notFound"; dictionary: Dictionary }
  | { kind: "loadFailed"; reason: string }
  | { kind: "ask"; languages: string[] }
  | { kind: "unsupported"; language: string; languages: string[] };

const PARTS: Record<string, string> = { n: "名詞", v: "動詞", a: "形容詞", r: "副詞" };

const LANGUAGES: Record<string, string> = { ja: "日本語", en: "英語" };
export const languageName = (tag: string) => LANGUAGES[tag] ? `${LANGUAGES[tag]}（${tag}）` : tag;

export type Row = { lemma: string; part: string; gloss: string; synonyms: string };
export type Panel = {
  title: string;
  rows: Row[];
  message?: string;
  /** The languages to pick from, when the lookup asks for one. */
  languages?: string[];
  source?: string;
};

/** What the panel shows of a lookup; no entry and a dictionary that could not be read differ. */
export const panelModel = (word: string, lookup: Lookup): Panel => {
  const title = `「${word}」`;
  const source = (d: Dictionary) => `出典: ${d.attribution}（${d.id} ${d.version}、${d.source}）`;
  switch (lookup.kind) {
    case "found":
      return {
        title,
        rows: lookup.senses.map(s => ({
          lemma: s.lemma, part: PARTS[s.partOfSpeech] ?? s.partOfSpeech, gloss: s.gloss || "（語義なし）", synonyms: s.synonyms.join("、"),
        })),
        source: source(lookup.dictionary),
      };
    case "notFound":
      return { title, rows: [], message: `${languageName(lookup.dictionary.language)}の同梱辞書に「${word}」はありません`, source: source(lookup.dictionary) };
    case "loadFailed":
      return { title, rows: [], message: withCause("error[A13001]: 同梱辞書を読み込めませんでした。Aleph を入れなおしてください", lookup.reason) };
    case "ask":
      return { title, rows: [], message: "引く辞書の言語を選んでください", languages: lookup.languages };
    case "unsupported":
      return { title, rows: [], message: `${lookup.language} の同梱辞書はありません。別の言語を選んでください`, languages: lookup.languages };
  }
};

/** The selection a menu was opened for; `current` holds while the sheet, its revision and the selection are unchanged. */
export type Target = { selected: string; ranges?: number; current: () => boolean };

/** What a lookup calls; the panel module passes the real ones, tests fakes. */
export type Calls = {
  lookup: (word: string, manual: string | null) => Promise<Lookup>;
  open: (provider: External, word: string) => Promise<void>;
  confirm: (message: string, provider?: External) => Promise<boolean>;
  show: (word: string, panel: Panel, pick: (language: string) => void) => void;
  say: (message: string) => void;
};

/**
 * Looks the target up with `provider`. It reads the selection and never
 * edits the sheet (I1); the external dictionaries get the word only after
 * the person was told it leaves Aleph, and one call each (I2).
 */
export const runProvider = async (provider: Provider, target: Target, calls: Calls, manual: string | null = null): Promise<void> => {
  const picked = lookupWord(target.selected, target.ranges);
  if ("reason" in picked) return calls.say(picked.reason);
  const { word } = picked;
  try {
    if (provider === "builtIn") {
      const done = await whileCurrent(target.current, () => calls.lookup(word, manual));
      if ("cancelled" in done) return calls.say(CANCELLED);
      return calls.show(word, panelModel(word, done.result), language => void runProvider(provider, target, calls, language));
    }
    if (!target.current()) return calls.say(CANCELLED);
    if (!await calls.confirm(handOverMessage(provider, word), provider)) return;
    if (!target.current()) return calls.say(CANCELLED);
    await calls.open(provider, word);
    calls.say(handedOver(provider));
  } catch (error) {
    calls.say(withCause("error[A13002]: 辞書を引けませんでした。もう一度「辞書を引く」から選んでください", error));
  }
};

/**
 * Runs `request` and hands its result on only while `current()` still holds:
 * a change of the sheet, its revision or the selection after the menu opened
 * cancels the lookup (I1).
 */
export const whileCurrent = async <T>(current: () => boolean, request: () => Promise<T>): Promise<{ result: T } | { cancelled: true }> => {
  if (!current()) return { cancelled: true };
  const result = await request();
  return current() ? { result } : { cancelled: true };
};
