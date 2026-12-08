import type { Editor } from "../ed/editor.ts";
import type { State, Store, Tab } from "../store.ts";
import { useCanvasTrial } from "./canvas-trial/availability.ts";

/**
 * Makes again the editors of the single-sheet tabs that the renderer setting covers, after the
 * setting changed (docs/adr/0133). Each old editor's text goes into the store before it is
 * destroyed, so `remake` makes the new editor from the text being edited (I2); the carets go
 * back afterwards. `editorOf` gives a tab's editor of a sheet, `editorAt` the editor of a sheet
 * after `remake`.
 */
export const switchRenderer = (
  store: Pick<Store, "get" | "dispatch">,
  editorOf: (tab: Tab, path: string) => Editor | undefined,
  destroy: (tab: Tab) => void,
  remake: (state: State) => void,
  editorAt: (path: string) => Editor | undefined,
) => {
  const switched = store.get().panes
    .flatMap(pane => pane.tabs)
    .filter(tab => tab.open.length === 1 && useCanvasTrial(true, tab.open[0].kind, false));
  const carets = switched.flatMap(tab => {
    const doc = tab.open[0];
    const old = editorOf(tab, doc.path);
    const text = old?.text();
    if (text !== undefined && text !== doc.text) store.dispatch({ type: "edit", path: doc.path, text });
    const caret = old?.caret?.();
    destroy(tab);
    return caret ? [{ path: doc.path, caret }] : [];
  });
  remake(store.get());
  for (const { path, caret } of carets) editorAt(path)?.goto(caret.line, caret.col, false);
};
