// Inserting a pasted image's references into the Canvas editor (docs/adr/0232 I2, I3).
// Pure, so that node --test can run it.
import type { Placed } from "../../pasteimage.ts";
import type { HostEdit } from "./view.ts";

/** The Canvas editor as a paste sees it. `afterComposition` calls `f` once when the current composition ends. */
export type PasteTarget = {
  text(): string;
  revision(): number;
  composing(): boolean;
  applyEdit(edit: HostEdit, revision: number): void;
  afterComposition(f: () => void): void;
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
 * composition ends (docs/adr/0232 I3). Resolves to whether they were inserted.
 */
export const insertOnce = (target: PasteTarget, placed: Placed): Promise<boolean> => {
  if (tryInsert(target, placed)) return Promise.resolve(true);
  if (!target.composing()) return Promise.resolve(false);
  return new Promise((resolve) => target.afterComposition(() => resolve(tryInsert(target, placed))));
};
