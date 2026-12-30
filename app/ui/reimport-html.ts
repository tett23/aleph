// What the screen of an import again shows (docs/adr/0368). The merged text and the lists come from
// Rust (docs/adr/0116); no Git words.
import type { ReimportMark, ReimportPick, ReimportPlace, ReimportPreview, Settled } from "../api.ts";
import { esc } from "../esc.ts";
import { diagnosticsHtml, formatLabel, orphansHtml } from "../import-html.ts";
import { basename } from "../path.ts";
import { hunkHtml } from "./mergedialog.ts";

export type ReimportChoice = { picks: (ReimportPick | null)[]; registerChapter: boolean; runCheck: boolean };

/** Past this many places, the screen that settles them all at once comes first. */
export const PLACES_AT_ONCE = 30;

const WAYS: Record<ReimportPick, string> = { combined: "合わせた文を使う", author: "著者の直し", current: "今の原稿", both: "両方残す" };

/** What the editor calls a mark: its kind and its word. */
export const markName = ({ kind, source }: ReimportMark): string => {
  if (kind === "index") return `索引「${/^\[index[^:\]]*:?\s*(.*?)\]$/s.exec(source.trim())?.[1] || source}」`;
  if (kind === "label") return `ラベル ${source.replace(/^\s*@label\s*/, "")}`;
  return `キャプション「${kind === "caption" ? source.replace(/^\s*@caption\s*/, "") : /caption="(.*)"/s.exec(source)?.[1] ?? source}」`;
};

export const DOUBT = { twice: "同じ行が二か所に入りました", leftOver: "一方が消したか直した行が、別の所に残っています" } as const;

const cut = (text: string, most = 60) => (text.length > most ? `${text.slice(0, most)}…` : text);

const onWhat = ({ kind, on }: ReimportMark) => `${kind === "index" ? "元の文" : kind === "label" ? "付いていた所" : "元の図表"}：${cut(on)}`;

/** The marks that nothing is left for, one in a line, as they are listed and copied. */
export const lostText = (lost: ReimportMark[]): string => lost.map((m) => `${m.source.trim()}\t${onWhat(m)}`).join("\n");

const section = (name: string, title: string, items: string[], more = "") =>
  `<section class="re-list" data-list="${name}"><h3>${title}（${items.length}）</h3>${items.length ? `<ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul>` : ""}${more}</section>`;

const lines = (text: string[]) => (text.length ? esc(text.join("\n")) : '<span class="none">（消されています）</span>');

const listsHtml = ({ report }: Settled) => {
  const moved = (index: boolean) =>
    report.moved
      .filter((r) => (r.mark.kind === "index") === index)
      .map((r) => `${esc(markName(r.mark))} <span class="re-on">${esc(cut(r.mark.on))} → ${esc(cut(r.to ?? ""))}</span>`);
  const back = moved(true);
  return [
    section("checks", "確かめる所", report.checks.map((c) => `${c.line} 行目　${DOUBT[c.doubt]}：${esc(cut(c.text))}`)),
    section("lost", "付け先の無くなった記法", report.lost.map((m) =>
      `${esc(markName(m))} <span class="re-on">${esc(onWhat(m))}</span>${m.refs ? `<div class="re-refs">ほかの ${m.refs} か所が [ref …] で引いています</div>` : ""}`)),
    section("moved", "付け先が変わった記法", moved(false),
      back.length ? `<details><summary>直された段落に戻した索引（${back.length}）</summary><ul>${back.map((x) => `<li>${x}</li>`).join("")}</ul></details>` : ""),
    section("quotes", "取り込まなかった引用符の直し", report.quotes.map((q) => esc(cut(q)))),
    section("taken", "取り込む著者の直し", report.taken.map((t) =>
      `${t.line} 行目<div class="re-was">${lines(t.before)}</div><div class="re-now">${lines(t.after)}</div>`)),
  ].join("");
};

const placeHtml = (place: ReimportPlace, index: number, total: number, on: ReimportPick | null) =>
  hunkHtml<ReimportPick>({
    index,
    total,
    title: `${index + 1} か所目`,
    before: place.before,
    base: place.base,
    sides: [{ id: "author", label: "著者の直し", lines: place.author }, { id: "current", label: "今の原稿", lines: place.current }],
    fitted: place.combined ? { id: "combined", label: "合わせた文", lines: place.combined } : undefined,
    ways: (["combined", "author", "current", "both"] as ReimportPick[]).filter((w) => w !== "combined" || place.combined).map((id) => ({ id, label: WAYS[id] })),
    on,
    both: "both",
  });

export type ReimportState = { at: number; picks: (ReimportPick | null)[]; settled: Settled; registerChapter: boolean; runCheck: boolean };

export const reimportHtml = (preview: ReimportPreview, { at, picks, settled, registerChapter, runCheck }: ReimportState): string => {
  const total = preview.places.length;
  const open = picks.filter((p) => p === null).length;
  const lost = settled.report.lost.length;
  const box = (name: string, on: boolean, label: string) =>
    `<label class="mdconv-opt"><input type="checkbox" data-${name}${on ? " checked" : ""}> ${label}</label>`;
  return `<div class="mtitle">取り込みなおす：${esc(basename(preview.source))} → ${esc(basename(preview.destination))}（${esc(formatLabel(preview.format))}）</div>
    <div class="msub">著者が前の取り込みから直した所を、今の原稿に合わせます。今の原稿の直しは、下で選ぶ所と、付け先の無くなった記法のほかは、すべて残ります。</div>
    <div class="hunks">
      ${total ? `<div class="re-nav"><h3>選ぶ所（${at + 1} / ${total}）</h3><span class="btn" data-go="-1">前へ</span><span class="btn" data-go="1">次へ</span></div>${placeHtml(preview.places[at], at, total, picks[at])}` : `<div class="re-nav"><h3>選ぶ所（0）</h3></div>`}
      ${listsHtml(settled)}
      ${diagnosticsHtml(preview.diagnostics)}
      ${orphansHtml(preview.orphans)}
    </div>
    <div class="mdconv-opts">${preview.project === null ? "" : box("register", registerChapter, "保存した後に manifest.toml の chapters に登録する") + box("check", runCheck, "保存した後に golem check を実行する")}</div>
    <div class="mbuttons"><span class="re-note">${[open ? `あと ${open} か所を選んでください` : "", lost ? `記法 ${lost} 個は原稿に入りません` : ""].filter(Boolean).join("。")}</span><span class="btn" data-x>やめる</span><span class="btn pri${open ? " disabled" : ""}" data-ok${open ? ' aria-disabled="true"' : ""}>保存する</span></div>`;
};
