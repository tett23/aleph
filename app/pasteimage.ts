// Pasting an image from the clipboard (docs/adr/0031): what a paste is, the
// file's name, where it goes, and the reference put after the caret's line.
// Pure, so that node --test can run it.
import { figureInsert } from "./library.ts";
import { projectOf } from "./workspace.ts";

/** Text wins over images (a web page copied with its pictures pastes as text). */
export const pasteKind = (text: string, types: string[]): "text" | "image" | "none" =>
  text ? "text" : types.some((t) => t.startsWith("image/")) ? "image" : "none";

/** Whether an image is drawn into a PNG before writing (@figure takes PNG, JPEG, SVG and PDF). */
export const toPng = (mime: string) => mime !== "image/png" && mime !== "image/jpeg";

const pad = (n: number) => String(n).padStart(2, "0");

/** pasted-YYYYMMDD-HHMMSS.png (.jpg for JPEG), in local time. */
export const pastedName = (d: Date, mime: string) =>
  `pasted-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${mime === "image/jpeg" ? "jpg" : "png"}`;

/** The folder the images are written to, and the reference's folder from the sheet (or the project); null where none. */
export const pastePlace = (path: string, kind: string, projects: string[]): { dir: string; ref: string } | null => {
  if (kind === "gm") {
    const p = projectOf(path, projects);
    return p ? { dir: `${p}/images`, ref: "images" } : null;
  }
  if (kind === "md") return { dir: `${path.slice(0, path.lastIndexOf("/"))}/images`, ref: "images" };
  return null;
};

/** Where and what to insert after 1-based `line`: an image line per image, blank lines around. */
export const mdImageInsert = (text: string, line: number, refs: string[]): { at: number; insert: string } => {
  let start = 0;
  for (let l = 1; l < line; l++) {
    const nl = text.indexOf("\n", start);
    if (nl < 0) break;
    start = nl + 1;
  }
  const nl = text.indexOf("\n", start);
  const at = nl < 0 ? text.length : nl + 1;
  const content = text.slice(start, nl < 0 ? text.length : nl);
  const pre = (nl < 0 ? "\n" : "") + (content.trim() ? "\n" : "");
  const body = refs.map((r) => `![${r.slice(r.lastIndexOf("/") + 1)}](${r})`).join("\n\n") + "\n";
  const nextEnd = text.indexOf("\n", at);
  const next = text.slice(at, nextEnd < 0 ? text.length : nextEnd);
  const post = at < text.length && next.trim() !== "" ? "\n" : "";
  return { at, insert: pre + body + post };
};

export type PasteDecision = { action: "default" } | { action: "toast"; message: string } | { action: "paste"; place: { dir: string; ref: string } };

/**
 * What a paste into an editor does (docs/adr/0232 I1): an image without text stops the default paste on any kind
 * of sheet, and is pasted where it can go or told about where it cannot; the rest is the default paste.
 */
export const pasteDecision = (text: string, types: string[], path: string, kind: string, projects: string[]): PasteDecision => {
  if (pasteKind(text, types) !== "image") return { action: "default" };
  const place = pastePlace(path, kind, projects);
  if (place) return { action: "paste", place };
  return { action: "toast", message: kind === "gm" ? "Golem のプロジェクトの章に貼り付けられます" : "画像を貼り付けられるのは .gm と .md のシートです" };
};

/** Where and what to insert in `text` after 1-based `line`: @figure for .gm, image lines for .md. */
export type Placed = (text: string) => { at: number; insert: string };

/**
 * The part of a paste that does not depend on the editor (docs/adr/0232): writes the images, then has the editor
 * insert their references after the line remembered when the paste began, placed in the text at that time.
 * Resolves to the references written and whether the editor inserted them (docs/adr/0233).
 */
export const pasteAtLine = async (kind: string, line: number, write: () => Promise<string[]>,
  insert: (placed: Placed) => boolean | Promise<boolean>): Promise<{ refs: string[]; inserted: boolean }> => {
  const refs = await write();
  const inserted = await insert((text) => (kind === "gm" ? figureInsert(text, line, refs) : mdImageInsert(text, line, refs)));
  return { refs, inserted };
};

/** How a paste is told: a toast, and a notification. */
export type PasteTell = {
  toast: (message: string) => void;
  notify: (o: { message: string; level: "error"; sticky: boolean }) => void;
};

/**
 * Pastes at the line and tells how it went (docs/adr/0233 I1, I2): the toast when the references were inserted,
 * otherwise one sticky error naming the references to write by hand. A failure to write the images is thrown.
 */
export const pasteAndTell = async (tell: PasteTell, kind: string, line: number, write: () => Promise<string[]>,
  insert: (placed: Placed) => boolean | Promise<boolean>): Promise<void> => {
  const { refs, inserted } = await pasteAtLine(kind, line, write, insert);
  if (inserted) return tell.toast(kind === "gm" ? "images/ に保存し、@figure を差し込みました" : "画像を差し込みました");
  tell.notify({ message: `error[A01069]: 貼り付けた画像を保存しましたが、シートに参照を差し込めませんでした。シートを開き、次の画像への参照を書いてください：${refs.join("、")}`, level: "error", sticky: true });
};
