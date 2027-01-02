// The soft proofs of the pages in view (docs/adr/0243, 0379): each page is separated once per
// PDF, dpi and print condition while it stays near the view (0243 I1), an approximation is drawn
// at once, and shem's confirmed pixels are taken only for the generation they were asked for
// (0243 I2). The Worker holds the page separated last alone and answers later (docs/adr/0325), so
// one request is made at a time, and the next is chosen from the view when it is answered. One
// that runs for a page the reader left is stopped (0379).
import type { PageRange } from "../page-places.ts";
import type { ProofClient } from "./proof-client.ts";
import type { SeparatedPage } from "./proof-worker.ts";
import {
  ALL_PLATES, changed, contextLost, initialProof, platesShown, receive, saveable, showPlates, startSession,
  type PlateChoice, type Proof, type Session,
} from "./state.ts";
import type { ConfirmedFrame } from "./wasm.ts";

/** The pages in view, and the one in the middle; 0-based. */
export type ProofView = PageRange & { middle: number };

export type ProofPage = { separated: SeparatedPage; session: Session; frame: ConfirmedFrame | null };

export type ControllerOptions = {
  dpi: number;
  /** The number of pages of the PDF. */
  count: number;
  /** Runs a request later, so that what is drawn shows first. */
  schedule: (run: () => void) => void;
  /** Draws a page as it is now; false when neither its confirmed pixels nor an approximation can be drawn. */
  draw?: (page: number) => boolean;
  /** Called after every change of the pages, the settings or what is waited for. */
  onChange?: () => void;
};

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (bytes: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", bytes.slice().buffer));

/** The print condition of the PDF's output intent, when no profile is chosen. */
export const OUTPUT_INTENT = "output-intent";

/** How many pages on each side of those in view keep their separation. */
const NEAR = 1;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const createProofController = (client: Pick<ProofClient, "separate" | "confirm" | "stop" | "close">, o: ControllerOptions) => {
  type Kept = ProofPage & { drawn: boolean };
  const pages = new Map<number, Kept>();
  const failures = new Map<number, string>();
  let view: ProofView | null = null;
  let settings: Proof = initialProof(0, "");
  let choice: PlateChoice = ALL_PLATES;
  let condition: { profile: Uint8Array | null; id: string } = { profile: null, id: OUTPUT_INTENT };
  /** The page whose separation the Worker holds. */
  let held: number | null = null;
  let running: { page: number; kind: "separate" | "confirm"; stopped: boolean } | null = null;
  /** The reader goes toward the start of the book. */
  let up = false;
  let choosing: symbol | null = null;
  /** The screen closed, or the Worker ended: nothing more is asked. */
  let closed = false;

  const tell = () => { if (!closed) o.onChange?.(); };
  const draw = (page: number, kept: Kept) => { kept.drawn = o.draw?.(page) ?? true; };
  const near = (page: number) => !!view && page >= view.first - NEAR && page <= view.last + NEAR;
  const unconfirmed = (page: number) => pages.get(page)?.session.pixels.kind === "preview";

  /** The next request: for the pages in view from the middle out, then for the one that comes next and the one on the other side; null when there is none. */
  const wanted = (): { page: number; kind: "separate" | "confirm" } | null => {
    if (!view) return null;
    const { first, last, middle } = view;
    const seen = Array.from({ length: last - first + 1 }, (_, i) => first + i).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
    if (held !== null && seen.includes(held) && unconfirmed(held)) return { page: held, kind: "confirm" };
    const page = seen.find((p) => !pages.has(p) && !failures.has(p))
      // the Worker has let go of this page: it is separated again for its confirmed pixels
      ?? seen.find((p) => unconfirmed(p) && (p === middle || !pages.get(p)!.drawn))
      ?? (up ? [first - 1, last + 1] : [last + 1, first - 1]).find((p) => p >= 0 && p < o.count && !pages.has(p) && !failures.has(p));
    return page === undefined ? null : { page, kind: "separate" };
  };

  const stop = () => {
    if (!running || running.stopped) return;
    running.stopped = true;
    client.stop();
  };
  /** Stops what runs for a page that is not in view, when it is away from the view or a page in view waits. */
  const stopAway = () => {
    if (!view || !running) return;
    const { page } = running;
    if (page >= view.first && page <= view.last) return;
    const next = wanted();
    if (near(page) && !(next && next.page >= view.first && next.page <= view.last)) return;
    stop();
  };

  const separate = async (page: number, run: { stopped: boolean }) => {
    const of = condition;
    held = null;
    let separated: SeparatedPage | null;
    try {
      separated = await client.separate({ page, dpi: o.dpi, profile: of.profile }, JSON.stringify([page, o.dpi, of.id]));
    } catch (e) {
      if (closed || of !== condition) return;
      const kept = pages.get(page);
      if (kept) kept.session = receive(kept.session, { kind: "failed", generation: kept.session.proof.generation, message: messageOf(e) });
      else failures.set(page, messageOf(e));
      return;
    }
    if (run.stopped) return;
    // without an answer, the Worker is of no more use
    if (!separated) closed = true;
    if (closed || !separated || of !== condition) return;
    held = page;
    if (!near(page) || pages.has(page)) return;
    const { manifest } = separated;
    const session = startSession({ pdfSha256: manifest.pdfSha256, page, dpi: o.dpi, profileSha256: manifest.profileSha256 }, manifest.plates.length);
    const { generation, profileSha256 } = session.proof;
    const kept: Kept = {
      separated, frame: null, drawn: false,
      session: { ...session, proof: { ...settings, generation, profileSha256, visible: platesShown(choice, manifest.plates) } },
    };
    pages.set(page, kept);
    draw(page, kept);
  };

  const confirm = async (page: number, run: { stopped: boolean }) => {
    const kept = pages.get(page)!;
    const { proof } = kept.session;
    const current = () => !closed && pages.get(page) === kept && kept.session.proof.generation === proof.generation;
    try {
      const frame = await client.confirm(proof);
      if (run.stopped) return;
      if (!frame) closed = true;
      if (!frame || !current()) return;
      kept.frame = frame;
      kept.session = receive(kept.session, { kind: "confirmed", generation: proof.generation, bytes: frame.png });
    } catch (e) {
      if (!current()) return;
      kept.session = receive(kept.session, { kind: "failed", generation: proof.generation, message: messageOf(e) });
    }
    draw(page, kept);
  };

  const pump = () => {
    if (closed || running || choosing) return;
    const ask = wanted();
    if (!ask) return;
    const run = (running = { ...ask, stopped: false });
    void (ask.kind === "separate" ? separate(ask.page, run) : confirm(ask.page, run)).then(() => {
      running = null;
      tell();
      o.schedule(pump);
    });
    tell();
  };

  const change = (next: (kept: Kept) => Session) => {
    for (const [page, kept] of pages) {
      const before = kept.session.proof.generation;
      kept.session = next(kept);
      if (kept.session.proof.generation === before) continue;
      kept.frame = null;
      draw(page, kept);
    }
    stopAway();
    tell();
    o.schedule(pump);
  };

  return {
    /** The view came to rest here: the pages away from it are let go, and those in it are asked for. */
    show(next: ProofView) {
      if (view && next.middle !== view.middle) up = next.middle < view.middle;
      view = next;
      for (const page of pages.keys()) if (!near(page)) pages.delete(page);
      stopAway();
      tell();
      pump();
    },
    /** Separates the pages again with this ICC profile, or with the output intent; those that failed too. */
    async condition(profile: Uint8Array | null) {
      const mine = (choosing = Symbol());
      const id = profile ? await sha256(profile) : OUTPUT_INTENT;
      if (choosing !== mine || closed) return;
      choosing = null;
      failures.clear();
      if (id !== condition.id) {
        pages.clear();
        held = null;
        condition = { profile, id };
        stop();
      }
      tell();
      pump();
    },
    /** Changes the settings of every page, also of those still to come. */
    update(edit: (p: Proof) => Proof) {
      settings = edit(settings);
      change(({ session }) => changed(session, edit(session.proof)));
    },
    choose(edit: (c: PlateChoice) => PlateChoice) {
      choice = edit(choice);
      change(({ session, separated }) => changed(session, showPlates(session.proof, platesShown(choice, separated.manifest.plates))));
    },
    /** The WebGL2 context was lost: no frame stands confirmed, and the pages are drawn again. */
    lost: () => change(({ session }) => contextLost(session)),
    /** The screen closes: what is still computed changes nothing. */
    close() {
      closed = true;
      client.close();
    },
    of: (page: number): ProofPage | null => pages.get(page) ?? null,
    failure: (page: number): string | null => failures.get(page) ?? null,
    /** The page that the Worker separates now. */
    separating: (): number | null => (running?.kind === "separate" ? running.page : null),
    settings: () => settings,
    choice: () => choice,
    save: (page: number): Uint8Array | null => {
      const kept = pages.get(page);
      return kept ? saveable(kept.session) : null;
    },
  };
};

export type ProofController = ReturnType<typeof createProofController>;
