// What the list of the output's fonts and the screen of a font's terms show (docs/adr/0365).
import type { FontTermsItem, OutputFontPermission, OutputFontPermissionInput, OutputFontReview, OutputFontState, OutputFontUse } from "./api.ts";
import { basename } from "./path.ts";

const PURPOSE: Record<string, string> = {
  "pdf-subset": "PDF に埋め込む", "pdf-whole": "PDF に全体を埋め込む",
  "html-bundle": "HTML に同梱する", "epub-bundle": "EPUB に同梱する",
};
export const purposeLabel = (purpose: string) => PURPOSE[purpose] ?? purpose;
/** The output a use belongs to, for the scope of a permission. */
const outputLabel = (purpose: string) => purpose.split("-")[0].toUpperCase();

/** One face of a row, with its uses in the row's state. */
export type RowFace = { label: string; font: OutputFontReview; uses: OutputFontUse[] };
export type FontRow = {
  state: OutputFontState; name: string; folder: string; why: string; next: string;
  permitted: boolean; faces: RowFace[];
};

/** The writer's work first (docs/adr/0365). */
const ORDER: OutputFontState[] = ["terms-changed", "eligible", "denied", "ktav-too-old", "edition-missing", "usable"];

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const STYLE = /-((?:thin|hairline|(?:extra|ultra|demi|semi)?(?:light|bold)|regular|normal|book|medium|heavy|black|italic|oblique|variable)+)$/i;

/** The face as its file names it: ktav gives no style, so `-Bold` at the end of the name, else the whole name. */
export const faceLabel = (font: { path: string; face: number }, collection: boolean) => {
  const stem = basename(font.path).replace(/\.[^.]*$/, "");
  return (STYLE.exec(stem)?.[1] ?? stem) + (collection ? `（フェイス ${font.face}）` : "");
};

export const fontRows = (fonts: OutputFontReview[]): FontRow[] => {
  const rows = new Map<string, FontRow>();
  for (const font of fonts) {
    const label = faceLabel(font, fonts.filter((other) => other.path === font.path).length > 1);
    for (const use of font.uses) {
      const name = use.family ?? basename(font.path);
      const folder = folderOf(font.path);
      const permitted = use.permissions.length > 0;
      const key = JSON.stringify([use.state, name, folder, use.why, permitted]);
      const row = rows.get(key) ?? { state: use.state, name, folder, why: use.why, next: use.next, permitted, faces: [] };
      rows.set(key, row);
      const face = row.faces.find((known) => known.font === font);
      if (face) face.uses.push(use);
      else row.faces.push({ label, font, uses: [use] });
    }
  }
  const sorted = [...rows.values()].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  // two files of one style in a row are told apart by their names
  for (const { faces } of sorted) {
    const labels = faces.map((face) => face.label);
    for (const [i, face] of faces.entries()) {
      if (labels.indexOf(labels[i]) !== labels.lastIndexOf(labels[i])) face.label = basename(face.font.path);
    }
  }
  return sorted;
};

export const canPermit = (row: FontRow) => row.state === "terms-changed" || row.state === "eligible";

/** The uses of a row, each once, in the order of the output. */
export const rowPurposes = (row: FontRow) => [...new Set(row.faces.flatMap((face) => face.uses.map((use) => use.purpose)))];

// ---------------------------------------------------------------- the terms

export type Decoded = { text: string; shiftJis: boolean };

/** The text of a document: a BOM's encoding, else UTF-8, else Shift_JIS; null when none reads it. */
export const decodeText = (bytes: Uint8Array): Decoded | null => {
  const starts = (...head: number[]) => head.every((byte, i) => bytes[i] === byte);
  const labels = starts(0xef, 0xbb, 0xbf) ? ["utf-8"]
    : starts(0xff, 0xfe) ? ["utf-16le"]
      : starts(0xfe, 0xff) ? ["utf-16be"]
        : ["utf-8", "shift_jis"];
  for (const label of labels) {
    try {
      const text = new TextDecoder(label, { fatal: true }).decode(bytes);
      // a NUL is what a binary file has, and Shift_JIS lets through
      if (!text.includes("\0")) return { text, shiftJis: label === "shift_jis" };
    } catch {
      // the next encoding
    }
  }
  return null;
};

/** One text of the terms as the screen shows it, once for all the faces that have it. */
export type TermsText = {
  heading: string; note: string;
  /** null: the screen cannot show the document. */
  text: string | null;
  /** The document to open in Finder, in the project. */
  path: string | null;
  url: string | null;
  /** Where a quotation of it comes from, for the basis. */
  source: string;
  faces: string[];
};

