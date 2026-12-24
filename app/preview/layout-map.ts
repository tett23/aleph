// Golem's layout-map.json (Golem root ADR 0663): the runs of a PDF and the starts of its pages
// and columns, for the page preview's jumps (docs/adr/0238) and the editor's breaks (docs/adr/0242).
// Rust reads and keeps the table; the screen has the part without the runs, and asks for the runs it
// needs by the table's number (docs/adr/0352). A Golem without the table writes none.

/** [left, bottom, right, top] in the PDF's default user space, each times 65536. */
export type Rect = [number, number, number, number];
/** A place in a manuscript: its UTF-8 byte, and its 0-based line and UTF-16 column (CRLF is one line break). */
export type Position = { byte: number; line: number; column: number };
export type Source = { file: string; start: Position; end: Position };
export type Role = "body" | "ruby" | "copy" | "generated";
export type Run = {
  id: number; page: number; column: number | null; rect: Rect; sources: Source[]; role: Role;
};
export type Start = { file: string; position: Position };
/** The x of the folds down the page and the y of those across it, in the coordinates of the boxes (Golem root ADR 0797). */
export type Folds = { x: number[]; y: number[] };
export type MapPage = {
  mediaBox: Rect; trimBox: Rect; writingMode: "horizontal" | "vertical";
  columnRects: Rect[]; firstRunByColumn: (number | null)[]; starts: (Start | null)[]; pageStart: Start | null;
  /** Empty when the table has none, or none that can be read (docs/adr/0356). */
  folds: Folds;
};
/** An open table: its number, and all that does not grow with its runs. */
export type LayoutIndex = {
  id: number; pdfSha256: string; mode: "galley" | "final";
  inputs: { name: string; sha256: string }[];
  /** Each page as in the table, and the file of each column's first run. */
  pages: (MapPage & { firstFileByColumn: (string | null)[] })[];
  /** For each file, the first run of the body that has a source in it. */
  firstBodyRuns: { file: string; run: Run }[];
  /** The first body run with a source, or else the first run. */
  firstRun: Run | null;
};
/** What a column holds of the body: where the file asked for begins, and the first other file. */
export type ColumnFirst = { page: number; column: number; start: Position | null; otherFile: string | null };

/** The SHA-256 of bytes, as lowercase hex. */
export const sha256Hex = async (bytes: ArrayBuffer | Uint8Array): Promise<string> => {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

/** The SHA-256 the table records for a manuscript (its project-relative path), or null when it has none. */
export const manuscriptSha256 = (map: LayoutIndex, file: string): string | null =>
  map.inputs.find((input) => input.name === "manuscript:" + file)?.sha256 ?? null;

/** A path under the project as the table names it: relative, with slashes; null outside the project. */
export const mapFileOf = (project: string, path: string): string | null => {
  const root = project.replace(/\/+$/, "") + "/";
  return path.startsWith(root) ? path.slice(root.length) : null;
};
