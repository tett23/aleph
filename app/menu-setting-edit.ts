import type { MenuSetting } from "./toolbar-menus.ts";

export const settingLevel = (root: readonly MenuSetting[], path: readonly number[]): readonly MenuSetting[] | undefined => {
  let items = root;
  for (const i of path) {
    const group = items[i];
    if (!group || typeof group === "string") return;
    items = group.items;
  }
  return items;
};

export const replaceSettingLevel = (root: readonly MenuSetting[], path: readonly number[], items: MenuSetting[]): MenuSetting[] => {
  const ancestors: { index: number; items: readonly MenuSetting[] }[] = [];
  let list = root;
  for (const index of path) {
    const group = list[index];
    if (!group || typeof group === "string") return [...root];
    ancestors.push({ index, items: list });
    list = group.items;
  }
  let result = items;
  for (const { index, items } of ancestors.reverse()) {
    const group = items[index];
    if (typeof group !== "string") result = items.map((item, i) => i === index ? { ...group, items: result } : item);
  }
  return result;
};

/** The slot is relative to the destination before moving. */
export function moveMenuSetting(root: readonly MenuSetting[], path: readonly number[], row: number, destination: readonly number[], slot: number) {
  const from = settingLevel(root, path);
  const to = settingLevel(root, destination);
  const item = from?.[row];
  if (!from || !to || item === undefined || slot < 0 || slot > to.length) return;
  const sameParent = path.every((index, i) => destination[i] === index);
  if (sameParent && destination.length > path.length && destination[path.length] === row) return;
  const sameLevel = sameParent && path.length === destination.length;
  if (sameLevel && (slot === row || slot === row + 1)) return;
  const nextPath = [...destination];
  if (sameParent && nextPath.length > path.length && nextPath[path.length] > row) nextPath[path.length]--;
  const afterRemoval = replaceSettingLevel(root, path, from.filter((_, i) => i !== row));
  const rest = settingLevel(afterRemoval, nextPath)!;
  const at = sameLevel && slot > row ? slot - 1 : slot;
  const items = replaceSettingLevel(afterRemoval, nextPath, [...rest.slice(0, at), item, ...rest.slice(at)]);
  return { items, path: nextPath, row: at };
}

export function dissolveMenuGroup(items: readonly MenuSetting[], at: number): MenuSetting[] {
  const group = items[at];
  return !group || typeof group === "string" ? [...items]
    : [...items.slice(0, at), ...group.items, ...items.slice(at + 1)];
}