const URL_LIKE = /^https?:\/\/\S+$/;
const EMBEDDED: Record<number, { rank: number; heading: string }> = {
  13: { rank: 1, heading: "フォントに書かれた説明" },
  14: { rank: 2, heading: "配布元の URL" },
  0: { rank: 3, heading: "著作権表示" },
};
const lines = (text: string) => text.replace(/\r\n?/g, "\n");
const UNCONFIRMED = "このフォントの文書か確かめられていません。"; // ADR 0189: not an error text
const SHIFT_JIS = "Shift_JIS で読みました。文字化けしていれば Finder で開いてください。";

type Ranked = TermsText & { rank: number };

const documentText = (font: OutputFontReview, path: string, given: string | null, sha256: string | null, applied: boolean): Ranked => {
  const read = font.texts.find((text) => text.path === path);
  const decoded = given !== null ? { text: given, shiftJis: false } : read ? decodeText(Uint8Array.from(read.bytes)) : null;
  const digest = sha256 ?? read?.sha256;
  return {
    rank: 0, heading: basename(path),
    note: ["フォントと同じフォルダにある文書です。", applied ? "" : UNCONFIRMED, decoded?.shiftJis ? SHIFT_JIS : ""].join(""),
    text: decoded ? lines(decoded.text) : null,
    path, url: null, faces: [],
    source: [path, digest ? `SHA-256 ${digest}` : ""].filter(Boolean).join("、"),
  };
};

const itemText = (font: OutputFontReview, item: FontTermsItem): Ranked => {
  if (item.source === "document") return documentText(font, item.path, item.text, item.sha256, item.applied);
  const text = lines(item.text);
  if (item.source === "standard") {
    return {
      rank: 4, heading: `${item.kind} の標準の全文`, note: "ktav に入っている文です。", text, path: null, url: null, faces: [],
      source: `ktav の ${item.kind} の標準の全文、SHA-256 ${item.sha256}`,
    };
  }
  const { rank, heading } = EMBEDDED[item.name_id] ?? { rank: 3, heading: `フォントに書かれた文（name ID ${item.name_id}）` };
  return {
    rank, heading, note: "", text, path: null, url: URL_LIKE.test(text.trim()) ? text.trim() : null, faces: [],
    source: `${font.path} に書かれた文、name ID ${item.name_id}`,
  };
};

/** Everything a permission of the row stands on, each text once (docs/adr/0365 I2). */
export const rowTerms = (row: FontRow): TermsText[] => {
  const shown = new Map<string, Ranked>();
  for (const { font, uses, label } of row.faces) {
    const items = uses.flatMap((use) => use.terms?.items ?? []).map((item) => itemText(font, item));
    const known = new Set(items.map((item) => item.path));
    const nearby = uses.flatMap((use) => use.nearby_documents)
      .filter((path) => !known.has(path))
      .map((path) => documentText(font, path, null, null, false));
    for (const item of [...items, ...nearby]) {
      const key = JSON.stringify(item.text === null ? [item.path] : [item.rank, item.text]);
      const first = shown.get(key) ?? item;
      shown.set(key, first);
      if (first.path !== item.path && item.path && !first.heading.split("、").includes(basename(item.path))) {
        first.heading += `、${basename(item.path)}`;
      }
      if (!first.faces.includes(label)) first.faces.push(label);
    }
  }
  const all = row.faces.length;
  return [...shown.values()].sort((a, b) => a.rank - b.rank).map(({ rank: _rank, ...item }) => ({
    ...item, faces: item.faces.length === all ? [] : item.faces,
  }));
};

// ---------------------------------------------------------------- the answers

export type Answer = "allowed" | "elsewhere" | "forbidden";
export const ANSWER: Record<Answer, string> = {
  allowed: "許している", elsewhere: "この文だけでは分からない（ほかの方法で確かめた）", forbidden: "禁じている",
};
export type Quote = { text: string; source: string };
export type PurposeAnswer = { purpose: string; answer: Answer | null; quotes: Quote[]; note: string };

export const MAX_QUOTE = 2000;
export const MAX_BASIS = 8000;
const length = (text: string) => [...text].length;

/** The quotation of a selection in a shown text, or why there is none (docs/adr/0365 I4). */
export const quoteOf = (item: TermsText, start: number, end: number): Quote | string => {
  const text = (item.text ?? "").slice(start, end).trim();
  if (!text) return "規約の欄で、根拠にする文を選んでください。";
  if (length(text) > MAX_QUOTE) return `選んだ文が ${length(text)} 文字あります。${MAX_QUOTE} 文字までに分けてください。`;
  const only = item.faces.length ? `、${item.faces.join("、")} だけ` : "";
  return { text, source: item.source + only };
};

const LEAD: Record<Answer, string> = {
  allowed: "規約が許している", elsewhere: "規約の文だけでは分からないので、ほかの方法で確かめた", forbidden: "",
};

