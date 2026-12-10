// What a sheet window's Canvas editors read of a ctx (docs/adr/0236 9). A sheet window has no store,
// palette or sheet checks: the main window keeps the text and runs them. The editors read the
// settings, and a store that holds the writing mode and no tab.
import type { Config } from "../config.ts";
import type { Ctx } from "../ctx.ts";
import type { Editor } from "./types.ts";

export const sheetWindowCtx = (config: Config, vertical: () => boolean): Ctx => {
  const state = { vertical: false, modal: null, panes: [], open: [] };
  const partial: Partial<Ctx> = {
    config,
    store: {
      get: () => ({ ...state, vertical: vertical() }),
      dispatch: () => {},
      subscribe: () => () => {},
    } as unknown as Ctx["store"],
    editors: new Map<string, Editor>(),
    editorPlugins: [],
    sheetChecks: [],
    canvasMetaPointer: [],
    statusActions: {},
    commands: [],
    kindViews: {},
    onRename: [],
    baseText: () => Promise.resolve(false),
    save: () => Promise.resolve(new Set<string>()),
    refresh: () => {},
    notify: () => ({ id: 0, dismiss: () => {}, update: () => {} }),
  };
  return partial as Ctx;
};
