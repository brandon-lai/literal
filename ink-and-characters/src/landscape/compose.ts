import dictionary from '../data/dictionary.json';
import { Noise, clamp, lerp, smoothstep } from './noise';
import { Placer, throwDarts, walk, type Pt } from './placer';
import { Rng } from './rng';
import { Anim, FALL_SAMPLES, H, Paint, type ElementId, type Glyph, type Landmarks, type Scene } from './types';

export const SHIMMER: readonly string[] = dictionary.shimmer;

const ROWS = new Map<ElementId, string[]>();
for (const el of dictionary.elements) ROWS.set(el.id as ElementId, [el.primary, ...el.variants]);
ROWS.set('inscription', [...new Set(dictionary.inscription.lines.join(''))]);

export function rowOf(el: ElementId): readonly string[] {
  const row = ROWS.get(el);
  if (!row) throw new Error(`no dictionary row for ${el}`);
  return row;
}

/* ------------------------------------------------------------------ shapes */

/**
 * A rounded rock or hill: a cap curve on top and straight flanks below, down to
 * `bottom`. Main-peak lobes, banks and boulders are all mounds. Lower tops sit
 * nearer the viewer, as in a hanging scroll's "high distance".
 */
interface Mound {
  id: number;
  cx: number;
  top: number;
  w: number;
  h: number;
  bottom: number;
  x0: number;
  caps: Float64Array;
}

const CAP_SAMPLES = 160;

function makeMound(
  noise: Noise, id: number, cx: number, top: number, w: number, h: number, bottom: number,
  a: number, b: number, roughness: number,
): Mound {
  const caps = new Float64Array(CAP_SAMPLES + 1);
  for (let i = 0; i <= CAP_SAMPLES; i++) {
    const u = -1 + (2 * i) / CAP_SAMPLES;
    const prof = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), a)), b);
    const x = cx + u * w;
    const wob = noise.fbm(x * 38 + id * 1.7, id * 4.1, 3) * roughness * Math.min(1, 1.6 - Math.abs(u));
    caps[i] = top + h * (1 - prof) + wob;
  }
  return { id, cx, top, w, h, bottom, x0: cx - w, caps };
}

/** y of the mound's cap at x, or NaN outside its span. */
function capY(m: Mound, x: number): number {
  const f = ((x - m.x0) / (2 * m.w)) * CAP_SAMPLES;
  if (f < 0 || f > CAP_SAMPLES) return NaN;
  const i = Math.min(CAP_SAMPLES - 1, Math.floor(f));
  const t = f - i;
  return m.caps[i] * (1 - t) + m.caps[i + 1] * t;
}

function inMound(m: Mound, x: number, y: number): boolean {
  if (y > m.bottom) return false;
  const c = capY(m, x);
  return c === c && y >= c;
}

/** Index of the nearest mound covering the point (mounds sorted back to front), or -1. */
function frontmost(ms: readonly Mound[], x: number, y: number): number {
  for (let i = ms.length - 1; i >= 0; i--) if (inMound(ms[i], x, y)) return i;
  return -1;
}

/** Darkness just above the caps of nearer mounds: the crevice where one form passes behind another. */
function crevice(ms: readonly Mound[], i: number, x: number, y: number, reach: number): number {
  let c = 0;
  for (let j = i + 1; j < ms.length; j++) {
    const cy = capY(ms[j], x);
    if (cy !== cy) continue;
    const dv = cy - y;
    if (dv > 0 && dv < reach * 3) c = Math.max(c, Math.exp(-dv / reach));
  }
  return c;
}

interface Occluder {
  depth: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  inside: (x: number, y: number) => boolean;
}

/* ----------------------------------------------------------------- compose */

interface Ctx {
  seed: string;
  noise: Noise;
  solid: Placer;
  air: Placer;
  glyphs: Glyph[];
  occluders: Occluder[];
}

function occluded(ctx: Ctx, x: number, y: number, depth: number): boolean {
  for (const o of ctx.occluders) {
    if (o.depth <= depth || x < o.x0 || x > o.x1 || y < o.y0 || y > o.y1) continue;
    if (o.inside(x, y)) return true;
  }
  return false;
}

function pick(rng: Rng, el: ElementId, primaryShare: number): string {
  const row = rowOf(el);
  if (row.length === 1 || rng.next() < primaryShare) return row[0];
  return row[1 + rng.int(row.length - 1)];
}

function add(ctx: Ctx, g: Partial<Glyph> & Pick<Glyph, 'x' | 'y' | 'size' | 'char' | 'element' | 'part' | 'tone' | 'depth'>, rng: Rng, jitterDeg = 4): Glyph {
  const glyph: Glyph = {
    rot: (rng.next() * 2 - 1) * (jitterDeg * Math.PI) / 180,
    blur: 0,
    bleed: 0,
    birth: 0,
    anim: Anim.Static,
    p: [0, 0, 0, 0],
    paint: Paint.Ink,
    ...g,
  };
  ctx.glyphs.push(glyph);
  return glyph;
}

export function composeScene(seed: string): Scene {
  const rng = (label: string) => new Rng(seed, label);
  const ctx: Ctx = {
    seed,
    noise: new Noise(rng('noise')),
    solid: new Placer(0.012),
    air: new Placer(0.02),
    glyphs: [],
    occluders: [],
  };
  const L = layout(ctx, rng('layout'));

  // Nearest first, so foreground structure claims its space before anything behind it.
  placeHero(ctx, L, rng('hero'));
  placeInscription(ctx, rng('inscription'));
  placePines(ctx, L, rng('pines'));
  placeBoat(ctx, L, rng('boat'));
  placeRocks(ctx, L.foreground, 'foreground-rock', 0.85, L, rng('foreground'));
  placeRiver(ctx, L, rng('river'));
  placePavilion(ctx, L, rng('pavilion'));
  placeRocks(ctx, L.banks, 'bank', 0.6, L, rng('banks'));
  placeFalls(ctx, L, rng('falls'));
  placePeak(ctx, L, rng('peak'));
  placeRange(ctx, L.farB, 'far-range', 0.25, L, rng('far-b'));
  placeRange(ctx, L.farA, 'far-range', 0.1, L, rng('far-a'));
  placeMoon(ctx, L, rng('moon'));
  placeBirds(ctx, L, rng('birds'));
  placeMist(ctx, L, rng('mist'));
  placeClouds(ctx, L, rng('clouds'));

  computeBleed(ctx.glyphs);
  computeBirths(ctx.glyphs, rng('bloom'));

  const order = (g: Glyph) => (g.paint === Paint.Ink ? 0 : g.paint === Paint.Paper ? 1 : 2);
  const glyphs = ctx.glyphs
    .map((g, i) => ({ g, i }))
    .sort((a, b) => order(a.g) - order(b.g) || a.g.depth - b.g.depth || a.i - b.i)
    .map(({ g }) => g);

  return { seed, glyphs, landmarks: L.landmarks };
}

/* ------------------------------------------------------------------ layout */

interface Pine {
  root: Pt;
  height: number;
  lean: number;
  sway: number;
  clumps: { x: number; y: number; rx: number; ry: number }[];
  trunk: Pt[];
}

