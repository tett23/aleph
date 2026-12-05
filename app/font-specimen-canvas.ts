// Aleph ADR 0159 prototype. Each rendered line arrives as a binary PGM.
import { invoke } from "@tauri-apps/api/core";

type SpecimenLine = { width: number; height: number; gray: Uint8Array };
export type SpecimenFrame =
  | { kind: "busy" | "empty" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; lines: (SpecimenLine | null)[] };

const whitespace = (c: string) => c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\v" || c === "\f";

export function decodeSpecimenLine(encoded: string): SpecimenLine {
  const binary = atob(encoded);
  let offset = 0;
  function headerField() {
    while (offset < binary.length) {
      if (whitespace(binary[offset])) offset++;
      else if (binary[offset] === "#") {
        while (offset < binary.length && binary[offset] !== "\n" && binary[offset] !== "\r") offset++;
      } else break;
    }
    const start = offset;
    while (offset < binary.length && !whitespace(binary[offset]) && binary[offset] !== "#") offset++;
    return binary.slice(start, offset);
  }
  const magic = headerField();
  const width = Number(headerField());
  const height = Number(headerField());
  const max = headerField();
  const size = width * height;
  if (magic !== "P5" || max !== "255" || !Number.isSafeInteger(width) || width < 1 ||
      !Number.isSafeInteger(height) || height < 1 || !Number.isSafeInteger(size) || !whitespace(binary[offset])) {
    throw new Error("P5 のヘッダーが正しくありません。");
  }
  // Consume only the header separator. The first pixel may itself be whitespace or #.
  offset += binary[offset] === "\r" && binary[offset + 1] === "\n" && binary.length - offset === size + 2 ? 2 : 1;
  if (binary.length - offset !== size) throw new Error("P5 の画素数が合いません。");
  const gray = new Uint8Array(size);
  for (let i = 0; i < size; i++) gray[i] = binary.charCodeAt(offset + i);
  return { width, height, gray };
}

// A font sample can start one CLI process per line. Limit concurrent requests
// across open tabs and the two library views in this window.
const waitingRenders: (() => void)[] = [];
let runningRenders = 0;
const enqueueRender = (render: () => Promise<void>) => new Promise<void>((resolve, reject) => {
  const start = () => {
    runningRenders++;
    void render().then(resolve, reject).finally(() => {
      runningRenders--;
      waitingRenders.shift()?.();
    });
  };
  if (runningRenders < 2) start();
  else waitingRenders.push(start);
});

export function createSpecimenRenderer(
  request: (text: string) => Promise<(string | null)[]>,
  present: (frame: SpecimenFrame) => void,
  delayMs = 120,
) {
  let generation = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    draw(text: string) {
      if (stopped) return;
      const frame = ++generation;
      clearTimeout(timer);
      if (!text) {
        present({ kind: "empty" });
        return;
      }
      present({ kind: "busy" });
      const render = async () => {
        if (generation !== frame) return;
        try {
          const result = await request(text);
          if (generation !== frame) return;
          const lines = result.map(row => row === null ? null : decodeSpecimenLine(row));
          present({ kind: "ready", lines });
        } catch (error) {
          if (generation === frame) present({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
        }
      };
      if (delayMs === 0) return enqueueRender(render);
      timer = setTimeout(() => void enqueueRender(render), delayMs);
    },
    destroy() {
      stopped = true;
      generation++;
      clearTimeout(timer);
    },
  };
}

export function mountSofelSpecimen(root: HTMLElement, status: HTMLElement, path: string, size: number, face?: number) {
  const doc = root.ownerDocument;
  const ppem = Math.min(128, Math.max(1, Math.round(size * (doc.defaultView?.devicePixelRatio || 1))));
  const ratio = ppem / size;
  root.classList.add("sofel-specimen");
  root.setAttribute("role", "img");
  const renderer = createSpecimenRenderer(
    text => invoke<(string | null)[]>("render_font_specimen", face === undefined ? { path, text, ppem } : { path, text, ppem, face }),
    frame => {
      root.replaceChildren();
      status.hidden = frame.kind !== "busy" && frame.kind !== "failed";
      if (frame.kind === "busy") status.textContent = "フォント見本を描画しています…";
      if (frame.kind === "failed") status.textContent = "フォント見本を描画できませんでした。 " + frame.message;
      if (frame.kind !== "ready") return;
      const rows = doc.createDocumentFragment();
      for (const line of frame.lines) {
        const row = doc.createElement("div");
        row.className = "sofel-specimen-row";
        row.style.minHeight = `${size * 1.45}px`;
        rows.append(row);
        if (!line) continue;
        const canvas = doc.createElement("canvas");
        canvas.width = line.width;
        canvas.height = line.height;
        canvas.style.width = `${line.width / ratio}px`;
        canvas.style.height = `${line.height / ratio}px`;
        canvas.setAttribute("aria-hidden", "true");
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas を利用できません。");
        const pixels = ctx.createImageData(line.width, line.height);
        for (let i = 0; i < line.gray.length; i++) pixels.data[i * 4 + 3] = 255 - line.gray[i];
        ctx.putImageData(pixels, 0, 0);
        row.append(canvas);
      }
      root.append(rows);
    },
  );
  return {
    draw(text: string, language: string) {
      root.lang = language;
      root.setAttribute("aria-label", text);
      void renderer.draw(text);
    },
    destroy: renderer.destroy,
  };
}
