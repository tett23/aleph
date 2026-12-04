import { textOf } from "../ed/text.ts";
import type { LspDiagnostic } from "./client.ts";
import { dirname } from "../path.ts";
import { planFileRename, type TextDocumentEdit } from "./file-rename.ts";
import { type Change, type TextEdit, offsetOf, uriOf } from "./protocol.ts";

export const contextActionParams = (path: string, text: string, from: number, to: number, diagnostics: LspDiagnostic[]) => {
  const doc = textOf(text);
  const position = (offset: number) => {
    const line = doc.lineAt(offset);
    return { line: line.number - 1, character: offset - line.from };
  };
  return {
    textDocument: { uri: uriOf(path) },
    range: { start: position(from), end: position(to) },
    context: {
      triggerKind: 1,
      diagnostics: diagnostics.filter(d => offsetOf(text, d.range.start) <= to && offsetOf(text, d.range.end) >= from),
    },
  };
};

type Action = {
  title?: unknown;
  disabled?: unknown;
  command?: unknown;
  edit?: { changes?: Record<string, TextEdit[]>; documentChanges?: TextDocumentEdit[] };
};
export type ContextEdit = { label: string; changes: Change[] };

export const contextEdits = (response: unknown, path: string, text: string, version: number): ContextEdit[] => {
  if (!Array.isArray(response)) return [];
  const uri = uriOf(path);
  return (response as (Action | null)[]).flatMap(action => {
    if (typeof action?.title !== "string" || !action.title.trim() || action.disabled || action.command || !action.edit) return [];
    try {
      const { changes, documentChanges } = action.edit;
      if (changes && (documentChanges || Object.keys(changes).length !== 1 || !Array.isArray(changes[uri]))) return [];
      const edits = changes ? [{ textDocument: { uri, version }, edits: changes[uri] }] : documentChanges;
      if (!Array.isArray(edits) || edits.length !== 1) return [];
      const entry = edits[0];
      if (entry.textDocument?.uri !== uri || !Array.isArray(entry.edits)) return [];
      if (entry.textDocument.version != null && entry.textDocument.version !== version) return [];
      if (!entry.edits.every(edit => typeof edit.newText === "string" && edit.range?.start && edit.range?.end)) return [];
      const [plan] = planFileRename(dirname(path), {
        documentChanges: [{ ...entry, textDocument: { uri, version } }],
      }, new Map([[path, { text, version }]]));
      return plan?.changes.length ? [{ label: action.title, changes: plan.changes }] : [];
    } catch {
      return [];
    }
  });
};
