import type { Painter, Stroke } from './brush';
import { bounds, inside, type P } from './geom';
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
  /** Everything the boat and its fisherman cover, rod included, for the water to keep clear. */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** The middle of the hull and the fisherman, where a camera framing them looks. */
  centre: P;
  draw: (p: Painter, rng: Rng) => void;
}

/**
 * A fishing boat, after boat01: a dark crescent hull whose ends ride up out of the water,
 * and the fisherman standing near the stern in a conical hat and a straw cape, his rod
 * out past the stern over the water. The hull and the figure are solid masses of 舟 and
 * 人, so at full view they read as one dark shape. Every glyph of it rocks together
 * (Bob, one shared phase).
 */
export function boat(rng: Rng, x: number, y: number, len: number, dir: 1 | -1): Boat {
  const k = len / 0.05;
  const top = 0.0026 * k;
  const bot = 0.0092 * k;
  const y0 = y - 0.006 * k;
  const N = 28;
  const deck: P[] = [];
  const keel: P[] = [];
  const at = (u: number): P => [x + (u - 0.5) * len * dir, y0 + top * Math.sqrt(Math.sin(Math.PI * u))];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const s = Math.sqrt(Math.sin(Math.PI * u));
    const hx = x + (u - 0.5) * len * dir;
    deck.push([hx, y0 + top * s]);
    keel.push([hx, y0 + bot * Math.pow(Math.sin(Math.PI * u), 0.7)]);
  }
  const hull: P[] = [...deck, ...[...keel].reverse()];

  // The fisherman, in k units above his feet: legs, a straw cape wider at the hem, the
  // head, and a broad, shallow hat whose brim overhangs his shoulders.
  const [mx, feet] = at(0.26);
  const lean = -0.001 * k * dir;
  const hem = feet - 0.003 * k;
  const shoulder = feet - 0.0115 * k;
  const head = feet - 0.0127 * k;
  const brim = feet - 0.0137 * k;
  const apex = feet - 0.0168 * k;
  const cape: P[] = [
    [mx - 0.0047 * k, hem], [mx + 0.0047 * k, hem],
    [mx + 0.0034 * k + lean * 0.6, feet - 0.0085 * k],
    [mx + 0.0022 * k + lean, shoulder], [mx - 0.0022 * k + lean, shoulder],
    [mx - 0.0034 * k + lean * 0.6, feet - 0.0085 * k],
  ];
  const hatC = mx + lean * 1.3;
  const hatW = 0.0062 * k;
  const hat: P[] = [[hatC - hatW, brim], [hatC + hatW, brim], [hatC + hatW * 0.25, apex], [hatC - hatW * 0.25, apex]];
  const man: P[] = [
    [mx - hatW, apex], [mx + hatW, apex], [mx + hatW, feet], [mx - hatW, feet],
  ];
  // The rod leaves his hands and runs out past the stern; the line drops to the water.
  const hand: P = [mx - 0.003 * k * dir, feet - 0.0095 * k];
  const tip: P = [mx - 0.03 * k * dir, feet - 0.022 * k];
  const ends = [deck[0][0], deck[N][0], tip[0], hatC - hatW, hatC + hatW];
  const box = {
    x0: Math.min(...ends), x1: Math.max(...ends),
    y0: Math.min(apex, tip[1]), y1: y0 + bot,
  };
  // The hull and the figure, centred; the rod may run out of a close frame.
  const centre: P = [x, (apex + box.y1) / 2];

  const bob: [number, number, number, number] = [0.0005 * Math.min(k, 1.4), 0.55, rng.range(0, Math.PI * 2), 0.025];
  const draw = (p: Painter, r: Rng) => {
    const motion = () => ({ anim: Anim.Bob, p: bob });
    const z = 0.0022 * k;
    const hullS: Stroke = {
      element: 'boat', part: 'boat', depth: 0.75, size: z, tone: 1, chars: () => '舟', motion,
      noi: 0.1, pressMin: 0.75, ignoreCover: true, jitter: 3,
    };
    // A crisp gunwale and keel first, then the body of the hull packed solid between them.
    p.stroke(deck, { ...hullS, size: z * 1.05, pack: 0.8, taper: (t) => 0.75 + 0.25 * Math.sin(Math.PI * t) }, r);
    p.stroke(keel.slice(2, -2), { ...hullS, pack: 0.7, taper: (t) => 0.6 + 0.4 * Math.sin(Math.PI * t) }, r);
    const hb = bounds(hull);
    p.scatter(hb, { ...hullS, size: z * 0.92 }, r, (px, py) => (inside(hull, px, py) ? 1.4 : 0), 4, () => r.range(0.86, 1));

    const s = 0.0016 * k;
    const manS: Stroke = {
      element: 'fisherman', part: 'fisherman', depth: 0.76, size: s, tone: 1, chars: () => '人', motion,
      noi: 0.1, pressMin: 0.9, taper: flat, ignoreCover: true, jitter: 3,
    };
    // Legs, then the cape and the hat filled solid and nearly black, the head between.
    p.stroke([[mx - 0.0015 * k, feet], [mx - 0.001 * k, hem]], { ...manS, pack: 0.7 }, r);
    p.stroke([[mx + 0.0015 * k, feet], [mx + 0.001 * k, hem]], { ...manS, pack: 0.7 }, r);
    p.stroke([[hatC - hatW, brim], [hatC + hatW, brim]], { ...manS, pack: 0.7 }, r);
    p.scatter(bounds(hat), manS, r, (px, py) => (inside(hat, px, py) ? 1.4 : 0), 6, () => 1);
    p.put({ ...manS, pack: 0.5 }, r, mx + lean * 1.1, head, s * 0.95, 1);
    p.scatter(bounds(cape), manS, r, (px, py) => (inside(cape, px, py) ? 1.4 : 0), 6, () => r.range(0.9, 1));
    const rod: Stroke = { ...manS, chars: chooser('fisherman', 0.5), size: s * 0.85, tone: 1, spacing: 0.7 };
    p.stroke([hand, tip], { ...rod, width: s * 1.3, pack: 0.75, taper: (t) => 1 - 0.75 * t }, r);
    p.stroke([tip, [tip[0] - 0.0012 * k * dir, y + 0.0015 * k]], { ...rod, chars: () => '人', size: s * 0.7, tone: 0.4, spacing: 1.5 }, r);
  };
  return { hull, man, box, centre, draw };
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
  const arcs: [number, number, number][] = [[a0, rng.range(0.3, 0.42), 0.3], [a0 + Math.PI * rng.range(1.15, 1.35), rng.range(0.08, 0.14), 0.2]];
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
