import { textOf } from "../../ed/text.ts";
import type { Ctx } from "../../ctx.ts";
import { setCanvasBenchmarkEditor } from "../host.ts";

type Mode = "legacy" | "canvas";
type Orientation = "horizontal" | "vertical";
type BenchOptions = { path: string; repetitions: number; orientations: Orientation[] };

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const report = (value: unknown) => fetch("/__canvas_trial_perf_result", {
  method: "POST", body: JSON.stringify(value), headers: { "Content-Type": "application/json" },
});
const visibleTab = (pane: number) =>
  document.querySelector<HTMLElement>(`.pane[data-pane="${pane}"] .tabview:not([hidden])`);

function browserInput(editor: HTMLElement, value: string) {
  const event = new InputEvent("beforeinput", { inputType: "insertText", data: value, bubbles: true, cancelable: true });
  if (!editor.dispatchEvent(event)) return;
  if (editor instanceof HTMLTextAreaElement) {
    editor.value = value;
    editor.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: value, bubbles: true }));
  }
}

async function sample(ctx: Ctx, path: string, mode: Mode, orientation: Orientation, n: number) {
  setCanvasBenchmarkEditor(path, mode);
  const started = performance.now();
  await ctx.open([path], undefined, { newTab: true });
  const ed = ctx.editors.get(path);
  if (!ed) throw new Error("試験ファイルを開けませんでした");
  const before = ed.text();
  const paneIndex = ctx.store.get().pane;
  const tabIndex = ctx.store.get().panes[paneIndex].active;
  const tab = visibleTab(paneIndex);
  try {
    if (!tab) throw new Error("試験タブを取得できませんでした");
    const target = mode === "canvas" ? ".canvas-trial[data-canvas-ready] textarea" : ".ed-content";
    let input: HTMLElement | null = null;
    for (let i = 0; i < 180; i++) {
      input = tab.querySelector<HTMLElement>(target);
      if (input && input.isConnected) break;
      await frame();
    }
    if (!input) throw new Error(`編集欄の準備ができませんでした (${mode}, ${orientation}, Canvas=${!!tab.querySelector(".canvas-trial")})`);
    ed.focus();
    await frame();
    const ready = performance.now();
    const trial = tab.querySelector<HTMLElement>(".canvas-trial");
    const scroller = tab.querySelector<HTMLElement>(mode === "canvas" ? ".canvas-trial .scroller" : ".ed-scroll");
    if (!scroller) throw new Error("スクロール領域を取得できませんでした");
    const extent = orientation === "vertical" ? scroller.scrollWidth : scroller.scrollHeight;
    const viewport = orientation === "vertical" ? scroller.clientWidth : scroller.clientHeight;
    const first = orientation === "vertical" ? scroller.scrollLeft : scroller.scrollTop;
    const initialSegments = trial?.dataset.measuredSegments ? Number(trial.dataset.measuredSegments) : null;
    const initialVisible = trial ? Number(trial.dataset.visibleRows) : tab.querySelectorAll(".ed-line").length;
    const marker = "◇";
    browserInput(input, marker);
    if (ed.text().length !== before.length + marker.length) throw new Error("最初の入力が反映されませんでした");
    const edited = performance.now();
    if (ed.edit) ed.edit.core.undo();
    else input.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true }));
    if (ed.text() !== before) throw new Error("試験入力を取り消せませんでした");
    if (orientation === "vertical") scroller.scrollLeft = (extent - viewport) * (mode === "legacy" ? -0.5 : 0.5);
    else scroller.scrollTop = (extent - viewport) / 2;
    await frame();
    await frame();
    const middle = orientation === "vertical" ? scroller.scrollLeft : scroller.scrollTop;
    const bounds = scroller.getBoundingClientRect();
    const firstVisible = [...tab.querySelectorAll<HTMLElement>(".ed-line[data-line]")].find(line => {
      const rect = line.getBoundingClientRect();
      return rect.left < bounds.right && rect.right > bounds.left && rect.top < bounds.bottom && rect.bottom > bounds.top;
    });
    const middleLine = trial
      ? textOf(before).lineAt(Number(trial.dataset.firstOffset)).number : Number(firstVisible?.dataset.line);
    if (!Number.isFinite(middleLine) || middleLine < 10000) throw new Error("表示範囲が中央に移動しませんでした");
    const measuredAfterJump = trial ? Number(trial.dataset.measuredSegments) : null;
    await report({
      mode, orientation, n, utf16: before.length, logicalLines: before.split("\n").length,
      readyMs: ready - started, editMs: edited - ready, totalMs: edited - started,
      viewport, extent, first, middle, middleLine, initialVisible, initialSegments, measuredAfterJump,
    });
  } finally {
    if (ed.text() !== before) ed.setText(before);
    ctx.store.dispatch({ type: "closeTab", pane: paneIndex, index: tabIndex });
    await frame();
  }
}

export async function maybeBenchmark(ctx: Ctx) {
  const options = await fetch("/__canvas_trial_perf").then(response => response.json()).catch(() => null) as BenchOptions | null;
  if (!options) return;
  const opened = ctx.store.get().panes.flatMap((pane, p) => pane.tabs.flatMap((tab, index) =>
    tab.open.some(sheet => sheet.path === options.path) ? [{ pane: p, index, sheets: tab.open }] : [],
  ));
  for (const tab of opened.reverse()) {
    if (tab.sheets.length !== 1 || tab.sheets.some(sheet => sheet.saved !== sheet.text)) {
      await report({ error: "試験ファイルのタブに未保存の変更があります" });
      return;
    }
    ctx.store.dispatch({ type: "closeTab", pane: tab.pane, index: tab.index });
  }
  const prior = ctx.store.get().vertical;
  try {
    for (const orientation of options.orientations) {
      if (ctx.store.get().vertical !== (orientation === "vertical")) ctx.store.dispatch({ type: "vertical", on: orientation === "vertical" });
      for (let n = 0; n < options.repetitions; n++) {
        const modes: Mode[] = n % 2 ? ["canvas", "legacy"] : ["legacy", "canvas"];
        for (const mode of modes) await sample(ctx, options.path, mode, orientation, n);
      }
    }
    await report({ done: true });
  } catch (error) {
    await report({ error: String(error) });
  } finally {
    setCanvasBenchmarkEditor(undefined);
    if (ctx.store.get().vertical !== prior) ctx.store.dispatch({ type: "vertical", on: prior });
  }
}
