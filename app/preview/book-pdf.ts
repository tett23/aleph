/// <reference lib="dom" />
// Open a trim-box PDF handle via shem.wasm for the 3D book preview (shem ADR 0111, Aleph ADR 0285).
import type { BookPageGeometry } from "./book-layout.ts";
import type { PaperStock } from "./paper.ts";
import type { BookPdfExports } from "./proof/wasm.ts";

export type BookPaperProof = (
  canvas: HTMLCanvasElement,
  doc: number,
  page: number,
  stock?: PaperStock,
) => { close(): void };

export type PreviewPage = Readonly<{
  geometry: BookPageGeometry;
  image(stock?: PaperStock): CanvasImageSource | Promise<CanvasImageSource>;
}>;

export type BookPreviewDocument = Readonly<{
  pages: readonly PreviewPage[];
  close(): void;
}>;

function decoded(wasm: BookPdfExports, ptr: number, len: number): string {
  return new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, ptr, len));
}

function failure(wasm: BookPdfExports): Error {
  return new Error(
    decoded(wasm, wasm.shem_error_ptr(), wasm.shem_error_len()) ||
      "error[A03053]: 製本 3D の PDF を読めませんでした。PDF を作りなおしてから、もう一度「製本 3D」を押してください",
  );
}

/** Open a separate trim-box handle for the preview. Page indices here are zero-based. */
export function openBookPreviewPdf(
  wasm: BookPdfExports,
  pdf: Uint8Array,
  dpi: number,
  proof?: BookPaperProof,
): BookPreviewDocument {
  if (!Number.isSafeInteger(dpi) || dpi < 1 || dpi > 1200) {
    throw new RangeError("DPI must be an integer from 1 to 1200.");
  }
  const ptr = wasm.shem_alloc(pdf.length);
  if (!ptr) throw failure(wasm);
  let doc: number;
  try {
    new Uint8Array(wasm.memory.buffer, ptr, pdf.length).set(pdf);
    doc = wasm.shem_open_book(ptr, pdf.length, dpi);
  } finally {
    wasm.shem_free(ptr);
  }
  if (!doc) throw failure(wasm);
  let closed = false;

  function image(page: number, stock?: PaperStock): HTMLCanvasElement {
    if (closed) throw new Error("error[A03046]: 製本 3D の PDF をすでに閉じたため、ページを描けません。もう一度「製本 3D」を押してください");
    if (proof) {
      const proofCanvas = document.createElement("canvas");
      const proofGl = proofCanvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        preserveDrawingBuffer: true,
      });
      if (proofGl) {
        let view: { close(): void } | undefined;
        try {
          view = proof(proofCanvas, doc, page, stock);
          const copy = document.createElement("canvas");
          copy.width = proofCanvas.width;
          copy.height = proofCanvas.height;
          const context = copy.getContext("2d");
          if (!context) throw new Error("Canvas is unavailable.");
          context.drawImage(proofCanvas, 0, 0);
          return copy;
        } catch {
          // Fallback to ordinary trim-box rendering when separation/proof is unavailable.
        } finally {
          try {
            view?.close();
          } finally {
            proofGl.getExtension("WEBGL_lose_context")?.loseContext();
          }
        }
      }
    }
    if (!wasm.shem_render(doc, page)) throw failure(wasm);
    const width = wasm.shem_image_width(doc);
    const height = wasm.shem_image_height(doc);
    const rgba = new Uint8ClampedArray(
      wasm.memory.buffer,
      wasm.shem_image_ptr(doc),
      width * height * 4,
    ).slice();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable.");
    context.putImageData(new ImageData(rgba, width, height), 0, 0);
    return canvas;
  }

  function close() {
    if (closed) return;
    closed = true;
    wasm.shem_close(doc);
  }

  try {
    const pages = Array.from({ length: wasm.shem_page_count(doc) }, (_, page) => {
      if (!wasm.shem_book_page_geometry(doc, page)) throw failure(wasm);
      const geometry = JSON.parse(
        decoded(wasm, wasm.shem_book_geometry_ptr(doc), wasm.shem_book_geometry_len(doc)),
      ) as BookPageGeometry;
      return { geometry, image: (stock?: PaperStock) => image(page, stock) };
    });
    return { pages, close };
  } catch (error) {
    close();
    throw error;
  }
}
