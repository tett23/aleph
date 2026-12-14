// Which press a release belongs to (docs/adr/0115 入力の扱い). An action run on a release (a click) runs
// only when the primary press that the release ends began on the same control (I2). A release that ends a
// press made elsewhere, in another tab's frame, before the tab was hidden, or before the window lost the
// focus, acts on nothing. An activation from the keyboard (a click whose detail is 0) has no press and acts.

/** What `contains` needs of a DOM node: true for itself and for the nodes under it. */
type Inside = { contains(other: unknown): boolean };

export type Presses = {
  /** A press of `button` on `target`; only the primary button counts. */
  down(target: unknown, button: number): void;
  /** The press ends without an action: the tab hid, the window lost the focus, the pointer was cancelled. */
  cancel(): void;
  /** The release came: once the release's click has run, the press is over. */
  released(): void;
  /** Whether the current press began on `control` or inside it. */
  began(control: Inside | null | undefined): boolean;
};

export const createPresses = (): Presses => {
  let pressed: unknown = null;
  return {
    down: (target, button) => void (pressed = button === 0 ? target : null),
    cancel: () => void (pressed = null),
    released: () => void (pressed = null),
    began: (control) => pressed !== null && !!control && control.contains(pressed),
  };
};

/** Whether a click on `control` may act: a keyboard activation, or the release of a press on `control`. */
export const releaseMatches = (presses: Presses, e: { detail: number }, control: Inside | null | undefined) =>
  !!control && (e.detail === 0 || presses.began(control));

type Closest = { closest(selector: string): (Inside & { dataset?: DOMStringMap }) | null };
/** The tab strip's action for a click: close the tab whose × was pressed, or add a tab from ＋. */
export const tabStripAction = (presses: Presses, e: { button: number; detail: number; target: unknown }) => {
  if (e.button !== 0) return null;
  const t = e.target as Closest;
  const x = t.closest("[data-tab-x]");
  if (x) return releaseMatches(presses, e, x) ? { kind: "close" as const, control: x } : null;
  const add = t.closest("[data-tab-add]");
  if (add) return releaseMatches(presses, e, add) ? { kind: "add" as const, control: add } : null;
  return null;
};

let shared: Presses | null = null;
/** The presses of this window's document, watched from the first call on. */
export const presses = (): Presses => {
  if (shared) return shared;
  const p = createPresses();
  shared = p;
  document.addEventListener("pointerdown", (e) => p.down(e.target, e.button), true);
  document.addEventListener("pointercancel", () => p.cancel(), true);
  document.addEventListener("dragstart", () => p.cancel(), true);
  document.addEventListener("visibilitychange", () => p.cancel());
  window.addEventListener("blur", () => p.cancel());
  // the click of a release comes in the same task as its pointerup; the press ends after it
  document.addEventListener("pointerup", () => void setTimeout(() => p.released(), 0), true);
  return p;
};

/** Ends the current press without an action, as when its tab is hidden (I2). */
export const cancelPresses = () => shared?.cancel();
