// The page and column breaks and paged/column editing mode in the .gm editors (docs/adr/0242):
// break marks are off until 区切りを表示 turns them on; paged editing is off until ページ・段組で編集
// turns it on. Both read the layout map of the project's last page build; edits clear confirmed
// marks and defer layout replacement during IME composition until the next build.
import { api } from "../api.ts";
import { addCommands } from "../commands.ts";
import type { Ctx } from "../ctx.ts";
import { manuscriptSha256, mapFileOf, sha256Hex } from "../preview/layout-map.ts";
import type { ComposeMode } from "../preview/galley-mode.ts";
import { layoutOf, onLayout } from "../preview/page-link.ts";
import { allDocs, focused } from "../store.ts";
import { uiState } from "../uistate.ts";
import { breaksOf, breaksOfPagesJson, type Boundary } from "./page-breaks.ts";
import { buildPagedRegions } from "./paged-view.ts";
import { mountPagedEditor, type PagedSurface } from "./paged-mount.ts";
import type { Editor } from "./types.ts";

const KEY = "pageBreaks";
const PAGED_KEY = "pagedEdit";

/** The breaks of an editor's text, or none; `saved` is whether the text is the one on disk. */
export const editorBreaks = async (project: string, path: string, text: string, saved: boolean, composeMode: ComposeMode = "final"): Promise<Boundary[]> => {
  const layout = layoutOf(project, composeMode);
  const file = mapFileOf(project, path);
  if (!layout || file === null) return [];
  if (layout.map) return breaksOf(layout.map, file, text, await sha256Hex(new TextEncoder().encode(text)));
  return saved ? breaksOfPagesJson(layout.pagesJson, file, text) : [];
};

export const mountPageBreaks = (ctx: Ctx) => {
  const editors = new Map<Editor, { pathOf: () => string; surface: PagedSurface | null; offText?: () => void }>();
  let shown = uiState().get(KEY, false);
  let paged = uiState().get(PAGED_KEY, false);
  const docOf = (path: string) => allDocs(ctx.store.get()).find((d) => d.path === path);

  const refreshPaged = async (editor: Editor, entry: { pathOf: () => string; surface: PagedSurface | null }) => {
    if (!paged) {
      entry.surface?.destroy();
      entry.surface = null;
      return;
    }
    const path = entry.pathOf();
    const doc = docOf(path);
    const project = doc?.project;
    if (!project) return;
    if (!entry.surface) {
      entry.surface = mountPagedEditor(editor, ctx, () => docOf(entry.pathOf()), () => togglePaged(false));
    }
    const surface = entry.surface;
    if (!surface) return;
    const defer = () => {
      if (!surface.composing()) return false;
      surface.onCompositionEnd(() => { void refreshPaged(editor, entry); });
      return true;
    };
    if (defer()) return;
    const revision = editor.revision();
    const text = editor.text();
    const file = mapFileOf(project, path);
    const layout = layoutOf(project, ctx.store.get().composeMode);
    const digest = await sha256Hex(new TextEncoder().encode(text)).catch(() => "");
    if (!editors.has(editor) || editor.revision() !== revision || !paged) return;
    if (file === null) {
      surface.update({ regions: [], state: "failed", reason: "error[A03239]: プロジェクトの外のファイルは、ページ・段組で編集できません。プロジェクトの中の原稿を開いてください" });
      return;
    }
    const map = layout?.map;
    // a table of another text gives no regions, so it is not asked
    const columns = map && manuscriptSha256(map, file) === digest ? await api.layoutMapColumns(map.id, file).catch(() => null) : null;
    // the answer is of this text and this table only; a new table asks again (docs/adr/0352)
    if (!editors.has(editor) || editor.revision() !== revision || !paged || entry.surface !== surface) return;
    if (layoutOf(project, ctx.store.get().composeMode)?.map?.id !== map?.id || defer()) return;
    const built = buildPagedRegions(layout, columns, file, text, digest);
    if (built.ok) surface.update({ regions: built.regions, state: "current", reason: null });
    else surface.update({ regions: [], state: "failed", reason: built.reason });
  };

  const refresh = async (editor: Editor, entry: { pathOf: () => string; surface: PagedSurface | null }) => {
    const path = entry.pathOf();
    const doc = docOf(path);
    const revision = editor.revision();
    const project = doc?.project;
    const composeMode = ctx.store.get().composeMode;
    const visible = shown || composeMode === "galley";
    const marks = visible && project ? await editorBreaks(project, path, editor.text(), editor.text() === doc.saved, composeMode).catch(() => []) : [];
    if (!editors.has(editor) || editor.revision() !== revision) return;
    editor.setLayer("breaks", marks.map((b) => ({ from: b.offset, to: b.offset, cls: b.kind })));
    void refreshPaged(editor, entry);
  };

  const refreshAll = (project?: string) => editors.forEach((entry, editor) => {
    const doc = docOf(entry.pathOf());
    if (!project || doc?.project === project) void refresh(editor, entry);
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
        const entry: { pathOf: () => string; surface: PagedSurface | null; offText?: () => void } = { pathOf, surface: null };
        entry.offText = editor.onTextChange?.(() => {
          editor.setLayer("breaks", []);
        });
        editors.set(editor, entry);
        queueMicrotask(() => void refresh(editor, entry));
        return () => {
          entry.offText?.();
          entry.surface?.destroy();
          editors.delete(editor);
        };
      },
    };
  });

  const toggle = (on: boolean) => {
    shown = on;
    uiState().set(KEY, on);
    refreshAll();
  };
  const togglePaged = (on: boolean) => {
    paged = on;
    uiState().set(PAGED_KEY, on);
    refreshAll();
  };

  const gm = (s: ReturnType<typeof ctx.store.get>) => focused(s)?.kind === "gm";
  addCommands(ctx.commands,
    { id: "view.pageBreaks.show", label: "区切りを表示", icon: "scissors", when: (s) => gm(s) && !shown, run: () => toggle(true) },
    { id: "view.pageBreaks.hide", label: "区切りを隠す", icon: "scissors", when: (s) => gm(s) && shown, run: () => toggle(false) },
    { id: "view.pagedEdit.show", label: "ページ・段組で編集", icon: "columns-2", when: (s) => gm(s) && !paged, run: () => togglePaged(true) },
    { id: "view.pagedEdit.hide", label: "通常表示に戻す", icon: "columns-2", when: (s) => gm(s) && paged, run: () => togglePaged(false) },
  );
};
