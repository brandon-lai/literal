import { SHIMMER } from './rows';
import { smoothstep } from './noise';
import { Anim, type Glyph, type Landmarks, type Raster } from './types';
import { occDepth } from './world';

/*
 * Every motion is a pure function of the glyph and the time, mirrored line for line
 * by the vertex shader in render/shaders.ts. Hover picking and the tests use this copy.
 */

export interface Pose {
  x: number;
  y: number;
  rot: number;
  /** Visibility from 0 to 1, for glyphs that fade at the ends of their path. */
  alpha: number;
}

const TAU = Math.PI * 2;

export function wrap(v: number, lo: number, hi: number): number {
  const span = hi - lo;
  return lo + ((((v - lo) % span) + span) % span);
}

/** The waterfall's centre at height y, interpolated from the sampled path. */
export function fallX(path: Landmarks['fallPath'], y: number): number {
  const n = path.xs.length - 1;
  const u = Math.min(n, Math.max(0, ((y - path.y0) / (path.y1 - path.y0)) * n));
  const i = Math.min(n - 1, Math.floor(u));
  const f = u - i;
  return path.xs[i] + (path.xs[i + 1] - path.xs[i]) * f;
}

/** Which two of 水 波 流 a shimmering glyph shows, and how far it has crossed from a to b. */
export function shimmerState(phase: number, rate: number, t: number): { a: number; b: number; mix: number } {
  const u = phase * 3 + t * rate;
  const i = Math.floor(u);
  const f = u - i;
  const a = ((i % 3) + 3) % 3;
  return { a, b: (a + 1) % 3, mix: smoothstep(0.65, 1, f) };
}

/** The character a glyph shows at time t. Only river glyphs change; everything else keeps its own. */
export function charAt(g: Glyph, t: number): string {
  if (g.anim !== Anim.Shimmer) return g.char;
  const s = shimmerState(g.p[0], g.p[1], t);
  return SHIMMER[s.mix < 0.5 ? s.a : s.b];
}

/**
 * Where a glyph is at time t. With the scene's depth texture, a glyph that moves also
 * fades behind any nearer form it passes, as the vertex shader does.
 */
export function pose(g: Glyph, t: number, lm: Landmarks, occ?: Raster): Pose {
  const p = moved(g, t, lm);
  if (occ && g.anim !== Anim.Static && g.anim !== Anim.Shimmer) {
    p.alpha *= 1 - smoothstep(0.004, 0.012, occDepth(occ, p.x, p.y) - g.depth);
  }
  return p;
}

function moved(g: Glyph, t: number, lm: Landmarks): Pose {
  const [p0, p1, p2, p3] = g.p;
  switch (g.anim) {
    case Anim.Drift: {
      // p = [speed, left, right, phase]: slides sideways, wrapping, fading at both ends.
      const x = wrap(g.x + p0 * t, p1, p2);
      const alpha = smoothstep(p1, p1 + 0.06, x) * (1 - smoothstep(p2 - 0.06, p2, x));
      return { x, y: g.y + 0.0018 * Math.sin(t * 0.37 + p3), rot: g.rot, alpha };
    }
    case Anim.Stream: {
      // p = [speed, top, bottom, path]: falls and wraps, fading in at the lip and out at the foot.
      const y = p1 + wrap(g.y - p1 + p0 * t, 0, p2 - p1);
      const x = p3 > 0.5 ? g.x + fallX(lm.fallPath, y) - fallX(lm.fallPath, g.y) : g.x;
      const alpha = smoothstep(p1, p1 + 0.02, y) * (1 - smoothstep(p2 - 0.03, p2, y));
      return { x, y, rot: g.rot, alpha };
    }
    case Anim.Bob: {
      // p = [amplitude, frequency, phase, roll].
      const w = TAU * p1 * t + p2;
      return { x: g.x, y: g.y + p0 * Math.sin(w), rot: g.rot + p3 * Math.sin(w + 0.9), alpha: 1 };
    }
    case Anim.Fly: {
      // p = [speed, lift, frequency, phase]: crosses the sky and comes round again.
      const x = wrap(g.x + p0 * t, -0.05, 1.05);
      return { x, y: g.y + p1 * Math.sin(p2 * t + p3), rot: g.rot, alpha: 1 };
    }
    default:
      return { x: g.x, y: g.y, rot: g.rot, alpha: 1 };
  }
}
