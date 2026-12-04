import { showContextMenu } from "../../ui/context-menu.ts";
import { sortDiagnostics, type Diagnostic } from "../../diag/parse.ts";
import { popup } from "../../ed/panels.ts";
import { esc } from "../../esc.ts";

const slotOf = (target: EventTarget | null) => target instanceof Element
  ? target.closest<HTMLElement>(".dg-slot:has(.dg)") : null;
const lineOf = (slot: HTMLElement | null) => Number(slot?.closest<HTMLElement>(".canvas-gutter-row")?.dataset.line) || null;

export function attachDiagnosticHover(layer: HTMLElement, scroller: HTMLElement, atLine: (line: number) => readonly Diagnostic[]) {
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

  function show(slot: HTMLElement) {
    const line = lineOf(slot);
    if (!line || !slot.isConnected) return close();
    const messages = sortDiagnostics([...atLine(line)]);
    if (!messages.length) return close();
    close();
    activeLine = line;
    const bounds = slot.getBoundingClientRect();
    const anchor = layer.classList.contains("vertical") ? bounds : new DOMRect(bounds.right, bounds.top, 0, bounds.height);
    el = popup("ed-hover canvas-diagnostic-hover", anchor, false,
      messages.map(diagnostic => `<div class="hover-diag sev-${esc(diagnostic.severity)}">${esc(diagnostic.code)} ${esc(diagnostic.message)}</div>`).join(""));
    el.addEventListener("mouseleave", event => {
      if (lineOf(slotOf(event.relatedTarget)) !== activeLine) close();
    });
  }

  layer.addEventListener("mouseover", event => {
    const line = lineOf(slotOf(event.target));
    if (activeLine === line || event.buttons) return;
    close();
    if (!line) return;
    activeLine = line;
    delay = window.setTimeout(() => {
      const slot = layer.querySelector<HTMLElement>(`.canvas-gutter-row[data-line="${line}"] .dg-slot:has(.dg)`);
      if (slot) show(slot);
      else close();
    }, 350);
  }, { signal });
  layer.addEventListener("mouseout", event => {
    if (!activeLine || lineOf(slotOf(event.relatedTarget)) === activeLine
        || (event.relatedTarget instanceof Node && el?.contains(event.relatedTarget))) return;
    close();
  }, { signal });
  layer.addEventListener("contextmenu", event => {
    const slot = slotOf(event.target);
    if (slot) showContextMenu(event, slot, [{ label: "診断の詳細を表示", run: () => show(slot) }]);
  }, { signal });
  layer.addEventListener("mousedown", event => {
    const slot = slotOf(event.target);
    if (event.button !== 0 || !slot) return;
    event.preventDefault();
    event.stopPropagation();
    show(slot);
  }, { signal, capture: true });
  layer.addEventListener("click", event => {
    const slot = slotOf(event.target);
    if (event.button !== 0 || !slot) return;
    event.preventDefault();
    show(slot);
  }, { signal });
  document.addEventListener("keydown", event => {
    if (activeLine && event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
      close();
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, { signal, capture: true });
  document.addEventListener("mousedown", event => {
    if (!(event.target instanceof Node) || (!layer.contains(event.target) && !el?.contains(event.target))) close();
  }, { signal, capture: true });
  scroller.addEventListener("scroll", close, { signal });
  window.addEventListener("blur", close, { signal });
  return { close, destroy() { close(); lifecycle.abort(); } };
}
