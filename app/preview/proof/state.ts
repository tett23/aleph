// The settings of the soft proof and the generations of its pixels (docs/adr/0243, 0284).
// Display changes only advance the generation; the separation is keyed by what makes it.
import { validatePaperColorXyz, type PaperColorXyz } from "./paper.ts";

export type { PaperColorSource, PaperColorXyz } from "./paper.ts";

export type DisplaySpace = "srgb" | "display-p3";
/** A percentage as num / den, so 287.5 % is compared without rounding. */
export type Rational = { num: number; den: number };

export type Proof = {
  generation: number;
  profileSha256: string;
  visible: boolean[];
  limitPercent: Rational | null;
  paper: boolean;
  paperColorXyzD50: PaperColorXyz | null;
  black: boolean;
  finish: boolean;
  space: DisplaySpace;
  /** The black-ink choice before paper white fixed it on; null while paper white is off. */
  blackBeforePaper: boolean | null;
};

export type Pixels =
  | { kind: "preview"; generation: number }
  | { kind: "confirmed"; generation: number; bytes: Uint8Array }
  | { kind: "failed"; generation: number; message: string };

export type SeparationInput = { pdfSha256: string; page: number; dpi: number; profileSha256: string };

export type Session = { key: string; proof: Proof; pixels: Pixels };

/** The separation is the same exactly when the PDF, the page, the dpi and the print condition are (I1). */
export const separationKey = (k: SeparationInput): string => JSON.stringify([k.pdfSha256, k.page, k.dpi, k.profileSha256]);

export const initialProof = (plates: number, profileSha256: string): Proof => ({
  generation: 1,
  profileSha256,
  visible: Array.from({ length: plates }, () => true),
  limitPercent: null,
  paper: false,
  paperColorXyzD50: null,
  black: false,
  finish: false,
  space: "srgb",
  blackBeforePaper: null,
});

const next = (p: Proof, change: Partial<Proof>): Proof => ({ ...p, ...change, generation: p.generation + 1 });

/** Which plates show, by their names and not their places, so that it holds on every page: those named alone, or all but those named. */
export type PlateChoice = { only: boolean; names: ReadonlySet<string> };
export const ALL_PLATES: PlateChoice = { only: false, names: new Set() };
export const onlyPlate = (hex: string): PlateChoice => ({ only: true, names: new Set([hex]) });
export const togglePlate = ({ only, names }: PlateChoice, hex: string): PlateChoice =>
  ({ only, names: new Set(names.has(hex) ? [...names].filter((name) => name !== hex) : [...names, hex]) });
export const platesShown = ({ only, names }: PlateChoice, plates: readonly { hex: string }[]): boolean[] =>
  plates.map(({ hex }) => names.has(hex) === only);

export const showPlates = (p: Proof, visible: boolean[]): Proof =>
  p.visible.length === visible.length && p.visible.every((v, i) => v === visible[i]) ? p : next(p, { visible });
export const setSpace = (p: Proof, space: DisplaySpace): Proof => (p.space === space ? p : next(p, { space }));

/** Paper white fixes black ink on; turning it off brings back the choice made before. */
export const setPaper = (p: Proof, on: boolean): Proof => {
  if (on === p.paper) return p;
  return on
    ? next(p, { paper: true, black: true, blackBeforePaper: p.black })
    : next(p, { paper: false, black: p.blackBeforePaper ?? p.black, blackBeforePaper: null });
};

export const setBlack = (p: Proof, on: boolean): Proof => (p.paper || p.black === on ? p : next(p, { black: on }));

const sameXyz = (a: PaperColorXyz | null, b: PaperColorXyz | null): boolean =>
  a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1] && a[2] === b[2]);

/** Sets an explicit CIE XYZ (D50) paper white, or null to use the output profile's media white. */
export const setPaperColor = (p: Proof, color: PaperColorXyz | null): Proof => {
  const nextColor = color === null ? null : validatePaperColorXyz(color);
  return sameXyz(p.paperColorXyzD50, nextColor) ? p : next(p, { paperColorXyzD50: nextColor });
};

/** The warning and the finish surface are drawn apart from shem's pixels, so they keep the generation. */
export const setLimit = (p: Proof, limitPercent: Rational | null): Proof => ({ ...p, limitPercent });
export const setFinish = (p: Proof, finish: boolean): Proof => ({ ...p, finish });

export const startSession = (input: SeparationInput, plates: number): Session => {
  const proof = initialProof(plates, input.profileSha256);
  return { key: separationKey(input), proof, pixels: { kind: "preview", generation: proof.generation } };
};

/** A display change: the pixels are an approximation until shem confirms this generation. */
export const changed = (s: Session, proof: Proof): Session =>
  proof.generation === s.proof.generation ? { ...s, proof } : { ...s, proof, pixels: { kind: "preview", generation: proof.generation } };

/** Takes pixels only of the current generation; an earlier one's notice changes nothing (I2). */
export const receive = (s: Session, pixels: Pixels): Session => (pixels.generation === s.proof.generation ? { ...s, pixels } : s);

/** The GPU context was lost: the confirmed frame no longer stands, and a new generation is drawn. */
export const contextLost = (s: Session): Session => {
  const proof = next(s.proof, {});
  return { ...s, proof, pixels: { kind: "preview", generation: proof.generation } };
};

/** The PNG of the current generation once shem confirmed it, else nothing (I2). */
export const saveable = (s: Session): Uint8Array | null =>
  s.pixels.kind === "confirmed" && s.pixels.generation === s.proof.generation ? s.pixels.bytes : null;
