// This fixture loads engine.wasm through the same adapter as the application.
import { api } from "../api.ts";
import { initializeDelimitedCodec } from "../csv.ts";
import { canvasEngineBytes } from "../editor/canvas-trial/engine-binary.ts";
import { createTableView } from "../editor/table-view.ts";
import { mountPlot } from "../plot/view.ts";

const host = document.querySelector<HTMLElement>("#host")!;
const result = document.querySelector("#result")!;
const webkit = (window as typeof window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } }).webkit;
const cases: string[] = [];
const check = (name: string, condition: boolean) => {
  if (!condition) throw new Error(name);
  cases.push(name);
};
const edit = (cell: HTMLElement, value: string, inputType = "insertText") => {
  cell.textContent = value;
  cell.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data: value }));
};
const tableCell = (r: number, c: number) => host.querySelector<HTMLElement>(`td[data-r="${r}"][data-c="${c}"]`)!;
const tableBytes: string[] = [];
let nativeCalls = 0;
const countNative = async (command: string) => {
  nativeCalls++;
  if (command === "plot_timeline") return { calendar: [], hasBars: false, lanes: [] };
};
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const measure = (rows: number, cells: number) => {
  let updated = 0;
  const text = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cells }, (_, c) => `値${r}-${c}`).join(",")).join("\n") + "\n";
  const table = createTableView(host, "csv", text, () => updated++);
  const td = tableCell(0, 0);
  const samples: number[] = [];
  let measuredStart = 0;
  for (let i = 0; i < 120; i++) {
    if (i === 20) measuredStart = performance.now();
    const start = performance.now();
    edit(td, `編集中 ${i},日本語`);
    const elapsed = performance.now() - start;
    if (i >= 20) samples.push(elapsed);
  }
  const meanMs = (performance.now() - measuredStart) / samples.length;
  check(`ADR 0264 I2: all ${rows}×${cells} edits notify synchronously`, updated === 120);
  table.destroy();
  samples.sort((a, b) => a - b);
  return { rows, cells, iterations: samples.length, meanMs, p50Ms: samples[49], p95Ms: samples[94], ipc: nativeCalls };
};

try {
  await initializeDelimitedCodec(canvasEngineBytes);
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    value: { metadata: { currentWindow: { label: "main" } }, invoke: countNative },
  });
  const csv = createTableView(host, "csv", 'a,"b\nc"\n霧笛,\n', text => tableBytes.push(text));
  check("ADR 0264 I1: CSV preserves a quoted line break and a trailing cell",
    tableCell(0, 1).textContent === "b\nc" && tableCell(1, 1).textContent === "");
  edit(tableCell(0, 0), "父");
  edit(tableCell(1, 1), '引用,"語"\n次の行', "insertFromPaste");
  check("ADR 0264 I2: CSV edit and paste notify immediately in order",
    tableBytes.join("|") === '父,"b\nc"\n霧笛,\n|父,"b\nc"\n霧笛,"引用,""語""\n次の行"\n');
  host.querySelector<HTMLButtonElement>("button.table-add")!.click();
  check("ADR 0264 I2: adding a row serializes both edits before notifying",
    tableBytes.at(-1) === '父,"b\nc"\n霧笛,"引用,""語""\n次の行"\n,\n' && csv.text() === tableBytes.at(-1));
  const csvBytes = csv.text();
  csv.destroy();
  const csvReload = createTableView(host, "csv", csvBytes, () => {});
  check("ADR 0264 A1: opening the saved CSV keeps pasted text and the inserted row",
    tableCell(1, 1).textContent === '引用,"語"\n次の行' && tableCell(2, 1).textContent === "");
  csvReload.destroy();

  const tsv = createTableView(host, "tsv", '霧笛\t\n"語"\t\n', text => tableBytes.push(text));
  edit(tableCell(0, 1), "甲\t乙\n丙", "insertFromPaste");
  edit(tableCell(1, 0), "日本語");
  check("ADR 0264 I1: TSV normalizes embedded separators and keeps the empty last cell",
    tsv.text() === "霧笛\t甲 乙 丙\n日本語\t\n");
  const tsvBytes = tsv.text();
  tsv.destroy();
  const tsvReload = createTableView(host, "tsv", tsvBytes, () => {});
  check("ADR 0264 A1: reopening the saved TSV keeps the normalized cell and trailing empty cell",
    tableCell(0, 1).textContent === "甲 乙 丙" && tableCell(1, 1).textContent === "");
  tsvReload.destroy();

  const timings = [measure(10, 6), measure(1200, 10)];
  check("ADR 0264 I2: CSV and TSV editing and writing make no native IPC calls", nativeCalls === 0);

  let stored = 'scene,file,memo\n霧笛,chapters/01.gm,"以前\nのノート"\n';
  api.readText = async path => path.endsWith("/plot.csv") ? stored : "";
  api.writeText = async (path, text) => { if (path.endsWith("/plot.csv")) stored = text; };
  const plot = mountPlot(host, "/work/book");
  await pause();
  const cell = (key: string) => host.querySelector<HTMLElement>(`[data-k="${key}"]`)!;
  check("ADR 0264 I1: plot opens the existing quoted multiline cell", cell("memo").textContent === "以前\nのノート");
  cell("scene").innerText = "小灯台";
  cell("scene").dispatchEvent(new InputEvent("input", { bubbles: true }));
  cell("memo").innerText = '貼り付け,"台詞"\n末尾';
  cell("memo").dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
  await plot.flush();
  check("ADR 0264 A1: the saved plot contains both edits in the CSV",
    stored.includes('小灯台,chapters/01.gm,,,,,,,,"貼り付け,""台詞""\n末尾",,,\n'));
  await plot.reload();
  check("ADR 0264 A1: reloading the plot restores the edited cells",
    cell("scene").textContent === "小灯台" && cell("memo").textContent === '貼り付け,"台詞"\n末尾');
  plot.destroy();

  result.textContent = JSON.stringify({ ok: true, cases, timings });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
webkit?.messageHandlers.report.postMessage(result.textContent ?? "");
