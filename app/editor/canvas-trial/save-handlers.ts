import type { Ctx } from "../../ctx.ts";
import { allDocs } from "../../store.ts";

type SaveCtx = Pick<Ctx, "store" | "save" | "formatAndSave">;

/**
 * ⌘S in the Canvas editor, on either of its paths (docs/adr/0230 I2): a project's gm and emet
 * sheets go through formatAndSave, which formats them first when the setting says so, as in
 * the text editor; other sheets are saved without formatting.
 */
export const saveFromCanvas = (ctx: SaveCtx, path: string) => {
  const doc = allDocs(ctx.store.get()).find((d) => d.path === path);
  if (doc?.project && ["gm", "emet"].includes(doc.kind) && ctx.formatAndSave) void ctx.formatAndSave(doc);
  else void ctx.save([path], { explicit: true });
};

/**
 * The Canvas editor's change and save handlers for the sheet at `path`. A change goes into the
 * store as that sheet's text, and ⌘S saves that sheet, so what the Canvas editor saves reaches
 * the sheet opened in it (docs/adr/0126 I1). `changed` hears each change first.
 */
export const canvasSaveHandlers = (ctx: SaveCtx, path: string, changed: (text: string) => void) => ({
  onChange(next: string) {
    changed(next);
    ctx.store.dispatch({ type: "edit", path, text: next });
  },
  onSave() {
    saveFromCanvas(ctx, path);
  },
});
