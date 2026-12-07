// The demo page of the prototype engine (ADR 0194): opens a sample in a
// browser, horizontally or vertically. It shows the ports with fixed data in
// place of an LSP: a diagnostic, a semantic token, completions on Ctrl+Space
// and a gutter mark.
import { createPrototypeEditor, type PrototypeEditor } from "./editor.ts";
import { instantiateEngine, type Language } from "./engine.ts";
import { SAMPLE_SIZES, sampleText } from "./samples.ts";

const THEME: Record<string, string> = {
  background: "#fffef8",
  text: "#222",
  gutter: "#f3f1ea",
  lineNumber: "#999",
  "markup.heading": "#a0522d",
  "markup.strong": "#000",
  "markup.italic": "#555",
  "markup.raw": "#2e7d32",
  "markup.raw.block": "#2e7d32",
  "markup.list": "#1565c0",
  "markup.link.label": "#1565c0",
  "markup.link.url": "#6a1b9a",
  "punctuation.special": "#a0522d",
  "punctuation.delimiter": "#888",
  label: "#6a1b9a",
  keyword: "#a0522d",
  module: "#a0522d",
  attribute: "#6a1b9a",
  function: "#1565c0",
  "variable.parameter": "#00838f",
  string: "#2e7d32",
  "string.escape": "#ef6c00",
  comment: "#999",
  number: "#ef6c00",
  operator: "#888",
  type: "#6a1b9a",
};

const select = (id: string) => document.getElementById(id) as HTMLSelectElement;
const parent = document.getElementById("editor")!;
const status = document.getElementById("status")!;
const engine = await instantiateEngine(await (await fetch(new URL("./engine-prototype.wasm", import.meta.url))).arrayBuffer());
let editor: PrototypeEditor | undefined;

const open = () => {
  editor?.destroy();
  const language = select("language").value as Language;
  const size = SAMPLE_SIZES.find((s) => s.name === select("size").value)!;
  const text = sampleText(language, size);
  const started = performance.now();
  editor = createPrototypeEditor({
    parent,
    engine,
    text,
    language,
    vertical: select("writing").value === "vertical",
    font: { family: '"Hiragino Mincho ProN", "Noto Serif JP", serif', size: 18, lineHeight: 1.8 },
    theme: THEME,
    onCompletionRequest: () => editor?.showCompletions([{ label: "ruby", detail: "inline command" }, { label: "label", detail: "block command" }]),
    onEdit: (edit) => (status.textContent = `edited ${edit.from}..${edit.to}`),
  });
  status.textContent = `${[...text].length} characters, opened in ${(performance.now() - started).toFixed(0)} ms`;
  editor.setDiagnostics([{ from: 3, to: 8, severity: "warning", message: "A sample diagnostic" }]);
  editor.setSemanticTokens([{ from: 10, to: 14, class: "function" }]);
  editor.setGutterMarks([{ line: 1, column: "before", shape: "bar", color: "#4caf50", key: "added" }]);
  editor.focus();
};

for (const id of ["language", "writing", "size"]) select(id).addEventListener("change", open);
open();
