// Insertion of a tree image into a chapter (ADR 0018, ADR 0019, ADR 0103).
import { api } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { allDocs } from "./store.ts";
import { figureInsert, figurePlan, freeName } from "./library.ts";
import { basename } from "./path.ts";
import { reloadTree } from "./ui/tree.ts";

const fs = {
  exists: api.exists,
  readBytes: api.readBytes,
  readText: api.readText,
  writeText: api.writeText,
  copyFile: api.copyFile,
  listDir: api.listDir,
};

import type { Bar, Editor } from "./editor/types.ts";
import { textOf } from "./ed/text.ts";
/**
 * The line a drop at (x, y) goes after (docs/adr/0236 I10): the line of the place `at` finds; out of the text,
 * the last line for a drag from the tree and the line of the selection's moving end for a dropped file.
 */
export const dropLine = (t: Pick<Editor, "at" | "text" | "caret">, x: number, y: number, outside: "end" | "caret"): number => {
  const text = textOf(t.text());
  const pos = t.at(x, y);
  if (pos !== null) return text.lineAt(pos).number;
  return outside === "end" ? text.lines : (t.caret?.().line ?? 1);
};

type ImageTarget = { path: string; line: number; bar: Bar | null } | { refuse: string } | null;

/** What lies under the pointer: a .gm editor of a project and its line (in either writing mode), a reason not to drop, or nothing. */
export const imageTargetAt = (ctx: Ctx, el: Element | null, x: number, y: number): ImageTarget => {
  if (!el) return null;
  const path = [...ctx.editors.entries()].find(([, e]) => e.contains(el))?.[0];
  const doc = allDocs(ctx.store.get()).find((d) => d.path === path);
  const t = path ? ctx.editors.get(path) : null;
  if (!path || !doc || !t) return null;
  if (doc.kind !== "gm") return { refuse: "図版を差し込めるのは .gm のシートです" };
  if (!doc.project) return { refuse: "Golem のプロジェクトの章に差し込めます" };
  const line = dropLine(t, x, y, "end");
  return { path, line, bar: t.lineEndBar(line) };
};

export const insertTreeImage = async (ctx: Ctx, image: string, path: string, line: number) => {
  const doc = allDocs(ctx.store.get()).find((d) => d.path === path);
  const t = ctx.editors.get(path);
  if (!doc?.project || !t) return;
  const plan = figurePlan(image, doc.project, ctx.projects);
  if (!plan) return ctx.toast("@figure に使えるのは PNG、JPEG、SVG、PDF の画像です");
  let figure: string;
  if (plan.copy) {
    const name = await freeName(fs, `${doc.project}/images`, basename(image));
    await api.copyFile(image, `${doc.project}/images/${name}`);
    figure = `images/${name}`;
  } else figure = plan.path;
  const { at, insert } = figureInsert(t.text(), line, [figure]);
  t.apply([{ from: at, insert }], "input.drop");
  ctx.toast(plan.copy ? `images/ にコピーし、@figure を差し込みました` : `@figure ${figure} を差し込みました`);
  if (plan.copy) {
    await reloadTree(ctx);
    ctx.refresh(["sidebar"]);
  }
};

export const mountImageDropLine = (bar: Bar) => {
  const line = document.createElement("div");
  line.className = "drop-line";
  Object.assign(line.style, { top: `${bar.top}px`, left: `${bar.left}px`, width: `${bar.width}px`, height: `${bar.height}px` });
  document.body.append(line);
  return line;
};
