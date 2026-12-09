// Inserting a pasted image's references into the Canvas editor (docs/adr/0232 I2, I3).
// Pure, so that node --test can run it.
import type { Placed } from "../../pasteimage.ts";
import type { HostEdit } from "./view.ts";

/**
 * The Canvas editor as a paste sees it. `afterComposition` calls `run` once when the current composition ends,
 * or `cancel` instead when the editor closes first (docs/adr/0233 I3).
 */
export type PasteTarget = {
  text(): string;
  revision(): number;
  composing(): boolean;
  applyEdit(edit: HostEdit, revision: number): void;
  afterComposition(run: () => void, cancel: () => void): void;
};

/** One edit at the place found in the text of now, with the revision of now; whether the engine took it. */
const tryInsert = (target: PasteTarget, placed: Placed): boolean => {
  const before = target.revision();
  const { at, insert } = placed(target.text());
  target.applyEdit({ from: at, to: at, insert }, before);
  // applyEdit does not tell; the engine took the edit when the revision moved
  return target.revision() !== before;
};

/**
 * Inserts the references in one edit. Refused during a composition, it tries once more, the same way, when the
 * composition ends (docs/adr/0232 I3). Resolves to whether they were inserted; false when the editor closed first.
 */
export const insertOnce = (target: PasteTarget, placed: Placed): Promise<boolean> => {
  if (tryInsert(target, placed)) return Promise.resolve(true);
  if (!target.composing()) return Promise.resolve(false);
  return new Promise((resolve) => target.afterComposition(() => resolve(tryInsert(target, placed)), () => resolve(false)));
};

/**
 * What waits for the composition to end (docs/adr/0232 I3, 0233 I3): `register` adds a wait, `compositionEnd`
 * runs those waiting, and `destroy` ends them as not inserted. Each wait is run or cancelled once.
 */
export const compositionWaits = () => {
  let waiting: { run: () => void; cancel: () => void }[] = [];
  const take = () => {
    const taken = waiting;
    waiting = [];
    return taken;
  };
  return {
    register: (run: () => void, cancel: () => void) => void waiting.push({ run, cancel }),
    compositionEnd: () => take().forEach((w) => w.run()),
    destroy: () => take().forEach((w) => w.cancel()),
  };
};
