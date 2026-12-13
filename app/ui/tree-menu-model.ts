import type { MenuItem } from "./dom.ts";
import { drillGroup, type DrillItem } from "./drill-menu-model.ts";

const common = [
  { id: "operations", label: "ファイル操作", actions: ["file:cut", "file:cancel-cut", "file:copy", "file:paste", "file:reveal"] },
];
const fileGroups = [
  ...common,
  { id: "chapters", label: "章", actions: ["file:chapter-add", "file:chapter-remove"] },
  { id: "export", label: "書き出し", actions: ["file:export", "file:copy-library"] },
];
const folderGroups = [
  { id: "new", label: "新規作成", actions: ["folder:new-sheet", "folder:new-folder", "folder:new-project"] },
  ...common,
  { id: "order", label: "並べ替え", actions: ["folder:up", "folder:down"] },
  { id: "export", label: "書き出し", actions: ["folder:zip", "file:copy-library"] },
];

export const treeMenuGroups = (directory: boolean) => directory ? folderGroups : fileGroups;

export function treeMenuItems(items: MenuItem[], plugins: MenuItem[], directory: boolean): DrillItem[] {
  const direct = directory ? ["file:rename"] : ["file:open", "file:open-other", "file:rename"];
  const groups = treeMenuGroups(directory);
  const known = new Set([...direct, ...groups.flatMap(group => group.actions)]);
  const find = (ids: string[]) => ids.flatMap(id => items.filter(item => item !== "-" && item.id === id));
  return [
    ...find(direct),
    ...groups.map(group => drillGroup(`tree:${group.id}`, group.label, find(group.actions))),
    ...items.filter(item => item === "-" || !item.id || !known.has(item.id)),
    drillGroup("plugins:tree", "プラグイン", plugins),
  ];
}