/** `day`: YYYY-MM-DD. */
export const basisText = ({ answer, quotes, note }: PurposeAnswer, day: string) => [
  answer ? LEAD[answer] : "",
  ...quotes.map(({ text, source }) => `「${text}」（${source}）`),
  note.trim() ? `補足: ${note.trim()}` : "",
  `${day} に確認`,
].filter(Boolean).join("\n");

/** The day a basis of this screen was confirmed. */
export const basisDay = (basis: string) => /(?:^|\n)(\d{4}-\d{2}-\d{2}) に確認$/.exec(basis)?.[1] ?? null;

/** What an answered use still needs before it can be saved, or null (docs/adr/0365 I3). */
export const missing = (answer: PurposeAnswer, day: string): string | null => {
  const about = purposeLabel(answer.purpose);
  if (answer.answer === "allowed" && !answer.quotes.length) return `「${about}」の根拠にする文を、規約から選んでください。`;
  if (answer.answer === "elsewhere" && !answer.note.trim()) return `「${about}」を確かめた先と内容を、補足に書いてください。`;
  const size = length(basisText(answer, day));
  if (answer.answer !== "forbidden" && size > MAX_BASIS) return `「${about}」の根拠が ${size} 文字あります。${MAX_BASIS} 文字までに短くしてください。`;
  return null;
};

const savable = (answers: PurposeAnswer[]) => answers.filter(({ answer }) => answer === "allowed" || answer === "elsewhere");

/** Why the screen cannot be saved yet, or null. */
export const blocked = (answers: PurposeAnswer[], faces: RowFace[], day: string): string | null => {
  const saved = savable(answers);
  if (!saved.length) {
    return answers.length && answers.every(({ answer }) => answer === "forbidden")
      ? "規約が禁じている書体は、出力に使えません。別の書体に替えてください。"
      : "規約がこの使い方を許しているかを選んでください。";
  }
  if (!faces.length) return "許可する書体を一つ以上選んでください。";
  const unused = saved.find(({ purpose }) => !faces.some(({ uses }) => uses.some((use) => use.purpose === purpose)));
  if (unused) return `「${purposeLabel(unused.purpose)}」で使う書体を一つ以上選んでください。`;
  return saved.map((answer) => missing(answer, day)).find((text) => text !== null) ?? null;
};

/** One permission for each chosen face and use, each with the digest of its own terms (docs/adr/0365 I1). */
export const permissionInputs = (
  faces: RowFace[], answers: PurposeAnswer[], attached: ReadonlySet<string>, day: string,
): OutputFontPermissionInput[] =>
  faces.flatMap(({ font, uses }) => savable(answers).flatMap((answer) =>
    uses.filter((use) => use.purpose === answer.purpose).map((use) => ({
      path: font.path, face: font.face, sha256: font.sha256, purpose: use.purpose,
      basis: basisText(answer, day),
      documents: use.documents.filter((path) => attached.has(path)),
      reviewed_terms: use.terms?.digest ?? null,
    }))));

/** The fonts and uses that a save did not reach. */
export const leftOver = (row: FontRow, inputs: OutputFontPermissionInput[], saved: number) =>
  inputs.slice(saved).map((input) => {
    const face = row.faces.find(({ font }) => font.path === input.path && font.face === input.face);
    return `${face?.label ?? basename(input.path)}（${purposeLabel(input.purpose)}）`;
  }).join("、");

export const scopeText = (row: FontRow, project: string) => {
  const own = [...new Set(rowPurposes(row).map(outputLabel))];
  const others = ["PDF", "HTML", "EPUB"].filter((format) => !own.includes(format));
  return {
    use: `「${project}」の ${own.join(" と ")} で使うこと`,
    limits: `別の本${others.length ? `、${others.join(" や ")}` : ""}、更新後のフォントには効きません。共同で編集する人には、変更を共有したときに同じ許可が届きます。配布元のサイトで規約が変わっても、Aleph は気付きません。`,
  };
};

/** The permissions of a row, together for each use and each basis. */
export type KeptPermission = { purpose: string; basis: string; day: string | null; earlier: boolean; faces: string[]; ids: string[] };

export const keptPermissions = (row: FontRow): KeptPermission[] => {
  const kept = new Map<string, KeptPermission>();
  const seen = new Set<string>();
  const add = (label: string, font: OutputFontReview, permission: OutputFontPermission) => {
    if (seen.has(permission.id)) return;
    seen.add(permission.id);
    const earlier = permission.sha256 !== font.sha256;
    const key = JSON.stringify([permission.purpose, earlier, permission.basis]);
    const entry = kept.get(key)
      ?? { purpose: permission.purpose, basis: permission.basis, day: basisDay(permission.basis), earlier, faces: [], ids: [] };
    kept.set(key, entry);
    entry.ids.push(permission.id);
    if (!entry.faces.includes(label)) entry.faces.push(label);
  };
  for (const { label, font, uses } of row.faces) for (const use of uses) for (const permission of use.permissions) add(label, font, permission);
  return [...kept.values()];
};
