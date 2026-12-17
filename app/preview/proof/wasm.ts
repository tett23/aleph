// shem.wasm's soft-proof ABI (tett23/shem ADR 0086), used only when the module has it
// (docs/adr/0243). shem's releases up to v0.1.0-rc12 do not.
import { BOOK_3D_NOT_WASM, PROOF_NOT_WASM, book3dMissing, proofMissing } from "./messages.ts";
import { parseManifest, type Manifest } from "./plates.ts";
import type { Proof } from "./state.ts";

export type ProofExports = {
  memory: WebAssembly.Memory;
  shem_alloc(len: number): number;
  shem_free(ptr: number): void;
  shem_open(ptr: number, len: number, dpi: number): number;
  shem_close(doc: number): void;
  shem_error_ptr(): number;
  shem_error_len(): number;
  shem_proof_prepare(doc: number, page: number, profile: number, len: number): number;
  shem_proof_manifest_ptr(doc: number): number;
  shem_proof_manifest_len(doc: number): number;
  shem_proof_plane_ptr(doc: number, plane: number): number;
  shem_proof_render(doc: number, visible: number, len: number, flags: number, space: number): number;
  shem_proof_encode(doc: number, generation: number): number;
  shem_proof_bytes_ptr(doc: number, generation: number, png: number): number;
  shem_proof_bytes_len(doc: number, generation: number, png: number): number;
  shem_proof_approx_prepare(doc: number): number;
  shem_proof_approx_ptr(doc: number): number;
  shem_proof_approx_len(doc: number): number;
};

export const PROOF_EXPORTS = [
  "shem_alloc", "shem_free", "shem_open", "shem_close", "shem_error_ptr", "shem_error_len",
  "shem_proof_prepare", "shem_proof_manifest_ptr", "shem_proof_manifest_len", "shem_proof_plane_ptr",
  "shem_proof_render", "shem_proof_encode", "shem_proof_bytes_ptr", "shem_proof_bytes_len",
  "shem_proof_approx_prepare", "shem_proof_approx_ptr", "shem_proof_approx_len",
] as const;

/** The functions of the soft-proof ABI that `exports` lacks. */
export const missingProofExports = (exports: WebAssembly.Exports): string[] => [
  ...(exports.memory instanceof WebAssembly.Memory ? [] : ["memory"]),
  ...PROOF_EXPORTS.filter((name) => typeof exports[name] !== "function"),
];

export const instantiateProof = async (bytes: Uint8Array): Promise<{ exports: ProofExports } | { error: string }> => {
  let exports: WebAssembly.Exports;
  try {
    exports = (await WebAssembly.instantiate(bytes.slice(), {})).instance.exports;
  } catch {
    return { error: PROOF_NOT_WASM };
  }
  const missing = missingProofExports(exports);
  return missing.length ? { error: proofMissing(missing) } : { exports: exports as unknown as ProofExports };
};

/** Optional shem.wasm exports for the 3D book preview (shem ADR 0111, Aleph ADR 0285). */
export type BookPdfExports = {
  memory: WebAssembly.Memory;
  shem_alloc(len: number): number;
  shem_free(ptr: number): void;
  shem_open_book(ptr: number, len: number, dpi: number): number;
  shem_page_count(doc: number): number;
  shem_book_page_geometry(doc: number, page: number): number;
  shem_book_geometry_ptr(doc: number): number;
  shem_book_geometry_len(doc: number): number;
  shem_render(doc: number, page: number): number;
  shem_image_ptr(doc: number): number;
  shem_image_width(doc: number): number;
  shem_image_height(doc: number): number;
  shem_error_ptr(): number;
  shem_error_len(): number;
  shem_close(doc: number): void;
};

export const BOOK_PDF_EXPORTS = [
  "shem_alloc", "shem_free", "shem_open_book", "shem_page_count",
  "shem_book_page_geometry", "shem_book_geometry_ptr", "shem_book_geometry_len",
  "shem_render", "shem_image_ptr", "shem_image_width", "shem_image_height",
  "shem_error_ptr", "shem_error_len", "shem_close",
] as const;

