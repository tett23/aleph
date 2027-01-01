// The version-one batch of font edits that the trial composition shows and that
// "save as" hands to ktav (ADR 0269, ktav ADR 0055). Viewing, trying and undoing only
// change this state; only `save` reaches ktav.

import type { FontBatchView } from "./font-glyph-model.ts";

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

export type BatchApplyResult = {font: string; record: string};
export type BatchInvoker = (command: string, args: Record<string, unknown>) => Promise<BatchApplyResult>;

type Origin = {sha256: string; face: number};
type Apply = (batch: Batch, to: string) => Promise<BatchApplyResult>;

const untried = "error[A09105]: まだ試し組みをしていないため、別名で保存しませんでした。試し組みで結果を確かめてから、もう一度保存してください";
const changed = "error[A09106]: 試し組みのあとに変更があるため、別名で保存しませんでした。もう一度試し組みで結果を確かめてから、保存してください";

const same = (a: Batch, b: Batch) => JSON.stringify(a) === JSON.stringify(b);

export function validateSaveDestination(to: string): string | null {
  const trimmed = to.trim();
  if (!trimmed) return "error[A09107]: 保存先のフォルダが空のため、別名で保存しませんでした。保存先フォルダの絶対パスを入力してください。";
  if (!trimmed.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return "error[A09108]: 保存先のフォルダが絶対パスでないため、別名で保存しませんでした。保存先フォルダは絶対パスで指定してください（既存のフォルダは上書きしません）。";
  }
  return null;
}

export function createFontBatchApplier(id: string, invoke: BatchInvoker): Apply {
  return (batch, to) => invoke("library_ktav_batch_apply", {id, batch, to});
}

/** Replays metric edits (`setAdvance` and `setPair`) onto a clone of the source view for trial preview. */
export function previewBatchView(base: FontBatchView, batch: Batch): FontBatchView {
  const view = structuredClone(base);
  for (const edit of batch.edits) {
    if (edit.op === "setAdvance" && "existing" in edit.glyph) {
      const glyphId = edit.glyph.existing;
      const target = view.glyphs.find(glyph => glyph.id === glyphId);
      if (target) target.advance = edit.value;
    } else if (edit.op === "setPair" && "existing" in edit.left && "existing" in edit.right) {
      const leftId = edit.left.existing;
      const rightId = edit.right.existing;
      const existing = view.pairs.find(pair => pair.left === leftId && pair.right === rightId);
      if (existing) existing.x_advance = edit.value;
      else {
        view.pairs.push({
          left: leftId,
          right: rightId,
          x_advance: edit.value,
          lookup: 0,
          subtable: 0,
          features: ["kern"],
        });
      }
    }
  }
  return view;
}

export type TrialGlyph = {
  text: string;
  codepoint: number;
  id: number | null;
  name: string | null;
  advance: number;
  pairDelta: number;
  effectiveAdvance: number;
};

export type TrialComposition = {glyphs: TrialGlyph[]; totalAdvance: number};

/** Computes the glyph sequence, per-glyph advances, kerning pair deltas, and total advance for a trial string. */
export function trialComposition(view: FontBatchView, text: string): TrialComposition {
  const resolved = [...text].map(char => {
    const codepoint = char.codePointAt(0)!;
    const id = view.characters[String(codepoint)];
    const glyph = id === undefined ? undefined : view.glyphs.find(candidate => candidate.id === id);
    return {text: char, codepoint, glyph};
  });
  const glyphs: TrialGlyph[] = resolved.map((entry, index) => {
    if (!entry.glyph) {
      return {
        text: entry.text,
        codepoint: entry.codepoint,
        id: null,
        name: null,
        advance: 0,
        pairDelta: 0,
        effectiveAdvance: 0,
      };
    }
    const next = resolved[index + 1]?.glyph;
    const pair = next ? view.pairs.find(candidate => candidate.left === entry.glyph!.id && candidate.right === next.id) : undefined;
    const pairDelta = pair?.x_advance ?? 0;
    return {
      text: entry.text,
      codepoint: entry.codepoint,
      id: entry.glyph.id,
      name: entry.glyph.name,
      advance: entry.glyph.advance,
      pairDelta,
      effectiveAdvance: entry.glyph.advance + pairDelta,
    };
  });
  return {
    glyphs,
    totalAdvance: glyphs.reduce((sum, glyph) => sum + glyph.effectiveAdvance, 0),
  };
}

export function formatTrialComposition(result: TrialComposition): string {
  if (!result.glyphs.length) return "試し組み文字列を入力してください。";
  const parts = result.glyphs.map(glyph => {
    if (glyph.id === null) {
      const code = "U+" + glyph.codepoint.toString(16).toUpperCase().padStart(4, "0");
      return `${glyph.text} (${code}, 字形なし)`;
    }
    const label = glyph.name ?? `グリフ ${glyph.id}`;
    return glyph.pairDelta !== 0
      ? `${label} (${glyph.advance} → ${glyph.effectiveAdvance}, ペア ${glyph.pairDelta})`
      : `${label} (${glyph.advance})`;
  });
  return `${parts.join(" + ")} · 合計 ${result.totalAdvance}`;
}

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
    canUndo: () => done.length > 0,
    canRedo: () => undone.length > 0,
    editCount: () => done.flat().length,
    tried: () => tried !== undefined && same(tried, pending()),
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
      const destinationError = validateSaveDestination(to);
      if (destinationError) return present({kind: "failed", message: destinationError});
      const target = to.trim();
      present({kind: "saving"});
      try {
        const {font, record} = await apply(structuredClone(tried), target);
        present({kind: "saved", font, record});
      } catch (error) {
        // ktav's diagnostic, with its operation number, as the Rust side worded it (I3).
        present({kind: "failed", message: error instanceof Error ? error.message : String(error)});
      }
    },
  };
}
