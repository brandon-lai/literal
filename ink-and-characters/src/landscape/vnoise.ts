import { Rng } from './rng';

/*
 * Fractal value noise in [0, 0.9375): four octaves of a seeded lattice of uniform
 * values, each half the amplitude and twice the frequency of the one before, blended
 * with a cosine. Its spread (mean near 0.47, rarely below 0.2 or above 0.75) is what
 * the shape rules borrowed from shan-shui-inf expect, such as "trees where noise³ is
 * under 0.1". Written for this piece.
 */
export class ValueNoise {
  private readonly values = new Float64Array(256);
  private readonly perm = new Uint8Array(512);

  constructor(rng: Rng) {
    const p = new Uint8Array(256);
    // Stratified, so every seed has the same spread and the thresholds mean the same.
    for (let i = 0; i < 256; i++) {
      p[i] = i;
      this.values[i] = (i + rng.next()) / 256;
    }
    for (let i = 255; i > 0; i--) {
      const j = rng.int(i + 1);
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  private at(x: number, y: number, z: number): number {
    const p = this.perm;
    return this.values[p[p[p[x & 255] + (y & 255)] + (z & 255)]];
  }

  private octave(x: number, y: number, z: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const u = 0.5 - 0.5 * Math.cos((x - xi) * Math.PI);
    const v = 0.5 - 0.5 * Math.cos((y - yi) * Math.PI);
    const w = 0.5 - 0.5 * Math.cos((z - zi) * Math.PI);
    const a = this.at(xi, yi, zi) + u * (this.at(xi + 1, yi, zi) - this.at(xi, yi, zi));
    const b = this.at(xi, yi + 1, zi) + u * (this.at(xi + 1, yi + 1, zi) - this.at(xi, yi + 1, zi));
    const c = this.at(xi, yi, zi + 1) + u * (this.at(xi + 1, yi, zi + 1) - this.at(xi, yi, zi + 1));
    const d = this.at(xi, yi + 1, zi + 1) + u * (this.at(xi + 1, yi + 1, zi + 1) - this.at(xi, yi + 1, zi + 1));
    const ab = a + v * (b - a);
    const cd = c + v * (d - c);
    return ab + w * (cd - ab);
  }

  noise(x: number, y = 0, z = 0): number {
    // Negative coordinates fold onto the lattice like positive ones.
    const ox = 4096;
    let sum = 0;
    let amp = 0.5;
    let f = 1;
    for (let o = 0; o < 4; o++) {
      sum += amp * this.octave(x * f + ox, y * f + ox, z * f + ox);
      amp *= 0.5;
      f *= 2;
    }
    return sum;
  }
}

/**
 * Stretch a list of samples so it starts and ends on the same value, then rescale it to
 * [0, 1], so a closed outline built from it has no seam.
 */
export function closeLoop(ns: number[]): number[] {
  const n = ns.length;
  const diff = ns[n - 1] - ns[0];
  const out = ns.map((v, i) => v + (diff * (n - 1 - i)) / (n - 1));
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of out) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const span = hi - lo || 1;
  return out.map((v) => (v - lo) / span);
}
