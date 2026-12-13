type CoreExports = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  request_buffer(length: number): number;
  response_buffer(): number;
  dispatch(): number;
  hit_test(x: number, y: number, w: number): number;
};

export async function loadCore(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  const { instance } = await WebAssembly.instantiate(bytes);
  const core = instance.exports as CoreExports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function request<T>(op: string, fields: Record<string, unknown> = {}): T {
    const data = encoder.encode(JSON.stringify({ op, ...fields }));
    const address = core.request_buffer(data.byteLength);
    new Uint8Array(core.memory.buffer, address, data.byteLength).set(data);
    const size = core.dispatch();
    const response = decoder.decode(new Uint8Array(core.memory.buffer, core.response_buffer(), size));
    const value = JSON.parse(response);
    if (value?.error) throw new Error(value.error);
    return value as T;
  }
  return { request, hitTest: core.hit_test };
}
