// One panel displays one level of the context menu (docs/adr/0257).
import type { MenuItem } from "./dom.ts";

export type DrillGroup = { kind: "group"; id: string; label: string; children: DrillItem[] };
export type DrillItem = MenuItem | DrillGroup;
export const drillGroup = (id: string, label: string, children: DrillItem[]): DrillGroup =>
  ({ kind: "group", id, label, children });
export const isDrillGroup = (item: DrillItem): item is DrillGroup => item !== "-" && "kind" in item;

/** Work from the children up so hiding every child also hides its group. */
export function visibleDrillItems(items: readonly DrillItem[]): DrillItem[] {
  type Frame = { source: readonly DrillItem[]; at: number; result: DrillItem[]; group?: DrillGroup };
  const root: Frame = { source: items, at: 0, result: [] };
  const stack = [root];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const item = frame.source[frame.at++];
    if (item === undefined) {
      if (frame.result.at(-1) === "-") frame.result.pop();
      stack.pop();
      if (frame.group && frame.result.length) stack.at(-1)!.result.push({ ...frame.group, children: frame.result });
    } else if (item === "-") {
      if (frame.result.length && frame.result.at(-1) !== "-") frame.result.push(item);
    } else if (isDrillGroup(item)) {
      stack.push({ source: item.children, at: 0, result: [], group: item });
    } else frame.result.push(item);
  }
  return root.result;
}

export function drillLevel(root: DrillItem[], ids: readonly string[]) {
  let items = root;
  let group: DrillGroup | undefined;
  const path: string[] = [];
  for (const id of ids) {
    const next = items.find((item): item is DrillGroup => isDrillGroup(item) && item.id === id);
    if (!next) break;
    group = next;
    items = next.children;
    path.push(id);
  }
  return { path, items, group };
}
