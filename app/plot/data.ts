// The plot's table data and the types sent across its timeline IPC boundary.
import { delimitedRequest, onDelimitedCodecReady } from "../csv.ts";

const LABEL = {
  scene: "シーン",
  file: "ファイル",
  subplots: "サブプロット",
  pov: "視点人物",
  characters: "登場人物",
  place: "場所",
  must: "書かなくてはいけないこと",
  flavor: "フレーバー",
  target: "予定字数",
  memo: "メモ",
  fragments: "本文の断片",
  start: "開始",
  end: "終了",
} as const;

export type PlotKey = keyof typeof LABEL;
export const PLOT_COLUMNS: [PlotKey, string][] = [];

onDelimitedCodecReady(() => {
  const keys = delimitedRequest<PlotKey[]>("plot_columns");
  PLOT_COLUMNS.splice(0, PLOT_COLUMNS.length, ...keys.map((k): [PlotKey, string] => [k, LABEL[k]]));
});

/** Each column's width in pixels: the memo and the fragments get room for longer text. */
const WIDTH: Record<PlotKey, number> = { scene: 130, file: 150, subplots: 130, pov: 90, characters: 130, place: 120, must: 240, flavor: 180, target: 80, memo: 360, fragments: 440, start: 100, end: 100 };

/** The widths of the fixed columns, then of the added ones. */
export const columnWidths = (extras: string[]): number[] => [...PLOT_COLUMNS.map(([k]) => WIDTH[k]), ...extras.map(() => 160)];

export type PlotRow = Record<PlotKey, string> & Record<string, string>;
export type Plot = { rows: PlotRow[]; extras: string[] };

/** Whether a name can be given to a new column: not a fixed column's key or label, nor an added one. */
export const freeColumnName = (name: string, extras: string[]) => !!name && !extras.includes(name) && !PLOT_COLUMNS.some(([k, l]) => k === name || l === name);

export const newRow = (extras: string[], init: Partial<PlotRow> = {}): PlotRow =>
  ({ ...Object.fromEntries([...PLOT_COLUMNS.map(([k]) => k), ...extras].map((k) => [k, ""])), ...init }) as PlotRow;

export const parsePlot = (csv: string): Plot => delimitedRequest("parse_plot", { text: csv });

export const writePlot = (rows: PlotRow[], extras: string[]): string => delimitedRequest("write_plot", { rows, extras });

/** subplots, pov, characters, place. */
export const namesCell = (s: string): string[] => delimitedRequest("split_plot_cell", { text: s, kind: "Names" });
/** Split multiple name cells in a single Wasm call for table rendering. */
export const namesCells = (cells: string[]): string[][] => delimitedRequest("split_plot_cells", { texts: cells, kind: "Names" });
/** must, flavor, fragments. */
export const linesCell = (s: string): string[] => delimitedRequest("split_plot_cell", { text: s, kind: "Lines" });

export type TimelineRow = { start: string; end: string; subplots: string[] };
export type PlotTimeline = {
  calendar: string[];
  hasBars: boolean;
  lanes: { name: string; height: number; bars: { index: number; start: number; end: number; row: number }[] }[];
};

/** Moves the item at `from` to before index `at` (indices of the array before the move). */
export const moveRow = <T>(xs: T[], from: number, at: number): T[] => {
  if (at === from || at === from + 1) return xs;
  const out = [...xs];
  const [x] = out.splice(from, 1);
  out.splice(at > from ? at - 1 : at, 0, x);
  return out;
};

export const insertRow = <T>(xs: T[], at: number, x: T): T[] => [...xs.slice(0, at), x, ...xs.slice(at)];

/** The rows of a sheet: those whose file is the sheet's path from the project's root. */
export const rowsFor = (rows: PlotRow[], project: string, path: string) => rows.filter((r) => r.file.trim() && `${project}/${r.file.trim()}` === path);

/** JSON cannot encode a non-finite number; Rust sends its spelling in those cases. */
export type PlotNumber = number | "Infinity";
export type TargetRow = { file: string; target: number | null };

/** Prepare the CSV's text cells for the Rust calculation. */
export const targetRow = (row: Pick<PlotRow, "file" | "target">): TargetRow => {
  const target = Number(row.target);
  return { file: row.file.trim(), target: Number.isFinite(target) ? target : null };
};
