// The layout map of each project's last page build (docs/adr/0238, docs/adr/0242). Golem writes it with
// --source-map from Golem root ADR 0663 on; an older Golem refuses the option, and Aleph then builds
// without it, asks no more, and has no table: the jumps and the breaks do nothing.
import { api, type PagePreviewOutput } from "../api.ts";
import { parsePagesJson, type PageStartEntry } from "../editor/page-breaks.ts";
import { dirname } from "../path.ts";
import type { LayoutIndex } from "./layout-map.ts";
import type { PageKind } from "./sheet-preview.ts";

export type PageLayout = {
  /** the table of the PDF shown, or null */
  map: LayoutIndex | null;
  /** the page starts of the same build (Golem root ADR 0195) */
  pagesJson: PageStartEntry[];
};

type Out = { code: number; stdout: string; stderr: string };

/** Whether golem refused the option as unknown: a Golem before Golem root ADR 0663. */
const refused = (o: Out) => o.code !== 0 && (o.stderr + "\n" + o.stdout).includes("--source-map");

/**
 * Builds a PDF with its layout map unless this Golem (`key`, its path) refused --source-map before; when
 * it refuses now, builds again without and remembers that.
 */
export const createSourceMapBuild = () => {
  const old = new Set<string>();
  return async <T extends Out>(key: string, output: PagePreviewOutput, run: (output: PagePreviewOutput) => Promise<T>): Promise<T> => {
    // a galley always has a layout map, and its build rejects `--source-map`
    if (!("sourceMap" in output)) return run(output);
    if (!old.has(key)) {
      // Aleph's font check may turn golem's refusal into an error that quotes it
      const tried = await run({ ...output, sourceMap: true }).then((out) => ({ out }), (error: unknown) => ({ error }));
      if ("out" in tried && !refused(tried.out)) return tried.out;
      if ("error" in tried && !String(tried.error).includes("--source-map")) throw tried.error;
      old.add(key);
    }
    return run({ ...output, sourceMap: false });
  };
};

// a table that an earlier load of the webview left is closed before one is opened (docs/adr/0352)
let closedAll: Promise<void> = Promise.resolve();
/** Closes the tables of the window, whose numbers the webview lost when it was loaded again. */
export const closeEveryTable = (): void => { closedAll = api.layoutMapClose(null).catch(() => {}); };

const openTable = async (pdf: string) => {
  await closedAll;
  return api.layoutMapOpen(pdf);
};

/** The tables next to a built PDF: the layout map only when it names this PDF's bytes (docs/adr/0238 I4). */
export const readLayout = async (pdf: string, read: {
  text: (path: string) => Promise<string>; open: (pdf: string) => Promise<LayoutIndex | null>;
} = { text: api.readText, open: openTable }): Promise<PageLayout> => {
  const dir = dirname(pdf);
  const [map, pagesText] = await Promise.all([read.open(pdf).catch(() => null), read.text(`${dir}/pages.json`).catch(() => "")]);
  return { map, pagesJson: parsePagesJson(pagesText, dir) };
};

/** Closes the table of a layout that is not used, or no longer (docs/adr/0352 I5). */
export const closeLayout = (layout: PageLayout | undefined): void => {
  if (layout?.map) void api.layoutMapClose(layout.map.id).catch(() => {});
};

/** The table of the pages in the pane after the next ones took its place: one at a time, until those are in the pane (docs/adr/0372). */
let kept: { typeset: number; layout: PageLayout } | null = null;
export const keepLayout = (next: typeof kept): void => {
  if (kept?.layout !== next?.layout) closeLayout(kept?.layout);
  kept = next;
};
/** The kept table of a typesetting. */
export const keptMap = (typeset: number | undefined): LayoutIndex | null => (kept?.typeset === typeset ? kept?.layout.map ?? null : null);

/** The layout of each project's pages shown (per compose mode), and those that wait for it. */
const layouts = new Map<string, PageLayout>();
const listeners = new Set<(project: string, mode: PageKind) => void>();
const layoutKey = (project: string, mode: PageKind) => `${project}\0${mode}`;
export const layoutOf = (project: string, mode: PageKind = "final") => layouts.get(layoutKey(project, mode));
/** `typeset`: that of the pages before, when their table is still asked. */
export const setLayout = (project: string, layout: PageLayout | undefined, mode: PageKind = "final", typeset?: number) => {
  const key = layoutKey(project, mode);
  const before = layouts.get(key);
  if (before && before !== layout && typeset !== undefined) keepLayout({ typeset, layout: before });
  else if (before !== layout) closeLayout(before);
  if (layout) layouts.set(key, layout);
  else layouts.delete(key);
  listeners.forEach((f) => f(project, mode));
};
export const onLayout = (f: (project: string, mode: PageKind) => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
