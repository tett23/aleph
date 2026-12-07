// Items other parts add to the right-click menus of a sheet or file (docs/adr/0119):
// the file tree's row, the editor and the tab. `stillCurrent` says whether the
// target is still the one the menu was opened on.
import type { MenuItem } from "./dom.ts";

export type MenuPlace = "tree" | "editor" | "tabs";
export const placeMenus: ((place: MenuPlace, path: string, stillCurrent: () => boolean) => MenuItem[])[] = [];
export const placeItems = (place: MenuPlace, path: string, stillCurrent: () => boolean): MenuItem[] =>
  placeMenus.flatMap((f) => f(place, path, stillCurrent));