interface Layout {
  peak: Mound[];
  banks: Mound[];
  foreground: Mound[];
  farA: Mound[];
  farB: Mound[];
  fallX: (y: number) => number;
  fallTop: number;
  fallBottom: number;
  cascadeX: number;
  cascadeTop: number;
  cascadeBottom: number;
  river: Pt[];
  riverHalf: (s: number) => number;
  riverDist: (x: number, y: number) => { d: number; s: number; tx: number; ty: number };
  pines: Pine[];
  ledge: Mound;
  moon: { x: number; y: number; r: number };
  landmarks: Landmarks;
}

function layout(ctx: Ctx, rng: Rng): Layout {
  const noise = ctx.noise;
  let id = 0;

  // Main peak: rows of domes widening toward the base, in the manner of Fan Kuan's
  // central massif. The summit sits a little off centre and the massif sways.
  const sx = rng.range(0.45, 0.53);
  const sy = rng.range(0.17, 0.2);
  const baseTop = 0.84;
  const rows = 7 + rng.int(2);
  const sway = rng.range(0, Math.PI * 2);
  const centreAt = (t: number) => sx + 0.045 * Math.sin(t * 2.4 + sway) * t;
  const halfAt = (t: number) => 0.05 + 0.3 * Math.pow(t, 0.85);
  const peak: Mound[] = [];
  for (let k = 0; k < rows; k++) {
    const t = k / (rows - 1);
    const rowTop = sy + t * (baseTop - sy) + rng.range(-0.01, 0.01);
    const half = halfAt(t);
    const n = k === 0 ? 1 : Math.min(5, Math.max(1, Math.round(1 + t * 4 + rng.range(-0.45, 0.45))));
    for (let j = 0; j < n; j++) {
      const f = n === 1 ? rng.range(-0.15, 0.15) : -1 + (2 * j) / (n - 1);
      const cx = centreAt(t) + f * half * 0.74 + rng.range(-0.012, 0.012);
      const w = (half / Math.max(1, n * 0.7)) * rng.range(0.92, 1.18);
      const h = w * rng.range(0.6, 1.0);
      const top = rowTop + Math.abs(f) * rng.range(0.015, 0.05) + (k === 0 ? 0 : rng.range(0, 0.02));
      peak.push(makeMound(noise, id++, cx, top, w, h, 1.04, 2, rng.range(0.5, 0.75), 0.006));
    }
  }
  peak.sort((a, b) => a.top - b.top);

  // Waterfall down the right flank, from a cleft into the mist band.
  const fallT0 = rng.range(0.3, 0.4);
  const fallTop0 = sy + fallT0 * (baseTop - sy);
  const fallPhase = rng.range(0, 6.28);
  const fallX = (y: number) => {
    const t = clamp((y - sy) / (baseTop - sy), 0, 1.2);
    return centreAt(t) + halfAt(t) * 0.44 + 0.006 * Math.sin(y * 31 + fallPhase);
  };
  // Start the fall at the cap of whichever dome is in front at that point, so it leaves a cleft.
  let fallTop = fallTop0;
  const fi = frontmost(peak, fallX(fallTop0), fallTop0);
  if (fi >= 0) fallTop = Math.max(sy + 0.08, capY(peak[fi], fallX(fallTop0)) + 0.004);
  const fallBottom = 0.93;

  // Middle-ground banks, with a lower cascade between two of them.
  const cascadeX = fallX(0.9) - rng.range(0.0, 0.03);
  const cascadeTop = 1.05;
  const cascadeBottom = 1.2;
  const banks: Mound[] = [];
  const ledgeCx = rng.range(0.19, 0.25);
  const ledge = makeMound(noise, id++, ledgeCx, rng.range(1.12, 1.14), 0.085, 0.012, 1.36, 4, 0.6, 0.002);
  banks.push(makeMound(noise, id++, rng.range(0.02, 0.07), rng.range(1.05, 1.08), 0.11, 0.05, 1.36, 2, 0.7, 0.006));
  banks.push(ledge);
  banks.push(makeMound(noise, id++, ledgeCx + 0.13, rng.range(1.17, 1.2), 0.075, 0.035, 1.34, 2, 0.65, 0.005));
  banks.push(makeMound(noise, id++, cascadeX - 0.07, rng.range(1.07, 1.1), 0.05, 0.04, 1.25, 2, 0.6, 0.005));
  banks.push(makeMound(noise, id++, cascadeX + 0.085, rng.range(1.04, 1.07), 0.065, 0.05, 1.27, 2, 0.6, 0.006));
  banks.push(makeMound(noise, id++, rng.range(0.83, 0.88), rng.range(1.0, 1.04), 0.13, 0.07, 1.3, 2, 0.7, 0.007));
  banks.push(makeMound(noise, id++, rng.range(0.95, 1.0), rng.range(1.08, 1.12), 0.08, 0.04, 1.32, 2, 0.6, 0.005));
  banks.sort((a, b) => a.top - b.top);

  // River: zig-zags toward the viewer, widening as it comes.
  const j = () => rng.range(-0.025, 0.025);
  const river: Pt[] = catmull([
    [cascadeX, 1.205],
    [cascadeX - 0.1 + j(), 1.255],
    [0.33 + j(), 1.3],
    [0.24 + j(), 1.36],
    [0.36 + j(), 1.43],
    [0.62 + j(), 1.49],
    [0.66 + j(), 1.56],
    [0.5 + j(), 1.64],
    [0.4 + j(), 1.72],
    [0.36 + j(), 1.84],
  ]);
  const riverLen: number[] = [0];
  for (let i = 1; i < river.length; i++) riverLen.push(riverLen[i - 1] + Math.hypot(river[i][0] - river[i - 1][0], river[i][1] - river[i - 1][1]));
  const total = riverLen[riverLen.length - 1];
  const riverHalf = (s: number) => 0.012 + 0.095 * Math.pow(clamp(s), 1.05);
  const riverDist = (x: number, y: number) => {
    let best = Infinity;
    let bs = 0;
    let btx = 1;
    let bty = 0;
    for (let i = 1; i < river.length; i++) {
      const [ax, ay] = river[i - 1];
      const [bx, by] = river[i];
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
        bs = (riverLen[i - 1] + t * len) / total;
        btx = dx / len;
        bty = dy / len;
      }
    }
    return { d: Math.sqrt(best), s: bs, tx: btx, ty: bty };
  };

  // Boat on a calm, wide stretch.
  const bs = rng.range(0.42, 0.5);
  const bi = Math.round(bs * (river.length - 1));
  const boat = { x: river[bi][0] + rng.range(-0.02, 0.02), y: river[bi][1] + rng.range(-0.004, 0.006) };

  // Foreground boulders.
  const foreground: Mound[] = [];
  foreground.push(makeMound(noise, id++, rng.range(0.07, 0.12), rng.range(1.5, 1.54), 0.15, 0.07, 1.9, 2, 0.7, 0.008));
  foreground.push(makeMound(noise, id++, rng.range(0.0, 0.03), rng.range(1.42, 1.47), 0.075, 0.05, 1.9, 2, 0.65, 0.006));
  foreground.push(makeMound(noise, id++, rng.range(0.23, 0.27), rng.range(1.6, 1.64), 0.09, 0.05, 1.9, 2, 0.7, 0.007));
  foreground.push(makeMound(noise, id++, rng.range(0.85, 0.9), rng.range(1.57, 1.61), 0.14, 0.06, 1.9, 2, 0.7, 0.008));
  foreground.push(makeMound(noise, id++, rng.range(0.98, 1.02), rng.range(1.48, 1.52), 0.08, 0.05, 1.9, 2, 0.65, 0.006));
  foreground.sort((a, b) => a.top - b.top);

  // Pines rooted on the left boulders, two small ones on the right.
  const pines: Pine[] = [];
  const roots: [number, number][] = [
    [rng.range(0.05, 0.09), rng.range(0.34, 0.42)],
    [rng.range(0.13, 0.17), rng.range(0.3, 0.38)],
    [rng.range(0.21, 0.25), rng.range(0.22, 0.28)],
    [rng.range(0.83, 0.87), rng.range(0.13, 0.17)],
    [rng.range(0.91, 0.95), rng.range(0.1, 0.13)],
  ];
  for (const [rx, height] of roots) {
    const m = foreground[frontmostAtX(foreground, rx)];
    const ry = capY(m, rx) + 0.008;
    pines.push(makePine(rng, [rx, ry], height));
  }

  // Far ranges: overlapping peaked hills, palest farthest.
  const farA: Mound[] = [];
  const nA = 5 + rng.int(2);
  for (let i = 0; i < nA; i++) {
    const cx = -0.1 + (1.2 * (i + rng.range(0.2, 0.8))) / nA;
    const side = Math.abs(cx - 0.5) * 2;
    const top = lerp(0.52, 0.4, side) + rng.range(-0.04, 0.04);
    farA.push(makeMound(noise, id++, cx, top, rng.range(0.1, 0.17), rng.range(0.06, 0.12), 0.9, rng.range(1.4, 1.8), rng.range(1.0, 1.3), 0.008));
  }
  farA.sort((a, b) => a.top - b.top);
  const farB: Mound[] = [];
  for (const [lo, hi] of [[-0.05, 0.3], [0.7, 1.05]] as const) {
    const n = 2 + rng.int(2);
    for (let i = 0; i < n; i++) {
      const cx = lo + ((hi - lo) * (i + rng.range(0.2, 0.8))) / n;
      const edge = Math.min(Math.abs(cx), Math.abs(1 - cx));
      const top = 0.58 + edge * 0.25 + rng.range(-0.03, 0.04);
      farB.push(makeMound(noise, id++, cx, top, rng.range(0.08, 0.13), rng.range(0.06, 0.11), 1.0, rng.range(1.5, 2), rng.range(0.9, 1.2), 0.007));
    }
  }
  farB.sort((a, b) => a.top - b.top);

  const moon = { x: rng.range(0.13, 0.2), y: rng.range(0.13, 0.17), r: rng.range(0.032, 0.038) };

  // Occluders, nearest first. Margins keep a hairline of paper between planes.
  const box = (ms: Mound[], pad: number) => ({
    x0: Math.min(...ms.map((m) => m.cx - m.w)) - pad,
    x1: Math.max(...ms.map((m) => m.cx + m.w)) + pad,
    y0: Math.min(...ms.map((m) => m.top)) - pad - 0.02,
    y1: Math.max(...ms.map((m) => m.bottom)) + pad,
  });
  const inAny = (ms: Mound[], pad: number) => (x: number, y: number) =>
    inMound2(ms, x, y, pad);
  for (const p of pines) {
    for (const c of p.clumps) {
      ctx.occluders.push({
        depth: 0.95, x0: c.x - c.rx, x1: c.x + c.rx, y0: c.y - c.ry, y1: c.y + c.ry,
        inside: (x, y) => ((x - c.x) / c.rx) ** 2 + ((y - c.y) / c.ry) ** 2 < 1,
      });
    }
    for (let i = 1; i < p.trunk.length; i++) {
      const [ax, ay] = p.trunk[i - 1];
      const [bx, by] = p.trunk[i];
      ctx.occluders.push({
        depth: 0.95, x0: Math.min(ax, bx) - 0.012, x1: Math.max(ax, bx) + 0.012, y0: Math.min(ay, by) - 0.012, y1: Math.max(ay, by) + 0.012,
        inside: (x, y) => segDist(x, y, ax, ay, bx, by) < 0.009,
      });
    }
  }
  ctx.occluders.push({ depth: 0.85, ...box(foreground, 0.006), inside: inAny(foreground, 0.006) });
  ctx.occluders.push({
    depth: 0.75, x0: boat.x - 0.04, x1: boat.x + 0.04, y0: boat.y - 0.03, y1: boat.y + 0.012,
    inside: (x, y) => Math.abs(x - boat.x) < 0.032 && y > boat.y - 0.026 && y < boat.y + 0.01,
  });
  ctx.occluders.push({
    depth: 0.7, x0: -0.2, x1: 1.2, y0: 1.18, y1: 1.9,
    inside: (x, y) => {
      const r = riverDist(x, y);
      return r.d < riverHalf(r.s) + 0.004;
    },
  });
  ctx.occluders.push({ depth: 0.6, ...box(banks, 0.006), inside: inAny(banks, 0.006) });
  ctx.occluders.push({
    depth: 0.45, x0: 0, x1: 1, y0: fallTop - 0.01, y1: fallBottom,
    inside: (x, y) => y > fallTop - 0.004 && y < fallBottom && Math.abs(x - fallX(y)) < 0.026,
  });
  ctx.occluders.push({ depth: 0.4, ...box(peak, 0.008), inside: inAny(peak, 0.008) });
  ctx.occluders.push({ depth: 0.25, ...box(farB, 0.006), inside: inAny(farB, 0.006) });

  // The landing glyph: on a lit, upper dome, clear of the waterfall.
  let hero = { x: sx, y: sy + 0.06, size: 0.0175 };
  const candidates = peak.slice(1, Math.min(peak.length, 6));
  for (const m of candidates) {
    const x = m.cx - m.w * 0.25;
    const y = capY(m, x) + Math.max(0.022, m.h * 0.45);
    if (frontmost(peak, x, y) === peak.indexOf(m) && Math.abs(x - fallX(y)) > 0.05) {
      hero = { x, y, size: 0.0175 };
      break;
    }
  }

  const seal = { x: 0.873, y: 0.412, size: 0.038, rot: rng.range(-0.03, 0.01) };

  return {
    peak, banks, foreground, farA, farB,
    fallX, fallTop, fallBottom, cascadeX, cascadeTop, cascadeBottom,
    river, riverHalf, riverDist, pines, ledge, moon,
    landmarks: {
      hero,
      waterfall: { x0: fallX(fallTop), y0: fallTop, x1: fallX(fallBottom), y1: fallBottom },
      fallPath: {
        y0: fallTop,
        y1: fallBottom,
        xs: Array.from({ length: FALL_SAMPLES }, (_, i) => fallX(fallTop + ((fallBottom - fallTop) * i) / (FALL_SAMPLES - 1))),
      },
      cascade: { x: cascadeX, y0: cascadeTop, y1: cascadeBottom },
      boat,
      seal,
    },
  };
}

