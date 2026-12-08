import type { Painter, Stroke } from './brush';
import type { P } from './geom';
import { clamp } from './noise';
import type { Rng } from './rng';
import { chooser } from './rows';
import { Anim } from './types';
import { Ch } from './world';

/*
 * The small things that give the landscape its scale: a pavilion on a ledge, a fishing
 * boat with its fisherman, the moon and a few birds. Each is drawn as a shape, in
 * strokes of its own characters, small enough that at full view it reads as a figure
 * and only up close as writing.
 */

const flat = () => 1;

/* --------------------------------------------------------------- pavilion */

export interface Building {
  /** Outline that hides what stands behind it. */
  poly: P[];
  draw: (p: Painter, rng: Rng) => void;
}

/**
 * A pavilion (亭) or a house (屋) standing on the ground at (x, y): a roof whose eaves
 * turn up at the tips, posts, and a floor on a low plinth.
 */
export function building(x: number, y: number, w: number, kind: 'pavilion' | 'house', depth: number): Building {
  const pav = kind === 'pavilion';
  const hp = w * (pav ? 0.36 : 0.32);
  const hr = w * (pav ? 0.34 : 0.3);
  const body = w * (pav ? 0.56 : 0.72);
  const eave = (u: number) => y - hp - w * (pav ? 0.1 : 0.04) * Math.pow(Math.abs(u), 3);
  const ridge = (u: number) => y - hp - hr * Math.pow(1 - Math.abs(u), pav ? 1.5 : 1.1);
  const N = 16;
  const lower: P[] = [];
  const upper: P[] = [];
  for (let i = 0; i <= N; i++) {
    const u = -1 + (2 * i) / N;
    lower.push([x + (u * w) / 2, eave(u)]);
    upper.push([x + (u * w) / 2, Math.min(ridge(u), eave(u) - w * 0.03)]);
  }
  const plinth = y + w * 0.06;
  const poly: P[] = [
    ...upper,
    [x + w / 2, eave(1)],
    [x + body / 2, y - hp],
    [x + body / 2 + w * 0.04, plinth],
    [x - body / 2 - w * 0.04, plinth],
    [x - body / 2, y - hp],
    [x - w / 2, eave(-1)],
  ];
  const chars = pav ? (rng: Rng) => (rng.chance(0.85) ? '亭' : '屋') : (rng: Rng) => (rng.chance(0.85) ? '屋' : '亭');
  const size = w * 0.07;
  const draw = (p: Painter, rng: Rng) => {
    const s: Stroke = {
      element: 'pavilion', part: 'pavilion', depth, size, tone: 0.9, chars, noi: 0.2, pressMin: 0.85, taper: flat,
    };
    // The roof: ridge line, eave line and the tiles between them, darkest of all.
    p.stroke(upper, { ...s, tone: 0.95 }, rng);
    p.stroke(lower, { ...s, tone: 0.85 }, rng);
    for (let k = 1; k <= 3; k++) {
      const f = k / 4;
      const row: P[] = upper.map(([ux, uy], i) => [ux * (1 - f) + lower[i][0] * f, uy * (1 - f) + lower[i][1] * f]);
      p.stroke(row.slice(2, -2), { ...s, tone: 0.7, size: size * 0.9 }, rng);
    }
    if (pav) p.put(s, rng, x, ridge(0) - size * 0.7, size * 0.9, 0.9);
    // Posts, floor and plinth.
    const posts = pav ? [-0.5, -0.17, 0.17, 0.5] : [-0.5, 0.5];
    for (const f of posts) {
      const px = x + f * body;
      p.stroke([[px, y - hp + size * 0.4], [px, y]], { ...s, tone: 0.8, size: size * 0.85, chars: (rng) => (rng.chance(0.7) ? '屋' : '亭') }, rng);
    }
    if (!pav) {
      // A door and a window.
      p.stroke([[x - body * 0.12, y - hp * 0.62], [x - body * 0.12, y]], { ...s, tone: 0.6, size: size * 0.8 }, rng);
      p.stroke([[x + body * 0.12, y - hp * 0.62], [x + body * 0.12, y]], { ...s, tone: 0.6, size: size * 0.8 }, rng);
    }
    p.stroke([[x - body / 2 - w * 0.03, y], [x + body / 2 + w * 0.03, y]], { ...s, tone: 0.78, size: size * 0.85 }, rng);
    p.stroke([[x - body / 2 - w * 0.05, plinth], [x + body / 2 + w * 0.05, plinth]], { ...s, tone: 0.6, size: size * 0.85 }, rng);
  };
  return { poly, draw };
}

