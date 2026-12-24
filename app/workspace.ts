// Workspaces and the Golem projects in them (docs/adr/0004). Pure functions over the tree.
import type { Entry } from "./api.ts";
import { basename, dirname, ext, rel } from "./path.ts";
import type { Grid } from "./store.ts";

export const TEXT_KINDS = ["gm", "emet", "md", "txt", "tex", "toml", "csv", "tsv", "svg", "mmd", "json", "jsonc", "json5", "jsonl"];
export const IMAGE_KINDS = ["png", "jpg", "jpeg", "gif", "webp"];
/** Every kind Aleph opens (docs/adr/0002). */
export const OPEN_KINDS = [...TEXT_KINDS, "pdf", "epub", ...IMAGE_KINDS];
/** Fonts: shown in the tree, opened as a specimen tab and never as a sheet (docs/adr/0184). */
export const FONT_KINDS = ["otf", "ttf", "ttc", "otc", "woff", "woff2"];

export const kindOf = (path: string) => {
  if (basename(path) === "plugins.lock") return "toml";
  const e = ext(path);
  return e === "mermaid" ? "mmd" : e;
};

/** TeX source and the two lockfiles opened from their rows by ADR 0255. */
export const texOrLockFile = (path: string) =>
  kindOf(path) === "tex" || ["plugins.lock", "suite.lock.toml"].includes(basename(path));

export const isProject = (e: Entry) => e.dir && e.children.some((c) => !c.dir && c.name === "manifest.toml");

/** Whether an entry is the build/ of the project above it, whose manifest.toml files are copies of what was built (docs/adr/0355). */
const isBuildOf = (path: string, project: string | null) => project !== null && path === `${project}/build`;

/** The projects at and under an entry, those inside a project included (docs/adr/0355). */
const projectsAt = (e: Entry): string[] => {
  if (!e.dir) return [];
  const own = isProject(e) ? e.path : null;
  return [...(own ? [own] : []), ...e.children.filter((c) => !isBuildOf(c.path, own)).flatMap(projectsAt)];
};

/** The projects in a tree, each once. */
export const collectProjects = (entries: Entry[]): string[] => entries.flatMap(projectsAt);

/** The workspace's root as an entry, to treat a root that holds manifest.toml as a project. */
const rootEntry = (root: string, entries: Entry[]): Entry => ({ path: root, name: root.slice(root.lastIndexOf("/") + 1), dir: true, children: entries });

/** The projects of a workspace: the root itself when it holds manifest.toml, and those inside it. */
export const projectsIn = (root: string, entries: Entry[]): string[] => projectsAt(rootEntry(root, entries));

/** The innermost project that contains a path, if any. */
export const projectOf = (path: string, projects: string[]) =>
  projectsAround(path, projects)[0] ?? null;

/** The projects that contain a path, the innermost first. */
export const projectsAround = (path: string, projects: string[]): string[] =>
  projects.filter((p) => path.startsWith(p + "/")).sort((a, b) => b.length - a.length);

/** The book that a project is in, or is, and then every project inside it by its relative path (docs/adr/0355). */
export const projectFamily = (project: string, projects: string[]): string[] => {
  const book = projectsAround(project, projects).at(-1) ?? project;
  return [book, ...projects.filter((p) => p.startsWith(book + "/")).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))];
};

/** The workspace that contains a path, if any. */
export const workspaceOf = (path: string, workspaces: string[]) =>
  workspaces.filter((w) => path === w || path.startsWith(w + "/")).sort((a, b) => b.length - a.length)[0] ?? null;

export const flatten = (entries: Entry[]): Entry[] => entries.flatMap((e) => (e.dir ? flatten(e.children) : [e]));

/** The lowercased extensions (without the dot) that plugins add to the tree, with their kinds' names (docs/adr/0119). */
let pluginTreeKinds: ReadonlyMap<string, string> = new Map();
export const setPluginTreeKinds = (kinds: ReadonlyMap<string, string>) => { pluginTreeKinds = kinds; };
export const pluginKindName = (kind: string) => OPEN_KINDS.includes(kind) || FONT_KINDS.includes(kind) ? undefined : pluginTreeKinds.get(kind);

/** Whether the tree shows a file: the kinds Aleph opens, the fonts (docs/adr/0184) and the kinds plugins add (docs/adr/0119). */
export const shownFile = (e: Entry) => !e.dir && (OPEN_KINDS.includes(kindOf(e.path)) || FONT_KINDS.includes(kindOf(e.path)) || pluginTreeKinds.has(ext(e.path)));

/** Whether a click on a file's row opens it; the other rows are only selected (docs/adr/0077). */
export const opensOnClick = (path: string) => OPEN_KINDS.includes(kindOf(path));

/** Whether a file lies in its project's own build/, where every kind is shown (docs/adr/0077). */
const inBuild = (path: string, project: string | null) => project !== null && path.startsWith(`${project}/build/`);

export type Row =
  | { t: "dir"; entry: Entry; depth: number; project: boolean; parentRel?: string }
  | { t: "file"; entry: Entry; depth: number; project: string | null; plot: boolean };

