// The total-ink warning and the densities of a pointed pixel (docs/adr/0243).
// The warning reads the process plates as shem separated them, whatever the display hides.
import type { Rational } from "./state.ts";

export type PlateRole = "spot" | "white" | "varnish" | "op-varnish" | "high-uv" | "emboss" | "pseudo-emboss" | "foil" | "height" | "deboss" | "cut" | "crease" | "perforate";
/** A plate's role as it is shown: a role that this Aleph does not know is neither a spot nor a finish (docs/adr/0367). */
export type ShownRole = PlateRole | "unknown";

/** "" is no limit; otherwise a decimal from 0 to 400 with at most four decimals. */
export const parseLimit = (text: string): { limit: Rational | null } | { error: string } => {
  const t = text.trim();
  if (t === "") return { limit: null };
  const m = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(t);
  if (!m) return { error: "error[A03074]: 総インキ量の上限を読めません。0 から 400 までの数で書いてください（例：300、287.5）" };
  const decimals = m[2] ?? "";
  const den = 10 ** decimals.length;
  const num = Number(m[1]) * den + Number(decimals || "0");
  if (num > 400 * den) return { error: "error[A03075]: 総インキ量の上限が 400 % を超えています。400 以下の数を書いてください" };
  return { limit: { num, den } };
};

/** The sum of C, M, Y and K, times 100, over the limit times 65535: compared in integers. */
export const overLimit = (sum: number, limit: Rational): boolean => sum * 100 * limit.den > limit.num * 65535;

/** 1 where the four process plates together exceed the limit; all 0 with no limit. */
export const inkWarnings = (planes: Uint16Array[], width: number, height: number, limit: Rational | null): Uint8Array => {
  const mask = new Uint8Array(width * height);
  if (!limit) return mask;
  const [c, m, y, k] = planes;
  for (let i = 0; i < mask.length; i++) mask[i] = overLimit(c[i] + m[i] + y[i] + k[i], limit) ? 1 : 0;
  return mask;
};

/** The diagonal hatch over a warned pixel: two pixels in eight. */
export const hatched = (x: number, y: number): boolean => ((x + y) & 7) < 2;

const percent = (v: number) => Math.round((v * 1000) / 65535) / 10;

export type Density = {
  process: number[];
  total: number;
  spots: { plate: number; percent: number }[];
  finishing: { plate: number; percent: number }[];
  unknown: { plate: number; percent: number }[];
};

/** The densities of pixel `i`: the process plates and their total, then the spots, the finishing plates and those of unknown roles apart. */
export const densityAt = (planes: Uint16Array[], roles: (ShownRole | null)[], i: number): Density => {
  const process = planes.slice(0, 4).map((p) => percent(p[i]));
  const total = percent(planes.slice(0, 4).reduce((n, p) => n + p[i], 0));
  const rest = planes.slice(4).map((p, j) => ({ plate: j + 4, percent: percent(p[i]), role: roles[j + 4] ?? "spot" }));
  const kindOf = (r: ShownRole) => (r === "spot" || r === "white" ? "spots" : r === "unknown" ? "unknown" : "finishing");
  const of = (kind: ReturnType<typeof kindOf>) => rest.filter((r) => kindOf(r.role) === kind).map(({ plate, percent }) => ({ plate, percent }));
  return {
    process,
    total,
    spots: of("spots"),
    finishing: of("finishing"),
    unknown: of("unknown"),
  };
};

/** The overlay of the warning as RGBA: a red hatch over warned pixels, transparent elsewhere. */
export const warningLayer = (mask: Uint8Array, width: number): Uint8ClampedArray<ArrayBuffer> => {
  const out = new Uint8ClampedArray(mask.length * 4);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || !hatched(i % width, Math.floor(i / width))) continue;
    out.set([220, 0, 0, 255], i * 4);
  }
  return out;
};