/* ------------------------------------------------------------------- boat */

export interface Boat {
  hull: P[];
  man: P[];
  draw: (p: Painter, rng: Rng) => void;
}

/**
 * A fishing boat, after boat01: a crescent hull whose tips ride up out of the water,
 * with the fisherman standing near the stern under a conical hat, his rod out over the
 * water. Every glyph of it rocks together (Bob, one shared phase).
 */
export function boat(rng: Rng, x: number, y: number, len: number, dir: 1 | -1): Boat {
  const k = len / 0.05;
  const top = 0.0032 * k;
  const bot = 0.0088 * k;
  const y0 = y - 0.006 * k;
  const N = 24;
  const deck: P[] = [];
  const keel: P[] = [];
  const mid: P[] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const s = Math.sqrt(Math.sin(Math.PI * u));
    const hx = x + (u - 0.5) * len * dir;
    deck.push([hx, y0 + top * s]);
    keel.push([hx, y0 + bot * s]);
    mid.push([hx, y0 + ((top + bot) / 2) * s]);
  }
  const hull: P[] = [...deck, ...[...keel].reverse()];
  const mu = 0.27;
  const mx = x + (mu - 0.5) * len * dir;
  const feet = y0 + top * Math.sqrt(Math.sin(Math.PI * mu));
  const hm = 0.0165 * k;
  const man: P[] = [
    [mx - 0.0042 * k, feet - hm], [mx + 0.0042 * k, feet - hm], [mx + 0.0042 * k, feet], [mx - 0.0042 * k, feet],
  ];
  const bob: [number, number, number, number] = [0.0005, 0.55, rng.range(0, Math.PI * 2), 0.025];
  const draw = (p: Painter, r: Rng) => {
    const motion = () => ({ anim: Anim.Bob, p: bob });
    const z = 0.0024 * k;
    const hullS: Stroke = {
      element: 'boat', part: 'boat', depth: 0.75, size: z, tone: 0.92, chars: () => '舟', motion,
      noi: 0.15, pressMin: 0.7, ignoreCover: true,
    };
    p.stroke(mid, { ...hullS, width: (bot - top) * 1.05, taper: (t) => Math.sqrt(Math.max(0, Math.sin(Math.PI * t))) }, r);
    p.stroke(deck, { ...hullS, tone: 0.8, size: z * 0.85, taper: (t) => 0.5 + 0.5 * Math.sin(Math.PI * t) }, r);
    const man: Stroke = {
      element: 'fisherman', part: 'fisherman', depth: 0.76, size: 0.0017 * k, tone: 0.9, chars: () => '人', motion,
      noi: 0.1, pressMin: 0.9, taper: flat, ignoreCover: true,
    };
    const s = 0.0017 * k;
    const hip = feet - 0.0058 * k;
    const neck = feet - 0.0118 * k;
    p.stroke([[mx - 0.0016 * k, feet], [mx, hip]], man, r);
    p.stroke([[mx + 0.0016 * k, feet], [mx, hip]], man, r);
    p.stroke([[mx, hip], [mx + 0.0006 * k * dir, neck]], { ...man, width: 0.0034 * k, tone: 0.95 }, r);
    p.put(man, r, mx + 0.0006 * k * dir, neck - s * 0.7, s, 0.9);
    // Conical hat: a brim and a peak.
    p.stroke([[mx - 0.0042 * k, neck - s * 1.25], [mx + 0.0042 * k, neck - s * 1.25]], { ...man, size: s * 0.9 }, r);
    p.put(man, r, mx, neck - s * 2.0, s * 0.9, 0.9);
    // The rod, out over the water, and its line.
    const hand: P = [mx + 0.0022 * k * dir, hip - 0.0035 * k];
    const tip: P = [mx + 0.03 * k * dir, hip - 0.016 * k];
    const rod: Stroke = { ...man, chars: chooser('fisherman', 0), size: 0.0014 * k, tone: 0.8, spacing: 0.9 };
    p.stroke([hand, tip], rod, r);
    p.stroke([tip, [tip[0] + 0.001 * k * dir, y + 0.002 * k]], { ...rod, tone: 0.35, spacing: 1.6 }, r);
  };
  return { hull, man, draw };
}

