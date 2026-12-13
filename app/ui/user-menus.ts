// The writer's section of the context menus (docs/adr/0199): the commands chosen for
// the editor, the file tree and the tabs, after the items each menu makes when it opens.
// A command runs as from the palette, on the state after the right-click; it is not
// given what was right-clicked.
import type { Ctx } from "../ctx.ts";
import { icon } from "../icons.ts";
import { hintOf } from "../keybind.ts";
import { runCommand } from "../palette.ts";
import { withSection, type MenuPlace, type MenuSetting, type MenuSettingGroup } from "../toolbar-menus.ts";
import { drillGroup, visibleDrillItems, type DrillItem } from "./drill-menu-model.ts";

const groupIds = new WeakMap<MenuSettingGroup, string>();
let groupId = 0;
const idOf = (group: MenuSettingGroup) => {
  let id = groupIds.get(group);
  if (!id) { id = `user-group:${++groupId}`; groupIds.set(group, id); }
  return id;
};

/** A place's section: show the currently available commands without changing the saved settings. */
export function userSection(ctx: Ctx, place: MenuPlace): DrillItem[] {
  const state = ctx.store.get();
  const commands = new Map(ctx.commands.map(command => [command.id, command]));
  const result: DrillItem[] = [];
  const stack: { source: readonly MenuSetting[]; next: number; into: DrillItem[] }[] =
    [{ source: ctx.config.contextMenus[place] ?? [], next: 0, into: result }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.next >= frame.source.length) { stack.pop(); continue; }
    const item = frame.source[frame.next++];
    if (item === "-") frame.into.push("-");
    else if (typeof item !== "string") {
      const group = drillGroup(idOf(item), item.label, []);
      frame.into.push(group);
      stack.push({ source: item.items, next: 0, into: group.children });
    } else {
      const command = commands.get(item);
      if (!command?.when(state)) continue;
      frame.into.push({
        id: `user:${command.id}`, label: command.label, icon: command.icon ? icon(command.icon, 14) : "", hint: hintOf(ctx, command),
        run: () => { if (command.when(ctx.store.get())) void runCommand(ctx, command); },
      });
    }
  }
  return visibleDrillItems(result);
}

/** A menu's items with the place's section after them, one separator between. */
export const withUserSection = (ctx: Ctx, place: MenuPlace, items: DrillItem[]): DrillItem[] =>
  withSection(items, userSection(ctx, place));
