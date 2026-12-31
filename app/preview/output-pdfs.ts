import { basename } from "../path.ts";

/** The PDFs of an output folder of Golem without the parts written next to the book: the book, and any others. */
export type OutputPdfs = { book?: string; others: string[] };

type Reader = { listDir: (dir: string) => Promise<string[]>; readText: (path: string) => Promise<string> };

/** The names that `pick` takes from a JSON file; none when there is no such file or it has another shape. */
const namesIn = async (fs: Reader, path: string, pick: (v: any) => unknown[]): Promise<string[]> => {
  try {
    return pick(JSON.parse(await fs.readText(path))).filter((n): n is string => typeof n === "string");
  } catch {
    return [];
  }
};

/**
 * Finds the book's PDF in `dir`. Golem writes the plates of finishing (finishing-plates.json), the lines of the die and
 * the copies of the inserts (production.json) next to it, and some of their names sort before the book's.
 */
export const outputPdfs = async (fs: Reader, dir: string): Promise<OutputPdfs> => {
  const pdfs = (await fs.listDir(dir).catch(() => [] as string[])).filter((p) => p.endsWith(".pdf"));
  if (pdfs.length < 2) return { book: pdfs[0], others: [] };
  const parts = new Set([
    ...await namesIn(fs, `${dir}/finishing-plates.json`, (v) => v.plates.map((p: any) => p.file)),
    ...await namesIn(fs, `${dir}/production.json`, (v) => [v.die?.pdf, ...v.inserts.map((i: any) => i.pdf)]),
  ]);
  const own = pdfs.filter((p) => !parts.has(basename(p)));
  return { book: own[0], others: own.slice(1) };
};
