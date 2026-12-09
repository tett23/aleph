// Gives the prose editors the kinsoku and hanging of docs/adr/0090: a
// project's .gm takes what `golem kinsoku` resolved from the project's
// style.toml, read again when style.toml is saved; other .gm, .md and .txt
// take Golem's defaults. An error of style.toml is told and the last value
// stays. A golem without the command (0.1.0-rc4 and older) gives the defaults
// without a notice, since nothing the writer wrote is wrong. The Canvas
// editor takes the same values through watchComposition (docs/adr/0229).
import { api } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { applyTo, initialComposition, openProjects, parseKinsoku, resolveComposition, sheetComposition, targetOf, type Composition } from "./composition.ts";
import { allDocs, type Doc } from "./store.ts";

const last = new Map<string, Composition>();
const watchers = new Set<{ project: string; apply: (c: Composition) => void }>();

const read = async (ctx: Ctx, project: string): Promise<Composition> => {
  const out = await api.tool("golem", project, ["kinsoku", project]).catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
  const r = parseKinsoku(out);
  if ("error" in r && out.code === 1) ctx.notify({ message: `禁則とぶら下げの設定を読めませんでした：${r.error}`, level: "error", key: `kinsoku:${project}` });
  const c = resolveComposition(last.get(project), r);
  last.set(project, c);
  return c;
};

const applyProject = (project: string, c: Composition) =>
  watchers.forEach((w) => w.project === project && w.apply(c));

/**
 * Gives an editor of `doc` its values, whatever the editor (docs/adr/0229):
 * now the remembered or default ones, then what `golem kinsoku` answers, and
 * again when style.toml is saved or Golem is reloaded. Returns what stops it.
 */
export const watchComposition = (ctx: Ctx, doc: Doc, apply: (c: Composition) => void): (() => void) => {
  apply(initialComposition(doc, last));
  if (targetOf(doc.kind, doc.project) !== "project" || !doc.project) return () => {};
  const entry = { project: doc.project, apply };
  watchers.add(entry);
  void sheetComposition(doc, (p) => read(ctx, p)).then((v) => watchers.has(entry) && apply(v));
  return () => void watchers.delete(entry);
};

export const mountComposition = (ctx: Ctx) => {
  ctx.editorPlugins.push((doc, c) => {
    if (!targetOf(doc.kind, doc.project)) return null;
    return { attach: (t) => watchComposition(c, doc, (v) => applyTo(t, v)) };
  });

  // style.toml saved: its project's editors take the values Golem resolves now
  ctx.store.subscribe((s, prev) => {
    for (const d of allDocs(s)) {
      if (!d.project || d.path !== `${d.project}/style.toml`) continue;
      const before = allDocs(prev).find((x) => x.path === d.path);
      if (!before || before.saved === d.saved) continue;
      const project = d.project;
      void read(ctx, project).then((v) => applyProject(project, v));
    }
  });
};

/** After a Golem reload (docs/adr/0112 I9): kinsoku read once per project of an open .gm sheet, whatever its editor (docs/adr/0229), the others' values dropped. */
export const rereadComposition = async (ctx: Ctx) => {
  const projects = openProjects(allDocs(ctx.store.get()));
  for (const p of [...last.keys()]) if (!projects.has(p)) last.delete(p);
  await Promise.all([...projects].map(async (p) => applyProject(p, await read(ctx, p))));
};
