// The finish surface (docs/adr/0243): the height plate in micrometres, its normals by
// central differences, a varnish gloss and a relief shade. An estimate for the eye only:
// it never enters the proof PNG, the separations or the warning.

export type Vec3 = [number, number, number];

/** The distance between pixel centres, in micrometres. */
export const pitchUm = (dpi: number): number => 25400 / dpi;

/** The height plate's densities as heights from 0 to maxUm. */
export const heightsUm = (samples: Uint16Array, maxUm: number): Float64Array =>
  Float64Array.from(samples, (v) => (v / 65535) * maxUm);

/** ∂h/∂x and ∂h/∂y: central differences inside, one-sided at the edges, 0 along an axis of one pixel. */
export const gradients = (h: Float64Array, width: number, height: number, pitch: number): { dx: Float64Array; dy: Float64Array } => {
  const dx = new Float64Array(width * height);
  const dy = new Float64Array(width * height);
  const diff = (a: number, b: number, steps: number) => (h[b] - h[a]) / (steps * pitch);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (width > 1) dx[i] = x === 0 ? diff(i, i + 1, 1) : x === width - 1 ? diff(i - 1, i, 1) : diff(i - 1, i + 1, 2);
      if (height > 1) dy[i] = y === 0 ? diff(i, i + width, 1) : y === height - 1 ? diff(i - width, i, 1) : diff(i - width, i + width, 2);
    }
  }
  return { dx, dy };
};

const unit = (v: Vec3): Vec3 => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** normalize(−∂h/∂x, −∂h/∂y, 1). */
export const normal = (dx: number, dy: number): Vec3 => unit([-dx, -dy, 1]);

/** The direction to the light from its azimuth and its elevation, in degrees. */
export const lightVector = (azimuth: number, elevation: number): Vec3 => {
  const a = (azimuth * Math.PI) / 180;
  const e = (elevation * Math.PI) / 180;
  return unit([Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)]);
};

const VIEW: Vec3 = [0, 0, 1];
const FLAT: Vec3 = [0, 0, 1];

/** The positive part of N·H to the 32nd power, in proportion to the varnish density (0 to 1). */
export const gloss = (n: Vec3, light: Vec3, varnish: number): number => {
  const half = unit([light[0] + VIEW[0], light[1] + VIEW[1], light[2] + VIEW[2]]);
  return Math.max(0, dot(n, half)) ** 32 * varnish;
};

/** The relief shade without varnish: the positive part of N·L. */
export const shade = (n: Vec3, light: Vec3): number => Math.max(0, dot(n, light));

export type FinishInput = {
  width: number;
  height: number;
  dpi: number;
  /** The height plate and its maxUm, when plates.json names one. */
  relief: { samples: Uint16Array; maxUm: number } | null;
  /** The varnish plates; their densities add up, at most 1. */
  varnish: Uint16Array[];
  light: Vec3;
};

/**
 * The overlay as RGBA: white with the gloss as its alpha over varnish; elsewhere, on the
 * slopes of the height plate, the shade against a flat sheet as black or white.
 */
export const finishLayer = (f: FinishInput): Uint8ClampedArray<ArrayBuffer> => {
  const count = f.width * f.height;
  const out = new Uint8ClampedArray(count * 4);
  const g = f.relief
    ? gradients(heightsUm(f.relief.samples, f.relief.maxUm), f.width, f.height, pitchUm(f.dpi))
    : null;
  for (let i = 0; i < count; i++) {
    const n: Vec3 = g ? normal(g.dx[i], g.dy[i]) : [0, 0, 1];
    const varnish = Math.min(1, f.varnish.reduce((s, p) => s + p[i] / 65535, 0));
    if (varnish > 0) out.set([255, 255, 255, Math.round(255 * gloss(n, f.light, varnish))], i * 4);
    else if (g && (g.dx[i] !== 0 || g.dy[i] !== 0)) {
      // the slope against a flat sheet under the same light: darker away from it, lighter towards it
      const r = shade(n, f.light) / Math.max(1e-6, shade(FLAT, f.light));
      out.set(r < 1 ? [0, 0, 0, Math.round(255 * (1 - r))] : [255, 255, 255, Math.round(255 * Math.min(1, r - 1))], i * 4);
    }
  }
  return out;
};
