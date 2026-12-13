const [engineUrl] = Object.values(import.meta.glob<string>("./engine.wasm", { eager: true, query: "?url", import: "default" }));

export const canvasEngineAvailable = Boolean(engineUrl);
let bytes: Promise<ArrayBuffer> | undefined;

export const canvasEngineBytes = (): Promise<ArrayBuffer> => {
  if (!engineUrl) return Promise.reject(new Error("Run sh scripts/build-canvas.sh to build the Wasm engine"));
  return bytes ??= fetch(engineUrl).then(response => {
    if (!response.ok) throw new Error("Wasm HTTP " + response.status);
    return response.arrayBuffer();
  });
};
