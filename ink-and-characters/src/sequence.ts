import { FULL, ramp, zoomInto, zoomPath, type Cam } from './camera';
import { fallX } from './landscape/anim';
import type { Landmarks } from './landscape/types';

/*
 * The record-mode sequence, PRD page 4, about 20 s:
 *   0–3     blank paper; ink blooms in, back to front
 *   3–8     the full painting; mist drifts, water shimmers through 水 波 流
 *   8–12.5  one slow continuous zoom into the main peak until 山 fills the frame
 *   12.5–14 hold on 山 (1.5 s); the suggested cover frame is 13 s
 *   14–17   out to the top of the falls and down the streaming 瀑 to the boat
 *   17–18   settle on 舟 with 人 aboard (a full second before the pull-back)
 *   18–19.3 pull back to the full painting
 *   19.35   the seal stamps in with a small splash; hold to 20
 * Every value is a function of t and the landmarks alone.
 */

export const DURATION = 20;
export const COVER_TIME = 13;
export const SEAL_AT = 19.35;
/** In interactive mode the seal stamps once the bloom has finished. */
export const SEAL_AFTER_BLOOM = 3.2;

const T = {
  zoomIn: [8, 12.5],
  toFalls: [14, 14.9],
  downFalls: [14.9, 17],
  pullBack: [18, 19.3],
} as const;

/** How much of the short side 山 fills when the zoom lands. */
const HERO_FILL = 0.8;
/** Short side of the frame, in world units, while following the falls and at the boat. */
const FALLS_SHORT = 0.085;
const BOAT_SHORT = 0.06;

export interface SealState {
  alpha: number;
  scale: number;
  splash: number;
}

export function sealAt(t: number, at: number): SealState {
  const k = t - at;
  if (k <= 0) return { alpha: 0, scale: 1.08, splash: 0 };
  const press = Math.min(1, k / 0.22);
  const out = 1 - (1 - press) ** 3;
  const drop = Math.min(1, Math.max(0, (k - 0.06) / 0.25));
  return {
    alpha: Math.min(1, k / 0.06),
    scale: 1 + 0.08 * (1 - out),
    splash: 1 - (1 - drop) ** 2,
  };
}

export interface Sequence {
  cam: (t: number) => Cam;
  hero: Cam;
  boat: Cam;
}

/**
 * Build the camera path for a painting. `short` is the world width visible along the
 * frame's shorter side at zoom 1 (1 for the 9:16 reel), so a desktop window lands on
 * the same framing as the reel.
 */
export function buildSequence(lm: Landmarks, short: number): Sequence {
  const w = (worldShort: number) => worldShort / short;
  const hero: Cam = { x: lm.hero.x, y: lm.hero.y, w: w(lm.hero.size / HERO_FILL) };
  const fp = lm.fallPath;
  const lipY = fp.y0 + 0.045;
  const lip: Cam = { x: fallX(fp, lipY), y: lipY, w: w(FALLS_SHORT) };
  const midY = fp.y0 + (fp.y1 - fp.y0) * 0.55;
  const footY = fp.y1 - 0.02;
  const boat: Cam = { x: lm.boat.x, y: lm.boat.y - 0.004, w: w(BOAT_SHORT) };
  const down = spline([
    lip,
    { x: fallX(fp, midY), y: midY, w: w(FALLS_SHORT) },
    { x: fallX(fp, footY), y: footY, w: w(FALLS_SHORT) },
    { x: lm.cascade.x, y: (lm.cascade.y0 + lm.cascade.y1) / 2, w: w(FALLS_SHORT * 0.85) },
    boat,
  ]);
  const zoomIn = zoomInto(FULL, hero);
  const toFalls = zoomPath(hero, lip);
  const pullBack = zoomInto(FULL, boat);
  const frac = (t: number, [a, b]: readonly [number, number]) => (t - a) / (b - a);

  const cam = (t: number): Cam => {
    if (t < T.zoomIn[0]) return FULL;
    if (t < T.zoomIn[1]) return zoomIn.at(ramp(frac(t, T.zoomIn), 0.3, 0.38));
    if (t < T.toFalls[0]) return hero;
    if (t < T.toFalls[1]) return toFalls.at(ramp(frac(t, T.toFalls), 0.3, 0.4));
    if (t < T.downFalls[1]) return down(ramp(frac(t, T.downFalls), 0.22, 0.36));
    if (t < T.pullBack[0]) return boat;
    if (t < T.pullBack[1]) return pullBack.at(1 - ramp(frac(t, T.pullBack), 0.3, 0.42));
    return FULL;
  };
  return { cam, hero, boat };
}

/**
 * A centripetal Catmull–Rom curve through the views, in x, y and log width, sampled
 * by on-screen distance so the apparent speed stays even as the zoom changes.
 */
function spline(views: Cam[]): (f: number) => Cam {
  const pts = views.map((v) => [v.x, v.y, Math.log(v.w)] as const);
  const first = pts[0].map((v, i) => 2 * v - pts[1][i]) as unknown as typeof pts[0];
  const last = pts[pts.length - 1].map((v, i) => 2 * v - pts[pts.length - 2][i]) as unknown as typeof pts[0];
  const P = [first, ...pts, last];
  const segment = (i: number, u: number): [number, number, number] => {
    const [p0, p1, p2, p3] = [P[i], P[i + 1], P[i + 2], P[i + 3]];
    // Centripetal knots: the square root of the on-screen distance, zoom included.
    const dist = (a: readonly number[], b: readonly number[]) => {
      const wm = Math.exp(Math.min(a[2], b[2]));
      return Math.max(1e-3, Math.sqrt(Math.hypot((a[0] - b[0]) / wm, (a[1] - b[1]) / wm, a[2] - b[2])));
    };
    const t0 = 0;
    const t1 = t0 + dist(p0, p1);
    const t2 = t1 + dist(p1, p2);
    const t3 = t2 + dist(p2, p3);
    const t = t1 + (t2 - t1) * u;
    const out: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const a1 = ((t1 - t) * p0[k] + (t - t0) * p1[k]) / (t1 - t0);
      const a2 = ((t2 - t) * p1[k] + (t - t1) * p2[k]) / (t2 - t1);
      const a3 = ((t3 - t) * p2[k] + (t - t2) * p3[k]) / (t3 - t2);
      const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
      const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
      out[k] = ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
    }
    return out;
  };

  const N = 64;
  const samples: [number, number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    for (let j = 0; j < N; j++) samples.push(segment(i, j / N));
  }
  samples.push([...pts[pts.length - 1]] as [number, number, number]);
  const cum = [0];
  for (let i = 1; i < samples.length; i++) {
    const [x0, y0, l0] = samples[i - 1];
    const [x1, y1, l1] = samples[i];
    const wMid = Math.exp((l0 + l1) / 2);
    cum.push(cum[i - 1] + Math.hypot(x1 - x0, y1 - y0) / wMid + Math.abs(l1 - l0));
  }
  const total = cum[cum.length - 1];
  return (f: number): Cam => {
    const target = Math.min(1, Math.max(0, f)) * total;
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= target) lo = mid;
      else hi = mid;
    }
    const span = cum[hi] - cum[lo] || 1;
    const u = (target - cum[lo]) / span;
    const a = samples[lo];
    const b = samples[hi];
    return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, w: Math.exp(a[2] + (b[2] - a[2]) * u) };
  };
}
