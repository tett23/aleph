// The version-one batch of font edits that the trial composition shows and that
// "save as" hands to ktav (ADR 0269, ktav ADR 0055). Viewing, trying and undoing only
// change this state; only `save` reaches ktav.

/** A glyph of the source font by ID, or one that an earlier `addGlyph` declared by name. */
export type GlyphRef = {existing: number} | {added: string};

/** Font units, with y increasing upward. */
export type OutlineCommand =
  | {op: "move"; to: [number, number]}
  | {op: "line"; to: [number, number]}
  | {op: "quad"; control: [number, number]; to: [number, number]}
  | {op: "cubic"; first: [number, number]; second: [number, number]; to: [number, number]}
  | {op: "close"};

export type BatchEdit =
  | {op: "addGlyph"; name: string; outline: OutlineCommand[][]}
  | {op: "replaceOutline"; glyph: GlyphRef; outline: OutlineCommand[][]}
  | {op: "setAdvance"; glyph: GlyphRef; value: number}
  | {op: "mapCharacter"; codepoint: number; glyph: GlyphRef}
  | {op: "setName"; id: number; text: string}
  | {op: "setPair"; left: GlyphRef; right: GlyphRef; value: number};

export type Batch = {version: 1; sha256: string; face: number; edits: BatchEdit[]};

export type SaveFrame =
  | {kind: "saving"}
  | {kind: "saved"; font: string; record: string}
  | {kind: "failed"; message: string};

type Origin = {sha256: string; face: number};
type Apply = (batch: Batch, to: string) => Promise<{font: string; record: string}>;

const untried = "まだ試し組みをしていないため、別名で保存しませんでした。試し組みで結果を確かめてから、もう一度保存してください";
const changed = "試し組みのあとに変更があるため、別名で保存しませんでした。もう一度試し組みで結果を確かめてから、保存してください";

const same = (a: Batch, b: Batch) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Holds the edits of one inspected face as undoable steps. A manual edit is a step of
 * one operation; an Emet batch is one step of all its operations, in their order.
 */
export function createFontBatchSession(origin: Origin, apply: Apply, present: (frame: SaveFrame) => void) {
  // Each step is a list of operations; `done` steps are applied, `undone` can be redone.
  let done: BatchEdit[][] = [];
  let undone: BatchEdit[][] = [];
  let tried: Batch | undefined;
  const pending = (): Batch => structuredClone({version: 1, sha256: origin.sha256, face: origin.face, edits: done.flat()});
  return {
    pending,
    append(edits: BatchEdit[]) {
      if (edits.length === 0) return;
      done = [...done, structuredClone(edits)];
      undone = [];
    },
    undo() {
      const last = done.at(-1);
      if (!last) return;
      done = done.slice(0, -1);
      undone = [...undone, last];
    },
    redo() {
      const last = undone.at(-1);
      if (!last) return;
      undone = undone.slice(0, -1);
      done = [...done, last];
    },
    /** The batch the trial composition draws; `save` hands exactly this one to ktav (I1). */
    trial(): Batch {
      tried = pending();
      return structuredClone(tried);
    },
    async save(to: string) {
      if (!tried) return present({kind: "failed", message: untried});
      if (!same(tried, pending())) return present({kind: "failed", message: changed});
      present({kind: "saving"});
      try {
        const {font, record} = await apply(structuredClone(tried), to);
        present({kind: "saved", font, record});
      } catch (error) {
        // ktav's diagnostic, with its operation number, as the Rust side worded it (I3).
        present({kind: "failed", message: error instanceof Error ? error.message : String(error)});
      }
    },
  };
}