function inMound2(ms: readonly Mound[], x: number, y: number, pad: number): boolean {
  for (const m of ms) {
    if (y > m.bottom + pad) continue;
    const c = capY(m, Math.max(m.x0, Math.min(m.x0 + 2 * m.w, x)));
    if (c !== c) continue;
    if (x < m.x0 - pad || x > m.x0 + 2 * m.w + pad) continue;
    if (y >= c - pad) return true;
  }
  return false;
}

function frontmostAtX(ms: readonly Mound[], x: number): number {
  let best = 0;
  let bestY = -Infinity;
  for (let i = 0; i < ms.length; i++) {
    const c = capY(ms[i], x);
    if (c === c && c > bestY - 1 && (bestY === -Infinity || c < bestY)) {
      best = i;
      bestY = c;
    }
  }
  return best;
}

function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-12));
  return Math.hypot(ax + dx * t - x, ay + dy * t - y);
}

function catmull(pts: Pt[], per = 10): Pt[] {
  const out: Pt[] = [];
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

function makePine(rng: Rng, root: Pt, height: number): Pine {
  const lean = rng.range(-0.25, 0.25);
  const sway = rng.range(0, 6.28);
  const trunk: Pt[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    trunk.push([root[0] + lean * height * t + 0.012 * Math.sin(t * 5 + sway) * t, root[1] - height * t]);
  }
  const clumps: Pine['clumps'] = [];
  const tiers = 4 + rng.int(3);
  let side = rng.chance(0.5) ? 1 : -1;
  for (let k = 0; k < tiers; k++) {
    const t = 0.42 + (0.55 * k) / (tiers - 1) + rng.range(-0.03, 0.03);
    const i = Math.min(steps, Math.round(t * steps));
    const [tx, ty] = trunk[i];
    const reach = (0.022 + 0.05 * (1 - t)) * (height / 0.35) * rng.range(0.8, 1.15);
    const rx = (0.02 + 0.022 * (1 - t)) * (height / 0.35) * rng.range(0.85, 1.15);
    clumps.push({ x: tx + side * reach, y: ty - rng.range(0.0, 0.01), rx, ry: rx * rng.range(0.38, 0.5) });
    side = -side;
  }
  const [cx, cy] = trunk[steps];
  const crown = 0.024 * (height / 0.35);
  clumps.push({ x: cx, y: cy, rx: crown, ry: crown * 0.48 });
  return { root, height, lean, sway, clumps, trunk };
}

/* ------------------------------------------------------------- placement */

function placeHero(ctx: Ctx, L: Layout, rng: Rng): void {
  const h = L.landmarks.hero;
  ctx.solid.add(h.x, h.y, h.size * 0.72);
  add(ctx, { x: h.x, y: h.y, size: h.size, char: '山', element: 'mountain', part: 'main-peak', tone: 0.9, depth: 0.4, blur: 0.3 }, rng, 0);
}

function placeInscription(ctx: Ctx, rng: Rng): void {
  const lines = dictionary.inscription.lines;
  const size = 0.024;
  const top = 0.205;
  lines.forEach((line, col) => {
    const x = 0.917 - col * 0.044;
    [...line].forEach((ch, i) => {
      const s = size * rng.range(0.94, 1.05);
      add(ctx, {
        x: x + rng.range(-0.0015, 0.0015), y: top + i * size * 1.08 + s / 2, size: s, char: ch,
        element: 'inscription', part: 'inscription', tone: 0.86, depth: 1, blur: 0,
        p: [col * 5 + i, 0, 0, 0],
      }, rng, 1.5);
    });
  });
}

function placePines(ctx: Ctx, L: Layout, rng: Rng): void {
  for (const pine of L.pines) {
    const scale = pine.height / 0.35;
    // Needle clumps first: dense, darkest, flattened like brushed pine fans.
    for (const c of pine.clumps) {
      const s0 = 0.0105 * Math.max(0.75, scale);
      throwDarts(ctx.solid, rng, {
        x0: c.x - c.rx, y0: c.y - c.ry, x1: c.x + c.rx, y1: c.y + c.ry, darts: 2.5e6,
        density: (x, y) => {
          const e = ((x - c.x) / c.rx) ** 2 + ((y - c.y) / c.ry) ** 2;
          return e < 1 ? 0.85 : 0;
        },
        radius: () => s0 * 0.31,
        place: (x, y) => {
          const e = ((x - c.x) / c.rx) ** 2 + ((y - c.y) / c.ry) ** 2;
          add(ctx, {
            x, y, size: s0 * rng.range(0.9, 1.12), char: pick(rng, 'pine', 0.86), element: 'pine', part: 'pine',
            tone: clamp(0.97 - 0.25 * e + rng.range(-0.05, 0.03)), depth: 0.95,
          }, rng, 5);
        },
      });
    }
    // Trunk: a chain of 木 from the root up, thicker at the base.
    const pts = walk(pine.trunk, (s) => 0.0125 * Math.max(0.7, scale) * (1 - 0.3 * s) * 0.82, rng, 0.12);
    for (const p of pts) {
      const s = 0.0125 * Math.max(0.7, scale) * (1 - 0.3 * p.s);
      if (ctx.solid.tryAdd(p.x, p.y, s * 0.36)) {
        add(ctx, { x: p.x, y: p.y, size: s, char: '木', element: 'pine', part: 'pine', tone: rng.range(0.82, 0.92), depth: 0.95 }, rng, 3);
      }
    }
  }
}

function placeBoat(ctx: Ctx, L: Layout, rng: Rng): void {
  const { x, y } = L.landmarks.boat;
  const s = 0.0115;
  const bob = (amp: number): [number, number, number, number] => [amp, 0.55, rng.range(0, 6.28), 0.03];
  const phase = bob(0.0012);
  for (const dx of [-1, 0, 1]) {
    const gx = x + dx * s * 0.98;
    const gy = y + Math.abs(dx) * -0.0018;
    ctx.solid.add(gx, gy, s * 0.4);
    add(ctx, { x: gx, y: gy, size: s, char: '舟', element: 'boat', part: 'boat', tone: 0.88, depth: 0.75, anim: Anim.Bob, p: phase }, rng, 0);
  }
  ctx.solid.add(x + s * 0.25, y - s * 1.02, s * 0.4);
  add(ctx, { x: x + s * 0.25, y: y - s * 1.02, size: s * 1.02, char: '人', element: 'fisherman', part: 'fisherman', tone: 0.92, depth: 0.76, anim: Anim.Bob, p: phase }, rng, 0);
}

function placeRocks(ctx: Ctx, ms: Mound[], part: string, depth: number, L: Layout, rng: Rng): void {
  const near = depth > 0.7;
  const sBase = near ? 0.0155 : 0.0118;
  const noise = ctx.noise;
  const cut = (x: number, y: number) => {
    if (part !== 'bank') return false;
    return y > L.cascadeTop - 0.01 && y < L.cascadeBottom + 0.01 && Math.abs(x - L.cascadeX) < 0.012;
  };
  // Contours along every visible cap, then crests of moss.
  ms.forEach((m, i) => {
    const pts: Pt[] = [];
    for (let k = 0; k <= 60; k++) {
      const x = m.x0 + (2 * m.w * k) / 60;
      pts.push([x, capY(m, x)]);
    }
    for (const p of walk(pts, () => sBase * 0.9, rng, 0.22)) {
      if (frontmost(ms, p.x, p.y + 0.002) !== i || occluded(ctx, p.x, p.y, depth) || cut(p.x, p.y)) continue;
      if (p.y > 1.86 || p.x < -0.02 || p.x > 1.02) continue;
      const s = sBase * rng.range(1.0, 1.15);
      if (!ctx.solid.tryAdd(p.x, p.y + s * 0.25, s * 0.4)) continue;
      add(ctx, { x: p.x, y: p.y + s * 0.25, size: s, char: pick(rng, 'cliff', 0.55), element: 'cliff', part, tone: near ? rng.range(0.82, 0.95) : rng.range(0.7, 0.85), depth }, rng, 5);
      if (Math.abs(p.tx) > 0.6 && rng.chance(near ? 0.3 : 0.22)) {
        const ms2 = 0.0062 * rng.range(0.85, 1.15);
        const mx = p.x + rng.range(-0.004, 0.004);
        const my = p.y - ms2 * 0.35;
        if (ctx.solid.tryAdd(mx, my, ms2 * 0.38)) {
          add(ctx, { x: mx, y: my, size: ms2, char: pick(rng, 'moss', 0.35), element: 'moss', part: 'moss', tone: rng.range(0.85, 0.97), depth: depth + 0.01 }, rng, 8);
        }
      }
    }
  });
  // Axe-cut texture: diagonal streaks hanging from each cap, dark on the shadow side.
  const x0 = Math.min(...ms.map((m) => m.x0)) - 0.01;
  const x1 = Math.max(...ms.map((m) => m.x0 + 2 * m.w)) + 0.01;
  const y0 = Math.min(...ms.map((m) => m.top)) - 0.02;
  const y1 = Math.min(1.85, Math.max(...ms.map((m) => m.bottom)));
  throwDarts(ctx.solid, rng, {
    x0, y0, x1, y1, darts: 7e5,
    density: (x, y) => {
      const i = frontmost(ms, x, y);
      if (i < 0 || occluded(ctx, x, y, depth) || cut(x, y)) return 0;
      const m = ms[i];
      const u = (x - m.cx) / m.w;
      const dc = y - capY(m, x);
      const side = 0.5 + 0.5 * u;
      const streak = smoothstep(-0.05, 0.5, noise.n(u * 6 + dc * 9 + m.id * 5.3, m.id * 2.1 + dc * 2));
      const hang = Math.exp(-dc / (near ? 0.07 : 0.05));
      const crev = crevice(ms, i, x, y, 0.012);
      let d = 0.05 + 0.75 * side * streak * hang + 0.8 * crev + 0.25 * smoothstep(0.6, 1, Math.abs(u)) * streak;
      if (part === 'bank') d *= 1 - smoothstep(1.27, 1.36, y);
      if (near) d *= smoothstep(1.86, 1.8, y);
      return clamp(d);
    },
    radius: () => sBase * 0.42,
    place: (x, y) => {
      const i = frontmost(ms, x, y);
      const m = ms[i];
      const u = (x - m.cx) / m.w;
      const crev = crevice(ms, i, x, y, 0.012);
      const tone = clamp((near ? 0.5 : 0.38) + 0.28 * (0.5 + 0.5 * u) + 0.25 * crev + rng.range(-0.06, 0.06));
      add(ctx, { x, y, size: sBase * rng.range(0.88, 1.05), char: pick(rng, 'cliff', 0.55), element: 'cliff', part, tone, depth }, rng, 5);
    },
  });
  // Small trees along the banks' crests: groves far off, foliage dots nearer.
  if (part === 'bank') {
    ms.forEach((m, i) => {
      if (m === L.ledge || rng.chance(0.35)) return;
      const n = 2 + rng.int(4);
      for (let k = 0; k < n; k++) {
        const x = m.cx + rng.range(-0.7, 0.7) * m.w;
        const y = capY(m, x) - 0.006;
        if (frontmost(ms, x, y + 0.008) !== i || occluded(ctx, x, y, 0.62)) continue;
        const s = 0.0095 * rng.range(0.9, 1.1);
        if (!ctx.solid.tryAdd(x, y, s * 0.38)) continue;
        add(ctx, { x, y, size: s, char: rng.chance(0.6) ? '林' : '木', element: 'pine', part: 'grove', tone: rng.range(0.62, 0.8), depth: 0.62 }, rng, 4);
        for (let d = 0; d < 3; d++) {
          const dx = x + rng.range(-0.012, 0.012);
          const dy = y - s * 0.6 - rng.range(0, 0.008);
          const ds = 0.006 * rng.range(0.85, 1.1);
          if (ctx.solid.tryAdd(dx, dy, ds * 0.38)) {
            add(ctx, { x: dx, y: dy, size: ds, char: pick(rng, 'moss', 0.7), element: 'moss', part: 'foliage', tone: rng.range(0.7, 0.88), depth: 0.63 }, rng, 8);
          }
        }
      }
    });
  }
}

function placeRiver(ctx: Ctx, L: Layout, rng: Rng): void {
  // Ripple lines parallel to the flow, broken into dashes, thicker near the banks.
  const offsets = [-0.86, -0.62, -0.38, -0.12, 0.16, 0.42, 0.66, 0.88];
  const noise = ctx.noise;
  offsets.forEach((o0, li) => {
    const o = o0 + rng.range(-0.05, 0.05);
    const pts: Pt[] = [];
    for (let i = 0; i < L.river.length; i++) {
      const a = L.river[Math.max(0, i - 1)];
      const b = L.river[Math.min(L.river.length - 1, i + 1)];
      const tx = b[0] - a[0];
      const ty = b[1] - a[1];
      const len = Math.hypot(tx, ty) || 1;
      const s = i / (L.river.length - 1);
      const hw = L.riverHalf(s);
      pts.push([L.river[i][0] - (ty / len) * o * hw, L.river[i][1] + (tx / len) * o * hw]);
    }
    for (const p of walk(pts, (s) => 0.0098 + 0.004 * s, rng, 0.2)) {
      const gate = noise.n(p.s * 26 + li * 7.7, li * 3.3);
      const edge = Math.abs(o);
      if (gate < (edge > 0.6 ? -0.35 : 0.05)) continue;
      if (p.y < 1.2 || p.y > 1.83 || occluded(ctx, p.x, p.y, 0.7)) continue;
      const size = (0.0094 + 0.0036 * p.s) * rng.range(0.92, 1.08);
      if (!ctx.solid.tryAdd(p.x, p.y, size * 0.4)) continue;
      // Glyphs follow the flow but never turn upside down.
      let rot = Math.atan2(p.ty, p.tx);
      if (rot > Math.PI / 2) rot -= Math.PI;
      if (rot < -Math.PI / 2) rot += Math.PI;
      const shimmer = rng.chance(0.78);
      const phase = rng.next();
      const char = shimmer ? SHIMMER[Math.floor(phase * 3) % 3] : rng.weighted([['江', 0.45], ['水', 0.3], ['波', 0.13], ['流', 0.12]] as const);
      add(ctx, {
        x: p.x, y: p.y, size, rot: rot + rng.range(-0.06, 0.06), char, element: 'river', part: 'river',
        tone: clamp(0.2 + 0.18 * edge + 0.08 * p.s + rng.range(-0.04, 0.04)), depth: 0.7,
        anim: shimmer ? Anim.Shimmer : Anim.Static, p: [phase, rng.range(0.6, 0.95), 0, 0],
      }, rng, 0);
    }
  });
  // A few wake ripples around the boat.
  const b = L.landmarks.boat;
  for (let k = 0; k < 4; k++) {
    const x = b.x + (k < 2 ? -1 : 1) * rng.range(0.034, 0.05);
    const y = b.y + rng.range(0.002, 0.01);
    const size = 0.0085;
    if (ctx.solid.tryAdd(x, y, size * 0.4)) {
      add(ctx, { x, y, size, char: '波', element: 'river', part: 'river', tone: 0.3, depth: 0.71, anim: Anim.Shimmer, p: [rng.next(), 0.8, 0, 0] }, rng, 3);
    }
  }
}

function placePavilion(ctx: Ctx, L: Layout, rng: Rng): void {
  const m = L.ledge;
  const x = m.cx + rng.range(-0.015, 0.01);
  const y = capY(m, x) - 0.0098;
  ctx.solid.add(x, y, 0.0105);
  add(ctx, { x, y, size: 0.021, char: '亭', element: 'pavilion', part: 'pavilion', tone: 0.9, depth: 0.62 }, rng, 0);
  const hx = x + 0.025;
  const hy = capY(m, hx) - 0.0072;
  ctx.solid.add(hx, hy, 0.0075);
  add(ctx, { x: hx, y: hy, size: 0.015, char: '屋', element: 'pavilion', part: 'pavilion', tone: 0.84, depth: 0.62 }, rng, 0);
}

function placeFalls(ctx: Ctx, L: Layout, rng: Rng): void {
  const noise = ctx.noise;
  // Dark rock walls the falls cut through.
  throwDarts(ctx.solid, rng, {
    x0: 0, x1: 1, y0: L.fallTop - 0.01, y1: L.fallBottom, darts: 1.6e6,
    density: (x, y) => {
      const d = Math.abs(x - L.fallX(y));
      if (d > 0.026 || y < L.fallTop - 0.004 || occluded(ctx, x, y, 0.45)) return 0;
      const fade = 1 - smoothstep(0.8, L.fallBottom, y);
      return clamp((0.95 - d * 14) * fade * (0.8 + 0.2 * noise.n(x * 90, y * 30)));
    },
    radius: () => 0.0092 * 0.4,
    place: (x, y) => {
      const fade = 1 - smoothstep(0.8, L.fallBottom, y);
      add(ctx, {
        x, y, size: 0.0092 * rng.range(0.9, 1.08), char: pick(rng, 'cliff', 0.5), element: 'cliff', part: 'waterfall-rock',
        tone: clamp((0.82 + rng.range(-0.08, 0.08)) * (0.35 + 0.65 * fade)), depth: 0.45, blur: 0.2,
      }, rng, 5);
    },
  });
  // Lower cascade walls.
  throwDarts(ctx.solid, rng, {
    x0: L.cascadeX - 0.04, x1: L.cascadeX + 0.04, y0: L.cascadeTop - 0.01, y1: L.cascadeBottom + 0.01, darts: 3e6,
    density: (x, y) => {
      const d = Math.abs(x - L.cascadeX);
      if (d > 0.03 || occluded(ctx, x, y, 0.62)) return 0;
      return clamp(0.9 - d * 10) * smoothstep(L.cascadeTop - 0.01, L.cascadeTop + 0.02, y);
    },
    radius: () => 0.0098 * 0.4,
    place: (x, y) => {
      add(ctx, { x, y, size: 0.0098 * rng.range(0.9, 1.08), char: pick(rng, 'cliff', 0.5), element: 'cliff', part: 'waterfall-rock', tone: rng.range(0.74, 0.9), depth: 0.61 }, rng, 5);
    },
  });
  // Streaming water: paper-white 瀑 and 泉 lifting the ink, moving down a fixed channel.
  // p = [speed, top, bottom, path]: path 1 follows landmarks.fallPath, path 0 falls straight down.
  const stream = (path: 0 | 1, y0: number, y1: number, cols: number, size: number, xAt: (y: number) => number, depth: number) => {
    const len = y1 - y0;
    const speed = 0.045;
    for (let c = 0; c < cols; c++) {
      const off = cols === 1 ? 0 : (c / (cols - 1) - 0.5) * size * 0.95 * (cols - 1);
      const n = Math.floor(len / (size * 1.12));
      const phase = rng.next();
      for (let i = 0; i < n; i++) {
        const y = y0 + ((i + phase) / n) * len;
        const char = rng.weighted([['瀑', 0.72], ['泉', 0.28]] as const);
        add(ctx, {
          x: xAt(y) + off, y, size: size * rng.range(0.94, 1.04), char, element: 'waterfall', part: 'waterfall',
          tone: 0.92, depth, anim: Anim.Stream, p: [speed * (cols > 1 ? 0.9 + 0.1 * c : 1), y0, y1, path], paint: Paint.Paper,
        }, rng, 0);
      }
    }
  };
  stream(1, L.fallTop + 0.004, L.fallBottom - 0.02, 1, 0.0088, L.fallX, 0.46);
  stream(0, L.cascadeTop + 0.012, L.cascadeBottom - 0.005, 2, 0.0094, () => L.cascadeX, 0.63);
  // Spring water pooling at the foot of the cascade, in faint ink.
  for (let k = 0; k < 5; k++) {
    const x = L.cascadeX + rng.range(-0.025, 0.025);
    const y = L.cascadeBottom + rng.range(0.0, 0.012);
    const s = 0.0088;
    if (ctx.solid.tryAdd(x, y, s * 0.4)) {
      add(ctx, { x, y, size: s, char: '泉', element: 'waterfall', part: 'pool', tone: 0.32, depth: 0.64, anim: Anim.Bob, p: [0.0006, 0.4, rng.next() * 6.28, 0.02] }, rng, 4);
    }
  }
}

function placePeak(ctx: Ctx, L: Layout, rng: Rng): void {
  const ms = L.peak;
  const noise = ctx.noise;
  const hero = L.landmarks.hero;
  const baseFade = (x: number, y: number) => 1 - smoothstep(0.78, 0.97, y + 0.035 * noise.n(x * 7, 3.3));
  const inFall = (x: number, y: number) => y > L.fallTop - 0.006 && y < L.fallBottom && Math.abs(x - L.fallX(y)) < 0.028;
  const charAt = (x: number, y: number) => {
    const near = Math.hypot(x - hero.x, y - hero.y) < 0.06;
    return pick(rng, 'mountain', near ? 0.74 : 0.6);
  };
  // Contours: each dome's visible cap, the darkest line on the mountain.
  ms.forEach((m, i) => {
    const pts: Pt[] = [];
    for (let k = 0; k <= 80; k++) {
      const x = m.x0 + (2 * m.w * k) / 80;
      pts.push([x, capY(m, x)]);
    }
    for (const p of walk(pts, () => 0.0118, rng, 0.2)) {
      if (frontmost(ms, p.x, p.y + 0.002) !== i || occluded(ctx, p.x, p.y, 0.4) || inFall(p.x, p.y)) continue;
      const f = baseFade(p.x, p.y);
      if (f < 0.05) continue;
      const s = 0.0128 * rng.range(0.95, 1.08);
      const y = p.y + s * 0.3;
      if (!ctx.solid.tryAdd(p.x, y, s * 0.4)) continue;
      add(ctx, { x: p.x, y, size: s, char: charAt(p.x, y), element: 'mountain', part: 'main-peak', tone: clamp((0.8 + rng.range(-0.06, 0.08)) * (0.3 + 0.7 * f)), depth: 0.4, blur: 0.3 }, rng, 4);
      // Moss dots on the crests.
      if (Math.abs(p.tx) > 0.75 && rng.chance(0.2 * f)) {
        const ds = 0.0058 * rng.range(0.85, 1.15);
        const dx = p.x + rng.range(-0.004, 0.004);
        const dy = p.y - ds * 0.3;
        if (ctx.solid.tryAdd(dx, dy, ds * 0.36)) {
          add(ctx, { x: dx, y: dy, size: ds, char: pick(rng, 'moss', 0.3), element: 'moss', part: 'moss', tone: rng.range(0.82, 0.95), depth: 0.41, blur: 0.2 }, rng, 8);
        }
      }
    }
  });
  // Raindrop texture: vertical streaks hanging from each cap, following the dome's
  // meridians, heavy on the shadow side and in the crevices, open on the lit tops.
  throwDarts(ctx.solid, rng, {
    x0: 0, x1: 1, y0: 0.15, y1: 1.0, darts: 5.5e5,
    density: (x, y) => {
      const i = frontmost(ms, x, y);
      if (i < 0 || occluded(ctx, x, y, 0.4) || inFall(x, y)) return 0;
      const m = ms[i];
      const u = (x - m.cx) / m.w;
      const dc = y - capY(m, x);
      const meridian = u / Math.max(0.35, Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, 1 - dc / Math.max(m.h, 0.01)), 2))));
      const streak = smoothstep(-0.1, 0.55, noise.n(meridian * 7.5 + m.id * 3.1, dc * 5 + m.id * 0.7));
      const side = 0.5 + 0.5 * u;
      const hang = Math.exp(-dc / (0.05 + m.h * 0.5));
      const flank = smoothstep(0.62, 1, Math.abs(u));
      const crev = crevice(ms, i, x, y, 0.014);
      const d = 0.04 + 0.62 * side * streak * (0.3 + 0.7 * hang) + 0.3 * flank * streak + 0.75 * crev;
      return clamp(d * baseFade(x, y));
    },
    radius: (x, y) => (Math.hypot(x - hero.x, y - hero.y) < 0.05 ? 0.0118 : 0.0112) * 0.42,
    place: (x, y) => {
      const i = frontmost(ms, x, y);
      const m = ms[i];
      const u = (x - m.cx) / m.w;
      const crev = crevice(ms, i, x, y, 0.014);
      const f = baseFade(x, y);
      const tone = clamp((0.34 + 0.3 * (0.5 + 0.5 * u) + 0.28 * crev + rng.range(-0.06, 0.06)) * (0.35 + 0.65 * f));
      add(ctx, { x, y, size: 0.0112 * rng.range(0.9, 1.08), char: charAt(x, y), element: 'mountain', part: 'main-peak', tone, depth: 0.4, blur: 0.35 }, rng, 4);
    },
  });
}

