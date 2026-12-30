// The screen of an import again in WebKit (docs/adr/0368), with a Rust side of its own: the picks, the save
// button, and the screen that comes first past 30 places. Run with
// scripts/check-diff-hover-webkit.sh app/fixtures/reimport-dialog.html; the result goes to the report
// handler and to #result.
import { api, type MergeChunk, type ReimportPick, type ReimportPreview, type Settled } from "../api.ts";
import { settleConflicts } from "../ui/mergedialog.ts";
import { settleReimport } from "../ui/reimportdialog.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const long = "長い行も枠の中で折り返す。".repeat(20);
const settled = (open: number): Settled => ({
  text: "", open,
  report: {
    checks: [{ line: 42, text: long, doubt: "twice" }],
    lost: [{ kind: "label", source: "@label sec-old", on: `## ${long}`, refs: 1 }],
    moved: [{ mark: { kind: "index", source: "[index reading=おもさ: 重さ]", on: long, refs: 0 }, to: long, line: 3 }],
    quotes: [long],
    taken: Array.from({ length: 40 }, (_, i) => ({ line: i + 1, before: [long], after: [long] })),
  },
});
const preview = (places: number): ReimportPreview => ({
  source: "/w/01.md", destination: "/w/01.gm", project: "/w", format: "gfm", revision: "r", unchanged: false, base: "", current: "", author: "",
  places: Array.from({ length: places }, (_, i) => ({
    base: ["役割を述べる。"], author: [`${i} 役目を述べる。${long}`], current: ["役割を書く。"], combined: i % 2 ? null : ["役目を書く。"], before: ["# 章", ""],
  })),
  settled: settled(places), diagnostics: [], orphans: ["/w/02.gm"],
});

const asked: (ReimportPick | null)[][] = [];
api.settleReimport = async (_b, _c, _a, picks) => (asked.push(picks), settled(picks.filter((p) => p === null).length));
api.resolveMerge = async (_chunks, choices) => choices.join(",");

const wait = () => new Promise((r) => setTimeout(r, 50));
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const press = async (selector: string) => {
  const el = find(selector);
  check(el, `no ${selector}`);
  const { left, top, width, height } = el.getBoundingClientRect();
  for (const type of ["mousedown", "mouseup", "click"])
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: left + width / 2, clientY: top + height / 2 }));
  await wait();
};

const checks: string[] = [];
const report = (result: Record<string, unknown>) => {
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  (window as unknown as { webkit?: { messageHandlers: { report: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers.report.postMessage(JSON.stringify(result));
};

try {
  const questions: string[][] = [];
  const ask = (answer: number | null) => async (_t: string, _m: string, options: string[]) => (questions.push(options), answer);

  // two places, none chosen at first
  const two = settleReimport(preview(2), ask(null));
  await wait();
  const box = find(".dialog.reimport")!.getBoundingClientRect();
  check(box.width > 0 && box.right <= innerWidth && box.bottom <= innerHeight, `the dialog is in the window: ${JSON.stringify(box)}`);
  for (const part of [".mtitle", ".hunks", ".mdconv-opts", "[data-ok]", "[data-x]", ".re-note"]) {
    const r = find(`.dialog.reimport ${part}`)!.getBoundingClientRect();
    check(r.height >= 10 && r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom, `${part} is in the dialog: ${JSON.stringify(r)}`);
  }
  const hunks = find(".dialog.reimport .hunks")!;
  check(hunks.scrollHeight > hunks.clientHeight && hunks.scrollWidth <= hunks.clientWidth, "the lists scroll down and not aside");
  check(!find(".dialog.reimport .on"), "nothing is chosen at first");
  const save = () => find(".dialog.reimport [data-ok]")!;
  check(save().classList.contains("disabled"), "the save waits for the choices");
  await press('[data-pick="0:combined"]');
  check(find('.mside.on[data-pick="0:combined"]'), "the fitted text is chosen");
  check(save().classList.contains("disabled"), "one place is still open");
  save().dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
  await wait();
  check(find(".dialog.reimport"), "a press on the waiting button saves nothing");
  await press('[data-go="1"]');
  check(!find('[data-pick="1:combined"]'), "no fitted text is offered where there is none");
  await press('.seg [data-pick="1:both"]');
  check(document.querySelectorAll(".mside.on").length === 2, "both sides are kept");
  check(JSON.stringify(asked.at(-1)) === '["combined","both"]', `Rust is asked with the choices: ${JSON.stringify(asked.at(-1))}`);
  check(!save().classList.contains("disabled"), "every place is settled");
  await press("[data-ok]");
  const choice = await two;
  check(JSON.stringify(choice) === JSON.stringify({ picks: ["combined", "both"], registerChapter: false, runCheck: true }), JSON.stringify(choice));
  check(!find(".dialog.reimport"), "the dialog goes");
  checks.push("ADR 0368 I4: the save waits until every place is settled");

  // 30 places: no question; 31: the question first
  const thirty = settleReimport(preview(30), ask(null));
  await wait();
  check(questions.length === 0 && find(".dialog.reimport"), "30 places are settled one by one");
  await press("[data-x]");
  check((await thirty) === null, "the editor stops");
  check((await settleReimport(preview(31), ask(null))) === null && Number(questions.length) === 1, "31 places: the question comes first");
  check(questions[0].join() === "一つずつ選ぶ,31 か所とも著者の直しにする,31 か所とも今の原稿にする", questions[0].join());
  const many = settleReimport(preview(31), ask(2));
  await wait();
  check(find('.mside.on[data-pick="0:current"]') && !save().classList.contains("disabled"), "all are chosen, and nothing is saved yet");
  await press('.seg [data-pick="0:author"]');
  await press("[data-ok]");
  const picks = (await many)!.picks;
  check(picks[0] === "author" && picks.slice(1).every((p) => p === "current"), "one of them is changed");
  checks.push("ADR 0368 I4: past 30 places, the choice for all of them comes first and can be changed one by one");

  // the screen of docs/adr/0063 is as it was: the editor's side chosen, its names, and the whole text below
  const chunks: MergeChunk[] = [{ t: "ok", lines: ["前"] }, { t: "conflict", base: ["元"], theirs: ["外"], ours: ["内"] }];
  const old = settleConflicts("a.gm", chunks);
  await wait();
  check(find('.mside.on[data-pick="0:ours"]') && !find('.mside.on[data-pick="0:theirs"]'), "Aleph's side is chosen at first");
  check([...document.querySelectorAll(".merge .lab > span:first-child")].map((x) => x.textContent).join() === "ほかのアプリでの変更,Aleph での変更", "the names of the sides");
  check([...document.querySelectorAll(".merge .seg > span")].map((x) => x.textContent).join() === "左を使う,右を使う,両方残す", "the names of the ways");
  check(find(".merge .mh")!.textContent === "1 か所目（2 行目）1 / 1" && find(".merge .result")!.textContent === "ours", "the place and the whole text");
  await press('.seg [data-pick="0:theirs"]');
  await press("[data-ok]");
  check((await old) === "theirs", "the settled text");
  checks.push("the screen of docs/adr/0063 for a file changed outside is as it was");
  report({ ok: true, checks });
} catch (error) {
  report({ ok: false, checks, error: String(error) });
}