/** The functions of the 3D book preview ABI that `exports` lacks. */
export const missingBookPdfExports = (exports: WebAssembly.Exports): string[] => [
  ...(exports.memory instanceof WebAssembly.Memory ? [] : ["memory"]),
  ...BOOK_PDF_EXPORTS.filter((name) => typeof exports[name] !== "function"),
];

export const instantiateBookPdf = async (bytes: Uint8Array): Promise<{ exports: BookPdfExports } | { error: string }> => {
  let exports: WebAssembly.Exports;
  try {
    exports = (await WebAssembly.instantiate(bytes.slice(), {})).instance.exports;
  } catch {
    return { error: BOOK_3D_NOT_WASM };
  }
  const missing = missingBookPdfExports(exports);
  return missing.length ? { error: book3dMissing(missing) } : { exports: exports as unknown as BookPdfExports };
};

export type ConfirmedFrame = { rgba: Uint8Array; png: Uint8Array };
export type SeparateInput = { page: number; dpi: number; profile: Uint8Array | null };

export type Backend = {
  /** Separates a page with the profile, or with the PDF's output intent when there is none. */
  separate(input: SeparateInput): Manifest;
  plane(index: number): Uint16Array;
  /** shem's own composition of `proof`: its RGBA and the PNG that saving writes. */
  confirm(proof: Proof): ConfirmedFrame;
  /** The exports and the open document, for the WebGL2 approximation. */
  handle(): { exports: ProofExports; doc: number };
  close(): void;
};

const decoder = new TextDecoder();

export const createShemBackend = (ex: ProofExports, pdf: Uint8Array): Backend => {
  let doc = 0;
  let dpi = 0;
  let manifest: Manifest | null = null;
  const failure = () => new Error(decoder.decode(new Uint8Array(ex.memory.buffer, ex.shem_error_ptr(), ex.shem_error_len())) || "shem failed");
  const withBytes = <T>(bytes: Uint8Array, run: (ptr: number) => T): T => {
    const ptr = ex.shem_alloc(bytes.length);
    if (!ptr) throw failure();
    try {
      new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
      return run(ptr);
    } finally {
      ex.shem_free(ptr);
    }
  };
  const open = (at: number) => {
    if (doc && dpi === at) return;
    if (doc) ex.shem_close(doc);
    doc = withBytes(pdf, (ptr) => ex.shem_open(ptr, pdf.length, at));
    dpi = doc ? at : 0;
    if (!doc) throw failure();
  };
  return {
    separate({ page, dpi: at, profile }) {
      open(at);
      const ok = profile ? withBytes(profile, (ptr) => ex.shem_proof_prepare(doc, page, ptr, profile.length)) : ex.shem_proof_prepare(doc, page, 0, 0);
      if (!ok) throw failure();
      manifest = parseManifest(decoder.decode(new Uint8Array(ex.memory.buffer, ex.shem_proof_manifest_ptr(doc), ex.shem_proof_manifest_len(doc))));
      return manifest;
    },
    plane(index) {
      if (!manifest) throw new Error("no separated page");
      const ptr = ex.shem_proof_plane_ptr(doc, index);
      if (!ptr) throw new Error(`no plate ${index}`);
      return new Uint16Array(ex.memory.buffer, ptr, manifest.width * manifest.height).slice();
    },
    confirm(proof) {
      const visible = Uint8Array.from(proof.visible, (v) => +v);
      const flags = (proof.paper ? 1 : 0) + (proof.black ? 2 : 0);
      const generation = withBytes(visible, (ptr) => ex.shem_proof_render(doc, ptr, visible.length, flags, proof.space === "srgb" ? 0 : 1));
      if (!generation) throw failure();
      const bytes = (png: number) => new Uint8Array(ex.memory.buffer, ex.shem_proof_bytes_ptr(doc, generation, png), ex.shem_proof_bytes_len(doc, generation, png)).slice();
      const rgba = bytes(0);
      if (!ex.shem_proof_encode(doc, generation)) throw failure();
      return { rgba, png: bytes(1) };
    },
    handle: () => ({ exports: ex, doc }),
    close() {
      if (doc) ex.shem_close(doc);
      doc = 0;
      manifest = null;
    },
  };
};