function placeRange(ctx: Ctx, ms: Mound[], part: string, depth: number, _L: Layout, rng: Rng): void {
  const far = depth < 0.2;
  const s0 = far ? 0.0078 : 0.0092;
  const toneTop = far ? 0.26 : 0.4;
  const noise = ctx.noise;
  const mistAt = far ? 0.66 : 0.86;
  const fade = (x: number, y: number) => 1 - smoothstep(mistAt - 0.12, mistAt, y + 0.03 * noise.n(x * 6, depth * 10));
  ms.forEach((m, i) => {
    const pts: Pt[] = [];
    for (let k = 0; k <= 70; k++) {
      const x = m.x0 + (2 * m.w * k) / 70;
      pts.push([x, capY(m, x)]);
    }
    for (const p of walk(pts, () => s0 * 0.92, rng, 0.2)) {
      if (p.x < -0.01 || p.x > 1.01 || frontmost(ms, p.x, p.y + 0.002) !== i || occluded(ctx, p.x, p.y, depth)) continue;
      const f = fade(p.x, p.y);
      if (f < 0.1) continue;
      const s = s0 * rng.range(0.95, 1.08);
      const y = p.y + s * 0.3;
      if (!ctx.solid.tryAdd(p.x, y, s * 0.4)) continue;
      add(ctx, { x: p.x, y, size: s, char: pick(rng, 'mountain', 0.6), element: 'mountain', part, tone: clamp(toneTop * f + rng.range(-0.03, 0.03)), depth, blur: far ? 1.1 : 0.7 }, rng, 4);
    }
  });
  throwDarts(ctx.solid, rng, {
    x0: 0, x1: 1, y0: Math.min(...ms.map((m) => m.top)) - 0.01, y1: mistAt, darts: 7e5,
    density: (x, y) => {
      const i = frontmost(ms, x, y);
      if (i < 0 || occluded(ctx, x, y, depth)) return 0;
      const m = ms[i];
      const dc = y - capY(m, x);
      const u = (x - m.cx) / m.w;
      const streak = smoothstep(-0.1, 0.6, noise.n(u * 6 + m.id * 2.3, dc * 4));
      const hang = Math.exp(-dc / (far ? 0.035 : 0.05));
      const crev = crevice(ms, i, x, y, 0.012);
      return clamp((0.05 + 0.6 * hang * streak * (0.5 + 0.5 * u) + 0.55 * crev) * fade(x, y));
    },
    radius: () => s0 * 0.43,
    place: (x, y) => {
      const i = frontmost(ms, x, y);
      const m = ms[i];
      const dc = y - capY(m, x);
      const tone = clamp((toneTop * (0.55 + 0.45 * Math.exp(-dc / 0.06)) + rng.range(-0.04, 0.03)) * fade(x, y));
      add(ctx, { x, y, size: s0 * rng.range(0.9, 1.06), char: pick(rng, 'mountain', 0.6), element: 'mountain', part, tone, depth, blur: far ? 1.1 : 0.7 }, rng, 4);
    },
  });
}

