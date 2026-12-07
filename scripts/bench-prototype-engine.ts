// The benchmark of the prototype engine of ADR 0194, run by Node on the CI
// runner: engine-prototype.wasm without a browser. For each language, size and
// writing direction it measures the time to open (the open request and its
// first frame), to type one character and get the frame back (median and 95th
// percentile), to page down once, and the size of the Wasm linear memory.
// Drawing on a canvas is not part of these times.
//
//   sh scripts/build-canvas-prototype.sh
//   node scripts/bench-prototype-engine.ts > result.json
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { instantiateEngine, type Language, type Metrics } from "../app/editor/prototype-engine/engine.ts";
import { SAMPLE_SIZES, sampleText } from "../app/editor/prototype-engine/samples.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const module = new WebAssembly.Module(readFileSync(join(root, "app/editor/prototype-engine/engine-prototype.wasm")));

const TYPED = 200;
const PAGES = 30;
const FONT = 18;
const PITCH = FONT * 1.8;
const VIEW = { width: 800, height: 600 };

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};

const round = (value: number) => Math.round(value * 1000) / 1000;

// Horizontal writing: ASCII is half the width of the other characters.
// Vertical writing: every character stands upright in a square.
const metrics = (vertical: boolean): Metrics => ({
  advances: vertical ? {} : Object.fromEntries([...Array(95)].map((_, i) => [String.fromCharCode(0x20 + i), FONT / 2])),
  default_advance: FONT,
  line_pitch: PITCH,
});

const results = [];
for (const language of ["markdown", "golem"] as Language[]) {
  for (const size of SAMPLE_SIZES) {
    const text = sampleText(language, size);
    for (const vertical of [false, true]) {
      // a new instance for each case, so the memory is that of one text
      const engine = await instantiateEngine(module);
      const viewport = vertical
        ? { block: VIEW.width, inline: VIEW.height - 72 }
        : { block: VIEW.height, inline: VIEW.width - 72 };
      let started = performance.now();
      const opened = engine.request({ op: "open", text, language, metrics: metrics(vertical), viewport });
      const open = performance.now() - started;
      if (opened.error) throw new Error(opened.error);
      // type in the middle of the visible range
      const at = engine.request({ op: "hit", block: viewport.block / 2, inline: viewport.inline / 2 }).offset ?? 0;
      engine.request({ op: "select", anchor: at, head: at });
      const typing: number[] = [];
      for (let i = 0; i < TYPED; i += 1) {
        started = performance.now();
        engine.request({ op: "insert", text: "字" });
        typing.push(performance.now() - started);
      }
      const paging: number[] = [];
      for (let i = 0; i < PAGES; i += 1) {
        started = performance.now();
        engine.request({ op: "page", forward: true });
        paging.push(performance.now() - started);
      }
      const memory = engine.request({ op: "memory" }).memory ?? 0;
      results.push({
        editor: "prototype",
        language,
        size: size.name,
        chars: [...text].length,
        bytes: Buffer.byteLength(text),
        writing: vertical ? "vertical" : "horizontal",
        openMs: round(open),
        typingMedianMs: round(percentile(typing, 50)),
        typingP95Ms: round(percentile(typing, 95)),
        pageDownMedianMs: round(percentile(paging, 50)),
        pageDownP95Ms: round(percentile(paging, 95)),
        wasmMemoryBytes: memory,
      });
    }
  }
}

console.log(JSON.stringify({ node: process.version, platform: `${process.platform}-${process.arch}`, typed: TYPED, pages: PAGES, results }, null, 2));
