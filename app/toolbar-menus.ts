// The toolbar's items and the context menus' section chosen by the writer (docs/adr/0199).
// The pure part: reading config.json's `toolbar` and `contextMenus`, the toolbar's items
// from the list and the state, the section's commands, and the settings' lists.
import { rankByQuery, validId, type Command } from "./commands.ts";
import type { State } from "./store.ts";

export const SEPARATOR = "-";
/** Items a list may hold, separators aside. */
export const LIMIT = 20;
export const TITLE = "toolbar.title";

/** The built-in items of the toolbar, by id, in the order of the default toolbar. */
export const BUILTINS: readonly { id: string; label: string; icon?: string }[] = [
  { id: "toolbar.sidebar", label: "サイドバー", icon: "panel-left" },
  { id: "toolbar.orientation", label: "縦と横", icon: "arrow-up-down" },
  { id: TITLE, label: "タイトル" },
  { id: "toolbar.preview", label: "プレビュー", icon: "eye" },
  { id: "toolbar.build", label: "ビルド", icon: "hammer" },
  { id: "toolbar.moreActions", label: "ほかの操作", icon: "more-horizontal" },
  { id: "toolbar.rightSidebar", label: "右サイドバー", icon: "panel-right" },
];

export const DEFAULT_TOOLBAR: string[] = BUILTINS.map((b) => b.id);

/** The places with a section, as the menus name them (app/ui/place-menus.ts). */
export const MENU_PLACES = ["editor", "tree", "tabs"] as const;
export type MenuPlace = (typeof MENU_PLACES)[number];
export type MenuSetting = string | MenuSettingGroup;
export type MenuSettingGroup = { label: string; items: MenuSetting[] };
export type ContextMenus = Partial<Record<MenuPlace, MenuSetting[]>>;
/** A list of the settings: the toolbar's or a place's. */
export type ListPlace = "toolbar" | MenuPlace;

const isBuiltin = (id: string) => BUILTINS.some((b) => b.id === id);
const reserved = (id: string) => id.startsWith("toolbar.");

/** How many items a list has, separators aside. */
export const countItems = (list: readonly string[]) => list.filter((x) => x !== SEPARATOR).length;

export const canAdd = (list: readonly string[]) => countItems(list) < LIMIT;

/** The command of the candidate row under a press of the primary button (docs/adr/0202), or null. */
export const pickOf = (
  target: { closest(selector: string): { dataset: { tmPick?: string } } | null },
  button: number,
): string | null => (button === 0 ? target.closest("[data-tm-pick]")?.dataset.tmPick || null : null);

/** Steps 1 to 3 of reading a list: strings of an id's form or "-", the reserved ids the place refuses dropped, the first of each id kept. */
const readList = (raw: unknown[], keep: (id: string) => boolean) =>
  raw
    .filter((x): x is string => typeof x === "string" && (x === SEPARATOR || validId(x)))
    .filter((x) => x === SEPARATOR || keep(x))
    .filter((x, i, all) => x === SEPARATOR || all.indexOf(x) === i);

/** Keeps the first `max` items other than `except`, with the separators among them and `except` wherever it is. */
const cut = (list: string[], max: number, except?: string) => {
  let n = 0;
  return list.filter((x) => {
    if (x === SEPARATOR || x === except) return true;
    n += 1;
    return n <= max;
  });
};

/** config.json's `toolbar`; undefined when it is not a list (docs/adr/0199 設定の読み込み). */
export const readToolbar = (raw: unknown): string[] | undefined => {
  if (!Array.isArray(raw)) return undefined;
  const list = readList(raw, (id) => !reserved(id) || isBuiltin(id));
  // The title counts toward LIMIT (docs/adr/0200): it and the first LIMIT - 1 other items stay.
  return cut(list.includes(TITLE) ? list : [...list, TITLE], LIMIT - 1, TITLE);
};

/** The first occurrence of each valid id wins across every level of one place. */
export function readMenuSettings(raw: unknown[]): MenuSetting[] {
  type Frame = { list: unknown[]; index: number; into: MenuSetting[] };
  const result: MenuSetting[] = [];
  const stack: Frame[] = [{ list: raw, index: 0, into: result }];
  const seen = new Set<string>();
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.list.length) { stack.pop(); continue; }
    const item = frame.list[frame.index++];
    if (item === SEPARATOR) frame.into.push(SEPARATOR);
    else if (typeof item === "string" && validId(item) && !reserved(item) && seen.size < LIMIT && !seen.has(item)) {
      seen.add(item);
      frame.into.push(item);
    } else if (item && typeof item === "object" && "label" in item && "items" in item
      && typeof item.label === "string" && item.label.trim() && Array.isArray(item.items)) {
      const group = { label: item.label.trim(), items: [] };
      frame.into.push(group);
      stack.push({ list: item.items, index: 0, into: group.items });
    }
  }
  return result;
}