function placeMoon(ctx: Ctx, L: Layout, rng: Rng): void {
  const { x, y, r } = L.moon;
  const n = 16;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + rng.range(-0.05, 0.05);
    const s = 0.0082;
    const gx = x + Math.cos(a) * r;
    const gy = y + Math.sin(a) * r;
    if (ctx.solid.tryAdd(gx, gy, s * 0.4)) {
      add(ctx, { x: gx, y: gy, size: s, char: '月', element: 'moon', part: 'moon', tone: rng.range(0.2, 0.28), depth: 0.02, blur: 0.6 }, rng, 3);
    }
  }
  throwDarts(ctx.solid, rng, {
    x0: x - r, x1: x + r, y0: y - r, y1: y + r, darts: 4e6,
    density: (px, py) => (Math.hypot(px - x, py - y) < r * 0.78 ? 0.55 : 0),
    radius: () => 0.0076 * 0.45,
    place: (px, py) => {
      add(ctx, { x: px, y: py, size: 0.0076, char: '月', element: 'moon', part: 'moon', tone: rng.range(0.07, 0.12), depth: 0.01, blur: 0.8 }, rng, 3);
    },
  });
}

function placeBirds(ctx: Ctx, _L: Layout, rng: Rng): void {
  const n = 3 + rng.int(3);
  const bx = rng.range(0.66, 0.76);
  const by = rng.range(0.29, 0.34);
  for (let k = 0; k < n; k++) {
    const x = bx + k * rng.range(0.012, 0.022);
    const y = by + rng.range(-0.014, 0.014) + k * 0.004;
    const s = rng.range(0.0058, 0.0068);
    if (!ctx.air.tryAdd(x, y, s * 0.5)) continue;
    add(ctx, {
      x, y, size: s, char: '鳥', element: 'bird', part: 'bird', tone: rng.range(0.78, 0.9), depth: 0.3,
      anim: Anim.Fly, p: [-0.0035 * rng.range(0.85, 1.15), 0.0012, rng.range(1.2, 1.8), rng.next() * 6.28],
    }, rng, 3);
  }
}

