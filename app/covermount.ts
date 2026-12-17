// Mounting cover and jacket generation in commands and the file tree (docs/adr/0288).
import { api } from "./api.ts";
import { addCommands } from "./commands.ts";
import { generateCoverWorkflow, resolveInDir } from "./cover.ts";
import type { Ctx } from "./ctx.ts";
import { icon } from "./icons.ts";
import { dirname } from "./path.ts";
import { focused } from "./store.ts";
import { ask, choiceDialog } from "./ui/dom.ts";
import { reloadTree, treeEntries, treeMenus } from "./ui/tree.ts";
import { projectOf } from "./workspace.ts";

const findProjectCoverJson = (project: string): string => {
  const prefix = `${project.replace(/\/+$/, "")}/`;
  const stack = [...treeEntries()];
  let firstJson: string | null = null;
  while (stack.length > 0) {
    const entry = stack.shift()!;
    if (entry.dir && entry.children) stack.push(...entry.children);
    else if (!entry.dir && entry.path.startsWith(prefix) && entry.path.toLowerCase().endsWith(".json")) {
      if (entry.path === `${prefix}cover.json`) return entry.path;
      if (!firstJson) firstJson = entry.path;
    }
  }
  return firstJson ?? `${prefix}cover.json`;
};

export const generateCover = async (ctx: Ctx, sourcePath?: string): Promise<void> => {
  const doc = focused(ctx.store.get());
  let configPath = sourcePath ?? (doc?.path.toLowerCase().endsWith(".json") ? doc.path : undefined);
  const project = (configPath ? projectOf(configPath, ctx.projects) : null) ?? doc?.project ?? null;
  if (!configPath) {
    if (!project) return;
    const raw = await ask("表紙設定 JSON のパス", findProjectCoverJson(project));
    if (!raw) return;
    configPath = resolveInDir(project, raw);
  }
  const cwd = project ?? dirname(configPath);
  const defaultOutputDir = project ? `${project}/build/cover` : `${dirname(configPath)}/cover-out`;
  const ok = await generateCoverWorkflow(
    { cwd, configPath, defaultOutputDir },
    {
      runTool: api.tool,
      confirmPlan: async (summary) =>
        (await choiceDialog("表紙の生成計画", summary, ["出力先を指定して生成…"], { escape: true })) === 0,
      askOutputDir: (def) => ask("出力先ディレクトリ", def),
      reloadTree: () => reloadTree(ctx),
      openPreview: (pdfPath) => ctx.open([pdfPath]),
      notifyError: (message) => ctx.notify({ message, level: "error", sticky: true }),
    },
  );
  if (ok) ctx.toast("表紙を生成しました");
};

export const mountCover = (ctx: Ctx): void => {
  addCommands(ctx.commands, {
    id: "project.generateCover",
    label: "表紙を生成…",
    icon: "book-open",
    when: (s) => {
      const d = focused(s);
      return !!d && (!!d.project || d.path.toLowerCase().endsWith(".json"));
    },
    run: (c) => generateCover(c),
  });
  treeMenus.push((path, dir) =>
    !dir && path.toLowerCase().endsWith(".json")
      ? [{ label: "表紙を生成…", icon: icon("book-open", 14), run: () => void generateCover(ctx, path) }]
      : [],
  );
};
