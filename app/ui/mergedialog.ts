// The screen to settle where the disk and the editor changed the same place differently
// (docs/adr/0063): no Git words; each place side by side, the disk's on the left and
// Aleph's on the right, the characters changed from the base marked; the whole result
// below, drawn again as the choices change. The merge and the settled text come from Rust
// (docs/adr/0116).
import { esc } from "../esc.ts";
import { h } from "../icons.ts";
import { api, type MergeChoice as Choice, type MergeChunk as Chunk } from "../api.ts";
import { diffText } from "../ed/ime.ts";
import { onPress } from "./dom.ts";
import { swallowLatePress } from "./press.ts";

/** `side` with the part that differs from `base` marked (one changed stretch: the common head and tail kept plain). */
const marked = (base: string, side: string) => {
  const d = diffText(base, side);
  if (!d || !d.insert) return esc(side);
  return `${esc(side.slice(0, d.from))}<ins>${esc(d.insert)}</ins>${esc(side.slice(d.from + d.insert.length))}`;
};

/** What one place to settle shows, with the names of the sides and the ways to settle it (docs/adr/0063, docs/adr/0368). */
export type Hunk<C extends string> = {
  index: number;
  total: number;
  /** The first words of the place. */
  title: string;
  before: string[];
  base: string[];
  sides: { id: C; label: string; lines: string[] }[];
  /** A text both changes fit in, shown below the sides. */
  fitted?: { id: C; label: string; lines: string[] };
  ways: { id: C; label: string }[];
  /** The way chosen; null when none is yet. */
  on: C | null;
  /** The way that keeps every side. */
  both: C;
};

export const hunkHtml = <C extends string>({ index, total, title, before, base, sides, fitted, ways, on, both }: Hunk<C>) => {
  const b = base.join("\n");
  const side = ({ id, label, lines }: { id: C; label: string; lines: string[] }, both: C | null) =>
    `<div class="mside${on !== null && (on === id || on === both) ? " on" : ""}" data-pick="${index}:${id}"><div class="lab"><span>${label}</span>${
      on === id ? "<span>✓ 選択中</span>" : ""
    }</div><div class="txt">${lines.length ? marked(b, lines.join("\n")) : '<span class="none">（消されています）</span>'}</div></div>`;
  return `<div class="hunk"><div class="mh"><span>${title}</span><span>${index + 1} / ${total}</span></div>
              ${before.length ? `<div class="ctx">${esc(before.join("\n"))}</div>` : ""}
              <div class="two">${sides.map((x) => side(x, both)).join("")}</div>
              ${fitted ? side(fitted, null) : ""}
              <div class="choose"><span class="seg">${ways
                .map((w) => `<span class="${on === w.id ? "on" : ""}" data-pick="${index}:${w.id}">${w.label}</span>`)
                .join("")}</span></div></div>`;
};

/** The place and the way that a press chose, when it was on one. */
export const pickedIn = (target: HTMLElement): { index: number; way: string } | null => {
  const pick = target.closest<HTMLElement>("[data-pick]")?.dataset.pick;
  if (!pick) return null;
  const [index, way] = pick.split(":");
  return { index: Number(index), way };
};

const LABEL: Record<Choice, string> = { theirs: "左を使う", ours: "右を使う", both: "両方残す" };

/** Resolves to the settled text, or null when the writer stops. */
export const settleConflicts = (name: string, chunks: Chunk[]): Promise<string | null> =>
  new Promise((done) => {
    const conflicts = chunks.filter((c): c is Chunk & { t: "conflict" } => c.t === "conflict");
    const choices: Choice[] = conflicts.map(() => "ours");
    // the line each conflict starts at in the result, and the two lines before it
    const places = (() => {
      let line = 1;
      let before: string[] = [];
      let k = 0;
      return chunks.flatMap((c) => {
        if (c.t === "ok") {
          line += c.lines.length;
          before = [...before, ...c.lines].slice(-2);
          return [];
        }
        const at = { line, before, k: k++ };
        line += c.ours.length;
        before = c.ours.slice(-2);
        return [at];
      });
    })();
    const dim = h(`<div class="dim"><div class="dialog merge"></div></div>`);
    const box = dim.querySelector<HTMLElement>(".dialog")!;
    const draw = () => {
      box.innerHTML = `<div class="mtitle">${esc(name)} の食い違いを直す</div>
        <div class="msub">ほかのアプリと Aleph の両方で、同じ箇所が違うように直されています。箇所ごとに、残す方を選んでください。ほかの箇所の変更は、両方とも取り込み済みです。</div>
        <div class="hunks">${conflicts
          .map((c, i) => {
            const p = places[i];
            return hunkHtml<Choice>({
              index: i,
              total: conflicts.length,
              title: `${i + 1} か所目（${p.line} 行目）`,
              before: p.before,
              base: c.base,
              sides: [{ id: "theirs", label: "ほかのアプリでの変更", lines: c.theirs }, { id: "ours", label: "Aleph での変更", lines: c.ours }],
              ways: (["theirs", "ours", "both"] as Choice[]).map((id) => ({ id, label: LABEL[id] })),
              on: choices[i],
              both: "both",
            });
          })
          .join("")}</div>
        <div class="rlab">決まる全文</div><div class="result">${esc(result)}</div>
        <div class="mbuttons"><span class="btn" data-x>やめる</span><span class="btn pri" data-ok>これで決める</span></div>`;
    };
    // the whole result as Rust settles it; an answer for choices changed since is not shown
    let result = "";
    let asked = 0;
    const settled = () => api.resolveMerge(chunks, [...choices]);
    const refresh = () => {
      const n = ++asked;
      void settled().then((text) => {
        if (n !== asked || !dim.isConnected) return;
        result = text;
        const shown = box.querySelector<HTMLElement>(".result");
        if (shown) shown.textContent = text;
      });
    };
    draw();
    refresh();
    // taken at mouseup: in this window a click was seen not to arrive on the first press
    onPress(dim, (e) => {
      const t = e.target as HTMLElement;
      if (t === dim || t.closest("[data-x]")) return (dim.remove(), swallowLatePress(), done(null));
      if (t.closest("[data-ok]")) {
        const text = settled();
        dim.remove();
        swallowLatePress();
        return void text.then(done, () => done(null));
      }
      const pick = pickedIn(t);
      if (!pick) return;
      choices[pick.index] = pick.way as Choice;
      const scroll = box.querySelector(".hunks")?.scrollTop ?? 0;
      draw();
      refresh();
      box.querySelector(".hunks")!.scrollTop = scroll;
    });
    document.body.append(dim);
  });
