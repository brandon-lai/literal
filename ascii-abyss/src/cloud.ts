import { BLACK_CUT, BUDGET, COLS, FAR, KEY_DIST, MAX_COPIES, NEAR, ROWS, TAKE, TAN_X, TAN_Y } from './config';
import { rng } from './rng';

/** A picture sampled to the cell grid: linear RGB and perceptual lightness per cell, row 0 at the top. */
export interface Grid {
  cols: number;
  rows: number;
  /** Linear-light RGB, 3 per cell. */
  rgb: Float32Array;
  /** Perceptual lightness 0..1 (sRGB-encoded luma), 1 per cell. */
  light: Float32Array;
}

/** The glyphs a picture is written in, darkest first, as atlas indices. */
export interface Ramp {
  glyphs: readonly number[];
}

/**
 * Per-instance attributes for one InstancedBufferGeometry. Every glyph sits on the ray from
 * the key camera through its cell; all motion is computed from these in the vertex shader.
 */
export interface Cloud {
  count: number;
  /** Ray origin per glyph: the key camera. */
  origin: Float32Array;
  /** Ray direction per glyph, scaled so its z is −1: position = origin + depth · ray. */
  ray: Float32Array;
  /** inverse depth at rest, drift amplitude (in inverse depth), drift cycles per take, drift phase. */
  motion: Float32Array;
  glyph: Float32Array;
  /** Linear RGB: each glyph carries a share of its cell's colour, and the shares add up to it. */
  color: Float32Array;
  /** Cells that carry glyphs, and cells skipped as black. */
  lit: number;
  skipped: number;
}

export interface CloudOptions {
  seed: number;
  budget?: number;
}

/** Centre of cell (c, r) in the key camera's normalised device coordinates. */
export function cellNdc(c: number, r: number): [number, number] {
  return [((2 * c + 1) / COLS) - 1, 1 - (2 * r + 1) / ROWS];
}

/** Drift moves a glyph along its own ray by at most this much inverse depth. */
const DRIFT = 0.0105;
const INV_NEAR = 1 / NEAR;
const INV_FAR = 1 / FAR;

/** How a cell's lightness picks its glyph and colour level. Kept apart so the tests can use it. */
export function shade(light: number, rampLength: number): { step: number; level: number } {
  const step = Math.min(rampLength - 1, Math.max(0, Math.round(Math.pow(light, 0.85) * (rampLength - 1))));
  // The glyph's ink already darkens dim cells, so the colour itself is lifted a little.
  const level = Math.pow(light, 0.55);
  return { step, level };
}

export function buildCloud(grid: Grid, ramp: Ramp, opts: CloudOptions): Cloud {
  const { cols, rows, rgb, light } = grid;
  const random = rng(opts.seed);
  const budget = opts.budget ?? BUDGET;
  const n = cols * rows;

  // Brighter cells get more glyphs: off-axis the cloud is densest where the picture is bright.
  const weight = new Float32Array(n);
  let total = 0;
  let lit = 0;
  for (let i = 0; i < n; i++) {
    if (light[i] < BLACK_CUT) continue;
    weight[i] = 0.3 + light[i];
    total += weight[i];
    lit++;
  }
  const copies = new Uint8Array(n);
  let count = 0;
  const scale = total > 0 ? budget / total : 0;
  for (let i = 0; i < n; i++) {
    if (weight[i] === 0) continue;
    const want = weight[i] * scale;
    const k = Math.max(1, Math.min(MAX_COPIES, Math.floor(want) + (random() < want - Math.floor(want) ? 1 : 0)));
    copies[i] = k;
    count += k;
  }

  const origin = new Float32Array(count * 3);
  const ray = new Float32Array(count * 3);
  const motion = new Float32Array(count * 4);
  const glyph = new Float32Array(count);
  const color = new Float32Array(count * 3);
  const share = new Float64Array(MAX_COPIES);
  let j = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const k = copies[i];
      if (!k) continue;
      const [x, y] = cellNdc(c, r);
      const { step, level } = shade(light[i], ramp.glyphs.length);
      const g = ramp.glyphs[step];
      // Colour: the cell's hue at the lifted level, shared out between its k glyphs.
      const m = Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], 1e-6);
      const lin = srgbToLinear(level);
      const cr = (rgb[i * 3] / m) * lin;
      const cg = (rgb[i * 3 + 1] / m) * lin;
      const cb = (rgb[i * 3 + 2] / m) * lin;
      // Uneven shares that still sum to one: off-axis a few glyphs glint and most are dust,
      // and from the key view they add back up to exactly the cell.
      let sum = 0;
      for (let q = 0; q < k; q++) sum += (share[q] = -Math.log(1 - random() * 0.999));
      for (let q = 0; q < k; q++, j++) {
        const w = share[q] / sum;
        origin[j * 3 + 2] = KEY_DIST;
        ray[j * 3] = x * TAN_X;
        ray[j * 3 + 1] = y * TAN_Y;
        ray[j * 3 + 2] = -1;
        const amp = DRIFT * (0.45 + 0.55 * random());
        // Uniform in inverse depth, so off-axis a cell's glyphs spread evenly into a streak.
        const inv = INV_FAR + amp + random() * (INV_NEAR - INV_FAR - 2 * amp);
        motion[j * 4] = inv;
        motion[j * 4 + 1] = amp;
        motion[j * 4 + 2] = 1 + Math.floor(random() * 3);
        motion[j * 4 + 3] = random() * Math.PI * 2;
        glyph[j] = g;
        color[j * 3] = cr * w;
        color[j * 3 + 1] = cg * w;
        color[j * 3 + 2] = cb * w;
      }
    }
  }
  return { count, origin, ray, motion, glyph, color, lit, skipped: n - lit };
}

/** Where glyph j of a cloud is at time t (seconds into the take), in world units. */
export function glyphPosition(cloud: Cloud, j: number, t: number): [number, number, number] {
  const inv = cloud.motion[j * 4] + cloud.motion[j * 4 + 1] * Math.sin((2 * Math.PI * cloud.motion[j * 4 + 2] * t) / TAKE + cloud.motion[j * 4 + 3]);
  const z = 1 / inv;
  const o = cloud.origin;
  return [o[j * 3] + cloud.ray[j * 3] * z, o[j * 3 + 1] + cloud.ray[j * 3 + 1] * z, o[j * 3 + 2] + cloud.ray[j * 3 + 2] * z];
}

export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}
