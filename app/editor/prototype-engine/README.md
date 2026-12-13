# Prototype editor engine

This directory holds the wrapper of the prototype editor engine of
[ADR 0194](../../../docs/adr/0194-evaluate-a-rust-wasm-editor-engine.md).
The engine is written in Rust (`canvas-engine/src/prototype/`, cargo feature
`prototype`) and runs as `engine-prototype.wasm`. The wrapper draws its frames
on a canvas with the standard browser APIs only. Neither reads any other module
of Aleph, so both can move to a repository of their own later.

## Files

- `engine.ts`: the client of `engine-prototype.wasm` (JSON requests and responses). It runs in browsers and in Node.
- `editor.ts`: the editor: drawing, input, and the ports for an LSP client and gutter marks.
- `samples.ts`: the sample manuscripts of the demo page and the benchmark.
- `demo.html`, `demo.ts`: the demo page.
- `boundary.test.ts`: the check that the wrapper and the engine read nothing of Aleph ([ADR 0194](../../../docs/adr/0194-evaluate-a-rust-wasm-editor-engine.md) I5).

## Opening the demo page

```sh
sh scripts/build-canvas-prototype.sh   # builds app/editor/prototype-engine/engine-prototype.wasm
npx vite --port 5194
```

Then open `http://localhost:5194/app/editor/prototype-engine/demo.html` in a
browser. The header switches the language (Markdown, Golem), the writing
direction (horizontal, vertical) and the size of the sample (up to
1,000,000 characters). Ctrl+Space shows sample completions.

## Names of the parts

| Name | Japanese | What it is |
| --- | --- | --- |
| text area | 本文の領域 | The canvas (`.pe-text-area`) where the rows of the text are drawn, over a scroller (`.pe-scroller`) whose size is the total size of the text. |
| line-number gutter | 行番号のガーター | The strip at the start of the rows (left in horizontal writing, top in vertical writing) with the line numbers and the gutter marks. |
| gutter mark | ガーターの印 | A mark in the gutter, before or after the line number: a bar, a triangle or a circle, in the shape of [ADR 0195](../../../docs/adr/0195-draw-the-canvas-gutter-in-the-canvas.md). |
| caret | カーソル | The bar at the insertion point. |
| selection | 選択 | The highlighted range between the anchor and the head. |
| composition field | 変換中の入力欄 | The textarea (`.pe-composition-field`) at the caret that receives the keyboard and shows the text being composed by an IME. |
| completion list | 補完の一覧 | The list (`.pe-completion-list`) of completions next to the caret. |
| diagnostic mark | 診断の印 | The line under the range of a diagnostic, and the circle after the line number. |
| hover window | ホバーのウィンドウ | The window (`.pe-hover-window`) with the message of a diagnostic or other hover text. |

## Ports

What belongs to the host application comes in through the options and the
returned object of `createPrototypeEditor`:

- `setDiagnostics`, `setSemanticTokens` and `showCompletions` take the diagnostics, the semantic tokens and the completions of an LSP client, by character offsets.
- `onEdit` reports every edit, for the LSP client to send.
- `onCompletionRequest` asks for completions (Ctrl+Space).
- `setGutterMarks` and `onGutterEvent` take gutter marks and report the pointer on them.

## Not yet

- Undo and redo, kinsoku (line-breaking rules) and rotated characters in vertical writing.
- Passing a font file instead of a table of advances.
- Loading the engine in the development build of Aleph, and connecting the LSP client of `app/lsp/` to the ports.
