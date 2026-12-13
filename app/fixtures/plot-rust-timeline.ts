// sh scripts/check-diff-hover-webkit.sh app/fixtures/plot-rust-timeline.html
// Load engine.wasm before mounting a fixture plot.
import { api } from "../api.ts";
import { initializeDelimitedCodec } from "../csv.ts";
import { canvasEngineBytes } from "../editor/canvas-trial/engine-binary.ts";
import type { PlotTimeline, TimelineRow } from "../plot/data.ts";
import { mountPlot } from "../plot/view.ts";

const host = document.querySelector<HTMLElement>("#host")!;
const result = document.querySelector("#result")!;
const bridge = (window as typeof window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } }).webkit;
const cases: string[] = [];
const check = (name: string, condition: boolean) => {
  if (!condition) throw new Error(name);
  cases.push(name);
};
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const flush = async () => { await frame(); await frame(); };
const marker = () => host.querySelector(".gantt-svg .bar title")?.textContent;
const requests: { rows: TimelineRow[]; calendar: readonly string[]; visible: number[]; subplots: string[]; finish: (result: PlotTimeline) => void }[] = [];
const layout = (start = "初雪"): PlotTimeline => ({
  calendar: [start, "冬至"],
  hasBars: true,
  lanes: [{ name: "本筋", height: 1, bars: [{ index: 0, start: 0, end: 2, row: 0 }] }],
});

try {
  await initializeDelimitedCodec(canvasEngineBytes);
  let label = "main";
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    value: { metadata: { currentWindow: { get label() { return label; } } }, invoke: async () => {} },
  });
  api.readText = async path => path.endsWith("calendar.txt") ? "初雪\n冬至\n" :
    "scene,file,subplots,target,start,end\n霧笛,chapters/01.gm,本筋,10,初雪,冬至\n";
  api.writeText = async () => {};
  api.plotTimeline = (rows, calendar, visible, subplots) =>
    new Promise(finish => requests.push({ rows, calendar, visible, subplots, finish }));
  const svgs: string[] = [];
  const payloads: string[] = [];
  for (const name of ["main", "plot-1", "tab-plot-1"]) {
    label = name;
    const plot = mountPlot(host, "/w/book", { standalone: label !== "main" });
    await flush();
    const request = requests.at(-1)!;
    check(`ADR 0266 A1: ${label} requests the timeline`,
      requests.length === svgs.length + 1 && request.visible.join(",") === "0" && request.subplots.join(",") === "本筋");
    const { rows, calendar, visible, subplots } = request;
    payloads.push(JSON.stringify({ rows, calendar, visible, subplots }));
    request.finish(layout());
    await flush();
    const svg = host.querySelector(".gantt-svg")!;
    check(`ADR 0266 A1: ${label} renders the returned range and lane`,
      marker() === "霧笛（初雪〜冬至）" && svg.querySelector(".lane")?.textContent === "本筋");
    svgs.push(svg.outerHTML);
    plot.destroy();
  }
  check("ADR 0266 A1: all three mounts use the same request and draw the same SVG",
    new Set(svgs).size === 1 && new Set(payloads).size === 1);

  const plot = mountPlot(host, "/w/book");
  await flush();
  requests.at(-1)!.finish(layout());
  await flush();
  const start = host.querySelector<HTMLElement>('[data-k="start"]')!;
  start.innerText = "朝";
  start.dispatchEvent(new InputEvent("input", { bubbles: true }));
  check("ADR 0266 I2: input continues without a timeline request", requests.length === 4);
  start.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  const previous = requests.at(-1)!;
  const currentStart = host.querySelector<HTMLElement>('[data-k="start"]')!;
  currentStart.innerText = "夜";
  currentStart.dispatchEvent(new InputEvent("input", { bubbles: true }));
  currentStart.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  const current = requests.at(-1)!;
  check("ADR 0266 I2: committed edits send distinct snapshots",
    requests.length === 6 && previous.rows[0].start === "朝" && current.rows[0].start === "夜");
  current.finish(layout("夜"));
  await flush();
  previous.finish(layout("朝"));
  await flush();
  check("ADR 0266 I2: a previous reply cannot replace the current chart",
    marker() === "霧笛（夜〜冬至）" && host.querySelector(".gantt-svg .tl title")?.textContent === "夜");
  plot.destroy();
  result.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
bridge?.messageHandlers.report.postMessage(result.textContent ?? "");
