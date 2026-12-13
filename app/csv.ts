// Shared synchronous adapter for the Rust CSV and TSV codec (docs/adr/0264).
import { loadCore } from "./editor/canvas-trial/core.ts";

type Separator = "," | "\t";
type Core = Awaited<ReturnType<typeof loadCore>>;
let codec: Core | undefined;
let initializing: Promise<void> | undefined;

export const DELIMITED_UNAVAILABLE = "CSV・TSV の変換を読み込めませんでした";

/** Start an independent codec instance before opening a table in this window. */
export const initializeDelimitedCodec = (bytes: () => Promise<ArrayBuffer>): Promise<void> =>
  initializing ??= bytes().then(loadCore).then(core => { codec = core; });

export const delimitedCodecReady = (): boolean => codec !== undefined;

const currentCodec = (): Core => {
  if (!codec) throw new Error(DELIMITED_UNAVAILABLE);
  return codec;
};

export const parseDelimited = (text: string, separator: Separator): string[][] =>
  currentCodec().request("parse_delimited", { text, separator });

export const writeDelimited = (rows: string[][], separator: Separator): string =>
  currentCodec().request("write_delimited", { rows, separator });
