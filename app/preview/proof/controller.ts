// One page's soft proof (docs/adr/0243): separates once per PDF, page, dpi and print
// condition (I1), draws an approximation at once, and takes shem's confirmed pixels only
// for the generation they were asked for (I2). The separation and the confirmation run in a
// Worker and are answered later, or not at all when a newer request replaced them (docs/adr/0325).
import type { ProofClient } from "./proof-client.ts";
import type { SeparatedPage } from "./proof-worker.ts";
import { changed, contextLost, receive, saveable, separationKey, startSession, type Proof, type Session } from "./state.ts";
import type { ConfirmedFrame, SeparateInput } from "./wasm.ts";

export type ControllerOptions = {
  /** Runs a confirmation later, so the approximation shows first. */
  schedule: (run: () => void) => void;
  /** Called with a newly separated page, before it is drawn. */
  onPage?: (page: SeparatedPage) => void;
  /** Draws the approximation; false when it cannot (no WebGL2, a lost context). */
  approximate?: (proof: Proof) => boolean;
  /** Called after every change of the session or of the confirmed frame. */
  onChange?: (s: Session, frame: ConfirmedFrame | null) => void;
};

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (bytes: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", bytes.slice().buffer));

/** The print condition of the PDF's output intent, when no profile is chosen. */
export const OUTPUT_INTENT = "output-intent";

export const createProofController = (client: Pick<ProofClient, "separate" | "confirm" | "close">, o: ControllerOptions) => {
  let session: Session | null = null;
  let page: SeparatedPage | null = null;
  let frame: ConfirmedFrame | null = null;
  let input = "";
  /** The last call of `open` that still waits for its page. */
  let opening: symbol | null = null;
  let closed = false;
  const tell = () => session && o.onChange?.(session, frame);

  const confirm = async (generation: number) => {
    const of = page;
    const current = () => !closed && page === of && session?.proof.generation === generation;
    if (!session || !current()) return;
    try {
      const f = await client.confirm(session.proof);
      if (!f || !current()) return;
      frame = f;
      session = receive(session, { kind: "confirmed", generation, bytes: f.png });
    } catch (e) {
      if (!current()) return;
      session = receive(session, { kind: "failed", generation, message: e instanceof Error ? e.message : String(e) });
    }
    tell();
  };

  const draw = () => {
    if (!session) return;
    o.approximate?.(session.proof);
    const generation = session.proof.generation;
    tell();
    o.schedule(() => void confirm(generation));
  };

  return {
    /**
     * Separates again only when the page, the dpi or the print condition changed; throws shem's
     * error. Null when a later call, or the closing, took the place of this one.
     */
    async open(request: SeparateInput): Promise<SeparatedPage | null> {
      const mine = (opening = Symbol());
      const profileSha256 = request.profile ? await sha256(request.profile) : OUTPUT_INTENT;
      if (opening !== mine) return null;
      const wanted = JSON.stringify([request.page, request.dpi, profileSha256]);
      let next: SeparatedPage | null;
      try {
        if (page && wanted === input) {
          opening = null;
          return page;
        }
        input = "";
        next = await client.separate(request, wanted);
      } catch (e) {
        if (opening !== mine) return null;
        opening = null;
        // the page shown before stays, and what was not confirmed during the separation is asked for again
        if (session?.pixels.kind === "preview") draw();
        throw e;
      }
      if (opening !== mine || !next) return null;
      opening = null;
      input = wanted;
      page = next;
      frame = null;
      const { manifest } = page;
      session = startSession({ pdfSha256: manifest.pdfSha256, page: request.page, dpi: request.dpi, profileSha256: manifest.profileSha256 }, manifest.plates.length);
      o.onPage?.(page);
      draw();
      return page;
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
    /** The screen closes: what is still computed changes nothing. */
    close() {
      closed = true;
      opening = null;
      client.close();
    },
    save: (): Uint8Array | null => (session && !opening ? saveable(session) : null),
    /** Whether a page is asked for and has not come yet. */
    opening: () => opening !== null,
    state: () => session,
    manifest: () => page?.manifest ?? null,
    frame: () => frame,
    key: () => (session ? session.key : separationKey({ pdfSha256: "", page: 0, dpi: 0, profileSha256: "" })),
  };
};

export type ProofController = ReturnType<typeof createProofController>;
