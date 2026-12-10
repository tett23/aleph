import { showContextMenu } from "../../ui/context-menu.ts";
import { diagnosticRow, type LineDiagnostic } from "./check-diagnostics.ts";
import { placePopup, popup } from "../../ed/panels.ts";
import { withDeps } from "../../panini-deps.ts";
import { HOVER_LABEL, labelHover } from "../../ed/hover-focus.ts";

// The diagnostic marks of the Canvas gutter (docs/adr/0054, docs/adr/0195).
// `atLine` gives a line's diagnostics in the order shown (docs/adr/0227).
// The gutter tells which mark the pointer entered, left or pressed; `locate`
// gives the drawn mark of a 1-based line in screen coordinates and `lineAt`
// the line of the diagnostic mark under a point, or null.
export function attachDiagnosticHover(
  scroller: HTMLElement,
  atLine: (line: number) => readonly LineDiagnostic[],
  locate: (line: number) => DOMRect | null,
  lineAt: (x: number, y: number) => number | null,
  vertical: () => boolean,
  /** Fills the 係り受け sections of the open hover; `place` puts it again (docs/adr/0235). */
  fill?: (el: HTMLElement, list: readonly LineDiagnostic[], place: () => void) => void,
) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let el: HTMLElement | undefined;
  let activeLine: number | null = null;
  let delay = 0;

  function close() {
    window.clearTimeout(delay);
    el?.remove();
    el = undefined;
    activeLine = null;
  }

  function show(line: number) {
    const bounds = locate(line);
    if (!bounds) return close();
    const messages = atLine(line);
    if (!messages.length) return close();
    close();
    activeLine = line;
    const anchor = vertical() ? bounds : new DOMRect(bounds.right, bounds.top, 0, bounds.height);
    const shown = popup("ed-hover canvas-diagnostic-hover", anchor, false, withDeps(messages, diagnosticRow));
    el = shown;
    // a dialog for the screen reader; opened by the pointer, it leaves the focus where it is (docs/adr/0197 I13)
    labelHover(shown, HOVER_LABEL.problem);
    fill?.(shown, messages, () => placePopup(shown, anchor, false));
    shown.addEventListener("mouseleave", event => {
      if (lineAt(event.clientX, event.clientY) !== activeLine) close();
    });
  }

  function enter(line: number, buttons: number) {
    if (activeLine === line || buttons) return;
    close();
    activeLine = line;
    delay = window.setTimeout(() => show(line), 350);
  }

  function leave(line: number, event: MouseEvent) {
    if (activeLine !== line) return;
    const under = document.elementFromPoint(event.clientX, event.clientY);
    if (under && el?.contains(under)) return;
    close();
  }

  function menu(event: MouseEvent, anchor: HTMLElement, line: number) {
    showContextMenu(event, anchor, [{ label: "診断の詳細を表示", run: () => show(line) }]);
  }

  document.addEventListener("keydown", event => {
    if (activeLine && event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
      close();
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, { signal, capture: true });
  document.addEventListener("mousedown", event => {
    if (!(event.target instanceof Node) || !el?.contains(event.target)) close();
  }, { signal, capture: true });
  scroller.addEventListener("scroll", close, { signal });
  window.addEventListener("blur", close, { signal });
  return { enter, leave, press: show, menu, close, destroy() { close(); lifecycle.abort(); } };
}
