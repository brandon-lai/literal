import type { Painter, Stroke } from './brush';
import type { Box, P } from './geom';
import { clamp, smoothstep } from './noise';
import { Placer } from './placer';
import type { Rng } from './rng';
import { chooser, SHIMMER } from './rows';
import { Anim, Paint } from './types';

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

/** A level water line that rises and falls gently, more in the middle than at its ends. */
function ripple(x0: number, x1: number, y: number, amp: number, rng: Rng): P[] {
  const lam = rng.range(0.045, 0.075);
  const ph = rng.range(0, 6.28);
  const ph2 = rng.range(0, 6.28);
  const tilt = rng.range(-0.012, 0.012);
  const n = Math.max(12, Math.round((x1 - x0) / 0.004));
  const path: P[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const x = x0 + (x1 - x0) * u;
    const env = 0.55 + 0.45 * Math.sin(Math.PI * u);
    const wv = Math.sin((2 * Math.PI * (x - x0)) / lam + ph) + 0.3 * Math.sin((4.7 * Math.PI * (x - x0)) / lam + ph2);
    path.push([x, y + amp * env * wv + tilt * (x - x0)]);
  }
  return path;
}

/**
 * Water lines, after water(): bundles of long level strokes, a few close together,
 * thickest near the banks and around the boat, with open water between.
 */
export function paintRiver(p: Painter, rng: Rng, r: River, owner: number, depth: number, boat: P, clear: Box): void {
  // A few long lines in loose bundles, gathered under the banks and around the boat; the
  // open water between them is bare paper, as the reference leaves it. No line crosses
  // the boat or its fisherman, so they stand on clear water as one dark shape.
  const blocked = (x0: number, x1: number, y: number) =>
    y > clear.y0 - 0.02 && y < clear.y1 + 0.005 && x1 > clear.x0 - 0.025 && x0 < clear.x1 + 0.025;
  const seeds = new Placer(0.045);
  const move = waterMotion(0.55);
  for (let k = 0; k < 1400; k++) {
    const x = rng.range(-0.05, 1.05);
    const y = rng.range(1.18, 1.8);
    const q = r.dist(x, y);
    const half = r.half(q.s);
    if (q.d > 0.95 * half || p.world.ownerAt(x, y) !== owner) continue;
    const edge = q.d / half;
    const nearBoat = Math.exp(-(((x - boat[0]) / 0.08) ** 2 + ((y - boat[1]) / 0.025) ** 2));
    if (!rng.chance(0.0008 + 0.5 * edge ** 4 + 0.35 * nearBoat)) continue;
    if (!seeds.tryAdd(x, y, 0.03 + 0.025 * q.s)) continue;
    const size = 0.0017 + 0.0009 * q.s;
    const lines = 1 + rng.int(3);
    let ly = y - ((lines - 1) / 2) * 0.0045;
    for (let j = 0; j < lines; j++) {
      // Each line a little shorter than the one above and set off from it, as a bundle.
      const lk = rng.range(0.05, 0.12) * (0.7 + 0.6 * q.s) * (1 - 0.15 * j) * (1 - 0.65 * nearBoat);
      const lx = x + rng.range(-1, 1) * lk * 0.3;
      const amp = size * rng.range(1, 1.8);
      if (blocked(lx - lk, lx + lk, ly - amp) || blocked(lx - lk, lx + lk, ly + amp)) {
        ly += rng.range(0.003, 0.0058) * (0.8 + 0.5 * q.s);
        continue;
      }
      const path = ripple(lx - lk, lx + lk, ly, amp, rng);
      // One unbroken line that swells and thins in long waves and lifts off at both ends;
      // the first of a bundle is sometimes a heavier one.
      const s: Stroke = {
        element: 'river', part: 'river', depth, size, tone: rng.range(0.34, 0.55) * (0.75 + 0.35 * edge), chars: () => '江',
        owner, follow: 1, jitter: 3, noi: 0.6, wave: 40, pressMin: 0.5, motion: move, pack: 0.7,
        width: j === 0 && rng.chance(0.5) ? size : undefined,
        taper: (t) => Math.min(1, 5 * t, 3 * (1 - t)),
      };
      p.stroke(path, s, rng);
      ly += rng.range(0.003, 0.0058) * (0.8 + 0.5 * q.s);
    }
  }
  // Two or three short, faint ripples a little under the hull seat the boat on the water.
  const q = r.dist(boat[0], clear.y1);
  const size = 0.0017 + 0.0009 * q.s;
  let ry = clear.y1 + 0.01;
  for (let j = 0, n = 2 + rng.int(2); j < n; j++) {
    const lk = (clear.x1 - clear.x0) * rng.range(0.2, 0.32) * (1 - 0.18 * j);
    const lx = boat[0] + rng.range(-0.3, 0.3) * lk;
    p.stroke(ripple(lx - lk, lx + lk, ry, size * rng.range(1, 1.5), rng), {
      element: 'river', part: 'river', depth, size, tone: rng.range(0.3, 0.42), chars: () => '江',
      owner, follow: 1, jitter: 3, noi: 0.6, wave: 40, pressMin: 0.5, motion: move, pack: 0.7,
      taper: (t) => Math.min(1, 5 * t, 3 * (1 - t)),
    }, rng);
    ry += rng.range(0.004, 0.0065);
  }
}