function placeMist(ctx: Ctx, _L: Layout, rng: Rng): void {
  const bands = [
    { y0: 0.86, y1: 1.05, tone: 0.09, density: 0.2, speed: 0.0055, depth: 0.5 },
    { y0: 1.24, y1: 1.31, tone: 0.07, density: 0.12, speed: -0.004, depth: 0.72 },
  ];
  const noise = ctx.noise;
  for (const b of bands) {
    throwDarts(ctx.air, rng, {
      x0: -0.08, x1: 1.08, y0: b.y0, y1: b.y1, darts: 1.5e5,
      density: (x, y) => {
        const t = (y - b.y0) / (b.y1 - b.y0);
        const lens = Math.sin(Math.PI * t);
        return b.density * lens * smoothstep(-0.2, 0.5, noise.n(x * 5, y * 18 + b.depth * 10));
      },
      radius: () => 0.016 * 0.5,
      place: (x, y) => {
        add(ctx, {
          x, y, size: 0.016 * rng.range(0.85, 1.2), char: pick(rng, 'mist', 0.65), element: 'mist', part: 'mist',
          tone: b.tone * rng.range(0.7, 1.2), depth: b.depth, blur: 1.2, anim: Anim.Drift,
          p: [b.speed * rng.range(0.8, 1.2), -0.08, 1.08, rng.next() * 6.28],
        }, rng, 5);
      },
    });
  }
}

