// Paths as strings, "/" separated: as they are on macOS, `C:/a` or `//server/share/a` on Windows, where Rust
// writes them so (docs/adr/0334). A \ is never a separator here.

/** The root of an absolute path with its final `/`: `/`, `C:/` or `//server/share/`; null for a relative one. */
export const rootOf = (p: string): string | null => {
  const m = /^(?:[A-Za-z]:(?=\/)|\/\/[^/]+\/[^/]+|(?=\/))/.exec(p);
  return m ? `${m[0]}/` : null;
};
/** Whether a path is a Windows one: a folder that is so takes the rules of Windows (docs/adr/0334). */
export const isWindows = (p: string) => (rootOf(p) ?? "/") !== "/";
/** Whether `p`, read in the folder `dir`, is absolute. */
export const isAbsolute = (dir: string, p: string) => p.startsWith("/") || (isWindows(dir) && isWindows(p));
/** A path a tool wrote, as the screen's: on Windows its \ are separators (docs/adr/0334). */
export const fromTool = (root: string, p: string) => (isWindows(root) ? p.replaceAll("\\", "/") : p);
/** The reviver for a JSON a tool wrote about files, whose `file` and `name` hold their paths; none on macOS. */
export const toolFiles = (root: string) =>
  isWindows(root)
    ? (key: string, value: unknown) => ((key === "file" || key === "name") && typeof value === "string" ? fromTool(root, value) : value)
    : undefined;
/** What a path inside a Windows root may not hold: \ separates there, and : names a drive or a stream. */
const refused = (root: string, p: string) => isWindows(root) && /[\\:]/.test(p);

export const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);
export const dirname = (p: string) => p.slice(0, p.lastIndexOf("/"));
export const ext = (p: string) => {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i <= 0 ? "" : b.slice(i + 1).toLowerCase();
};
export const stem = (p: string) => {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i <= 0 ? b : b.slice(0, i);
};
/** `p` relative to `root`, or `p` itself outside it. */
export const rel = (root: string, p: string) => (p.startsWith(root + "/") ? p.slice(root.length + 1) : p);
/** `p` against the directory `dir`; an absolute `p` is itself. It never climbs over the drive or the share. */
export const resolve = (dir: string, p: string) => {
  const absolute = isAbsolute(dir, p);
  const from = absolute ? p : `${dir}/${p}`;
  const windows = isWindows(dir) && isWindows(from);
  const root = (windows ? rootOf(from) : rootOf(dir)) ?? "/";
  return root +
    (windows ? from.slice(root.length) : from)
      .split("/")
      .reduce<string[]>((acc, part) => (part === ".." ? acc.slice(0, -1) : part && part !== "." ? [...acc, part] : acc), [])
      .join("/");
};

/**
 * A path from a data file (a bookmark, a plot row, an image) made relative to
 * its root, or null when it is absolute, starts with ~, or climbs out of the
 * root at any step (docs/adr/0048), or holds a \ or : under a Windows root (docs/adr/0334).
 */
export const underRoot = (root: string, p: string): string | null => {
  if (isAbsolute(root, p) || p.startsWith("~") || refused(root, p)) return null;
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") out.push(part);
    else if (!out.length) return null;
    else out.pop();
  }
  return out.length ? out.join("/") : null;
};

/** A relative path given to golem or shem, never read as an option (docs/adr/0048). */
export const argPath = (p: string) => (rootOf(p) ? p : `./${p.replace(/^\.\//, "")}`);

/** `p` read from the folder `dir` inside `root`, as an absolute path that stays under the root, or null. */
export const within = (root: string, dir: string, p: string): string | null => {
  const from = dir === root ? "" : dir.startsWith(`${root}/`) ? `${dir.slice(root.length + 1)}/` : null;
  const r = from === null || isAbsolute(root, p) || p.startsWith("~") ? null : underRoot(root, from + p);
  return r ? `${root}/${r}` : null;
};
