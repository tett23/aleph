import type { Ctx } from "../../ctx.ts";

/**
 * The Canvas editor's change and save handlers for the sheet at `path`. A change goes into the
 * store as that sheet's text, and ⌘S saves that sheet, so what the Canvas editor saves reaches
 * the sheet opened in it (docs/adr/0126 I1). `changed` hears each change first.
 */
export const canvasSaveHandlers = (ctx: Pick<Ctx, "store" | "save">, path: string, changed: (text: string) => void) => ({
  onChange(next: string) {
    changed(next);
    ctx.store.dispatch({ type: "edit", path, text: next });
  },
  onSave() {
    void ctx.save([path], { explicit: true });
  },
});
