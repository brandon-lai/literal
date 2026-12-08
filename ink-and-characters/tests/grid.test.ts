import { describe, expect, test } from 'vitest';
import { composeScene } from '../src/landscape/compose';
import { Rng } from '../src/landscape/rng';
import { H } from '../src/landscape/types';

/*
 * No visible grid, measured. A grid shows up in the structure factor
 * S(k) = |Σ exp(i k·r)|² / n as Bragg peaks whose height grows with n; scattered
 * points stay near 1 at every k. We scan S(k) over every wave vector from half to
 * twice the mean glyph spacing's frequency, in square windows across the painting.
 */

type P = readonly [number, number];
const WIN = 0.16;
const MIN_POINTS = 90;

function medianNearest(points: readonly P[]): number {
  const d: number[] = [];
  for (let i = 0; i < points.length; i++) {
    let best = Infinity;
    for (let j = 0; j < points.length; j++) {
      if (i === j) continue;
      const dx = points[i][0] - points[j][0];
      const dy = points[i][1] - points[j][1];
      const q = dx * dx + dy * dy;
      if (q < best) best = q;
    }
    d.push(Math.sqrt(best));
  }
  d.sort((a, b) => a - b);
  return d[d.length >> 1];
}

/** The largest S(k) over the annulus 0.5·k0 ≤ |k| ≤ 2·k0, where k0 = 2π / spacing. */
function peakStructure(points: readonly P[], size = WIN): number {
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
  let peak = 0;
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
      const s = (sr * sr + si * si) / n;
      if (s > peak) peak = s;
    }
  }
  return peak;
}

/** Square windows over the painting, each holding enough glyphs to judge. */
function windows(points: readonly P[]): P[][] {
  const out: P[][] = [];
  for (let y = 0; y + WIN <= H + 1e-9; y += WIN / 2) {
    for (let x = 0; x + WIN <= 1 + 1e-9; x += WIN / 2) {
      const w = points.filter((p) => p[0] >= x && p[0] < x + WIN && p[1] >= y && p[1] < y + WIN);
      if (w.length >= MIN_POINTS) out.push(w);
    }
  }
  return out;
}

const positions = (seed: string): P[] => composeScene(seed).glyphs.map((g) => [g.x, g.y] as const);

/*
 * Order is S_max / n per window: the share of glyphs moving in step at one wave vector.
 * Calibrated on three seeds: this placement has a median of 0.063 to 0.065 and a worst
 * window of 0.18, while a character grid scores 0.99, a square lattice with 20% jitter
 * 0.21 and a hexagonal one 0.14.
 */
const MEDIAN_BAR = 0.085;
const WORST_BAR = 0.25;

function order(wins: readonly (readonly P[])[]): { median: number; worst: number } {
  const r = wins.map((w) => peakStructure(w) / w.length).sort((a, b) => a - b);
  return { median: r[r.length >> 1], worst: r[r.length - 1] };
}

/** A jittered lattice (square or hexagonal) at the window's own spacing and glyph count. */
function lattice(w: readonly P[], rng: Rng, jitter: number, hex: boolean): P[] {
  const d = medianNearest(w);
  const cx = w.reduce((a, p) => a + p[0], 0) / w.length;
  const cy = w.reduce((a, p) => a + p[1], 0) / w.length;
  const a = rng.range(0, Math.PI);
  const all: P[] = [];
  for (let i = -16; i <= 16; i++) {
    for (let j = -16; j <= 16; j++) {
      const u = (hex ? i + 0.5 * (j & 1) : i) * d + rng.normal() * jitter * d;
      const v = j * d * (hex ? Math.sqrt(3) / 2 : 1) + rng.normal() * jitter * d;
      const x = cx + u * Math.cos(a) - v * Math.sin(a);
      const y = cy + u * Math.sin(a) + v * Math.cos(a);
      if (Math.abs(x - cx) < WIN / 2 && Math.abs(y - cy) < WIN / 2) all.push([x, y]);
    }
  }
  return all.filter(() => rng.chance(w.length / all.length));
}

/** The same glyphs pulled onto a character grid, the way ASCII art places them. */
function snapped(w: readonly P[]): P[] {
  const d = medianNearest(w) * 1.15;
  const cells = new Map<string, P>();
  for (const [x, y] of w) {
    const ix = Math.round(x / d);
    const iy = Math.round(y / d);
    cells.set(`${ix},${iy}`, [ix * d, iy * d]);
  }
  return [...cells.values()];
}

describe('no visible grid', () => {
  test.each(['grid-0', 'grid-1', 'grid-2'])('seed %s has no lattice order anywhere', (seed) => {
    const wins = windows(positions(seed));
    expect(wins.length).toBeGreaterThan(20);
    const o = order(wins);
    console.log(`${seed}: ${wins.length} windows, S/n median ${o.median.toFixed(3)}, worst ${o.worst.toFixed(3)}`);
    expect(o.median).toBeLessThan(MEDIAN_BAR);
    expect(o.worst).toBeLessThan(WORST_BAR);
  }, 30_000);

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
  }, 30_000);
});
