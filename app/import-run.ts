// The runs of golem for "原稿に変換" (docs/adr/0374): one import at a time, each run with the mark of its wait and
// its stop, and what is said and offered when a run ends without a manuscript.
import { api, type Conversion, type ImportRun } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { loadName } from "./load-name.ts";
import type { Action, Clock } from "./notify.ts";
import { basename } from "./path.ts";
import { waitNotice } from "./ui/notices.ts";
import type { WaitStage } from "./waiting.ts";

const ISSUES = "https://github.com/tett23/aleph/issues";
const SPLIT = "章ごとの分けかたを見る";

let busy = false;
/** The wait of the run of golem under way. */
let waiting: ReturnType<typeof waitNotice> | null = null;

/** Does the work unless another import is under way, whose wait comes back when the writer closed it. */
export const oneImport = async (ctx: Ctx, work: () => Promise<void>): Promise<void> => {
  if (busy) {
    ctx.notify({ message: "ほかの変換が終わっていません。終わるのを待つか、中止してから、もう一度「原稿に変換」を選んでください。" });
    waiting?.again();
    return;
  }
  busy = true;
  try {
    await work();
  } finally {
    busy = false;
  }
};

/** Runs golem under a number of its own, with the mark of the wait and its stop. */
export const waited = async <T>(clock: Clock, stage: WaitStage, run: (stop: number) => Promise<T>): Promise<T> => {
  const stop = await api.newStop(loadName);
  // it stays once pressed: the answer of Rust tells whether the stop came in time
  const cancel: Action = { label: "中止", keep: true, run: () => void api.stopTool(stop).catch(() => {}) };
  const place = waitNotice("md-convert", clock, undefined, [cancel]);
  waiting = place;
  place.begin(stage, "none");
  try {
    return await run(stop);
  } finally {
    place.close();
    waiting = null;
  }
};

const howToSplit = (ctx: Ctx, path: string) => {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  const copy = (n: number) => `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
  ctx.notify({
    sticky: true,
    message: [
      `${name} を章ごとに取り込むには`,
      `1. ${name} を、同じフォルダーに章の数だけ複製します（${copy(1)}、${copy(2)} など）。`,
      `2. 複製のそれぞれで、取り込む章の \\input か \\include の行だけを残し、ほかの章の行を消します。章の本文が ${name} にあるときは、その章の本文だけを残します。`,
      "3. 先頭から \\begin{document} までは、どの複製にも残します。\\newcommand などの定義が、ここにあるためです。",
      "4. 複製を一つずつ「原稿に変換」で取り込みます。確認の画面で「保存後に manifest.toml の chapters に登録する」を選ぶと、本に入ります。",
      "止まる章があれば、その章を節で分けます。",
    ].join("\n"),
  });
};
const splitAction = (ctx: Ctx, path: string): Action => ({ label: SPLIT, keep: true, run: () => howToSplit(ctx, path) });

/** The writer stopped the run; `noLimits`: one that might never have ended, so the other way is shown. */
export const sayCancelled = (ctx: Ctx, path: string, noLimits: boolean): void =>
  void ctx.notify({
    message: `${basename(path)} の変換を中止しました。原稿は変えていません。`,
    ...(noLimits ? { sticky: true, actions: [splitAction(ctx, path)] } : {}),
  });

const sayBroken = (ctx: Ctx, path: string) =>
  ctx.notify({
    level: "error",
    sticky: true,
    message: `error[A14046]: ${basename(path)} を変換できませんでした。原稿の誤りではなく、変換の不具合です。原稿は変えていません。\nこの文を添えて https://github.com/tett23/aleph/issues に報告してください。報告は公開されるので、原稿は載せないでください。\n急ぐときは、章ごとに分けると、不具合に当たらない章を取り込めることがあります。（G10111）`,
    actions: [
      { label: "報告のページを開く", keep: true, run: () => void api.openUrl(ISSUES).catch((error) => ctx.notify({ message: String(error), level: "error", sticky: true })) },
      splitAction(ctx, path),
    ],
  });

export type ImportAsks = {
  /** Asks a question with several answers; the index chosen, or null. */
  ask: (title: string, message: string, options: string[]) => Promise<number | null>;
  clock: Clock;
};

/**
 * What the preview converts, and whether the limits were taken off for it: only after the writer chose so in this
 * import. Null when there is no manuscript; the writer has been told why then.
 */
export const converted = async <T>(
  ctx: Ctx, { ask, clock }: ImportAsks, path: string, run: (how: ImportRun) => Promise<Conversion<T>>,
): Promise<{ value: T; noLimits: boolean } | null> => {
  const attempt = (noLimits: boolean) => waited(clock, noLimits ? "importFree" : "import", (stop) => run({ stop, noLimits }));
  const name = basename(path);
  const first = await attempt(false);
  switch (first.kind) {
    case "done":
      return { value: first.value, noLimits: false };
    case "cancelled":
      return sayCancelled(ctx, path, false), null;
    case "broken":
      return sayBroken(ctx, path), null;
  }
  const way = await ask(
    `${name} の変換を途中で止めました`,
    [
      "変換に使う計算の量かメモリーが、上限を超えました。",
      "原稿は変えていません。",
      "",
      "長い論文では、原稿に誤りがなくても止まることがあります。原稿のどこが原因かは分かりません。",
      "",
      "上限を外して続けると、いつまでも終わらないことがあります。メモリーを 4 GB ほどまで使い、ほかのアプリが遅くなることもあります。待つあいだも原稿を書けて、いつでも中止できます。",
      "",
      "章ごとに分けて取り込むと、止まらない章から先へ進めます。",
    ].join("\n"),
    ["上限を外して続ける", SPLIT],
  );
  if (way === 1) howToSplit(ctx, path);
  if (way !== 0) return null;
  const second = await attempt(true);
  if (second.kind === "done") return { value: second.value, noLimits: true };
  if (second.kind === "cancelled") return sayCancelled(ctx, path, true), null;
  const left = await ask(
    `上限を外しても、${name} を変換できませんでした`,
    [
      "変換が、使えるメモリーの限りに達したか、変換の不具合で止まりました。どちらかは分かりません。",
      "原稿は変えていません。",
      "",
      "章ごとに分けて取り込むと、止まらない章から先へ進めます。",
      `分けても止まるときは、この文を添えて ${ISSUES} に報告してください。報告は公開されるので、原稿は載せないでください。（${second.kind === "limited" ? "G10110" : "G10111"}）`,
    ].join("\n"),
    [SPLIT],
  );
  if (left === 0) howToSplit(ctx, path);
  return null;
};

/** Takes a number for this load of the window and drops it, so that Rust stops what the load before left running. */
export const stopEarlierLoad = (): void => void api.newStop(loadName).then(api.stopTool).catch(() => {});
