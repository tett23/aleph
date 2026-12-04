import { verticalMove, type ArrowKey, type DocMove, type Modify } from "../../ed/vmove.ts";

export function arrowMove(event: ArrowKey, vertical: boolean): Modify | DocMove | null {
  if (vertical) return verticalMove(event);
  if (event.ctrlKey || (event.metaKey && event.altKey)) return null;
  const alter = event.shiftKey ? "extend" : "move";
  switch (event.key) {
    case "ArrowLeft":
    case "ArrowRight":
      return {
        alter, direction: event.key === "ArrowRight" ? "forward" : "backward",
        granularity: event.metaKey ? "lineboundary" : event.altKey ? "word" : "character",
      };
    case "ArrowUp":
    case "ArrowDown": {
      const forward = event.key === "ArrowDown";
      return event.metaKey
        ? { doc: forward ? "end" : "start", extend: event.shiftKey }
        : { alter, direction: forward ? "forward" : "backward", granularity: event.altKey ? "paragraphboundary" : "line" };
    }
    default: return null;
  }
}

export function wordMove(text: string, offset: number, forward: boolean, words: Intl.Segmenter) {
  const end = text.indexOf("\n", offset);
  const begin = offset ? text.lastIndexOf("\n", offset - 1) + 1 : 0;
  const edge = end < 0 ? text.length : end;
  if (forward && offset === edge) return Math.min(text.length, edge + 1);
  if (!forward && offset === begin) return Math.max(0, begin - 1);
  let previous = begin;
  for (const word of words.segment(text.slice(begin, edge))) {
    if (!word.isWordLike) continue;
    const at = begin + word.index;
    if (forward && at + word.segment.length > offset) return at + word.segment.length;
    if (!forward && at < offset) previous = at;
  }
  return forward ? edge : previous;
}
