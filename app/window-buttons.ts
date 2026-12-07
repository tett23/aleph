// The window's fullscreen mark (docs/adr/0188): in fullscreen there are no window buttons, so the
// toolbar and the ribbon drop the room kept for them (style.css, :root.fullscreen).

type FullscreenWindow = {
  isFullscreen(): Promise<boolean>;
  onResized(f: () => void): Promise<() => void>;
};
type Root = { classList: { toggle(name: string, on: boolean): boolean } };

/** Marks the root with `fullscreen` now and after every resize of the window. */
export const mountFullscreenMark = (win: FullscreenWindow, root: Root): Promise<() => void> => {
  const update = () =>
    void win
      .isFullscreen()
      .then((on) => root.classList.toggle("fullscreen", on))
      .catch(() => {});
  update();
  return win.onResized(update);
};
