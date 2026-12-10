// The completion of the Canvas editor (docs/adr/0236), as the regular editor's: a plugin's
// `complete` asked 120 ms after typing (at once with editor.complete), its answer dropped when the
// text or the selection changed meanwhile or an IME composes, the candidates filtered by what was
// typed since `from`, and a pick put in as one undoable replacement. Pure apart from the port, so
// that node --test checks it.
import { filterItems } from "../../ed/commands.ts";
import type { CompletionItem } from "../types.ts";

/** The delay before asking after a keystroke. */
export const COMPLETE_DELAY = 120;

type Answer = { from: number; items: CompletionItem[] } | null;

/** What the completion reads and does of the editor. */
export type CompletionPort = {
  text: () => string;
  selection: () => { anchor: number; head: number };
  revision: () => number;
  composing: () => boolean;
  /** The plugin's answer at a position; null when no plugin completes. */
  complete: ((pos: number, explicit: boolean) => Promise<Answer>) | null;
  /** Runs `run` after `ms`; returns what cancels it. */
  wait: (ms: number, run: () => void) => () => void;
  /** Shows the list at the caret; its key handler takes ↑ ↓ Enter Tab. */
  show: (at: number, items: CompletionItem[], pick: (item: CompletionItem) => void) => { key: (e: KeyboardEvent) => boolean; close: () => void };
  /** Replaces [from, to) as one undoable step and puts the caret after the insert. */
  replace: (from: number, to: number, insert: string) => void;
  /** After the list was shown or closed (the key context, docs/adr/0073). */
  visibilityChanged: () => void;
};

/** How the text changed: typed, deleted, or anything else (undo, paste, apply). */
export type EditKind = "type" | "delete" | "other";

export const createCompletion = (port: CompletionPort) => {
  let list: { from: number; key: (e: KeyboardEvent) => boolean; close: () => void } | null = null;
  let cancel: (() => void) | null = null;
  let seq = 0;
  // the selection's moves, so that a move and back also drops an answer asked before it
  let moves = 0;

  const close = () => {
    cancel?.();
    cancel = null;
    seq++;
    if (!list) return;
    list.close();
    list = null;
    port.visibilityChanged();
  };

  const request = (explicit: boolean) => {
    const complete = port.complete;
    if (!complete) return;
    cancel?.();
    const mine = ++seq;
    cancel = port.wait(explicit ? 0 : COMPLETE_DELAY, () => {
      cancel = null;
      const asked = { revision: port.revision(), selection: port.selection(), moves };
      const pos = asked.selection.head;
      void complete(pos, explicit).catch(() => null).then((answer) => {
        const now = port.selection();
        // a later call, a changed text or selection, or a composition: this answer is dropped (I6)
        if (mine !== seq || port.composing() || port.revision() !== asked.revision || moves !== asked.moves
          || now.anchor !== asked.selection.anchor || now.head !== asked.selection.head) return;
        const wasShown = !!list;
        list?.close();
        list = null;
        const items = answer && pos >= answer.from ? filterItems(answer.items, port.text().slice(answer.from, pos)) : [];
        if (!answer || !items.length) {
          if (wasShown) port.visibilityChanged();
          return;
        }
        const from = answer.from;
        const shown = port.show(pos, items, (item) => {
          const to = port.selection().head;
          close();
          port.replace(from, to, item.apply);
        });
        list = { from, ...shown };
        port.visibilityChanged();
      });
    });
  };

  return {
    request,
    close,
    visible: () => list !== null,
    /** The list's keys first, except while composing; true when it took the key. */
    key: (e: KeyboardEvent) => !!list && !port.composing() && list.key(e),
    /** After the text changed: typing asks again, deleting asks again while the list is shown, the rest closes it. */
    afterEdit: (kind: EditKind) => {
      if (kind === "type" || (kind === "delete" && list)) request(false);
      else close();
    },
    /** After the selection moved: a caret before `from` or a range closes the list. */
    afterSelection: () => {
      moves++;
      if (!list) return;
      const { anchor, head } = port.selection();
      if (anchor !== head || head < list.from) close();
    },
  };
};

/** The completion's commands, which the Canvas editor runs itself; null for another command (docs/adr/0073, docs/adr/0236). */
export const completionCommand = (id: string, completion: Pick<ReturnType<typeof createCompletion>, "request" | "close" | "visible">, composing: boolean): boolean | null => {
  if (id === "editor.complete") return !composing && (completion.request(true), true);
  if (id === "editor.dismissCompletion") return completion.visible() && !composing && (completion.close(), true);
  return null;
};
