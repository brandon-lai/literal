import type { Painter, Stroke } from './brush';
import type { P } from './geom';
import { clamp, smoothstep } from './noise';
import { Placer } from './placer';
import type { Rng } from './rng';
import { chooser, SHIMMER } from './rows';
import { Anim } from './types';

/*
 * Water and air. In a shan shui painting neither is painted: the river is the paper
 * between the banks, marked with a few level lines, and a waterfall is a ribbon of bare
 * paper with dark rock on both sides. Mist is where the brush stops. Here the river and
 * the falls are forms of their own, so they hide what lies behind them, and the few
 * marks they carry move: river lines shimmer through 水 波 流, the falls stream with 瀑,
 * and pale wisps of 霧 drift across.
 */

/* ------------------------------------------------------------------ river */

export interface River {
  centre: P[];
  poly: P[];
  half: (s: number) => number;
  /** Distance from the centre line, the arc-length share s there, and the flow's direction. */
  dist: (x: number, y: number) => { d: number; s: number; tx: number; ty: number };
}

/** Centripetal-free Catmull-Rom through the control points, `per` samples a span. */
export function catmull(pts: readonly P[], per = 10): P[] {
  const out: P[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let k = 0; k < per; k++) {
      const t = k / per;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function river(control: readonly P[], half: (s: number) => number): River {
  const centre = catmull(control);
  const n = centre.length;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(centre[i][0] - centre[i - 1][0], centre[i][1] - centre[i - 1][1]));
  const total = cum[n - 1];
  const left: P[] = [];
  const right: P[] = [];
  for (let i = 0; i < n; i++) {
    const a = centre[Math.max(0, i - 1)];
    const b = centre[Math.min(n - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len;
    const ny = (b[0] - a[0]) / len;
    const hw = half(cum[i] / total);
    left.push([centre[i][0] + nx * hw, centre[i][1] + ny * hw]);
    right.push([centre[i][0] - nx * hw, centre[i][1] - ny * hw]);
  }
  // Run the far end past the bottom of the paper so the water leaves the picture.
  const poly: P[] = [...left, [left[n - 1][0], 2], [right[n - 1][0], 2], ...[...right].reverse()];
  const dist = (x: number, y: number) => {
    let best = Infinity;
    let bs = 0;
    let btx = 1;
    let bty = 0;
    for (let i = 1; i < n; i++) {
      const [ax, ay] = centre[i - 1];
      const [bx, by] = centre[i];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1e-12;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / len2);
      const px = ax + dx * t - x;
      const py = ay + dy * t - y;
      const d = px * px + py * py;
      if (d < best) {
        best = d;
        const len = Math.sqrt(len2);
        bs = (cum[i - 1] + t * len) / total;
        btx = dx / len;
        bty = dy / len;
      }
    }
    return { d: Math.sqrt(best), s: bs, tx: btx, ty: bty };
  };
  return { centre, poly, half, dist };
}

const STILL = [['江', 0.45], ['水', 0.3], ['波', 0.13], ['流', 0.12]] as const;

/** River glyphs: some shimmer through 水 波 流, the rest hold one character. */
export function waterMotion(shimmer: number) {
  return (rng: Rng) => {
    if (!rng.chance(shimmer)) return { anim: Anim.Static, p: [0, 0, 0, 0] as [number, number, number, number], char: rng.weighted(STILL) };
    const phase = rng.next();
    return {
      anim: Anim.Shimmer, p: [phase, rng.range(0.6, 0.95), 0, 0] as [number, number, number, number],
      char: SHIMMER[Math.floor(phase * 3) % 3],
    };
  };
}

/**
 * Water lines, after water(): bundles of long level strokes, a few close together,
 * thickest near the banks and around the boat, with open water between.
 */
export function paintRiver(p: Painter, rng: Rng, r: River, owner: number, depth: number, boat: P): void {
  const seeds = new Placer(0.02);
  const move = waterMotion(0.55);
  for (let k = 0; k < 1400; k++) {
    const x = rng.range(-0.05, 1.05);
    const y = rng.range(1.18, 1.8);
    const q = r.dist(x, y);
    const half = r.half(q.s);
    if (q.d > 0.95 * half || p.world.ownerAt(x, y) !== owner) continue;
    const edge = q.d / half;
    const nearBoat = Math.exp(-(((x - boat[0]) / 0.07) ** 2 + ((y - boat[1]) / 0.025) ** 2));
    if (!rng.chance(0.015 + 0.5 * edge ** 4 + 0.9 * nearBoat)) continue;
    if (!seeds.tryAdd(x, y, 0.012 + 0.012 * q.s)) continue;
    const size = 0.0022 + 0.0012 * q.s;
    const lines = 2 + rng.int(3);
    let ly = y - ((lines - 1) / 2) * 0.005;
    for (let j = 0; j < lines; j++) {
      const lk = rng.range(0.015, 0.05) * (0.7 + 0.8 * q.s);
      const lx = x + rng.range(-1, 1) * lk * 0.25;
      const path: P[] = [];
      const ph = rng.range(0, 6.28);
      for (let i = 0; i <= 12; i++) {
        const u = i / 12;
        path.push([lx - lk + 2 * lk * u, ly + Math.sin(u * 7 + ph) * size * 0.25]);
      }
      const s: Stroke = {
        element: 'river', part: 'river', depth, size, tone: rng.range(0.3, 0.5) * (0.75 + 0.35 * edge), chars: () => '江',
        owner, follow: 1, jitter: 3, noi: 0.6, dry: 0.3, pressMin: 0.75, motion: move,
      };
      p.stroke(path, s, rng);
      ly += rng.range(0.0035, 0.0065) * (0.8 + 0.5 * q.s);
    }
  }
}

/**
 * Water at a bank's foot, after water(): a few long, thin level lines stacked loosely
 * under the base and running past the bank's ends, so the land sits on the water.
 */
export function paintShore(
  p: Painter, rng: Rng,
  o: { x0: number; x1: number; y: number; depth: number; size: number; n: number; tone: number },
): void {
  const move = waterMotion(0.45);
  const span = o.x1 - o.x0;
  let yk = o.y;
  for (let i = 0; i < o.n; i++) {
    const cx = o.x0 + span * rng.range(0.2, 0.8);
    const half = span * rng.range(0.15, 0.38) * (1 - 0.08 * i);
    const ph = rng.range(0, 6.28);
    const path: P[] = [];
    for (let j = 0; j <= 24; j++) {
      const x = cx - half + (2 * half * j) / 24;
      path.push([x, yk + Math.sin(x * 120 + ph) * o.size * 0.35 * (p.noise.noise(x * 25, ph) + 0.3)]);
    }
    p.stroke(path, {
      element: 'river', part: 'river', depth: o.depth, size: o.size, tone: o.tone * rng.range(0.7, 1.1), chars: () => '江',
      follow: 1, jitter: 3, noi: 0.7, dry: 0.3, pressMin: 0.75, motion: move,
    }, rng);
    yk += rng.range(0.0025, 0.0055);
  }
}

/* -------------------------------------------------------------- waterfall */

export interface Fall {
  x: (y: number) => number;
  half: (y: number) => number;
  y0: number;
  y1: number;
  poly: P[];
}

export function fall(x: (y: number) => number, y0: number, y1: number, hw0: number, hw1: number): Fall {
  const half = (y: number) => hw0 + (hw1 - hw0) * clamp((y - y0) / (y1 - y0));
  const left: P[] = [];
  const right: P[] = [];
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const y = y0 + ((y1 - y0) * i) / n;
    // The lip narrows to a notch, where the water comes over the rock.
    const w = half(y) * (0.55 + 0.45 * smoothstep(y0, y0 + 0.012, y));
    left.push([x(y) - w, y]);
    right.push([x(y) + w, y]);
  }
  return { x, half, y0, y1, poly: [...left, ...right.reverse()] };
}

/**
 * Dark rock on both sides of the falls, heaviest under the lip and broken where the
 * water drops in stages, then the water itself: two columns of pale 瀑 and 泉 streaming
 * down the bare ribbon. `path` 1 follows landmarks.fallPath, 0 falls straight down.
 */
export function paintFall(
  p: Painter, rng: Rng, f: Fall,
  o: { depth: number; size: number; lip: number; path: 0 | 1; fade: (y: number) => number; speed: number },
): void {
  const S = o.size;
  const Z = o.lip;
  for (const side of [-1, 1]) {
    for (const [gap, tone, dry, rows] of [[0.6, 0.95, 0.2, 2], [2.2, 0.62, 0.45, 1], [3.4, 0.38, 0.6, 1]] as const) {
      const path: P[] = [];
      for (let i = 0; i <= 60; i++) {
        const y = f.y0 - 0.003 + ((f.y1 - f.y0) * i) / 60;
        path.push([f.x(y) + side * (f.half(y) + gap * Z * 0.9), y]);
      }
      p.stroke(path, {
        element: 'cliff', part: 'waterfall-rock', depth: o.depth + 0.01, size: Z, tone, chars: chooser('cliff', 0.5),
        width: rows > 1 ? Z * 1.7 : undefined,
        taper: (t) => 0.55 + 0.45 * (1 - t), noi: 0.9, dry, pressMin: 0.7, keep: (_x, y) => o.fade(y), blur: 0.15,
      }, rng);
    }
  }
  const z = S * 1.05;
  const len = f.y1 - f.y0;
  for (let c = 0; c < 2; c++) {
    const off = (c * 2 - 1) * 0.46 * z;
    const n = Math.floor(len / (z * 1.12));
    const phase = rng.next();
    const top = f.y0 + 0.004;
    const bottom = f.y1 - 0.012;
    for (let i = 0; i < n; i++) {
      const y = top + ((i + phase) / n) * (bottom - top);
      p.add({
        x: f.x(y) + off, y, size: z * rng.range(0.94, 1.04), char: rng.weighted([['瀑', 0.74], ['泉', 0.26]] as const),
        element: 'waterfall', part: 'waterfall', tone: rng.range(0.13, 0.18), depth: o.depth,
        anim: Anim.Stream, p: [o.speed * (0.92 + 0.12 * c), top, bottom, o.path],
      }, rng, 0);
    }
  }
}

/* ------------------------------------------------------------- mist, cloud */

/**
 * Wisps of mist: long level strokes of pale 霧 and 煙 that drift sideways together. The
 * mist itself is mostly the paper the mountains fade into; these only show it moving.
 */
export function paintWisps(
  p: Painter, rng: Rng,
  o: {
    element: 'mist' | 'cloud'; y0: number; y1: number; x0: number; x1: number; n: number; depth: number;
    size: number; tone: number; len: [number, number]; speed: number; lo: number; hi: number;
  },
): void {
  const chars = chooser(o.element, 0.65);
  for (let i = 0; i < o.n; i++) {
    const cx = rng.range(o.x0, o.x1);
    const cy = rng.range(o.y0, o.y1);
    const half = rng.range(o.len[0], o.len[1]) / 2;
    const speed = o.speed * rng.range(0.8, 1.2);
    const ph = rng.range(0, 6.28);
    const drift = { anim: Anim.Drift, p: [speed, o.lo, o.hi, ph] as [number, number, number, number] };
    const rows = o.element === 'cloud' ? 3 : 2;
    for (let k = 0; k < rows; k++) {
      // A cloud is a few strokes stacked, each shorter than the one under it.
      const hk = half * (o.element === 'cloud' ? 1 - 0.28 * k : rng.range(0.7, 1));
      const yk = cy - k * o.size * (o.element === 'cloud' ? 1.1 : 1.6) + rng.range(-0.3, 0.3) * o.size;
      const xk = cx + rng.range(-0.3, 0.3) * half;
      const path: P[] = [];
      for (let j = 0; j <= 16; j++) {
        const u = j / 16;
        path.push([xk - hk + 2 * hk * u, yk + Math.sin(u * 3.1 + ph + k) * o.size * 0.6]);
      }
      p.stroke(path, {
        element: o.element, part: o.element, depth: o.depth, size: o.size, tone: o.tone * rng.range(0.8, 1.15), chars,
        width: o.size * (o.element === 'cloud' ? 1.6 : 2.4), noi: 0.8, dry: 0.35, pressMin: 0.7, air: true, blur: 0.9,
        ignoreCover: true, motion: () => drift,
      }, rng);
    }
  }
}
