// Mounts "Wasm に変換" in the command palette and file tree context menu (docs/adr/0252).
import type { Ctx } from "./ctx.ts";
import { emetWasmMenuItem, registerEmetWasmCommand, setEmetWasmTreeReloader } from "./emet-wasm.ts";
import { reloadTree, treeMenus } from "./ui/tree.ts";

export const mountEmetWasm = (ctx: Ctx) => {
  setEmetWasmTreeReloader(reloadTree);
  registerEmetWasmCommand(ctx);
  treeMenus.push((path, dir) => {
    if (dir) return [];
    const item = emetWasmMenuItem(ctx, path, "file:build-wasm");
    return item ? [item] : [];
  });
};
