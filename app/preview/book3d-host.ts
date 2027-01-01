/// <reference lib="dom" />
// Host integration for the 3D book binding preview (ADR 0285).
import { api } from "../api.ts";
import { basename } from "../path.ts";
import type { Binding } from "./book.ts";
import { openBookPreviewPdf } from "./book-pdf.ts";
import { outputPdfs } from "./output-pdfs.ts";
import { mountBookPreview, type CoverCandidate } from "./book-view.ts";
import { instantiateBookPdf, type BookPdfExports } from "./proof/wasm.ts";

export type Book3dRequest = Readonly<{
  project: string;
  pdfPath: string;
  dpi: number;
  binding: Binding;
  gutterWidth: number | null;
}>;

/** The PDFs of the last build of the book's pages other than the one shown (docs/adr/0377). */
export async function findCoverCandidates(project: string, bodyPdfPath: string): Promise<CoverCandidate[]> {
  if (!project) return [];
  const { book, others } = await outputPdfs(api, await api.pagePreviewDir(project, { kind: "pdf", sourceMap: true }));
  return [...(book ? [book] : []), ...others]
    .filter((p) => p !== bodyPdfPath)
    .map((p) => ({ label: basename(p), path: p }));
}

function loadBookWasm(): Promise<{ exports: BookPdfExports } | { error: string }> {
  return api.proofWasm().then(
    (buf) => instantiateBookPdf(new Uint8Array(buf)),
    (err) => ({ error: err instanceof Error ? err.message : String(err) }),
  );
}

/** Prepare a 3D book preview content object compatible with `previewPane` (`mount` / `dispose`). */
export async function prepareBook3d(pane: HTMLElement, req: Book3dRequest) {
  const wasmResult = await loadBookWasm();
  if ("error" in wasmResult) {
    throw new Error(wasmResult.error);
  }
  const wasm = wasmResult.exports;
  const pdfBytes = new Uint8Array(await api.readBytes(req.pdfPath));
  const dpi = Math.max(72, Math.min(300, Math.round(req.dpi || 144)));
  const doc = openBookPreviewPdf(wasm, pdfBytes, dpi);
  const coverCandidates = await findCoverCandidates(req.project, req.pdfPath);

  let view: ReturnType<typeof mountBookPreview> | null = null;
  let closed = false;

  return {
    mount: () => {
      if (closed) return;
      const container = document.createElement("div");
      container.className = "pview book3d-host";
      pane.classList.remove("from-right");
      pane.replaceChildren(container);
      view = mountBookPreview(container, {
        pages: doc.pages,
        binding: req.binding,
        gutterMm: req.gutterWidth !== null ? { left: req.gutterWidth, right: req.gutterWidth } : undefined,
        coverCandidates,
        loadCoverPath: async (path) => new Uint8Array(await api.readBytes(path)),
        openCoverBytes: async (bytes) => {
          const coverDoc = openBookPreviewPdf(wasm, bytes, dpi);
          if (!coverDoc.pages[0]) {
            coverDoc.close();
            throw new Error("error[A03045]: 選んだ表紙 PDF にページがないため、表紙を付けられません。「表紙 PDF を選ぶ…」で、ページのある PDF を選んでください");
          }
          return { page: coverDoc.pages[0], close: coverDoc.close };
        },
      });
    },
    dispose: () => {
      closed = true;
      view?.close();
      view = null;
      doc.close();
    },
  };
}
