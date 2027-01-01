// Plugin items in Aleph's own screens, checked before Aleph shows them (docs/adr/0119).
import { basename } from "../path.ts";

/** The permission IDs of docs/adr/0118; Rust's list is the source, a test keeps this and the specification equal. */
export const PERMISSION_IDS = [
  "sheet.read", "sheet.write", "document.process", "lsp.use", "preview.render",
  "git.read", "plot.read", "plot.write", "clipboard.write-text", "file.open-external",
] as const;

export const PLACES = ["tree", "editor", "tabs"] as const;
export type Place = (typeof PLACES)[number];

type Common = { id: string; label: string; permissions: string[] };
export type Contribution =
  | Common & { kind: "status"; text: string; button: boolean }
  | Common & { kind: "context-menu"; places: Place[]; extensions: string[] }
  | Common & { kind: "file-tree"; extensions: string[] }
  | Common & { kind: "panel" };

const EXTENSION = /^\.[A-Za-z0-9_-]+$/;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");

const extensions = (value: unknown): string[] | string =>
  strings(value) && value.length > 0 && value.every((e) => EXTENSION.test(e))
    ? [...new Set(value.map((e) => e.toLowerCase()))]
    : "error[A08031]: 拡張子は「.」と英数字、ハイフン、アンダースコアで一つ以上書いてください";

/** A registration as Aleph keeps it, or why it is refused. Text stays text; extensions are lowercased. */
export const parseContribution = (value: unknown): { item: Contribution } | { error: string } => {
  if (!value || typeof value !== "object") return { error: "error[A08032]: 項目の登録が不正です" };
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string" || !v.id) return { error: "error[A08033]: 項目 ID が空です" };
  if (typeof v.label !== "string" || !v.label) return { error: "error[A08034]: 見出しが空です" };
  if (!strings(v.permissions)) return { error: "error[A08035]: 権限 ID の配列がありません" };
  const unknown = v.permissions.find((p) => !(PERMISSION_IDS as readonly string[]).includes(p));
  if (unknown !== undefined) return { error: `error[A08036]: 知らない権限 ID です：「${unknown}」` };
  const common: Common = { id: v.id, label: v.label, permissions: [...new Set(v.permissions)] };
  if (v.kind === "status") {
    if (typeof v.text !== "string") return { error: "error[A08037]: ステータスの文字がありません" };
    if (v.button !== undefined && typeof v.button !== "boolean") return { error: "error[A08038]: button は真偽値で書いてください" };
    return { item: { kind: "status", ...common, text: v.text, button: v.button === true } };
  }
  if (v.kind === "context-menu") {
    const places = v.places;
    if (!strings(places) || !places.length || !places.every((p) => (PLACES as readonly string[]).includes(p))) {
      return { error: "error[A08039]: 出す場所は tree、editor、tabs から一つ以上選んでください" };
    }
    const exts = extensions(v.extensions);
    if (typeof exts === "string") return { error: exts };
    return { item: { kind: "context-menu", ...common, places: [...new Set(places)] as Place[], extensions: exts } };
  }
  if (v.kind === "file-tree") {
    const exts = extensions(v.extensions);
    if (typeof exts === "string") return { error: exts };
    return { item: { kind: "file-tree", ...common, extensions: exts } };
  }
  // the bottom panel: the plugin draws its own frame there, so nothing more is passed
  if (v.kind === "panel") return { item: { kind: "panel", ...common } };
  return { error: "error[A08040]: 拡張点の種類が不正です" };
};

/** Whether a path ends in one of the extensions, without regard to case (docs/adr/0119 I5). */
export const matchesExtension = (path: string, exts: readonly string[]) => {
  const name = basename(path).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot > 0 && exts.some((e) => e.toLowerCase() === name.slice(dot));
};
