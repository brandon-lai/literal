import { KEY_DIST, NEAR, TAKE, TAN_X, TAN_Y } from '../config';
import type { Grid } from '../cloud';
import { rng } from '../rng';

/** Glyphs that belong to no picture: each flies its own closed loop through the void. */
export interface Strays {
  count: number;
  center: Float32Array;
  radius: Float32Array;
  freq: Float32Array;
  phase: Float32Array;
  size: Float32Array;
  glyph: Float32Array;
  color: Float32Array;
}

export function buildStrays(count: number, glyphs: readonly number[], seed: number): Strays {
  const random = rng(seed ^ 0x5157a7);
  const s: Strays = {
    count,
    center: new Float32Array(count * 3),
    radius: new Float32Array(count * 3),
    freq: new Float32Array(count * 3),
    phase: new Float32Array(count * 3),
    size: new Float32Array(count),
    glyph: new Float32Array(count),
    color: new Float32Array(count * 3),
  };
  for (let i = 0; i < count; i++) {
    // Somewhere in and around the cloud, which runs from z = KEY_DIST − NEAR back to z = −20.
    const depth = NEAR * 0.6 + random() * 26;
    const z = KEY_DIST - depth;
    s.center[i * 3] = (random() * 2 - 1) * depth * TAN_X * 1.6;
    s.center[i * 3 + 1] = (random() * 2 - 1) * depth * TAN_Y * 1.3;
    s.center[i * 3 + 2] = z;
    for (let a = 0; a < 3; a++) {
      s.radius[i * 3 + a] = (0.6 + random() * 2.6) * (a === 2 ? 1.6 : 1);
      // Whole cycles per take, so every stray is back where it started when the take loops.
      s.freq[i * 3 + a] = (random() < 0.5 ? -1 : 1) * (1 + Math.floor(random() * 2));
      s.phase[i * 3 + a] = random() * Math.PI * 2;
    }
    s.size[i] = 0.03 + Math.pow(random(), 3) * 0.1;
    s.glyph[i] = glyphs[Math.floor(random() * glyphs.length)];
  }
  return s;
}

/** Colour the strays from the picture, so they look like dust from the same light. */
export function tintStrays(s: Strays, grid: Grid, seed: number): void {
  const random = rng(seed ^ 0x7ea5);
  const lit: number[] = [];
  for (let i = 0; i < grid.light.length; i++) if (grid.light[i] > 0.35) lit.push(i);
  for (let i = 0; i < s.count; i++) {
    let r = 0.85;
    let g = 0.8;
    let b = 0.7;
    if (lit.length) {
      const c = lit[Math.floor(random() * lit.length)];
      const m = Math.max(grid.rgb[c * 3], grid.rgb[c * 3 + 1], grid.rgb[c * 3 + 2], 1e-6);
      // Half the picture's hue, half the warm white of a projector beam.
      r = 0.5 * (grid.rgb[c * 3] / m) + 0.5 * 1.0;
      g = 0.5 * (grid.rgb[c * 3 + 1] / m) + 0.5 * 0.9;
      b = 0.5 * (grid.rgb[c * 3 + 2] / m) + 0.5 * 0.75;
    }
    // Mostly faint dust, with the odd bright mote.
    const k = 0.08 + Math.pow(random(), 2.5) * 0.5;
    s.color[i * 3] = r * k;
    s.color[i * 3 + 1] = g * k;
    s.color[i * 3 + 2] = b * k;
  }
}

/** Unused by the shader; kept so tests can follow a stray. */
export function strayPosition(s: Strays, i: number, t: number): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    out[a] = s.center[i * 3 + a] + s.radius[i * 3 + a] * Math.sin((2 * Math.PI * s.freq[i * 3 + a] * t) / TAKE + s.phase[i * 3 + a]);
  }
  return out;
}
