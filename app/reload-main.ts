// Reloading the main window's page from the Window menu (docs/adr/0135).
// Unsaved edits are saved first; the page is reloaded once, and only after
// every save and the write of the kept tabs succeeded.

export type ReloadSteps = {
  /** Whether a sheet has edits not on disk. */
  dirty: () => boolean;
  /** Asks "save and reload" or "cancel"; true to go on. */
  ask: () => Promise<boolean>;
  /** Saves the sheets with the ordinary save (no formatting, no commit). */
  save: () => Promise<void>;
  /** Writes the kept state (the tabs and the pane) to config.json now. */
  writeUi: () => Promise<void>;
  /** Reloads this page. */
  reload: () => void;
};

/** The menu's action: a second choice while one is asking or saving does nothing. */
export const reloadMain = (s: ReloadSteps) => {
  let busy = false;
  return async () => {
    if (busy) return;
    busy = true;
    try {
      if (s.dirty() && !(await s.ask())) return void (busy = false);
      await s.save();
      if (s.dirty()) return void (busy = false);
      await s.writeUi();
      s.reload();
      // the page goes away: a choice before it does is not a second reload
      return;
    } catch {
      // the page stays as it is, edits included
    }
    busy = false;
  };
};
