// The 係り受け section of panini's P02005 in the hovers (docs/adr/0235): a slot
// after each P02005 row, filled from Rust's panini_deps when the hover opens.
// The HTML and the fill are apart from the DOM so that they are tested with node --test.
import { withCause } from "./messages.ts";
import { esc } from "./esc.ts";

/** The rule whose hover gets the section. */
export const DEPS_RULE = "P02005";
export const DEPS_LOADING = "係り受けを読んでいます…";
export const DEPS_NOT_FOUND = "error[A04020]: この診断の位置に、係り受けの語が見つかりません。次の検査の後に開きなおしてください";
export const DEPS_UNAVAILABLE = "error[A04021]: このウィンドウでは係り受けを読めません。メインウィンドウでシートを開いてください";

/** A node of the tree at UTF-16 positions of the sheet. */
export type DepsNode = { from: number; to: number; surface: string; pos: string; relation: string | null; distance: number; children: DepsNode[] };
export type DepsSentence = { from: number; to: number; text: string };
/** What panini_deps gives when the diagnostic's node is found. */
export type DepsTree = { sentence: DepsSentence; roots: DepsNode[] };
export type DepsFound = DepsTree & { dependent: DepsNode; head: DepsNode | null };
/** Rust's panini_deps of one sheet: null when no node has the range. */
export type DepsCall = (text: string, from: number, to: number) => Promise<DepsFound | null>;
/** A hover's diagnostic, as the three types carry it. */
export type DepsTarget = { message: string; rule?: string; from?: number; to?: number };

export const wantsDeps = (d: DepsTarget) => d.rule === DEPS_RULE;

const slot = (k: number) => `<div class="panini-deps" data-panini-deps="${k}"><div class="deps-note">${esc(DEPS_LOADING)}</div></div>`;

/** The rows of a hover, each P02005 row followed by its section (I7). */
export const withDeps = <T extends DepsTarget>(list: readonly T[], row: (d: T) => string): string =>
  list.map((d, k) => row(d) + (wantsDeps(d) ? slot(k) : "")).join("");

/** The 上限 N of P02005's message, or null. */
export const limitOf = (message: string): number | null => {
  const m = /上限\s*(\d+)/.exec(message);
  return m ? Number(m[1]) : null;
};

const RELATION: Record<string, string> = { nsubj: "主語", obj: "目的語", amod: "修飾" };
export const relationLabel = (relation: string | null) => (relation ? RELATION[relation] ?? relation : "");

/** 「私」が 15 トークン先の「読む」に係っています (主語、上限 12 トークン) (I8). */
export const summaryText = (found: DepsFound, message: string): string => {
  const { dependent, head } = found;
  const limit = limitOf(message);
  const notes = [relationLabel(dependent.relation), ...(limit === null ? [] : [`上限 ${limit} トークン`])].filter((s) => s);
  const target = head ? `の「${head.surface}」` : "";
  return `「${dependent.surface}」が ${dependent.distance} トークン先${target}に係っています${notes.length ? ` (${notes.join("、")})` : ""}`;
};

/** A word's range without the spaces and line breaks at its head, inside the sentence (I9). */
export const markSpan = (sentence: DepsSentence, word: { from: number; to: number }): [number, number] => {
  const len = sentence.text.length;
  const end = Math.min(Math.max(0, word.to - sentence.from), len);
  let start = Math.min(Math.max(0, word.from - sentence.from), end);
  while (start < end && /\s/.test(sentence.text[start])) start++;
  return [sentence.from + start, sentence.from + end];
};

/** The sentence with the two words marked and the text between them shaded. */
export const sentenceHtml = (found: DepsFound): string => {
  const { sentence } = found;
  const local = ([a, b]: [number, number]): [number, number] => [a - sentence.from, b - sentence.from];
  const words = [found.dependent, ...(found.head ? [found.head] : [])].map((w) => local(markSpan(sentence, w))).sort((a, b) => a[0] - b[0]);
  const t = sentence.text;
  const mark = ([a, b]: [number, number]) => `<mark class="deps-word">${esc(t.slice(a, b))}</mark>`;
  const [first, second] = words;
  const before = t.slice(0, first[0]).trimStart();
  if (!second) return `<div class="deps-sentence">${esc(before)}${mark(first)}${esc(t.slice(first[1]).trimEnd())}</div>`;
  const between = t.slice(first[1], Math.max(first[1], second[0]));
  return `<div class="deps-sentence">${esc(before)}${mark(first)}<span class="deps-between">${esc(between)}</span>${mark(second)}${esc(t.slice(second[1]).trimEnd())}</div>`;
};

const same = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from === b.from && a.to === b.to;

