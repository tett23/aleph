// One page's soft proof (docs/adr/0243): separates once per PDF, page, dpi and print
// condition (I1), draws an approximation at once, and takes shem's confirmed pixels only
// for the generation they were asked for (I2).
import type { Manifest } from "./plates.ts";
import { changed, contextLost, receive, saveable, separationKey, startSession, type Proof, type Session } from "./state.ts";
import type { Backend, ConfirmedFrame, SeparateInput } from "./wasm.ts";

export type ControllerOptions = {
  /** Runs a confirmation later, so the approximation shows first. */
  schedule: (run: () => void) => void;
  /** Draws the approximation; false when it cannot (no WebGL2, a lost context). */
  approximate?: (proof: Proof) => boolean;
  /** Called after every change of the session or of the confirmed frame. */
  onChange?: (s: Session, frame: ConfirmedFrame | null) => void;
};

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (bytes: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", bytes.slice().buffer));

/** The print condition of the PDF's output intent, when no profile is chosen. */
export const OUTPUT_INTENT = "output-intent";

export const createProofController = (backend: Backend, o: ControllerOptions) => {
  let session: Session | null = null;
  let manifest: Manifest | null = null;
  let frame: ConfirmedFrame | null = null;
  let input = "";
  const tell = () => session && o.onChange?.(session, frame);

  const confirm = (generation: number) => {
    if (!session || session.proof.generation !== generation) return;
    try {
      const f = backend.confirm(session.proof);
      if (session.proof.generation !== generation) return;
      frame = f;
      session = receive(session, { kind: "confirmed", generation, bytes: f.png });
    } catch (e) {
      session = receive(session, { kind: "failed", generation, message: e instanceof Error ? e.message : String(e) });
    }
    tell();
  };

  const draw = () => {
    if (!session) return;
    o.approximate?.(session.proof);
    const generation = session.proof.generation;
    tell();
    o.schedule(() => confirm(generation));
  };

  return {
    /** Separates again only when the page, the dpi or the print condition changed; throws shem's error. */
    async open(request: SeparateInput): Promise<Manifest> {
      const profileSha256 = request.profile ? await sha256(request.profile) : OUTPUT_INTENT;
      const wanted = JSON.stringify([request.page, request.dpi, profileSha256]);
      if (session && manifest && wanted === input) return manifest;
      manifest = backend.separate(request);
      input = wanted;
      frame = null;
      session = startSession({ pdfSha256: manifest.pdfSha256, page: request.page, dpi: request.dpi, profileSha256: manifest.profileSha256 }, manifest.plates.length);
      draw();
      return manifest;
    },
    update(change: (p: Proof) => Proof) {
      if (!session) return;
      const before = session.proof.generation;
      session = changed(session, change(session.proof));
      if (session.proof.generation !== before) draw();
      else tell();
    },
    /** The WebGL2 context was lost: no frame stands confirmed, and the page is drawn again. */
    lost() {
      if (!session) return;
      session = contextLost(session);
      frame = null;
      draw();
    },
    save: (): Uint8Array | null => (session ? saveable(session) : null),
    state: () => session,
    manifest: () => manifest,
    frame: () => frame,
    key: () => (session ? session.key : separationKey({ pdfSha256: "", page: 0, dpi: 0, profileSha256: "" })),
  };
};

export type ProofController = ReturnType<typeof createProofController>;
