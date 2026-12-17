import { performance } from "node:perf_hooks";
import { loadTestDelimitedCodec } from "../../app/test-delimited-codec.ts";
import { PLOT_COLUMNS, columnWidths, namesCells, parsePlot, writePlot, type PlotRow } from "../../app/plot/data.ts";

const makeCsv = (count: number): string => {
  const header = [...PLOT_COLUMNS.map(([k]) => k), "天気"].join(",");
  const lines = [header];
  for (let i = 0; i < count; i++) {
    lines.push(
      `シーン${i},chapters/${String((i % 20) + 1).padStart(2, "0")}.gm,"本筋、サブ${i % 5}",私,"私、人物${i % 7}",場所${i % 4},"書くこと${i};補足",フレーバー,${(i % 10 + 1) * 100},メモ${i},断片${i},第${i}幕,第${i + 1}幕,晴`,
    );
  }
  return lines.join("\n") + "\n";
};

const median = (xs: number[]): number => {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
};

const measure = (runs: number, fn: () => void): number => {
  for (let i = 0; i < 3; i++) fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return Number(median(times).toFixed(3));
};

const simulateRedraw = (rows: PlotRow[], extras: string[]): number => {
  const splitSubplots = namesCells(rows.map((r) => r.subplots));
  const subs = [...new Set(splitSubplots.flat())];
  const visible = rows.map((_, i) => i);
  const widths = columnWidths(extras);
  let htmlLen = widths.length;
  for (const i of visible) {
    const r = rows[i];
    for (const [k] of PLOT_COLUMNS) {
      if (k === "subplots") htmlLen += splitSubplots[i].join(",").length;
      else htmlLen += (r[k] ?? "").length;
    }
    for (const x of extras) htmlLen += (r[x] ?? "").length;
  }
  return subs.length + htmlLen;
};

const benchSize = (rowCount: number, runs: number) => {
  const csv = makeCsv(rowCount);
  let parsed = parsePlot(csv);
  const parseMsMedian = measure(runs, () => {
    parsed = parsePlot(csv);
  });
  const writeMsMedian = measure(runs, () => {
    writePlot(parsed.rows, parsed.extras);
  });
  const redrawMsMedian = measure(runs, () => {
    parsed.rows[0].subplots = parsed.rows[0].subplots === "本筋、サブ0" ? "本筋、サブ1" : "本筋、サブ0";
    simulateRedraw(parsed.rows, parsed.extras);
  });
  return {
    rows: rowCount,
    redrawMsMedian,
    parseMsMedian,
    writeMsMedian,
    ipcCalls: 0,
  };
};

await loadTestDelimitedCodec();

const args = process.argv.slice(2);
const metricIdx = args.indexOf("--metric");
const metric = metricIdx >= 0 ? args[metricIdx + 1] : undefined;

const small = benchSize(10, 21);
const large = benchSize(1000, 21);

if (metric) {
  const map: Record<string, number> = {
    "redraw-ms-median": large.redrawMsMedian,
    "parse-ms-median": large.parseMsMedian,
    "write-ms-median": large.writeMsMedian,
    "ipc-calls": large.ipcCalls,
  };
  if (!(metric in map)) {
    console.error(`Unknown metric: ${metric}`);
    process.exit(1);
  }
  console.log(map[metric]);
} else {
  console.log(JSON.stringify({ small, large }, null, 2));
}
