export type ContextSelection = { anchor: number; head: number };

export const contextSelection = (selection: ContextSelection, at: number | null): ContextSelection =>
  at === null || (at >= Math.min(selection.anchor, selection.head) && at <= Math.max(selection.anchor, selection.head))
    ? selection : { anchor: at, head: at };

export const isContextMenuKey = (event: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey">) =>
  !event.altKey && !event.ctrlKey && !event.metaKey &&
  (event.shiftKey ? event.key === "F10" : event.key === "ContextMenu");

export type TextItem = "cut" | "copy" | "paste" | "selectAll";

export const textContextItems = ({ selected, editable, selectAll }: {
  selected: boolean; editable: boolean; selectAll: boolean;
}): TextItem[] => [
  ...(editable && selected ? ["cut" as const] : []),
  ...(selected ? ["copy" as const] : []),
  ...(editable ? ["paste" as const] : []),
  ...(selectAll ? ["selectAll" as const] : []),
];
