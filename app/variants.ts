// Finding variant characters (docs/adr/0192): one character of the editor is a
// base and at most one variation selector after it. The candidates come from
// the Rust side (find_variants); this module decides the edit a candidate
// makes and what the panel lists.

export const NOT_ONE = "一字を選んでください";
export const NONE_FOUND = "この字の異体字は見つかりませんでした"; // ADR 0189: not an error text
export const CANNOT_SET = "この書体では組めません"; // ADR 0189: not an error text

/** A candidate as find_variants returns it; `renderable` is null without a specimen font. */
export type Candidate =
  | { kind: "ivd"; selector: number; renderable: boolean | null }
  | { kind: "unihan"; char: number; renderable: boolean | null };

export type OneCharacter = { base: string; selector: string | null };

export const isSelector = (cp: number) => (cp >= 0xFE00 && cp <= 0xFE0F) || (cp >= 0xE0100 && cp <= 0xE01EF);

/** The selected text as one character, or null for two or more, or none. */
export const oneCharacter = (text: string): OneCharacter | null => {
  const [base, selector, ...rest] = [...text];
  if (!base || rest.length || isSelector(base.codePointAt(0)!)) return null;
  if (selector === undefined) return { base, selector: null };
  return isSelector(selector.codePointAt(0)!) ? { base, selector } : null;
};

/** Whether the panel opens for the selected text (I4). */
export const startVariants = (selected: string): { one: OneCharacter } | { message: string } => {
  const one = oneCharacter(selected);
  return one ? { one } : { message: NOT_ONE };
};

/** What a candidate puts in place of the character: the base and its selector, or another character (I2). */
export const candidateText = (one: OneCharacter, candidate: Candidate) =>
  candidate.kind === "ivd" ? one.base + String.fromCodePoint(candidate.selector) : String.fromCodePoint(candidate.char);

/** The text after a candidate replaces the selected character at `range` (I1). */
export const applyVariant = (text: string, range: { from: number; to: number }, one: OneCharacter, candidate: Candidate) =>
  text.slice(0, range.from) + candidateText(one, candidate) + text.slice(range.to);

const codes = (text: string) => [...text].map(c => "U+" + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")).join(" ");

export type PanelItem = { text: string; label: string; faint: boolean; note: string; candidate: Candidate };

/** What the panel lists: every candidate, faint where the font cannot set it (I3, I5). */
export const panelModel = (one: OneCharacter, candidates: Candidate[]): { items: PanelItem[] } | { message: string } => {
  if (!candidates.length) return { message: NONE_FOUND };
  return {
    items: candidates.map(candidate => {
      const text = candidateText(one, candidate);
      const faint = candidate.renderable === false;
      return { text, label: codes(text), faint, note: faint ? CANNOT_SET : "", candidate };
    }),
  };
};
