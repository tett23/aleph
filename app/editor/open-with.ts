// What a sheet window opens a sheet in (docs/adr/0236 9): the same for a sheet alone and for
// the chapters of a tab, as in the main window.
import { IMAGE_KINDS } from "../workspace.ts";

export type OpenWith = "image" | "pdf" | "table" | "canvas";

export const sheetOpenWith = (kind: string): OpenWith =>
  IMAGE_KINDS.includes(kind) ? "image" : kind === "pdf" ? "pdf" : kind === "csv" || kind === "tsv" ? "table" : "canvas";
