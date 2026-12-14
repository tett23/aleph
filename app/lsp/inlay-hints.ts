// Emet's inlay hints (docs/adr/0277): the server's reply read into offsets of the text, and the
// hints drawn moved along with the edits until the next reply. Pure, so that it is tested with node --test.
import { validPosition } from "./file-rename.ts";
import { offsetOf, type Position } from "./protocol.ts";

/** A hint drawn before the character at `offset` (UTF-16); the paddings add a half-width space on their side. */
export type InlayHint = { offset: number; label: string; paddingLeft: boolean; paddingRight: boolean };

/** An edit of the text: [from, to) replaced with `inserted` characters. */
export type HintEdit = { from: number; to: number; inserted: number };

const labelOf = (label: unknown): string | null =>
  typeof label === "string" ? label
    : Array.isArray(label) ? label.map((part) => typeof part?.value === "string" ? part.value : "").join("") : null;

/** The hints of a `textDocument/inlayHint` reply at valid positions of `text`, label parts joined. */
export const inlayHints = (text: string, response: unknown): InlayHint[] =>
  (Array.isArray(response) ? response : []).flatMap((item) => {
    const position = item?.position as Position | undefined;
    const label = labelOf(item?.label);
    if (!label || !validPosition(text, position)) return [];
    return [{ offset: offsetOf(text, position), label, paddingLeft: item.paddingLeft === true, paddingRight: item.paddingRight === true }];
  });

/** The one edit that makes `after` from `before`, found from their common start and end; null when they are equal. */
export const editBetween = (before: string, after: string): HintEdit | null => {
  if (before === after) return null;
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < limit && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix && before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)) suffix++;
  return { from: prefix, to: before.length - suffix, inserted: after.length - suffix - prefix };
};

/**
 * The hints after an edit (I8): those before it stay, those after it move by the change of length, and
 * those it covers go: a removed character at the hint's position, or an insertion exactly at it.
 */
export const shiftHints = (hints: readonly InlayHint[], edit: HintEdit | null): InlayHint[] => {
  if (!edit) return [...hints];
  const { from, to, inserted } = edit;
  const delta = inserted - (to - from);
  return hints.flatMap((hint) => {
    const covered = (from <= hint.offset && hint.offset < to) || (from === to && hint.offset === from && inserted > 0);
    if (covered) return [];
    return [hint.offset < from ? hint : { ...hint, offset: hint.offset + delta }];
  });
};
