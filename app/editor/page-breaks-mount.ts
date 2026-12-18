// The page and column breaks in the .gm editors (docs/adr/0242): off until 区切りを表示 turns them on;
// drawn from the layout map of the project's last page build when it was made from the text in the
// editor, or from pages.json alone (page breaks only) when the editor's text is the one saved. An
// edit hides them until the next build (the editor draws them only on the text they were found in).
import { addCommands } from "../commands.ts";
import type { Ctx } from "../ctx.ts";
import { mapFileOf, sha256Hex } from "../preview/layout-map.ts";
import type { ComposeMode } from "../preview/galley-mode.ts";
import { layoutOf, onLayout } from "../preview/page-link.ts";
import { allDocs, focused } from "../store.ts";
import { uiState } from "../uistate.ts";
import { breaksOf, breaksOfPagesJson, type Boundary } from "./page-breaks.ts";
import type { Editor } from "./types.ts";

const KEY = "pageBreaks";

/** The breaks of an editor's text, or none; `saved` is whether the text is the one on disk. */
export const editorBreaks = async (project: string, path: string, text: string, saved: boolean, composeMode: ComposeMode = "final"): Promise<Boundary[]> => {
  const layout = layoutOf(project, composeMode);
  const file = mapFileOf(project, path);
  if (!layout || file === null) return [];
  if (layout.map) return breaksOf(layout.map, file, text, await sha256Hex(new TextEncoder().encode(text)));
  return saved ? breaksOfPagesJson(layout.pagesJson, file, text) : [];
};

export const mountPageBreaks = (ctx: Ctx) => {
  const editors = new Map<Editor, () => string>();
  let shown = uiState().get(KEY, false);
  const docOf = (path: string) => allDocs(ctx.store.get()).find((d) => d.path === path);
  const refresh = async (editor: Editor, pathOf: () => string) => {
    const path = pathOf();
    const doc = docOf(path);
    const revision = editor.revision();
    const project = doc?.project;
    const composeMode = ctx.store.get().composeMode;
    const visible = shown || composeMode === "galley";
    const marks = visible && project ? await editorBreaks(project, path, editor.text(), editor.text() === doc.saved, composeMode).catch(() => []) : [];
    if (!editors.has(editor) || editor.revision() !== revision) return;
    editor.setLayer("breaks", marks.map((b) => ({ from: b.offset, to: b.offset, cls: b.kind })));
  };
  const refreshAll = (project?: string) => editors.forEach((pathOf, editor) => {
    const doc = docOf(pathOf());
    if (!project || doc?.project === project) void refresh(editor, pathOf);
  });
  onLayout(refreshAll);
  ctx.store.subscribe((s, prev) => {
    if (s.composeMode !== prev.composeMode) refreshAll();
  });
  ctx.editorPlugins.push((doc, c) => {
    if (doc.kind !== "gm") return null;
    return {
      attach: (editor) => {
        const pathOf = () => [...c.editors.entries()].find(([, e]) => e === editor)?.[0] ?? doc.path;
        editors.set(editor, pathOf);
        queueMicrotask(() => void refresh(editor, pathOf));
        return () => { editors.delete(editor); };
      },
    };
  });
  const toggle = (on: boolean) => {
    shown = on;
    uiState().set(KEY, on);
    refreshAll();
  };
  const gm = (s: ReturnType<typeof ctx.store.get>) => focused(s)?.kind === "gm";
  addCommands(ctx.commands,
    { id: "view.pageBreaks.show", label: "区切りを表示", icon: "scissors", when: (s) => gm(s) && !shown, run: () => toggle(true) },
    { id: "view.pageBreaks.hide", label: "区切りを隠す", icon: "scissors", when: (s) => gm(s) && shown, run: () => toggle(false) },
  );
};
