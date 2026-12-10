// The macOS editing keys of the Canvas editor (docs/adr/0182): which commands
// it takes, what each one does, and the ⇧ that extends a move. Pure, so that it
// is tested with node --test; the view runs the actions on the engine.
import type { Modify } from "../../ed/vmove.ts";
import { bindingContext, readBinding, type Binding, type Stroke } from "../../keymap.ts";

/** The command ids the Canvas editor runs itself. */
export const CANVAS_COMMANDS = [
  "editor.selectAll", "editor.find",
  "editor.moveToLineStart", "editor.moveToLineEnd",
  "editor.moveForward", "editor.moveBackward", "editor.moveDown", "editor.moveUp",
  "editor.deleteForward", "editor.deleteBackward", "editor.deleteToLineEnd",
  "editor.deleteWordBackward", "editor.deleteToDisplayLineStart",
  "editor.undo", "editor.redo", "editor.indent", "editor.outdent",
] as const;

/** The moves that ⇧ turns into extending the selection. */
export const CANVAS_MOTIONS: readonly string[] = [
  "editor.moveToLineStart", "editor.moveToLineEnd",
  "editor.moveForward", "editor.moveBackward", "editor.moveDown", "editor.moveUp",
];

export type EditingAction =
  | { kind: "find" }
  /** An operation of the engine (canvas-engine's Request). */
  | { kind: "engine"; op: string; fields?: Record<string, unknown> }
  /** A move as the arrow keys make it, in the order of the text. */
  | { kind: "move"; move: Modify }
  /** Deleting back to a place the view finds: the word's start, or the display line's start. */
  | { kind: "deleteBackTo"; to: "word" | "displayLineStart" }
  /** Indenting (1) or unindenting (-1) the lines the selection touches (docs/adr/0236). */
  | { kind: "indent"; dir: 1 | -1 };

/** What a command does, or null when it is not the Canvas editor's or the text is being composed. */
export function editingAction(id: string, { extend, composing }: { extend: boolean; composing: boolean }): EditingAction | null {
  if (composing) return null;
  const alter = extend ? "extend" : "move";
  const move = (direction: "forward" | "backward", granularity: string): EditingAction =>
    ({ kind: "move", move: { alter, direction, granularity } });
  switch (id) {
    case "editor.selectAll": return { kind: "engine", op: "select_all" };
    case "editor.find": return { kind: "find" };
    case "editor.moveToLineStart": return { kind: "engine", op: "line_boundary", fields: { forward: false, extend } };
    case "editor.moveToLineEnd": return { kind: "engine", op: "line_boundary", fields: { forward: true, extend } };
    case "editor.moveForward": return move("forward", "character");
    case "editor.moveBackward": return move("backward", "character");
    case "editor.moveDown": return move("forward", "line");
    case "editor.moveUp": return move("backward", "line");
    case "editor.deleteForward": return { kind: "engine", op: "delete_forward" };
    case "editor.deleteBackward": return { kind: "engine", op: "backspace" };
    case "editor.deleteToLineEnd": return { kind: "engine", op: "delete_to_line_end" };
    case "editor.deleteWordBackward": return { kind: "deleteBackTo", to: "word" };
    case "editor.deleteToDisplayLineStart": return { kind: "deleteBackTo", to: "displayLineStart" };
    // ⌘Z and ⇧⌘Z reach the engine through these, as the palette and the notices do (docs/adr/0236)
    case "editor.undo": return { kind: "engine", op: "undo" };
    case "editor.redo": return { kind: "engine", op: "redo" };
    case "editor.indent": return { kind: "indent", dir: 1 };
    case "editor.outdent": return { kind: "indent", dir: -1 };
    default: return null;
  }
}

/**
 * The move a stroke with ⇧ extends: the command whose one-stroke binding is
 * the stroke without ⇧ ("Ctrl-Shift-a" extends what "Ctrl-a" moves).
 */
export function extendingMotion(stroke: Stroke | null, bindingsOf: (id: string) => Binding[], leader: Stroke): string | null {
  if (!stroke) return null;
  const parts = stroke.split("-");
  if (!parts.slice(0, -1).includes("Shift")) return null;
  const plain = parts.filter((part, i) => part !== "Shift" || i === parts.length - 1).join("-");
  return CANVAS_MOTIONS.find((id) => bindingsOf(id).some((binding) => {
    const context = bindingContext(binding);
    if (context === "completionVisible" || context === "tree") return false;
    const strokes = readBinding(binding, leader);
    return strokes?.length === 1 && strokes[0] === plain;
  })) ?? null;
}

/** ⌘C and ⌘X: the whole selection of the Canvas editor, not the one line the textarea holds. */
export function selectedText(text: string, selection: { anchor: number; head: number }): string {
  return text.slice(Math.min(selection.anchor, selection.head), Math.max(selection.anchor, selection.head));
}

type ClipboardEventLike = { clipboardData: { setData(type: string, data: string): void } | null; preventDefault(): void };

/** Writes the selection into a copy or cut event; true when there was one to write. */
export function writeSelection(event: ClipboardEventLike, text: string, selection: { anchor: number; head: number }): boolean {
  event.preventDefault();
  const selected = selectedText(text, selection);
  if (!selected || !event.clipboardData) return false;
  event.clipboardData.setData("text/plain", selected);
  return true;
}
