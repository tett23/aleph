// An Editor for views that are not text (PDF, images, the plot): only destroy does anything,
// and the members that change the text do nothing (docs/adr/0236).
import type { Editor } from "./types.ts";

export const stubEditor = (destroy: () => void, text: () => string = () => "", reload?: () => void): Editor => ({
  reload,
  commands: { hasCommand: () => false, command: () => false },
  text,
  setText: () => {},
  range: () => ({ from: 0, to: 0 }),
  apply: () => {},
  composing: () => false,
  completionVisible: () => false,
  contains: () => false,
  setLayer: () => {},
  setDiagnostics: () => {},
  at: () => null,
  lineEndBar: () => null,
  revision: () => 0,
  goto: () => {},
  focus: () => {},
  setWidth: () => {},
  setInvisibles: () => {},
  refreshMarks: () => {},
  setVertical: () => {},
  destroy,
});
