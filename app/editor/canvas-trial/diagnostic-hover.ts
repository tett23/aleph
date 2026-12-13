import { showContextMenu, showDrillContextMenu } from "../../ui/context-menu.ts";
import { drillGroup, type DrillItem } from "../../ui/drill-menu-model.ts";
import type { DrillMenuOptions } from "../../ui/drill-menu.ts";
import { diagnosticRow, type LineDiagnostic } from "./check-diagnostics.ts";
import { withDeps } from "../../panini-deps.ts";
import { HOVER_LABEL } from "../../ed/hover-focus.ts";
import type { EditorHover } from "./hover.ts";

// The Canvas gutter tells which diagnostic mark the pointer entered, left or pressed (docs/adr/0195).
export function attachDiagnosticHover(
  hover: EditorHover,
  atLine: (line: number) => readonly LineDiagnostic[],
  locate: (line: number) => DOMRect | null,
  vertical: () => boolean,
  fill?: (el: HTMLElement, list: readonly LineDiagnostic[], place: () => void) => void,
  fixes?: (line: number) => Omit<DrillMenuOptions, "name"> & { items: () => Promise<DrillItem[]> },
) {
  const owner = Symbol();
  let delay = 0;
  const leave = () => clearTimeout(delay);

  function show(line: number, explicit: boolean) {
    leave();
    const messages = atLine(line);
    if (!messages.length) return;
    const shown = hover.open({
      owner, label: HOVER_LABEL.problem, explicit,
      className: "canvas-diagnostic-hover",
      anchor: () => locate(line),
      alignRight: !vertical(),
      content: withDeps(messages, diagnosticRow),
    });
    if (shown) fill?.(shown.el, messages, shown.place);
  }

  function enter(line: number, buttons: number) {
    leave();
    if (buttons || hover.pinned()) return;
    const generation = hover.generation();
    delay = window.setTimeout(() => { if (generation === hover.generation()) show(line, false); }, 350);
  }

  function menu(event: MouseEvent, anchor: HTMLElement, line: number) {
    const detail = { id: "diagnostic:detail", label: "診断の詳細を表示", run: () => show(line, true) };
    if (!fixes) { showContextMenu(event, anchor, [detail]); return; }
    const { items, ...options } = fixes(line);
    const group = drillGroup("diagnostic:fixes", "修正候補", []);
    const session = showDrillContextMenu(event, anchor, [detail, group], { ...options, name: "診断の印のメニュー" });
    void items().then(children => session.update(group, children));
  }

  return { enter, leave, press: (line: number) => show(line, true), menu };
}
