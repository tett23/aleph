// The kinsoku and hanging of the Canvas editor (docs/adr/0229): the values of
// the sheet written into the engine's options, sent again without moving the
// scroll, and held during a composition until it ends. Apart from the view so
// that it can be tested with node --test.
import type { Composition } from "../../composition.ts";

/** The part of the engine's options that the values set. */
export type CompositionOptions = { strict: boolean; hanging: boolean };

/** What the setting needs of the view. */
export type CompositionPort = {
  /** Whether a composition is going on. */
  composing: () => boolean;
  /** Sends the options to the engine again and paints. */
  resend: () => void;
  /** The scroll now. */
  scroll: () => { top: number; left: number };
  /** Puts the scroll back. */
  scrollTo: (s: { top: number; left: number }) => void;
};

/** The engine's options for the values. */
export const compositionOptions = (c: Composition): CompositionOptions => ({ strict: c.kinsoku === "strict", hanging: c.hanging });

/**
 * Writes the values into `options` (the engine's options, shared with the
 * view). `set` sends them unless a composition is going on (I2) or they do
 * not change anything (I3), and keeps the scroll (I4); `flush` sends the last
 * values held during a composition.
 */
export const createCompositionSetting = (options: CompositionOptions, port: CompositionPort) => {
  let pending: Composition | null = null;
  const write = (c: Composition) => {
    const next = compositionOptions(c);
    if (next.strict === options.strict && next.hanging === options.hanging) return;
    const scroll = port.scroll();
    options.strict = next.strict;
    options.hanging = next.hanging;
    port.resend();
    port.scrollTo(scroll);
  };
  return {
    set(c: Composition) {
      if (port.composing()) pending = c;
      else {
        pending = null;
        write(c);
      }
    },
    flush() {
      if (!pending || port.composing()) return;
      const c = pending;
      pending = null;
      write(c);
    },
  };
};
