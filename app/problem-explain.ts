// The problems tab's rows that open to `golem explain` (docs/adr/0190), apart from the DOM
// and Tauri: which rows have a toggle, which are open, and the explanations kept in memory.
import type { Problem } from "./problems.ts";

/** What identifies an open row across redraws: file, line, column, source and code; a placeless row keeps its empties. */
export const problemKey = (x: Problem): string =>
  JSON.stringify([x.file ?? "", x.line ?? "", x.col ?? "", x.source, x.code]);

/** A row to draw: its toggle (none without a code, I1) and whether its explanation is under it (I2). */
export type ProblemRow = { problem: Problem; key: string; toggle: "open" | "closed" | null; explain: boolean };

export const problemRows = (items: readonly Problem[], open: ReadonlySet<string>): ProblemRow[] =>
  items.map((problem) => {
    const key = problemKey(problem);
    const toggle = problem.code === "" ? null : open.has(key) ? "open" : "closed";
    return { problem, key, toggle, explain: toggle === "open" };
  });

/** Pressing a row's toggle: opens it when closed, closes it when open; the others stay (I2). */
export const toggleOpen = (open: ReadonlySet<string>, key: string): Set<string> => {
  const next = new Set(open);
  if (!next.delete(key)) next.add(key);
  return next;
};

/** The open rows whose diagnostic is still in `list` (A2). */
export const keptOpen = (open: ReadonlySet<string>, list: readonly Problem[]): Set<string> => {
  const present = new Set(list.map(problemKey));
  return new Set([...open].filter((k) => present.has(k)));
};

/** The explanation's Markdown, or the text that replaces it on a failure (I5). */
export type Explained = { ok: true; text: string } | { ok: false; text: string };

/** What the explainer needs from the app; tests give their own. */
export type ExplainDeps = {
  /** The golem found now and its version, as the settings show them; throws when there is none. */
  info: () => Promise<{ path: string; version: string }>;
  /** Runs `golem explain <code>`. */
  run: (code: string) => Promise<{ code: number; stdout: string; stderr: string }>;
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Explanations kept by golem's path, version and code; only exit code 0 is kept (I3). `clear` is the Golem reload's. */
export const explainer = (d: ExplainDeps) => {
  let info: Promise<{ path: string; version: string }> | null = null;
  let kept = new Map<string, string>();
  const golem = () => {
    const now = (info ??= d.info());
    // a golem that was not found is looked for again the next time
    now.catch(() => info === now && (info = null));
    return now;
  };
  const explain = async (code: string): Promise<Explained> => {
    const cache = kept;
    try {
      const g = await golem();
      const key = JSON.stringify([g.path, g.version, code]);
      const hit = cache.get(key);
      if (hit !== undefined) return { ok: true, text: hit };
      const out = await d.run(code);
      if (out.code !== 0) return { ok: false, text: out.stderr.trim() || `error[A03247]: Golem が理由を出さずに終わったため、診断の説明を得られませんでした（golem explain、終了コード ${out.code}）。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください` };
      cache.set(key, out.stdout);
      return { ok: true, text: out.stdout };
    } catch (e) {
      return { ok: false, text: message(e) };
    }
  };
  const clear = () => {
    info = null;
    kept = new Map();
  };
  return { explain, clear };
};
