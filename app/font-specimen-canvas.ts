// ADR 0159 prototype. Each rendered line arrives as a binary PGM.
import { invoke } from "@tauri-apps/api/core";
import { internalError, withCause } from "./messages.ts";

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
    throw new Error(internalError("error[A12064]: 確かめ済みの見本の P5 のヘッダーを読めませんでした"));
  }
  // Consume only the header separator. The first pixel may itself be whitespace or #.
  offset += binary[offset] === "\r" && binary[offset + 1] === "\n" && binary.length - offset === size + 2 ? 2 : 1;
  if (binary.length - offset !== size) throw new Error(internalError("error[A12065]: 確かめ済みの見本の P5 の画素数が合いませんでした"));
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
    // `immediate` skips the wait, for the first specimen of a font (ADR 0166 I4).
    draw(text: string, immediate = false) {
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
      if (delayMs === 0 || immediate) return enqueueRender(render);
      timer = setTimeout(() => void enqueueRender(render), delayMs);
    },
    // Drop the waiting request and any result still in flight, keeping what is shown.
    cancel() {
      generation++;
      clearTimeout(timer);
    },
    destroy() {
      stopped = true;
      generation++;
      clearTimeout(timer);
    },
  };
}

// One Sofel line as a Canvas whose ink is the inverse of the P5 gray, sized by the device ratio.
export function lineCanvas(doc: Document, line: SpecimenLine, ratio: number) {
  const canvas = doc.createElement("canvas");
  canvas.width = line.width;
  canvas.height = line.height;
  canvas.style.width = `${line.width / ratio}px`;
  canvas.style.height = `${line.height / ratio}px`;
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("error[A12066]: 見本を描く Canvas を使えませんでした。ウィンドウを開きなおしてください");
  const pixels = ctx.createImageData(line.width, line.height);
  for (let i = 0; i < line.gray.length; i++) pixels.data[i * 4 + 3] = 255 - line.gray[i];
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

export type SpecimenOptions = {
  delayMs?: number;
  // Keep the last drawing of this font on screen while waiting and drawing (ADR 0166).
  keepPrevious?: boolean;
  // The OpenType features and axis coordinates at the time of each request (ADR 0198).
  request?: () => {features?: string; variations?: string};
};

export function mountSofelSpecimen(root: HTMLElement, status: HTMLElement, path: string, size: number, face?: number,
  options: SpecimenOptions = {}) {
  const doc = root.ownerDocument;
  const ppem = Math.min(128, Math.max(1, Math.round(size * (doc.defaultView?.devicePixelRatio || 1))));
  const ratio = ppem / size;
  root.classList.add("sofel-specimen");
  root.setAttribute("role", "img");
  let drawn = false;
  const renderer = createSpecimenRenderer(
    text => invoke<(string | null)[]>("render_font_specimen",
      { path, text, ppem, ...face === undefined ? {} : { face }, ...options.request ? { shaping: options.request() } : {} }),
    frame => {
      if (frame.kind === "busy" && options.keepPrevious && drawn) return;
      drawn = frame.kind === "ready";
      root.replaceChildren();
      status.hidden = frame.kind !== "busy" && frame.kind !== "failed";
      if (frame.kind === "busy") status.textContent = "フォント見本を描画しています…";
      if (frame.kind === "failed") status.textContent = withCause("error[A12067]: フォント見本を描けませんでした。括弧の中の理由を確かめて、その文の次の一手に従ってください", frame.message);
      if (frame.kind !== "ready") return;
      const rows = doc.createDocumentFragment();
      for (const line of frame.lines) {
        const row = doc.createElement("div");
        row.className = "sofel-specimen-row";
        row.style.minHeight = `${size * 1.45}px`;
        rows.append(row);
        if (line) row.append(lineCanvas(doc, line, ratio));
      }
      root.append(rows);
    },
    options.delayMs,
  );
  return {
    draw(text: string, language: string, immediate = false) {
      root.lang = language;
      root.setAttribute("aria-label", text);
      void renderer.draw(text, immediate);
    },
    cancel: renderer.cancel,
    destroy: renderer.destroy,
  };
}
