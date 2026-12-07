// Sample manuscripts for the demo page and the benchmark of ADR 0194:
// Japanese prose (kana, kanji, punctuation and newlines) with the markup of
// Markdown or Golem between the paragraphs.
import type { Language } from "./engine.ts";

const PROSE =
  "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。" +
  "吾輩はここで始めて人間というものを見た。しかもあとで聞くとそれは書生という人間中で一番獰悪な種族であったそうだ。";

const MARKUP: Record<Language, string[]> = {
  markdown: ["## 見出し", "- 箇条の**一つめ**", "> 引用の*ことば*", "```\nコードの行\n```", "[リンク](https://example.com) と `code`"],
  golem: ["## 見出し", "@label section", "- 箇条の[ruby 漢字: かんじ]", "%%注釈%%の行", "```gm\n[ruby 字: じ]\n```", "= 項目 ##12##"],
};

export type SampleSize = { name: "small" | "medium" | "large" | "xlarge"; bytes?: number; chars?: number };

/** The four sizes of ADR 0194: about 10 KiB, 100 KiB and 1 MiB, and 1,000,000 characters. */
export const SAMPLE_SIZES: SampleSize[] = [
  { name: "small", bytes: 10 * 1024 },
  { name: "medium", bytes: 100 * 1024 },
  { name: "large", bytes: 1024 * 1024 },
  { name: "xlarge", chars: 1_000_000 },
];

const utf8 = (c: string) => {
  const code = c.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
};

export const sampleText = (language: Language, size: SampleSize): string => {
  const prose = [...PROSE];
  const parts: string[] = [];
  let [chars, bytes, at, paragraph] = [0, 0, 0, 0];
  const full = () => (size.chars !== undefined ? chars >= size.chars : bytes >= (size.bytes ?? 0));
  const add = (c: string) => {
    parts.push(c);
    chars += 1;
    bytes += utf8(c);
  };
  while (!full()) {
    if (paragraph % 5 === 4) {
      const markup = MARKUP[language][paragraph % MARKUP[language].length];
      for (const c of markup + "\n") {
        if (full()) break;
        add(c);
      }
    }
    const length = 40 + ((paragraph * 7919) % 360);
    for (let i = 0; i < length && !full(); i += 1) {
      add(prose[at % prose.length]);
      at += 1;
    }
    if (!full()) add("\n");
    paragraph += 1;
  }
  return parts.join("");
};
