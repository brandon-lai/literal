import { Rng } from './rng';

/**
 * Variable-radius Poisson-disk placement on a spatial hash. Each glyph claims a
 * disc of radius r (half its spacing); two discs may not overlap. Points come from
 * variable-radius dart throwing (stipple) or from jittered chains along brush
 * paths, so there is no lattice anywhere for the eye to find.
 */
export class Placer {
  private grid = new Map<number, number[]>();
  private xs: number[] = [];
  private ys: number[] = [];
  private rs: number[] = [];
  private rmax = 0;

  constructor(private readonly cell = 0.01) {}

  private key(ix: number, iy: number): number {
    return (ix + 2048) * 4096 + (iy + 2048);
  }

  fits(x: number, y: number, r: number): boolean {
    const reach = r + this.rmax;
    const c = this.cell;
    const x0 = Math.floor((x - reach) / c);
    const x1 = Math.floor((x + reach) / c);
    const y0 = Math.floor((y - reach) / c);
    const y1 = Math.floor((y + reach) / c);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        const bucket = this.grid.get(this.key(ix, iy));
        if (!bucket) continue;
        for (const j of bucket) {
          const dx = this.xs[j] - x;
          const dy = this.ys[j] - y;
          const rr = this.rs[j] + r;
          if (dx * dx + dy * dy < rr * rr) return false;
        }
      }
    }
    return true;
  }

  add(x: number, y: number, r: number): void {
    const i = this.xs.length;
    this.xs.push(x);
    this.ys.push(y);
    this.rs.push(r);
    if (r > this.rmax) this.rmax = r;
    const k = this.key(Math.floor(x / this.cell), Math.floor(y / this.cell));
    const bucket = this.grid.get(k);
    if (bucket) bucket.push(i);
    else this.grid.set(k, [i]);
  }

  tryAdd(x: number, y: number, r: number): boolean {
    if (!this.fits(x, y, r)) return false;
    this.add(x, y, r);
    return true;
  }
}

export interface StippleSpec {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Em size of the glyphs. At full ink they sit 0.72 em apart, so neighbours touch. */
  size: number;
  /** Ink density at a point, 0 to about 1.4. */
  ink: (x: number, y: number) => number;
  /** Below this density the paper stays bare. */
  floor?: number;
  /** Darts per full-ink disc; more darts pack closer to the maximal spacing. */
  tries?: number;
  place: (x: number, y: number, ink: number) => void;
}

/**
 * Variable-radius Poisson disc. Spacing shrinks with the square root of the ink
 * density, so the number of glyphs per area follows the density map: dark areas
 * pack tightly and washes stay sparse. (Accepting darts with probability equal to
 * the density does not do this: with enough darts every region saturates at the
 * same packing and the modulation is lost.)
 */
export function stipple(placer: Placer, rng: Rng, spec: StippleSpec): void {
  const floor = spec.floor ?? 0.15;
  const r0 = spec.size * 0.36;
  const area = (spec.x1 - spec.x0) * (spec.y1 - spec.y0);
  const n = Math.ceil((area / (Math.PI * r0 * r0)) * (spec.tries ?? 2.5));
  for (let i = 0; i < n; i++) {
    const x = spec.x0 + (spec.x1 - spec.x0) * rng.next();
    const y = spec.y0 + (spec.y1 - spec.y0) * rng.next();
    const d = spec.ink(x, y);
    if (!(d >= floor)) continue;
    const r = r0 / Math.sqrt(Math.min(d, 1.4));
    if (placer.tryAdd(x, y, r)) spec.place(x, y, d);
  }
}

export type Pt = readonly [number, number];

/** Arc-length samples along a polyline: positions and unit tangents. */
export function walk(points: readonly Pt[], step: (s: number) => number, rng: Rng, jitter = 0.25) {
  const out: { x: number; y: number; tx: number; ty: number; s: number }[] = [];
  const seg: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    seg.push(seg[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const total = seg[seg.length - 1];
  let s = step(0) * rng.range(0, 1);
  let k = 1;
  while (s < total && k < points.length) {
    while (k < points.length - 1 && seg[k] < s) k++;
    const a = points[k - 1];
    const b = points[k];
    const len = seg[k] - seg[k - 1] || 1e-9;
    const t = Math.min(1, Math.max(0, (s - seg[k - 1]) / len));
    out.push({ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, tx: (b[0] - a[0]) / len, ty: (b[1] - a[1]) / len, s: s / total });
    s += step(s / total) * (1 + jitter * (rng.next() * 2 - 1));
  }
  return out;
}
