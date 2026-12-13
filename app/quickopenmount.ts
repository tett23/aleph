// ⌘P (docs/adr/0022): plugs the sheet finder into the palette's box.
import { addCommands } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import { openListedFile } from "./docs.ts";
import { basename } from "./path.ts";
import { openCommandPalette } from "./palette.ts";
import { rankSheets, sheetsOf } from "./quickopen.ts";
import { recentSheets } from "./recentpanel.ts";
import { treeEntries, visibleTreeEntries } from "./ui/tree.ts";
import { texOrLockFile } from "./workspace.ts";

export const mountQuickOpen = (ctx: Ctx) => {
  ctx.findSheets = (q) => {
    const ws = ctx.store.get().workspace;
    if (!ws) return [];
    const base = treeEntries();
    const shown = visibleTreeEntries();
    const all = sheetsOf(base, ws, ctx.titles);
    // The three types in ADR 0255 follow the tree's display settings.
    const sheets = shown === base ? all : [
      ...all.filter((s) => !texOrLockFile(s.path)),
      ...sheetsOf(shown, ws, ctx.titles).filter((s) => texOrLockFile(s.path)),
    ];
    return rankSheets(sheets, q, recentSheets(ws)).map((s) => {
      return {
        label: s.title ?? basename(s.path),
        detail: s.rel,
        icon: "file-text",
        marks: s.field === "title" ? s.marks : [],
        detailMarks: s.field === "rel" ? s.marks : [],
        // ⌘↩ opens in a new tab (docs/adr/0024)
        run: (alt) => void openListedFile(ctx, s.path, alt),
      };
    });
  };
  addCommands(ctx.commands, {
    id: "file.quickOpen",
    label: "シートを開く",
    icon: "search",
    keys: ["Mod-p"],
    menu: true,
    when: (s) => !!s.workspace,
    run: (c) => openCommandPalette(c),
  });
};