/** The tree, roots in panini's order, children indented; only the diagnostic's edge emphasized (I10). */
const renderTree = (found: DepsTree, dependent?: DepsNode): string => {
  const item = (n: DepsNode, parent: DepsNode | null): string => {
    const edge = parent !== null && dependent !== undefined && same(n, dependent);
    const relation = n.relation ? ` <span class="deps-rel">${esc(n.relation)}</span> <span class="deps-dist">距離 ${n.distance}</span>` : "";
    const children = n.children.length ? `<ul>${n.children.map((c) => item(c, n)).join("")}</ul>` : "";
    return `<li><span class="deps-node${edge ? " deps-edge" : ""}"><b>${esc(n.surface)}</b> <small>${esc(n.pos.split("-")[0])}</small>${relation}</span>${children}</li>`;
  };
  return `<ul class="deps-tree">${found.roots.map((r) => item(r, null)).join("")}</ul>`;
};

export const treeHtml = (found: DepsFound): string => renderTree(found, found.dependent);

/** The section: the summary, the sentence, the tree. */
export const depsHtml = (found: DepsFound, message: string): string =>
  `<div class="deps-summary">${esc(summaryText(found, message))}</div>${sentenceHtml(found)}${treeHtml(found)}`;

export const noteHtml = (text: string) => `<div class="deps-note">${esc(text)}</div>`;

export type FillEnv = {
  call: DepsCall;
  /** The text now; the one at the call is kept to compare. */
  text: () => string;
  slot: (k: number) => { innerHTML: string } | null;
  /** Whether the hover is still the one open. */
  alive: () => boolean;
  /** After a section is written: the hover placed again. */
  placed: () => void;
};

/** Fills each P02005 section of a hover; a result after it closed, another opened or the text changed is dropped (I11, I12). */
export const fillDeps = (list: readonly DepsTarget[], env: FillEnv): Promise<void> => {
  const text = env.text();
  const write = (k: number, html: string) => {
    if (!env.alive() || env.text() !== text) return;
    const el = env.slot(k);
    if (!el) return;
    el.innerHTML = html;
    env.placed();
  };
  return Promise.all(list.map(async (d, k) => {
    if (!wantsDeps(d)) return;
    if (d.from === undefined || d.to === undefined) return write(k, noteHtml(DEPS_NOT_FOUND));
    try {
      const found = await env.call(text, d.from, d.to);
      write(k, found ? depsHtml(found, d.message) : noteHtml(DEPS_NOT_FOUND));
    } catch (error) {
      write(k, noteHtml(withCause("error[A04019]: 係り受けを読めませんでした。設定の「実験的な機能」の「panini」で、panini の場所と版を確かめてください", error)));
    }
  })).then(() => {});
};

/** Fills an open hover element's sections; `place` puts it again where it fits. */
export const fillHover = (el: HTMLElement, list: readonly DepsTarget[], call: DepsCall | undefined, text: () => string, place: () => void) => {
  if (!list.some(wantsDeps)) return;
  const slotOf = (k: number) => el.querySelector<HTMLElement>(`[data-panini-deps="${k}"]`);
  if (!call) {
    list.forEach((d, k) => {
      const s = wantsDeps(d) ? slotOf(k) : null;
      if (s) s.innerHTML = noteHtml(DEPS_UNAVAILABLE);
    });
    return place();
  }
  void fillDeps(list, { call, text, slot: slotOf, alive: () => el.isConnected, placed: place });
};

// A line request owns a snapshot of the source and the specific hover that asked.
type LineRequest = {
  run: () => Promise<DepsTree[]>;
  alive: () => boolean;
  show: (html: string) => void;
};

const lineRequests = new Map<string, { pending: LineRequest | null }>();

export const requestLineDeps = (sheet: string, request: LineRequest) => {
  const active = lineRequests.get(sheet);
  if (active) {
    active.pending = request;
    return;
  }
  const queue = { pending: request as LineRequest | null };
  lineRequests.set(sheet, queue);
  void (async () => {
    try {
      while (queue.pending) {
        const next = queue.pending;
        queue.pending = null;
        if (!next.alive()) continue;
        let html;
        try {
          const trees = await next.run();
          html = trees.length ? trees.map(tree =>
            `<div class="deps-sentence">${esc(tree.sentence.text)}</div>${renderTree(tree)}`,
          ).join("") : noteHtml("この行に係り受けを表示できる文がありません");
        } catch (error) {
          html = noteHtml(withCause("error[A04019]: 係り受けを読めませんでした。設定の「実験的な機能」の「panini」で、panini の場所と版を確かめてください", error));
        }
        if (next.alive()) next.show(html);
      }
    } finally {
      lineRequests.delete(sheet);
    }
  })();
};
