import type { MenuItem } from "../ui/dom.ts";
import { kindOf, TEXT_KINDS } from "../workspace.ts";
import { pathOfFileUri, validPosition, type TextDocumentEdit } from "./file-rename.ts";
import { offsetOf, type Position, type Range } from "./protocol.ts";

export type SymbolLocation = { path: string; position: Position };

const projectTextPath = (root: string, uri: string) => {
  const path = pathOfFileUri(uri);
  if (!path.startsWith(root + "/") || path.slice(root.length + 1).split("/").some(part => !part || part === "." || part === "..")
    || path.includes("\0") || !TEXT_KINDS.includes(kindOf(path))) throw new Error(`error[A03174]: プロジェクト外またはテキスト以外のファイル: ${path}`);
  return path;
};

const validPoint = (p: Position | undefined): p is Position =>
  !!p && Number.isInteger(p.line) && Number.isInteger(p.character) && p.line >= 0 && p.character >= 0;

/**
 * The places of a Location or LocationLink reply in the project's text files, once each, with the
 * range of the name (`targetSelectionRange`, or `range`); a range without a valid end ends at its start.
 */
export const lspTargets = (root: string, response: unknown): { path: string; range: Range }[] => {
  const found = new Map<string, { path: string; range: Range }>();
  for (const item of Array.isArray(response) ? response : [response]) {
    if (!item || typeof item !== "object") continue;
    const uri = item.targetUri ?? item.uri;
    const range = (item.targetSelectionRange ?? item.range) as Partial<Range> | undefined;
    const start = range?.start;
    if (typeof uri !== "string" || !validPoint(start)) continue;
    try {
      const path = projectTextPath(root, uri);
      const key = JSON.stringify([path, start.line, start.character]);
      if (!found.has(key)) found.set(key, { path, range: { start, end: validPoint(range?.end) ? range.end : start } });
    } catch { continue; }
  }
  return [...found.values()];
};

export const lspLocations = (root: string, response: unknown): SymbolLocation[] =>
  lspTargets(root, response).map(({ path, range }) => ({ path, position: range.start }));

export const preparedRenameName = (text: string, response: unknown): string | undefined => {
  if (!response || typeof response !== "object") return;
  const result = response as { range?: Range; placeholder?: unknown } & Partial<Range>;
  const range = result.range ?? result;
  if (!validPosition(text, range.start) || !validPosition(text, range.end)) return;
  const start = offsetOf(text, range.start);
  const end = offsetOf(text, range.end);
  if (start >= end) return;
  // Golem uses the placeholder form. A bare LSP Range names the text it covers.
  if (typeof result.placeholder === "string") return result.placeholder.trim() ? result.placeholder : undefined;
  return text.slice(start, end);
};

export const renameEdits = (root: string, response: unknown): TextDocumentEdit[] => {
  if (response == null) return [];
  if (typeof response !== "object") throw new Error("error[A03175]: Golem LSP からの改名応答を読み取れません");
  const { changes, documentChanges } = response as { changes?: Record<string, unknown>; documentChanges?: unknown };
  if (changes && documentChanges) throw new Error("error[A03176]: Golem LSP から二種類の編集が返りました");
  const edits = changes && typeof changes === "object" && !Array.isArray(changes)
    ? Object.entries(changes).map(([uri, edits]) => ({ textDocument: { uri, version: null }, edits }))
    : documentChanges;
  if (!Array.isArray(edits)) throw new Error("error[A03177]: Golem LSP からテキスト編集が返りませんでした");
  for (const item of edits) {
    const document = item?.textDocument;
    if (item?.kind !== undefined || typeof document?.uri !== "string" || !Array.isArray(item.edits)
      || !item.edits.every((edit: TextDocumentEdit["edits"][number]) => typeof edit?.newText === "string" && edit.range?.start && edit.range.end))
      throw new Error("error[A03178]: Golem LSP からのテキスト編集を読み取れません");
    projectTextPath(root, document.uri);
  }
  return edits;
};

export const symbolMenuItems = (targets: {
  rename: boolean;
  definitions: SymbolLocation[];
  typeDefinitions: SymbolLocation[];
  references: SymbolLocation[];
}, current: () => boolean, run: {
  definition: (locations: SymbolLocation[]) => void;
  typeDefinition: (locations: SymbolLocation[]) => void;
  references: (locations: SymbolLocation[]) => void;
  rename: () => void;
}): Exclude<MenuItem, "-">[] => {
  if (!current()) return [];
  const item = (id: string, label: string, action: () => void) => ({ id, label, run: () => { if (current()) action(); } });
  const items = [];
  if (targets.definitions.length) items.push(item("symbol:definition", "定義へ移動", () => run.definition(targets.definitions)));
  if (targets.typeDefinitions.length) items.push(item("symbol:type-definition", "型の定義へ移動", () => run.typeDefinition(targets.typeDefinitions)));
  if (targets.references.length) items.push(item("symbol:references", "参照を表示", () => run.references(targets.references)));
  if (targets.rename) items.push(item("symbol:rename", "名前の変更", run.rename));
  return items;
};
