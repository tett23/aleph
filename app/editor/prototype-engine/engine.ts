// The client of engine-prototype.wasm (docs/adr/0194-evaluate-a-rust-wasm-editor-engine.md).
// It uses the standard WebAssembly and text-encoding APIs only, so it runs in
// a browser and in Node alike. It reads no module of Aleph (ADR 0194 I5).

export type Language = "markdown" | "golem";

export type Row = { start: number; end: number };

export type Span = { start: number; end: number; class: string };

export type FrameLine = {
  index: number;
  offset: number;
  start: number;
  size: number;
  text: string;
  rows: Row[];
  spans: Span[];
};

export type Frame = {
  total: number;
  scroll: number;
  first: number;
  last: number;
  lines: FrameLine[];
};

export type Caret = { line: number; row: number; block: number; inline: number };

export type EngineState = {
  frame?: Frame;
  caret?: Caret;
  selection?: [number, number];
  offset?: number;
  text?: string;
  memory?: number;
  error?: string;
};

export type Metrics = {
  advances: Record<string, number>;
  default_advance: number;
  line_pitch: number;
};

export type Viewport = { block: number; inline: number };

export type Direction = "backward" | "forward" | "previous" | "next";

export type EngineRequest =
  | { op: "open"; text: string; language: Language; metrics: Metrics; viewport: Viewport }
  | { op: "viewport"; viewport: Viewport }
  | { op: "scroll"; to: number }
  | { op: "frame" }
  | { op: "select"; anchor: number; head: number }
  | { op: "insert"; text: string }
  | { op: "replace"; from: number; to: number; text: string }
  | { op: "delete"; forward: boolean }
  | { op: "move"; direction: Direction; extend: boolean }
  | { op: "page"; forward: boolean }
  | { op: "hit"; block: number; inline: number }
  | { op: "text" }
  | { op: "memory" };

export type EngineClient = { request(request: EngineRequest): EngineState };

type Exports = {
  memory: WebAssembly.Memory;
  prototype_request_buffer(size: number): number;
  prototype_response_buffer(): number;
  prototype_dispatch(): number;
};

export const instantiateEngine = async (source: BufferSource | WebAssembly.Module): Promise<EngineClient> => {
  const module = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
  const instance = await WebAssembly.instantiate(module, {});
  const exports = instance.exports as unknown as Exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return {
    request(request) {
      const body = encoder.encode(JSON.stringify(request));
      const at = exports.prototype_request_buffer(body.length);
      new Uint8Array(exports.memory.buffer, at, body.length).set(body);
      const length = exports.prototype_dispatch();
      const response = exports.prototype_response_buffer();
      return JSON.parse(decoder.decode(new Uint8Array(exports.memory.buffer, response, length))) as EngineState;
    },
  };
};
