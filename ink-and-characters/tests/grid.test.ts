import { describe, expect, test } from 'vitest';
import { composeScene } from '../src/landscape/compose';
import { Rng } from '../src/landscape/rng';
import { H } from '../src/landscape/types';

/*
 * No visible grid, measured. A grid shows up in the structure factor
 * S(k) = |Σ exp(i k·r)|² / n as Bragg peaks whose height grows with n; scattered
 * points stay near 1 at every k. We scan S(k) over every wave vector from half to
 * twice the median glyph spacing's frequency, in square windows across the painting.
 *
 * A grid is periodic in two directions. A brush stroke is a line of characters, so it
 * is coherent across its own direction too (a single straight row gives a sheet of high
 * S(k) perpendicular to it), and the river's level lines and a peak's parallel texture
 * strokes would score as order if one peak were enough. So a window's order is its
 * strongest peak at least 30° away from its strongest peak overall: lattices, square or
 * hexagonal, have one there as tall as the first; rows of strokes don't.
 */

type P = readonly [number, number];
const WIN = 0.16;
const MIN_POINTS = 90;
/**
 * The scan visits about 72·(size / spacing)² wave vectors for each of a window's n
 * glyphs. A window that would cost more than this is judged on a smaller square at its
 * centre of mass, where the glyphs keep their density: S/n doesn't depend on the size.
 */
const BUDGET = 2.5e7;

function medianNearest(points: readonly P[]): number {
  const s = [...points].sort((a, b) => a[0] - b[0]);
  const d: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let best = Infinity;
    for (let j = i + 1; j < s.length && (s[j][0] - s[i][0]) ** 2 < best; j++) {
      best = Math.min(best, (s[j][0] - s[i][0]) ** 2 + (s[j][1] - s[i][1]) ** 2);
    }
    for (let j = i - 1; j >= 0 && (s[i][0] - s[j][0]) ** 2 < best; j--) {
      best = Math.min(best, (s[j][0] - s[i][0]) ** 2 + (s[j][1] - s[i][1]) ** 2);
    }
    d.push(Math.sqrt(best));
  }
  d.sort((a, b) => a - b);
  return d[d.length >> 1];
}

/**
 * Over the annulus 0.5·k0 ≤ |k| ≤ 2·k0, where k0 = 2π / spacing: the largest S(k), and
 * the largest at least 30° from that one's direction.
 */
function peakStructure(points: readonly P[], size = WIN): { first: number; second: number } {
  const n = points.length;
  const k0 = (2 * Math.PI) / medianNearest(points);
  const kmin = 0.5 * k0;
  const kmax = 2 * k0;
  const dk = Math.PI / size / 1.5;
  const steps = Math.ceil(kmax / dk);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const wr = new Float64Array(n);
  const wi = new Float64Array(n);
  const ss: number[] = [];
  const as: number[] = [];
  // S(k) = S(-k), so the half plane ky ≥ 0 covers every direction.
  for (let iy = 0; iy <= steps; iy++) {
    const ky = iy * dk;
    const kx0 = -steps * dk;
    for (let j = 0; j < n; j++) {
      const phi = kx0 * points[j][0] + ky * points[j][1];
      re[j] = Math.cos(phi);
      im[j] = Math.sin(phi);
      wr[j] = Math.cos(dk * points[j][0]);
      wi[j] = Math.sin(dk * points[j][0]);
    }
    for (let ix = -steps; ix <= steps; ix++) {
      const kx = ix * dk;
      const k = Math.hypot(kx, ky);
      let sr = 0;
      let si = 0;
      for (let j = 0; j < n; j++) {
        sr += re[j];
        si += im[j];
        const r = re[j] * wr[j] - im[j] * wi[j];
        im[j] = re[j] * wi[j] + im[j] * wr[j];
        re[j] = r;
      }
      if (k < kmin || k > kmax) continue;
      ss.push((sr * sr + si * si) / n);
      as.push(Math.atan2(ky, kx));
    }
  }
  let top = 0;
  for (let i = 1; i < ss.length; i++) if (ss[i] > ss[top]) top = i;
  let second = 0;
  for (let i = 0; i < ss.length; i++) {
    const da = Math.abs(as[i] - as[top]);
    if (Math.min(da, Math.PI - da) >= Math.PI / 6 && ss[i] > second) second = ss[i];
  }
  return { first: ss[top], second };
}

