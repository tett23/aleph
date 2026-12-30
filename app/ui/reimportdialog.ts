// The screen of an import again (docs/adr/0368): the places to settle one at a time, and the lists of
// what else changes, which Rust makes again after each pick.
import { api, type ReimportPick, type ReimportPreview } from "../api.ts";
import { h } from "../icons.ts";
import { onPress } from "./dom.ts";
import { pickedIn } from "./mergedialog.ts";
import { swallowLatePress } from "./press.ts";
import { PLACES_AT_ONCE, reimportHtml, type ReimportChoice, type ReimportState } from "./reimport-html.ts";

type Ask = (title: string, message: string, options: string[]) => Promise<number | null>;

/** The picks the screen starts with: none, or one for every place when there are too many; null when the editor stops. */
const firstPicks = async (total: number, ask: Ask): Promise<(ReimportPick | null)[] | null> => {
  const every = (pick: ReimportPick | null) => Array.from({ length: total }, () => pick);
  if (total <= PLACES_AT_ONCE) return every(null);
  const way = await ask(
    `選ぶ所が ${total} か所あります`,
    "二人が、同じ所をたくさん直しています。続ける前に、どちらの版を中心にするかを著者と決めることを勧めます。\n\n二人が別々の所にした直しは、どれを選んでも両方とも入ります。",
    ["一つずつ選ぶ", `${total} か所とも著者の直しにする`, `${total} か所とも今の原稿にする`],
  );
  return way === null ? null : every(([null, "author", "current"] as const)[way]);
};

/** Resolves to what the editor chose, or null when the editor stops. */
export const settleReimport = async (preview: ReimportPreview, ask: Ask): Promise<ReimportChoice | null> => {
  const { base, current, author, places } = preview;
  const picks = await firstPicks(places.length, ask);
  if (!picks) return null;
  const settle = (picks: (ReimportPick | null)[]) => api.settleReimport(base, current, author, picks);
  let state: ReimportState = {
    at: 0,
    picks,
    settled: picks.some((p) => p !== null) ? await settle(picks) : preview.settled,
    registerChapter: false,
    runCheck: preview.project !== null,
  };
  return new Promise((resolve, reject) => {
    const dim = h(`<div class="dim"><div class="dialog merge reimport"></div></div>`);
    const box = dim.querySelector<HTMLElement>(".dialog")!;
    const done = (choice: ReimportChoice | null) => (dim.remove(), swallowLatePress(), resolve(choice));
    const draw = () => {
      const scroll = box.querySelector(".hunks")?.scrollTop ?? 0;
      const opened = Boolean(box.querySelector<HTMLDetailsElement>("details")?.open);
      box.innerHTML = reimportHtml(preview, state);
      box.querySelector(".hunks")!.scrollTop = scroll;
      box.querySelector("details")?.toggleAttribute("open", opened);
    };
    // an answer for picks changed since is not shown
    let asked = 0;
    const refresh = () => {
      const n = ++asked;
      settle(state.picks).then((settled) => {
        if (n !== asked || !dim.isConnected) return;
        state = { ...state, settled };
        draw();
      }, (error) => {
        if (!dim.isConnected) return;
        dim.remove();
        reject(error);
      });
    };
    dim.addEventListener("change", () => {
      const on = (name: string) => Boolean(box.querySelector<HTMLInputElement>(`[data-${name}]`)?.checked);
      state = { ...state, registerChapter: on("register"), runCheck: on("check") };
    });
    onPress(dim, (e) => {
      const t = e.target as HTMLElement;
      if (t === dim || t.closest("[data-x]")) return done(null);
      if (t.closest("[data-ok]")) {
        if (state.picks.every((p) => p !== null)) done({ picks: state.picks, registerChapter: state.registerChapter, runCheck: state.runCheck });
        return;
      }
      const go = Number(t.closest<HTMLElement>("[data-go]")?.dataset.go ?? 0);
      const pick = pickedIn(t);
      if (go) state = { ...state, at: (state.at + go + places.length) % places.length };
      else if (pick) state = { ...state, picks: state.picks.map((p, i) => (i === pick.index ? (pick.way as ReimportPick) : p)) };
      else return;
      draw();
      if (pick) refresh();
    });
    draw();
    document.body.append(dim);
  });
};