/** Each project's manifest orders its chapters at their real parent, ahead of the plot at the project root. */
export const treeRows = (entries: Entry[], expanded: Set<string>, chaptersOf: (project: string) => string[], depth = 0, project: string | null = null, knownProjects?: ReadonlySet<string>): Row[] =>
  entries.flatMap((e): Row[] => {
    if (!e.dir) return shownFile(e) || inBuild(e.path, project) ? [{ t: "file", entry: e, depth, project, plot: project !== null && e.path === `${project}/plot.csv` }] : [];
    const proj = !isBuildOf(e.path, project) && !inBuild(e.path, project) && (knownProjects ? knownProjects.has(e.path) : isProject(e));
    const root = proj ? e.path : project;
    const head: Row = { t: "dir", entry: e, depth, project: proj };
    if (!expanded.has(e.path)) return [head];
    const chapters = root ? chaptersOf(root) : [];
    const rank = (child: Entry): number => {
      const index = chapters.indexOf(child.path);
      if (index >= 0 && !child.dir) return index;
      if (e.path === root && child.path === `${root}/plot.csv`) return chapters.length;
      return chapters.length + 1;
    };
    const children = [...e.children].sort((a, b) => rank(a) - rank(b));
    return [head, ...treeRows(children, expanded, chaptersOf, depth + 1, root, knownProjects)];
  });

/** The text of a heading line without Golem's commands, expressions and comments (rough). */
const plainHeading = (s: string) =>
  s
    .replace(/%%.*?%%/g, "")
    .replace(/\[=[^\]]*\]/g, "")
    .replace(/\[[a-z][\w.-]*:\s*([^\]|]*)(?:\|[^\]]*)?\]/g, "$1")
    .replace(/\[[a-z][\w.-]*[^\]]*\]/g, "")
    .replace(/\\(.)/g, "$1")
    .trim();

/** The first heading of a gm or md sheet, or null. */
export const titleOf = (kind: string, text: string): string | null => {
  if (kind !== "gm" && kind !== "md") return null;
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (m) return (kind === "gm" ? plainHeading(m[1]) : m[1]) || null;
  }
  return null;
};

/** The grid of style.toml: characters per line and lines per page in [page.grid], the direction in [page]. */
export const readGrid = (style: string): Grid => {
  const section = (name: string) => {
    const m = new RegExp(`^\\[${name.replace(".", "\\.")}\\]\\s*$([\\s\\S]*?)(?=^\\[|$(?![\\s\\S]))`, "m").exec(style);
    return m ? m[1] : "";
  };
  const num = (body: string, k: string, d: number) => {
    const m = new RegExp(`^\\s*${k}\\s*=\\s*(\\d+)`, "m").exec(body);
    return m ? Number(m[1]) : d;
  };
  const grid = section("page.grid");
  return {
    chars: num(grid, "characters", 40),
    lines: num(grid, "lines", 16),
    vertical: /^\s*writing-mode\s*=\s*"vertical"/m.test(section("page")),
  };
};

/**
 * The chapters selected by a click with shift (the range from the anchor) or
 * cmd (toggle one), among the gm rows in the tree's order (docs/adr/0006).
 */
export const selectChapters = (gmRows: string[], current: string[], anchor: string | null, clicked: string, mode: "range" | "toggle"): string[] => {
  if (!anchor || !gmRows.includes(anchor) || !gmRows.includes(clicked)) return [clicked];
  if (mode === "range") {
    const [a, b] = [gmRows.indexOf(anchor), gmRows.indexOf(clicked)].sort((x, y) => x - y);
    return gmRows.slice(a, b + 1);
  }
  const base = current.length ? current : [anchor];
  const next = base.includes(clicked) ? base.filter((p) => p !== clicked) : [...base, clicked];
  return gmRows.filter((p) => next.includes(p));
};

/** The tree's rows of a workspace; a root project shows as its own row, always open, with its chapters first. */
export const workspaceRows = (root: string, entries: Entry[], expanded: Set<string>, chaptersOf: (project: string) => string[], knownProjects?: ReadonlySet<string>): Row[] => {
  const top = rootEntry(root, entries);
  return (knownProjects ? knownProjects.has(root) : isProject(top))
    ? treeRows([top], new Set([...expanded, root]), chaptersOf, 0, null, knownProjects)
    : treeRows(entries, expanded, chaptersOf, 0, null, knownProjects);
};

/** The tree's rows with the outermost projects flattened to depth 0 in UTF-16 relative-path order (docs/adr/0309). */
export const flatProjectRows = (
  root: string,
  entries: Entry[],
  expanded: Set<string>,
  chaptersOf: (project: string) => string[],
  knownProjects?: ReadonlySet<string>,
): Row[] => {
  const top = rootEntry(root, entries);
  if (knownProjects ? knownProjects.has(root) : isProject(top)) {
    return treeRows([top], new Set([...expanded, root]), chaptersOf, 0, null, knownProjects);
  }
  const projects: Entry[] = [];
  const collect = (list: Entry[]) => {
    for (const e of list) {
      if (!e.dir) continue;
      if (knownProjects ? knownProjects.has(e.path) : isProject(e)) projects.push(e);
      else collect(e.children);
    }
  };
  collect(entries);
  projects.sort((a, b) => {
    const ra = rel(root, a.path);
    const rb = rel(root, b.path);
    return ra < rb ? -1 : ra > rb ? 1 : 0;
  });
  return projects.flatMap((e) => {
    const rows = treeRows([e], expanded, chaptersOf, 0, null, knownProjects);
    const parent = dirname(e.path);
    if (parent !== root && rows[0]?.t === "dir") {
      rows[0] = { ...rows[0], parentRel: rel(root, parent) };
    }
    return rows;
  });
};
