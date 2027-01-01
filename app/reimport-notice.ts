// The notification after an import again (docs/adr/0368): the lines to look at, the marks that went, and
// the way back.
import { api, type ReimportOutcome } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { withCause } from "./messages.ts";
import type { Handle } from "./notify.ts";
import { basename } from "./path.ts";
import { allDocs } from "./store.ts";
import { copyText } from "./ui/notices.ts";
import { reloadTree } from "./ui/tree.ts";
import { DOUBT, lostText } from "./ui/reimport-html.ts";
import { followOwnWrite } from "./watchmount.ts";

/** Whether an open sheet has changes that are not on disk. */
export const hasUnsaved = (ctx: Ctx, path: string): boolean => {
  const doc = allDocs(ctx.store.get()).find((d) => d.path === path);
  return doc !== undefined && (ctx.editors.get(path)?.text() ?? doc.text) !== doc.saved;
};

/** Puts the manuscript and its record back, unless one of them changed since. */
const putBack = async (ctx: Ctx, { destination, workspace, undo }: ReimportOutcome) => {
  try {
    if (hasUnsaved(ctx, destination)) throw new Error("error[A14017]: 原稿に未保存の直しがあります");
    const out = await api.treeMoveWrite({ workspace, documents: [], writes: undo });
    if (out.error) throw new Error(out.error);
    await followOwnWrite(ctx, destination);
    await reloadTree(ctx);
    ctx.toast(`${basename(destination)} を、取り込みなおす前に戻しました`);
  } catch (error) {
    ctx.notify({ message: withCause(`warning[A14016]: ${basename(destination)} を取り込みなおす前に戻せませんでした。原稿と取り込みの記録は変えていません`, error), level: "warning", sticky: true });
  }
};

export const notifyReimport = (ctx: Ctx, outcome: ReimportOutcome): Handle => {
  const { destination, chapterRegistered, settled: { report: { checks, lost } } } = outcome;
  const message = [
    `${basename(destination)} に取り込みなおしました${chapterRegistered ? "（manifest.toml の chapters に登録しました）" : ""}`,
    ...(checks.length ? ["確かめる所", ...checks.map((c) => `${c.line} 行目　${DOUBT[c.doubt]}：${c.text}`)] : []),
    ...(lost.length ? ["付け先の無くなった記法", lostText(lost)] : []),
  ].join("\n");
  return ctx.notify({
    message,
    level: checks.length || lost.length ? "warning" : "info",
    sticky: true,
    actions: [
      ...checks.map(({ line }) => ({ label: `${line} 行目を開く`, keep: true, run: () => void ctx.open([destination], { line }) })),
      ...(lost.length ? [{ label: "無くなった記法を写す", keep: true, run: () => void copyText(lostText(lost)) }] : []),
      { label: "元に戻す", run: () => void putBack(ctx, outcome) },
    ],
  });
};