/** Square windows over the painting, each holding enough glyphs to judge. */
function windows(points: readonly P[]): Win[] {
  const out: Win[] = [];
  for (let y = 0; y + WIN <= H + 1e-9; y += WIN / 2) {
    for (let x = 0; x + WIN <= 1 + 1e-9; x += WIN / 2) {
      const w = points.filter((p) => p[0] >= x && p[0] < x + WIN && p[1] >= y && p[1] < y + WIN);
      if (w.length < MIN_POINTS) continue;
      const d = medianNearest(w);
      const size = Math.pow((BUDGET * d * d * WIN * WIN) / (72 * w.length), 0.25);
      if (size >= WIN) {
        out.push({ pts: w, size: WIN });
        continue;
      }
      const half = size / 2;
      const cx = clamp(w.reduce((a, p) => a + p[0], 0) / w.length, x + half, x + WIN - half);
      const cy = clamp(w.reduce((a, p) => a + p[1], 0) / w.length, y + half, y + WIN - half);
      const sub = w.filter((p) => Math.abs(p[0] - cx) < half && Math.abs(p[1] - cy) < half);
      if (sub.length >= MIN_POINTS) out.push({ pts: sub, size });
    }
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const positions = (seed: string): P[] => composeScene(seed).glyphs.map((g) => [g.x, g.y] as const);

/*
 * Order is the second direction's S / n per window: the share of glyphs moving in step
 * at one wave vector. Calibrated on three seeds: this placement has a median of 0.033
 * to 0.036 and a worst window of 0.16, while a character grid scores 0.99, a square
 * lattice with 15% jitter 0.36, with 20% jitter 0.17 and a hexagonal one 0.10.
 */
const MEDIAN_BAR = 0.07;
const WORST_BAR = 0.25;

interface Win {
  pts: P[];
  size: number;
}

function order(wins: readonly Win[]): { median: number; worst: number } {
  const r = wins.map((w) => peakStructure(w.pts, w.size).second / w.pts.length).sort((a, b) => a - b);
  return { median: r[r.length >> 1], worst: r[r.length - 1] };
}

/** A jittered lattice (square or hexagonal) at the window's own spacing and glyph count. */
function lattice({ pts: w, size }: Win, rng: Rng, jitter: number, hex: boolean): Win {
  const d = medianNearest(w);
  const cx = w.reduce((a, p) => a + p[0], 0) / w.length;
  const cy = w.reduce((a, p) => a + p[1], 0) / w.length;
  const a = rng.range(0, Math.PI);
  const all: P[] = [];
  const span = Math.ceil(size / d);
  for (let i = -span; i <= span; i++) {
    for (let j = -span; j <= span; j++) {
      const u = (hex ? i + 0.5 * (j & 1) : i) * d + rng.normal() * jitter * d;
      const v = j * d * (hex ? Math.sqrt(3) / 2 : 1) + rng.normal() * jitter * d;
      const x = cx + u * Math.cos(a) - v * Math.sin(a);
      const y = cy + u * Math.sin(a) + v * Math.cos(a);
      if (Math.abs(x - cx) < size / 2 && Math.abs(y - cy) < size / 2) all.push([x, y]);
    }
  }
  return { pts: all.filter(() => rng.chance(w.length / all.length)), size };
}

/** The same glyphs pulled onto a character grid, the way ASCII art places them. */
function snapped({ pts: w, size }: Win): Win {
  const d = medianNearest(w) * 1.15;
  const cells = new Map<string, P>();
  for (const [x, y] of w) {
    const ix = Math.round(x / d);
    const iy = Math.round(y / d);
    cells.set(`${ix},${iy}`, [ix * d, iy * d]);
  }
  return { pts: [...cells.values()], size };
}

describe('no visible grid', () => {
  test.each(['grid-0', 'grid-1', 'grid-2'])('seed %s has no lattice order anywhere', (seed) => {
    const wins = windows(positions(seed));
    expect(wins.length).toBeGreaterThan(20);
    const o = order(wins);
    console.log(`${seed}: ${wins.length} windows, S/n median ${o.median.toFixed(3)}, worst ${o.worst.toFixed(3)}`);
    expect(o.median).toBeLessThan(MEDIAN_BAR);
    expect(o.worst).toBeLessThan(WORST_BAR);
  }, 180_000);

  test('flags deliberate grids at the same spacing and density', () => {
    const wins = windows(positions('grid-0'));
    const rng = new Rng('lattice', 'control');
    const grids = {
      'character grid': wins.map(snapped),
      'square lattice, 15% jitter': wins.map((w) => lattice(w, rng, 0.15, false)),
      'square lattice, 20% jitter': wins.map((w) => lattice(w, rng, 0.2, false)),
      'hexagonal lattice, 20% jitter': wins.map((w) => lattice(w, rng, 0.2, true)),
    };
    for (const [name, g] of Object.entries(grids)) {
      const o = order(g);
      console.log(`${name}: S/n median ${o.median.toFixed(3)}, worst ${o.worst.toFixed(3)}`);
      expect(o.median, name).toBeGreaterThan(MEDIAN_BAR);
    }
    expect(order(grids['character grid']).worst).toBeGreaterThan(WORST_BAR);
  }, 180_000);
});