/**
 * Water at a bank's foot, after water(): a few long, thin level lines stacked loosely
 * under the base and running past the bank's ends, so the land sits on the water.
 */
export function paintShore(
  p: Painter, rng: Rng,
  o: { x0: number; x1: number; y: number; depth: number; size: number; n: number; tone: number; clear?: Box },
): void {
  const move = waterMotion(0.45);
  const span = o.x1 - o.x0;
  const c = o.clear;
  let yk = o.y;
  for (let i = 0; i < o.n; i++) {
    let cx = o.x0 + span * rng.range(0.2, 0.8);
    let half = span * rng.range(0.15, 0.38) * (1 - 0.08 * i);
    const amp = o.size * rng.range(0.8, 1.5);
    // Stop short of the boat, so it stands on clear water.
    if (c && yk + amp > c.y0 - 0.025 && yk - amp < c.y1 + 0.005 && cx + half > c.x0 - 0.03 && cx - half < c.x1 + 0.03) {
      const left = cx < (c.x0 + c.x1) / 2;
      const a = left ? cx - half : c.x1 + 0.03;
      const b = left ? c.x0 - 0.03 : cx + half;
      cx = (a + b) / 2;
      half = (b - a) / 2;
    }
    if (half < 0.012) {
      yk += rng.range(0.0025, 0.0055);
      continue;
    }
    const path = ripple(cx - half, cx + half, yk, amp, rng);
    p.stroke(path, {
      element: 'river', part: 'river', depth: o.depth, size: o.size, tone: o.tone * rng.range(0.7, 1.1), chars: () => '江',
      follow: 1, jitter: 3, noi: 0.6, wave: 30, pressMin: 0.55, motion: move, pack: 0.7,
      taper: (t) => Math.min(1, 5 * t, 3 * (1 - t)),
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
  /** Where the water comes over a ledge and drops again, top to bottom. */
  ledges: number[];
  poly: P[];
}

export function fall(x: (y: number) => number, half: (y: number) => number, y0: number, y1: number, ledges: number[]): Fall {
  const left: P[] = [];
  const right: P[] = [];
  const n = 96;
  for (let i = 0; i <= n; i++) {
    const y = y0 + ((y1 - y0) * i) / n;
    // The lip narrows to a notch, where the water comes over the rock.
    const w = half(y) * (0.55 + 0.45 * smoothstep(y0, y0 + 0.012, y));
    left.push([x(y) - w, y]);
    right.push([x(y) + w, y]);
  }
  // Over the top, a low dome where the water swells over the lip.
  const cap: P[] = [];
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    cap.push([right[0][0] + (left[0][0] - right[0][0]) * t, y0 - 0.0015 * Math.sin(Math.PI * t)]);
  }
  return { x, half, y0, y1, ledges, poly: [...left, ...right.reverse(), ...cap] };
}

const FALL_CHARS = [['瀑', 0.74], ['泉', 0.26]] as const;

/**
 * Dark rock on both sides of the falls, then the water. The rock is broken runs of
 * cliff characters hugging the channel at an uneven distance, heaviest under each lip,
 * with paler strokes further out. The water is a few fine streaks of pale 瀑 and 泉 at
 * uneven places across the channel, each streaming down its own stretch of a drop.
 * `path` 1 follows landmarks.fallPath, 0 falls straight down.
 */
export function paintFall(
  p: Painter, rng: Rng, f: Fall,
  o: { depth: number; size: number; lip: number; path: 0 | 1; fade: (y: number) => number; speed: number },
): void {
  const Z = o.lip;
  const vn = p.noise;
  const rockChars = chooser('cliff', 0.5);
  const lipNear = (y: number) => {
    let k = Math.exp(-Math.max(0, y - f.y0) / 0.02);
    for (const l of f.ledges) k = Math.max(k, y >= l ? Math.exp(-(y - l) / 0.015) : 0);
    return k;
  };
  // At each ledge a rock juts over the water from the side the stream leaves, and the
  // water comes down past it: an outline of a few strokes, the streaks kept out of it.
  const lumps: { x: number; y: number; rx: number; ry: number }[] = [];
  {
    // The lip itself: a rounded edge of rock the water comes over, a little wider than it.
    const h = f.half(f.y0 + 0.006);
    const rx = h * rng.range(1.5, 1.9);
    const ry = rng.range(0.005, 0.007);
    const cx = f.x(f.y0) + h * rng.range(-0.2, 0.2);
    const cy = f.y0 + ry * 0.45;
    const path: P[] = [];
    for (let i = 0; i <= 16; i++) {
      const a = Math.PI * (1 + i / 16);
      path.push([cx + rx * Math.cos(a) * (0.92 + 0.16 * rng.next()), cy + ry * Math.sin(a) * (0.9 + 0.2 * rng.next())]);
    }
    p.stroke(path, {
      element: 'cliff', part: 'waterfall-rock', depth: o.depth + 0.012, size: Z * 0.95, tone: rng.range(0.75, 0.9), chars: rockChars,
      width: Z * 1.2, noi: 0.5, wave: 20, pressMin: 0.5, taper: (t) => Math.min(1, 4 * t, 4 * (1 - t)), blur: 0.12,
    }, rng);
  }
  for (const l of f.ledges) {
    if (l < f.y0 + 0.02 || l > f.y1 - 0.02) continue;
    const dir = Math.sign(f.x(l + 0.02) - f.x(l - 0.01)) || 1;
    const h = f.half(l - 0.004);
    const rx = h * rng.range(0.7, 1.0);
    const ry = rng.range(0.004, 0.007);
    const cx = f.x(l - 0.004) - dir * (h * 0.85 + rx * 0.15);
    const cy = l - ry * 0.4;
    lumps.push({ x: cx, y: cy, rx, ry });
    const path: P[] = [];
    for (let i = 0; i <= 14; i++) {
      const a = Math.PI * (1 + i / 14);
      path.push([cx + rx * Math.cos(a) * (0.9 + 0.2 * rng.next()), cy + ry * Math.sin(a) * (0.9 + 0.2 * rng.next())]);
    }
    p.stroke(path, {
      element: 'cliff', part: 'waterfall-rock', depth: o.depth + 0.012, size: Z * 0.95, tone: rng.range(0.7, 0.85), chars: rockChars,
      width: Z * 1.1, noi: 0.5, wave: 20, pressMin: 0.5, taper: (t) => Math.min(1, 5 * t, 5 * (1 - t)), keep: (_x, yy) => o.fade(yy), blur: 0.12,
    }, rng);
  }
  for (const side of [-1, 1]) {
    // The inner edge: long lines of uneven weight that come and go, heavier on the shaded
    // right; at the ledges and the top the rock overhangs the water a little more.
    const shade = side > 0 ? 1 : 0.72;
    let y = f.y0 - 0.004 + rng.range(0, 0.01);
    while (y < f.y1) {
      const y1 = Math.min(f.y1, y + rng.range(0.03, 0.09));
      if (rng.chance(side > 0 ? 0.85 : 0.65)) {
        const off = rng.range(0.2, 0.9) * Z;
        const n0 = rng.next() * 50;
        const path: P[] = [];
        for (let i = 0; i <= 24; i++) {
          const yy = y + ((y1 - y) * i) / 24;
          path.push([f.x(yy) + side * (f.half(yy) + off + Z * 1.1 * (vn.noise(yy * 40, n0) - 0.47)), yy]);
        }
        // Lay the rows away from the water: the path runs down on the left, up on the right.
        if (side > 0) path.reverse();
        const lip = lipNear((y + y1) / 2);
        p.stroke(path, {
          element: 'cliff', part: 'waterfall-rock', depth: o.depth + 0.01, size: Z * 1.05, tone: shade * (rng.range(0.7, 0.9) + 0.08 * lip), chars: rockChars,
          width: Z * (0.8 + 0.9 * lip + rng.range(0, 0.7)) * shade, align: 0, pack: 0.72, noi: 0.6, wave: 30, dry: 0.08, pressMin: 0.35,
          taper: (t) => Math.min(1, 4 * t, 4 * (1 - t)), keep: (_x, yy) => o.fade(yy), blur: 0.15,
        }, rng);
      }
      y = y1 + (rng.chance(0.45) ? rng.range(0.004, 0.02) : 0);
    }
    // Further out, short paler strokes down the rock face.
    const n = Math.round((f.y1 - f.y0) / 0.012);
    for (let k = 0; k < n; k++) {
      const yc = rng.range(f.y0, f.y1);
      const len = rng.range(0.008, 0.025);
      const off = f.half(yc) + Z * rng.range(2, 4.5);
      const path: P[] = [];
      for (let i = 0; i <= 8; i++) {
        const yy = yc - len / 2 + (len * i) / 8;
        path.push([f.x(yy) + side * (off + Z * 0.8 * (vn.noise(yy * 60, k + side * 9) - 0.47)), yy]);
      }
      p.stroke(path, {
        element: 'cliff', part: 'waterfall-rock', depth: o.depth + 0.01, size: Z * 0.85, tone: rng.range(0.3, 0.6), chars: rockChars,
        noi: 0.6, dry: 0.3, pressMin: 0.5, keep: (_x, yy) => o.fade(yy), blur: 0.2,
      }, rng);
    }
  }
  const stops = [f.y0, ...f.ledges.filter((l) => l > f.y0 + 0.03 && l < f.y1 - 0.03), f.y1];
  for (let d = 0; d + 1 < stops.length; d++) {
    const top = stops[d] + 0.002;
    const bottom = d + 2 < stops.length ? stops[d + 1] + 0.006 : stops[d + 1] - 0.01;
    const streaks = 3 + rng.int(2);
    for (let k = 0; k < streaks; k++) {
      // Off the middle, so no hairline runs down the centre of the fall.
      const u = (rng.chance(0.5) ? 1 : -1) * rng.range(0.3, 0.75);
      const size = o.size * rng.range(0.7, 1);
      const a = top + rng.range(0, 0.25) * (bottom - top);
      const b = bottom - rng.range(0, 0.2) * (bottom - top);
      if (b - a < 0.05) continue;
      const tone = rng.range(0.06, 0.13);
      const speed = o.speed * rng.range(0.85, 1.15);
      for (let gy = a + rng.range(0, 1.5) * size; gy < b; gy += size * rng.range(0.95, 1.35)) {
        const gx = f.x(gy) + u * f.half(gy);
        if (lumps.some((q) => ((gx - q.x) / q.rx) ** 2 + ((gy - q.y) / (q.ry * 1.6)) ** 2 < 1)) continue;
        p.add({
          x: gx, y: gy, size: size * rng.range(0.92, 1.05), char: rng.weighted(FALL_CHARS),
          element: 'waterfall', part: 'waterfall', tone: tone * rng.range(0.8, 1.15), depth: o.depth,
          anim: Anim.Stream, p: [speed, a, b, o.path],
        }, rng, 0);
      }
    }
  }
}

/* ------------------------------------------------------------- mist, cloud */

/**
 * Wisps of mist: long level strokes of 霧 and 煙 that drift sideways together. The mist
 * itself is the paper the mountains fade into, and the wisps are written in paper too:
 * on bare paper they vanish, and where they cross a mountain they veil it and move on.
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
        ignoreCover: true, motion: () => drift, paint: Paint.Paper,
      }, rng);
    }
  }
}
