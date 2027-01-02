// shem.wasm's soft-proof ABI (tett23/shem ADR 0086, 0110, 0111), used only when the module has it
// (docs/adr/0243, 0284, 0285). shem's releases up to v0.1.0-rc12 do not.
import { BOOK_3D_NOT_WASM, PAPER_COLOR_UNAVAILABLE, PROOF_NOT_WASM, book3dMissing, proofMissing } from "./messages.ts";
import { paperXyzBytes } from "./paper.ts";
import { parseManifest, type Manifest } from "./plates.ts";
import type { Proof } from "./state.ts";

export type PaperProofExtension = {
  shem_proof_has_media_white(doc: number): number;
  shem_proof_render_paper_xyz(
    doc: number,
    visible: number,
    len: number,
    flags: number,
    space: number,
    xyz: number,
  ): number;
};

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
} & Partial<PaperProofExtension>;

export const hasPaperProofExtension = (ex: ProofExports): boolean =>
  typeof ex.shem_proof_has_media_white === "function" && typeof ex.shem_proof_render_paper_xyz === "function";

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

/** What shem.wasm imports (tett23/shem ADR 0152); the releases before it import nothing. */
const imports = (stop: () => boolean) => ({ shem: { stop: () => (stop() ? 1 : 0) } });
const NEVER = () => false;

/** `stop` is asked while a page is computed: true ends it, and the call fails. */
export const instantiateProof = async (bytes: Uint8Array, stop: () => boolean = NEVER): Promise<{ exports: ProofExports } | { error: string }> => {
  let exports: WebAssembly.Exports;
  try {
    exports = (await WebAssembly.instantiate(bytes.slice(), imports(stop))).instance.exports;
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
    exports = (await WebAssembly.instantiate(bytes.slice(), imports(NEVER))).instance.exports;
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
  /** Whether this shem.wasm supports shem ADR 0110 paper color extensions. */
  supportsPaperColor(): boolean;
  /** Whether the active output ICC profile has a usable media white point. */
  hasMediaWhite(): boolean;
  /** The colour tables of the WebGL2 approximation of the separated page; null when shem cannot make them. */
  approximation(): Uint8Array | null;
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
      const space = proof.space === "srgb" ? 0 : 1;
      const explicitColor = proof.paper ? proof.paperColorXyzD50 : null;
      if (explicitColor !== null && typeof ex.shem_proof_render_paper_xyz !== "function") {
        throw new Error(PAPER_COLOR_UNAVAILABLE);
      }
      const mediaWhiteAvailable =
        typeof ex.shem_proof_has_media_white === "function" ? ex.shem_proof_has_media_white(doc) === 1 : true;
      const usePaper = proof.paper && (explicitColor !== null || mediaWhiteAvailable);
      const flags = (usePaper ? 1 : 0) + (proof.black ? 2 : 0);
      const generation = withBytes(visible, (ptr) => {
        const renderPaper = ex.shem_proof_render_paper_xyz;
        return explicitColor !== null && typeof renderPaper === "function"
          ? withBytes(paperXyzBytes(explicitColor), (xyz) => renderPaper(doc, ptr, visible.length, flags, space, xyz))
          : ex.shem_proof_render(doc, ptr, visible.length, flags, space);
      });
      if (!generation) throw failure();
      const bytes = (png: number) => new Uint8Array(ex.memory.buffer, ex.shem_proof_bytes_ptr(doc, generation, png), ex.shem_proof_bytes_len(doc, generation, png)).slice();
      const rgba = bytes(0);
      if (!ex.shem_proof_encode(doc, generation)) throw failure();
      return { rgba, png: bytes(1) };
    },
    supportsPaperColor: () => hasPaperProofExtension(ex),
    hasMediaWhite: () => (doc && typeof ex.shem_proof_has_media_white === "function" ? ex.shem_proof_has_media_white(doc) === 1 : true),
    approximation: () =>
      ex.shem_proof_approx_prepare(doc) ? new Uint8Array(ex.memory.buffer, ex.shem_proof_approx_ptr(doc), ex.shem_proof_approx_len(doc)).slice() : null,
    close() {
      if (doc) ex.shem_close(doc);
      doc = 0;
      manifest = null;
    },
  };
};
