// The theorem settings of a LaTeX import in the open sheet of style.toml (docs/adr/0369): what is sent with
// the conversion, and the sheet kept in step with the disk when the settings were written after its text.
import type { Conversion, ImportSheets } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { dirname } from "./path.ts";
import { allDocs, type Doc } from "./store.ts";
import { mergeVersion } from "./watch.ts";
import { followChange } from "./watchmount.ts";

export const stylePath = (project: string): string => `${project}/style.toml`;

const docOf = (ctx: Ctx, path: string) => allDocs(ctx.store.get()).find((d) => d.path === path);
const textOf = (ctx: Ctx, d: Doc) => ctx.editors.get(d.path)?.text() ?? d.text;

/**
 * The unsaved texts that Golem reads for a LaTeX source, and the text last saved of style.toml's sheet.
 * `again`: the paths sent before, sent again although they were saved meanwhile.
 */
export const importSheets = (ctx: Ctx, source: string, project: string | null, again: string[] = []): ImportSheets => {
  const style = project === null ? null : stylePath(project);
  const read = (path: string) => path === style || (path !== source && path.startsWith(`${dirname(source)}/`) && /\.(tex|cls|sty)$/i.test(path));
  const docs = allDocs(ctx.store.get()).filter((d) => read(d.path));
  return {
    drafts: Object.fromEntries(docs.map((d) => [d, textOf(ctx, d)] as const).filter(([d, text]) => text !== d.saved || again.includes(d.path)).map(([d, text]) => [d.path, text])),
    styleSaved: docs.find((d) => d.path === style)?.saved ?? null,
  };
};

/** Waits for the end of a composition: an editor takes no change during one. */
const composed = async (ctx: Ctx, path: string) => {
  while (ctx.editors.get(path)?.composing()) await new Promise((resolve) => setTimeout(resolve, 50));
};

/** Puts the settings, which the disk has after `given`, in the sheet too. */
const takeIn = async (ctx: Ctx, path: string, given: string, toml: string): Promise<void> => {
  await composed(ctx, path);
  const d = docOf(ctx, path);
  if (!d) return;
  const text = textOf(ctx, d);
  const editor = ctx.editors.get(path);
  const saved = (to: string) => ctx.store.dispatch({ type: "saved", path, text: to });
  if (text === given) {
    if (editor) editor.apply([{ from: text.length, insert: toml }], "theorem-style");
    else ctx.store.dispatch({ type: "edit", path, text: given + toml });
    return saved(given + toml);
  }
  // typed in while the files were written
  const merged = await mergeVersion({ saved: given, text }, given + toml, () => {
    const now = docOf(ctx, path);
    return now ? { saved: given, text: textOf(ctx, now) } : null;
  });
  if (!merged || editor?.composing()) return takeIn(ctx, path, given, toml);
  // the sheet now differs from the disk in what was typed alone; `followChange` asks the writer
  if (merged.conflicts) return saved(given);
  if (editor) (editor.fromOutside ?? editor.setText)(merged.text);
  else ctx.store.dispatch({ type: "edit", path, text: merged.text });
  saved(given + toml);
};

/**
 * Runs a save that puts `toml` after the text of style.toml, with the saves of its sheet and the changes
 * outside held back. The sheet changes only after all the files are written, and not when the save was stopped (docs/adr/0374).
 */
export const savingStyle = async <T>(ctx: Ctx, path: string, toml: string, save: () => Promise<Conversion<T>>): Promise<Conversion<T>> => {
  if (ctx.editors.get(path)?.composing())
    throw new Error("error[A14042]: style.toml のシートで日本語の変換を確定してから、もう一度「原稿に変換」を選んでください");
  const was = ctx.moveLocked;
  ctx.moveLocked = (p) => p === path || !!was?.(p);
  try {
    const sheet = docOf(ctx, path);
    const given = sheet ? textOf(ctx, sheet) : null;
    const done = await save();
    // the files are written: what cannot be put in the sheet is left to `followChange`
    if (done.kind === "done" && given !== null) await takeIn(ctx, path, given, toml).catch(() => {});
    return done;
  } finally {
    ctx.moveLocked = was;
    // a change outside that was held back
    await followChange(ctx, path).catch(() => {});
  }
};
