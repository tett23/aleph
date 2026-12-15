import type { At } from "../ctx.ts";
import { textOf } from "../ed/text.ts";
import type { Editor } from "./types.ts";

/** Golem's JSON uses Unicode scalar columns. Canvas and panini's editor bridge use UTF-16. */
export function gotoLocation(editor: Pick<Editor, "text" | "goto" | "select"> | undefined, at: At) {
  if (!editor) return;
  // a range to select, such as the first unplaced character of an overflowing frame (docs/adr/0239)
  if (at.select && editor.select && at.select.from <= at.select.to && at.select.to <= editor.text().length) {
    editor.goto(at.line, at.col);
    return editor.select(at.select.from, at.select.to);
  }
  if (at.columnUnits !== "codePoint" || !at.col) return editor.goto(at.line, at.col);
  const row = textOf(editor.text()).line(at.line);
  let column = 0;
  let remaining = Math.max(0, at.col);
  for (const char of row.text) {
    if (remaining === 0) break;
    column += char.length;
    remaining--;
  }
  editor.goto(at.line, column);
}
