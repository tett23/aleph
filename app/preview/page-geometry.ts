// The placement of a page image in the form of shem's geometry-v1 (shem ADR 0088): the initial
// matrix from the PDF's default user space to the image's pixels, each entry a signed Q32.32
// integer in decimal. `shem render` does not print it, so Aleph computes the same matrix from the
// box and the dpi it asked shem to draw with, by shem ADR 0088's steps (docs/adr/0238).
import type { Rect } from "./layout-map.ts";

export type Rotation = 0 | 90 | 180 | 270;
export type PageGeometry = {
  pdfSha256: string; page: number; width: number; height: number;
  /** the box drawn, [left, bottom, right, top] in points */
  box: [number, number, number, number];
  userUnit: number; dpi: number; rotate: Rotation;
  /** [a, b, c, d, e, f]: (x, y) goes to (ax + cy + e, bx + dy + f) */
  matrix: [string, string, string, string, string, string];
};

const SP = 65536n;
const Q = 1n << 32n;

/** num / den rounded to the nearest integer, ties to even; den > 0. */
const roundHalfEven = (num: bigint, den: bigint): bigint => {
  let q = num / den;
  let r = num % den;
  if (r < 0n) { q -= 1n; r += den; }
  const twice = 2n * r;
  return twice > den || (twice === den && (q & 1n) === 1n) ? q + 1n : q;
};

const ceilDiv = (num: bigint, den: bigint): bigint => -roundDown(-num, den);
const roundDown = (num: bigint, den: bigint): bigint => {
  const q = num / den;
  return num % den !== 0n && num < 0n ? q - 1n : q;
};

/**
 * The geometry of a page drawn at a whole dpi from a box of the layout map (in points times 65536):
 * the corner of the box goes to the image's corner, turned clockwise by `rotate`, scaled by dpi / 72.
 */
export const geometryFor = ({ pdfSha256, page, box, dpi, rotate = 0 }: {
  pdfSha256: string; page: number; box: Rect; dpi: number; rotate?: Rotation;
}): PageGeometry => {
  const [x0, y0, x1, y1] = box.map(BigInt);
  const d = BigInt(Math.round(dpi));
  // every entry is n / (65536 × 72)
  const den = SP * 72n;
  const s = d * SP;
  const entries: Record<Rotation, bigint[]> = {
    0: [s, 0n, 0n, -s, -x0 * d, y1 * d],
    90: [0n, s, s, 0n, -y0 * d, -x0 * d],
    180: [-s, 0n, 0n, s, x1 * d, -y0 * d],
    270: [0n, -s, -s, 0n, y1 * d, x1 * d],
  };
  const matrix = entries[rotate].map((n) => String(roundHalfEven(n * Q, den))) as PageGeometry["matrix"];
  const across = rotate === 90 || rotate === 270;
  const w = ceilDiv((x1 - x0) * d, den);
  const h = ceilDiv((y1 - y0) * d, den);
  return {
    pdfSha256, page, width: Number(across ? h : w), height: Number(across ? w : h),
    box: [x0, y0, x1, y1].map((v) => Number(v) / 65536) as PageGeometry["box"],
    userUnit: 1, dpi: Number(d), rotate, matrix,
  };
};

const entries = (g: PageGeometry) => g.matrix.map((m) => Number(BigInt(m)) / 2 ** 32);

/** The image pixels of a rectangle of the table: its four corners, each divided by 65536, through the matrix. */
export const toImage = (g: PageGeometry, rect: Rect) => {
  const [a, b, c, d, e, f] = entries(g);
  const [l, bo, r, t] = rect.map((v) => v / 65536);
  const corners = [[l, bo], [r, bo], [l, t], [r, t]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
  const xs = corners.map((p) => p[0] + 0);
  const ys = corners.map((p) => p[1] + 0);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
};

/** The PDF place, times 65536 and not rounded, of an image pixel; null outside the box drawn (shem ADR 0088 I2). */
export const toPdf = (g: PageGeometry, x: number, y: number): [number, number] | null => {
  const [a, b, c, d, e, f] = entries(g);
  const det = a * d - b * c;
  if (det === 0) return null;
  const px = (d * (x - e) - c * (y - f)) / det;
  const py = (-b * (x - e) + a * (y - f)) / det;
  const [x0, y0, x1, y1] = g.box;
  if (px < x0 || px > x1 || py < y0 || py > y1) return null;
  return [px * 65536 + 0, py * 65536 + 0];
};