function placeClouds(ctx: Ctx, L: Layout, rng: Rng): void {
  const noise = ctx.noise;
  const n = 2 + rng.int(2);
  for (let k = 0; k < n; k++) {
    const cx = rng.range(0.1, 0.9);
    const cy = rng.range(0.5, 0.66);
    const rx = rng.range(0.09, 0.15);
    const ry = rng.range(0.016, 0.026);
    // Keep the clouds off the landing glyph.
    if (Math.abs(cy - L.landmarks.hero.y) < 0.06 && Math.abs(cx - L.landmarks.hero.x) < rx + 0.03) continue;
    throwDarts(ctx.air, rng, {
      x0: cx - rx, x1: cx + rx, y0: cy - ry * 1.6, y1: cy + ry, darts: 4e5,
      density: (x, y) => {
        const u = (x - cx) / rx;
        const scallop = 0.4 * Math.abs(Math.sin(u * 5.5 + k));
        const v = (y - cy) / (ry * (1 + scallop));
        return u * u + v * v < 1 ? 0.45 * smoothstep(-0.3, 0.4, noise.n(x * 30, y * 30)) : 0;
      },
      radius: () => 0.012 * 0.48,
      place: (x, y) => {
        add(ctx, {
          x, y, size: 0.012 * rng.range(0.9, 1.15), char: pick(rng, 'cloud', 0.65), element: 'cloud', part: 'cloud',
          tone: rng.range(0.1, 0.16), depth: 0.15, blur: 0.9, anim: Anim.Drift,
          p: [rng.range(0.002, 0.004) * (k % 2 ? -1 : 1), cx - rx - 0.12, cx + rx + 0.12, rng.next() * 6.28],
        }, rng, 5);
      },
    });
  }
}

