// The Canvas editor's hook for a ⌘-press of the left button (docs/adr/0231):
// asked before the selection starts, with the position hitTest gives. When it
// takes the press, neither that pointerdown nor the click after it changes the
// selection. Apart from the view so that it can be tested with node --test.

/** Takes a ⌘-press at a position of the text; true when it handled it. */
export type MetaPointerHook = (pos: number) => boolean;

export const createMetaPointer = (hook: () => MetaPointerHook | null) => {
  let taken = false;
  return {
    /** At a pointerdown: true when the hook took it, and the selection must not start. */
    down: (e: { button: number; metaKey: boolean }, pos: () => number): boolean => {
      taken = e.button === 0 && e.metaKey && (hook()?.(pos()) ?? false);
      return taken;
    },
    /** At a click: true when it follows a pointerdown the hook took, and the selection must not change. */
    click: (): boolean => taken,
  };
};
