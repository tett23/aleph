import { readFile } from "node:fs/promises";
import { initializeDelimitedCodec } from "./csv.ts";

export const loadTestDelimitedCodec = () => initializeDelimitedCodec(async () =>
  new Uint8Array(await readFile(new URL("./editor/canvas-trial/engine.wasm", import.meta.url))).buffer);
