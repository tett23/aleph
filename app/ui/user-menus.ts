// The writer's section of the context menus (docs/adr/0199): the commands chosen for
// the editor, the file tree and the tabs, after the items each menu makes when it opens.
// A command runs as from the palette, on the state after the right-click; it is not
// given what was right-clicked.
import type { Ctx } from "../ctx.ts";
import { icon } from "../icons.ts";
import { hintOf } from "../keybind.ts";
import { runCommand } from "../palette.ts";
import { sectionCommands, withSection, type MenuPlace } from "../toolbar-menus.ts";
import type { MenuItem } from "./dom.ts";

/** A place's section: the commands that can run now, by name and first key. */
export const userSection = (ctx: Ctx, place: MenuPlace): MenuItem[] =>
  sectionCommands(ctx.config.contextMenus[place], ctx.commands, ctx.store.get()).map((c) =>
    c === "-" ? "-" : { label: c.label, icon: c.icon ? icon(c.icon, 14) : "", hint: hintOf(ctx, c), run: () => void runCommand(ctx, c) },
  );

/** A menu's items with the place's section after them, one separator between. */
export const withUserSection = (ctx: Ctx, place: MenuPlace, items: MenuItem[]): MenuItem[] => withSection(items, userSection(ctx, place));