/* ------------------------------------------------------------- moon, birds */

/**
 * The moon: one brush ring of pale 月 that starts full and thins as the brush runs dry,
 * left a little open where it ends, and around it a faint wash of sky, so the disc is
 * bare paper (烘雲托月, "paint the clouds to show the moon").
 */
export function paintMoon(p: Painter, rng: Rng, x: number, y: number, r: number): void {
  // The edge is barely there: one long faint arc and a short one across from it, each
  // fading out, so the moon is mostly the paper the wash leaves.
  const a0 = rng.range(0, Math.PI * 2);
  const ph = rng.range(0, 6.28);
  const arcs: [number, number, number][] = [[a0, rng.range(0.42, 0.58), 0.42], [a0 + Math.PI * rng.range(1.15, 1.35), rng.range(0.1, 0.18), 0.3]];
  for (const [start, part, tone] of arcs) {
    const ring: P[] = [];
    for (let i = 0; i <= 60; i++) {
      const a = start + (i / 60) * part * Math.PI * 2;
      const rr = r * (1 + 0.02 * Math.sin(3 * a + ph));
      ring.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
    }
    p.stroke(ring, {
      element: 'moon', part: 'moon', depth: 0.02, size: 0.0019, tone, chars: () => '月', width: 0.0026,
      taper: (t) => Math.min(1, t * 5, (1 - t) * 3), noi: 0.45, wave: 10, dry: 0.12, pressMin: 0.3, blur: 0.3,
    }, rng);
  }
  // 烘雲托月: the sky around the moon takes a faint wash and the moon keeps its paper.
  // A thin even glow at the rim, then a cloud bank heavier to one side, lumpy and wider
  // than it is tall, with no edge of its own.
  const heavy = rng.range(0, Math.PI * 2);
  const salt = rng.range(0, 50);
  for (let k = 0; k < 6; k++) {
    const d0 = r * (1.15 + 0.38 * k);
    const n = Math.round(26 + 10 * k);
    for (let i = 0; i < n; i++) {
      const a = ((i + rng.next()) / n) * Math.PI * 2;
      const side = 0.5 + 0.5 * Math.cos(a - heavy);
      const lump = clamp((p.noise.noise(Math.cos(a) * 1.6 + salt, Math.sin(a) * 1.6 + k * 0.3, salt) - 0.32) * 4);
      const w = (k === 0 ? 0.55 : 0) + side ** 1.5 * lump;
      if (w < 0.03) continue;
      const d = d0 * (0.92 + 0.35 * side * rng.next());
      const amount = 0.026 * (1 - k / 7) * w;
      const dx = x + Math.cos(a) * d * 1.3;
      const dy = y + Math.sin(a) * d * 0.8;
      const rad = r * rng.range(0.28, 0.5);
      p.world.dab(Ch.Cool, dx, dy, rad, amount, 0.02);
      p.world.dab(Ch.Ink, dx, dy, rad, amount * 0.35, 0.02);
    }
  }
}

/** A few birds, each a small V of 鳥 crossing the sky together. They fly behind the peak. */
export function paintBirds(p: Painter, rng: Rng, x: number, y: number, avoid: P): void {
  const n = 3 + rng.int(3);
  const speed = -0.0035 * rng.range(0.85, 1.15);
  for (let i = 0; i < n; i++) {
    const bx = x + i * rng.range(0.014, 0.024);
    const by = y + rng.range(-0.012, 0.012) + i * 0.004;
    if (Math.hypot(bx - avoid[0], by - avoid[1]) < 0.04) continue;
    const span = rng.range(0.0036, 0.0048);
    const lift = rng.range(0.0012, 0.002);
    const fly: [number, number, number, number] = [speed * rng.range(0.95, 1.05), 0.0012, rng.range(1.2, 1.8), rng.next() * 6.28];
    const s: Stroke = {
      element: 'bird', part: 'bird', depth: 0.25, size: 0.0015, tone: 0.85, chars: () => '鳥',
      taper: flat, noi: 0, pressMin: 1, air: true, ignoreCover: true, motion: () => ({ anim: Anim.Fly, p: fly }),
    };
    p.stroke([[bx - span, by - lift], [bx - span * 0.4, by - lift * 0.2], [bx, by]], s, rng);
    p.stroke([[bx, by], [bx + span * 0.4, by - lift * 0.3], [bx + span, by - lift * 1.1]], s, rng);
  }
}