/** config.json's `contextMenus`: the known places whose values are lists. */
export const readContextMenus = (raw: unknown): ContextMenus => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  return Object.fromEntries(
    MENU_PLACES.flatMap(place => Array.isArray(r[place]) ? [[place, readMenuSettings(r[place] as unknown[])]] : []),
  );
};

export function settingCommands(list: readonly MenuSetting[]): string[] {
  const result: string[] = [];
  const pending = [...list].reverse();
  while (pending.length) {
    const item = pending.pop()!;
    if (typeof item === "string") {
      if (item !== SEPARATOR) result.push(item);
    } else {
      for (let i = item.items.length - 1; i >= 0; i--) pending.push(item.items[i]);
    }
  }
  return result;
}

/** Without the separators at the ends and next to another. */
export const tidySeparators = <T>(items: readonly (T | "-")[]): (T | "-")[] =>
  items.filter((x, i, all) => x !== SEPARATOR || (all.slice(0, i).some((y) => y !== SEPARATOR) && i + 1 < all.length && all[i + 1] !== SEPARATOR));

export type ToolbarEntry = { kind: "builtin"; id: string } | { kind: "command"; command: Command; enabled: boolean } | "-";

/**
 * The toolbar's items: the built-in items `shows` lets show, the registered commands
 * (enabled when they can run), and the separators left between shown items.
 */
export const toolbarEntries = (list: readonly string[] | undefined, shows: (id: string) => boolean, commands: readonly Command[], s: State): ToolbarEntry[] =>
  tidySeparators(
    (list ?? DEFAULT_TOOLBAR).flatMap((id): ToolbarEntry[] => {
      if (id === SEPARATOR) return [SEPARATOR];
      if (isBuiltin(id)) return shows(id) ? [{ kind: "builtin", id }] : [];
      const command = commands.find((c) => c.id === id);
      return command ? [{ kind: "command", command, enabled: command.when(s) }] : [];
    }),
  );

/** A place's section: the commands that can run now in the list's order, with the separators left between them. */
export const sectionCommands = (list: readonly MenuSetting[] | undefined, commands: readonly Command[], s: State): (Command | "-")[] =>
  tidySeparators(
    (list ?? []).flatMap((id): (Command | "-")[] => {
      if (id === SEPARATOR) return [SEPARATOR];
      const command = commands.find((c) => c.id === id);
      return command && command.when(s) ? [command] : [];
    }),
  );

/** A menu's items made when it opens, then one separator and the section; neither the separator nor the section when it is empty. */
export const withSection = <T>(items: readonly (T | "-")[], section: readonly (T | "-")[]): (T | "-")[] =>
  !section.length ? [...items] : !items.length ? [...section] : [...items, SEPARATOR, ...section];

/** The list with the item at `from` moved to `to`; unchanged when either is out of the list. Keys and drags both move with it. */
export const moveItem = <T>(list: readonly T[], from: number, to: number): T[] => {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return [...list];
  const rest = list.filter((_, i) => i !== from);
  return [...rest.slice(0, to), list[from], ...rest.slice(to)];
};

/** Where a dragged item at `from` ends when dropped in the slot before the item at `slot` (the list's length: after the last). */
export const dropIndex = (from: number, slot: number) => (slot > from ? slot - 1 : slot);

/** A separator after the item at `after`, or at the end. */
export const insertSeparator = (list: readonly string[], after: number | null): string[] =>
  after === null || after < 0 || after >= list.length ? [...list, SEPARATOR] : [...list.slice(0, after + 1), SEPARATOR, ...list.slice(after + 1)];

export type SettingsRow = { id: string; label: string; icon?: string; registered: boolean; removable: boolean };

/** The rows of a list in the settings: the title cannot be removed. */
export const settingsRows = (list: readonly string[], commands: readonly Command[], place: ListPlace): SettingsRow[] =>
  list.map((id) => {
    if (id === SEPARATOR) return { id, label: "区切り", registered: true, removable: true };
    const builtin = place === "toolbar" ? BUILTINS.find((b) => b.id === id) : undefined;
    const command = commands.find((c) => c.id === id);
    const named = builtin ?? command;
    return { id, label: named?.label ?? id, icon: named?.icon, registered: !!named, removable: id !== TITLE };
  });

/** What "追加" offers: every command, the removed built-in items on the toolbar, nothing the list has; by the palette's fuzzy match. */
export const addCandidates = (list: readonly string[], commands: readonly Command[], place: ListPlace, q: string): { id: string; label: string; icon?: string }[] =>
  rankByQuery(
    [...(place === "toolbar" ? BUILTINS : []), ...commands.filter((c) => !reserved(c.id))]
      .filter((c) => !list.includes(c.id))
      .map((c) => ({ id: c.id, label: c.label, icon: c.icon })),
    q,
  );