/* ----------------------------------------------------------- finishing */

/** Halo strength from the ink around each glyph: dark clusters bleed, lone glyphs stay clean. */
function computeBleed(glyphs: Glyph[]): void {
  const cell = 0.02;
  const grid = new Map<number, number[]>();
  const key = (ix: number, iy: number) => (ix + 1000) * 4000 + iy + 1000;
  glyphs.forEach((g, i) => {
    if (g.paint !== Paint.Ink || g.anim === Anim.Drift) return;
    const k = key(Math.floor(g.x / cell), Math.floor(g.y / cell));
    const b = grid.get(k);
    if (b) b.push(i);
    else grid.set(k, [i]);
  });
  for (const g of glyphs) {
    if (g.paint !== Paint.Ink || g.anim === Anim.Drift || g.element === 'inscription') continue;
    const R = g.size * 1.6;
    let ink = 0;
    const ix = Math.floor(g.x / cell);
    const iy = Math.floor(g.y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(key(ix + dx, iy + dy)) ?? []) {
          const o = glyphs[j];
          const d = Math.hypot(o.x - g.x, o.y - g.y);
          if (d < R) ink += o.tone * (o.size / g.size) ** 2 * (1 - d / R);
        }
      }
    }
    g.bleed = clamp(smoothstep(1.2, 4.2, ink) * g.tone * 1.1);
  }
}

/** Back to front over the first three seconds, each layer brushed top to bottom. */
function computeBirths(glyphs: Glyph[], rng: Rng): void {
  const windows: Record<string, [number, number]> = {
    moon: [0.1, 0.5],
    'far-range': [0.2, 1.1],
    cloud: [0.5, 1.4],
    bird: [1.6, 2.0],
    'main-peak': [0.7, 1.9],
    moss: [1.6, 2.4],
    'waterfall-rock': [1.3, 1.9],
    waterfall: [1.8, 2.2],
    pool: [1.9, 2.2],
    mist: [1.2, 2.4],
    bank: [1.4, 2.1],
    grove: [1.8, 2.2],
    foliage: [1.9, 2.3],
    river: [1.7, 2.3],
    pavilion: [2.0, 2.1],
    boat: [2.1, 2.2],
    fisherman: [2.2, 2.25],
    'foreground-rock': [1.8, 2.4],
    pine: [2.0, 2.5],
    inscription: [2.15, 2.55],
  };
  for (const g of glyphs) {
    const [a, b] = windows[g.part] ?? [1, 2];
    if (g.part === 'inscription') {
      g.birth = a + ((b - a) * g.p[0]) / 9;
      continue;
    }
    const vertical = clamp((g.y - 0.15) / 1.7);
    g.birth = lerp(a, b, clamp(0.7 * vertical + 0.3 * rng.next()));
  }
}

/** Rows the painting is allowed to use, for the tooltip and the tests. */
export function rowFor(g: Pick<Glyph, 'element'>): readonly string[] {
  return rowOf(g.element);
}

export { H };
