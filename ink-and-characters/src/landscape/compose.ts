import dictionary from '../data/dictionary.json';
import atlasMeta from '../data/glyphs.json';
import { Noise, clamp, lerp, smoothstep } from './noise';
import { Placer, stipple, walk, type Pt } from './placer';
import { Rng } from './rng';
import { Anim, FALL_SAMPLES, H, Paint, type ElementId, type Glyph, type Landmarks, type Scene } from './types';

/*
 * The painting is generated the way a shan shui painter builds one: each form gets an
 * outline brushed with a heavier hand on its shadow side, dark accumulated ink where it
 * passes behind a nearer form, texture strokes (cun) that follow its surface, and a
 * little wash where the light does not reach. Lit tops, water and mist stay bare paper.
 * Every one of those marks is a glyph from the element's dictionary row.
 */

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
 * `bottom`. Main-peak lobes, banks, boulders and far hills are all mounds. Lower tops
 * sit nearer the viewer, as in a hanging scroll's "high distance".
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

/** `apex` moves the summit off centre (-1 to 1), so a form leans instead of sitting like a bell. */
function makeMound(
  noise: Noise, id: number, cx: number, top: number, w: number, h: number, bottom: number,
  a: number, b: number, roughness: number, apex = 0,
): Mound {
  const caps = new Float64Array(CAP_SAMPLES + 1);
  for (let i = 0; i <= CAP_SAMPLES; i++) {
    const u = -1 + (2 * i) / CAP_SAMPLES;
    const v = u < apex ? (u - apex) / (1 + apex) : (u - apex) / (1 - apex);
    const prof = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v), a)), b);
    const x = cx + u * w;
    const wob = noise.fbm(x * 38 + id * 1.7, id * 4.1 + 0.5, 3) * roughness * Math.min(1, 1.6 - Math.abs(u));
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

/** Closeness to the cap of a nearer mound just below: the crevice where one form passes behind another. */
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

function capPts(m: Mound): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= CAP_SAMPLES; i += 2) pts.push([m.x0 + (2 * m.w * i) / CAP_SAMPLES, m.caps[i]]);
  return pts;
}

/** The cap from end to end, continued down both flanks by `drop`, for outlines. */
function capLine(m: Mound, drop: number): Pt[] {
  const e = 1e-6;
  return [[m.x0 + e, m.caps[0] + drop], ...capPts(m), [m.x0 + 2 * m.w - e, m.caps[CAP_SAMPLES] + drop]];
}

function polyLen(pts: readonly Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return len;
}

/** Light from the upper left: near 0 on the lit left of a form, near 1 on its shadowed right. */
const shade = (u: number) => smoothstep(-0.6, 0.9, u);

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

/*
 * A dense character carries twice the ink of a sparse one (霧 covers 40% of its em, 人
 * 13%), so at full view, where a glyph is a few pixels across, tone alone would draw the
 * mist and the waterfall far darker than intended. Scaling tone toward a common ink area
 * makes the painting's tone follow the ink map whatever characters land where.
 */
const AREA = new Map(Object.entries(atlasMeta.metrics).map(([c, m]) => [c, m.area] as const));
const inkScale = (char: string) => clamp(Math.pow(0.25 / (AREA.get(char) ?? 0.25), 0.75), 0.55, 1.2);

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
  if (glyph.paint === Paint.Ink && glyph.element !== 'inscription') glyph.tone = clamp(glyph.tone * inkScale(glyph.char));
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
  const noise = ctx.noise;
  const hero = L.landmarks.hero;

  // Nearest first, so foreground structure claims its space before anything behind it.
  placeHero(ctx, L, rng('hero'));
  placeInscription(ctx, rng('inscription'));
  placePines(ctx, L, rng('pines'));
  placeBoat(ctx, L, rng('boat'));
  paintRocks(ctx, L.foreground, {
    part: 'foreground-rock', element: 'cliff', depth: 0.85, size: 0.0155, ink: 1, blur: 0, cun: 'axe',
    moss: () => 0.3, share: () => 0.55, fade: () => 1, skip: () => false, flank: 0.6, reach: 1.1, foot: 0.35,
  }, rng('foreground'));
  placeRiver(ctx, L, rng('river'));
  placePavilion(ctx, L, rng('pavilion'));
  placeGroves(ctx, L, rng('groves'));
  paintRocks(ctx, L.banks, {
    part: 'bank', element: 'cliff', depth: 0.6, size: 0.0118, ink: 0.9, blur: 0.1, cun: 'strata',
    moss: () => 0.16, share: () => 0.55,
    fade: (_x, y) => 1 - smoothstep(1.27, 1.36, y),
    skip: (x, y) => nearCascade(L, x, y), flank: 0.2, reach: 0.4, foot: 0,
  }, rng('banks'));
  placeFalls(ctx, L, rng('falls'));
  // The main peak is built from the mountain row, and 山 dominates around the landing.
  paintRocks(ctx, L.peak, {
    part: 'main-peak', element: 'mountain', depth: 0.4, size: 0.0112, ink: 0.9, blur: 0.3, cun: 'hemp',
    moss: (i) => (i < 3 ? 0.24 : 0.12),
    share: (x, y) => (Math.hypot(x - hero.x, y - hero.y) < 0.07 ? 0.92 : 0.62),
    fade: (x, y) => 1 - smoothstep(0.78, 0.97, y + 0.035 * noise.n(x * 7 + 0.5, 3.3)),
    skip: (x, y) => y > L.fallTop - 0.006 && y < L.fallBottom && Math.abs(x - L.fallX(y)) < 0.0095 + 0.004,
    flank: 0.25, reach: 0.32, foot: 0.3,
  }, rng('peak'));
  placeRange(ctx, L.farB, false, rng('far-b'));
  placeRange(ctx, L.farA, true, rng('far-a'));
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

interface Clump {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

interface Pine {
  root: Pt;
  /** Height relative to a full-size pine (0.35 of the painting's width). */
  scale: number;
  /** Trunk width at the root. */
  width: number;
  trunk: Pt[];
  branches: Pt[][];
  clumps: Clump[];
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

const nearCascade = (L: Layout, x: number, y: number) =>
  Math.abs(x - L.cascadeX) < 0.026 && y > L.cascadeTop - 0.012 && y < L.cascadeBottom + 0.01;

function layout(ctx: Ctx, rng: Rng): Layout {
  const noise = ctx.noise;
  let id = 0;

  // Main peak: a tall summit over rows of lobes that widen toward the base, in the
  // manner of Fan Kuan's and Guo Xi's central massifs. The massif sways a little and
  // every lobe leans, so no two rows line up.
  const sx = rng.range(0.44, 0.54);
  const sy = rng.range(0.16, 0.19);
  const baseTop = 0.82;
  const rows = 5 + rng.int(2);
  const sway = rng.range(0, Math.PI * 2);
  const centreAt = (t: number) => sx + 0.05 * Math.sin(t * 2.6 + sway) * t;
  const halfAt = (t: number) => 0.06 + 0.31 * Math.pow(t, 0.8);
  const peak: Mound[] = [];
  peak.push(makeMound(
    noise, id++, sx + rng.range(-0.01, 0.01), sy, rng.range(0.06, 0.075), rng.range(0.07, 0.1), 1.04,
    rng.range(1.5, 2.0), rng.range(0.75, 1.0), 0.005, rng.range(-0.3, 0.3),
  ));
  for (let k = 1; k < rows; k++) {
    const t = k / (rows - 1);
    const rowTop = sy + t * (baseTop - sy) + rng.range(-0.012, 0.012);
    const half = halfAt(t);
    const n = clamp(Math.round(1.5 + 2.5 * t + rng.range(-0.5, 0.5)), 2, 4);
    const stagger = rng.range(-0.5, 0.5);
    for (let j = 0; j < n; j++) {
      const f = -1 + (2 * (j + 0.5 + 0.4 * stagger)) / n;
      const cx = centreAt(t) + f * half * 0.78 + rng.range(-0.02, 0.02);
      const w = (half / (0.62 * n)) * rng.range(0.8, 1.25);
      const h = w * rng.range(0.7, 1.3);
      const top = rowTop + Math.abs(f) * rng.range(0.02, 0.07) + rng.range(-0.025, 0.025);
      peak.push(makeMound(noise, id++, cx, top, w, h, 1.04, rng.range(1.4, 2.2), rng.range(0.8, 1.25), 0.006, rng.range(-0.35, 0.35)));
    }
  }
  peak.sort((a, b) => a.top - b.top);

  // Waterfall down the right flank, from a cleft into the mist band.
  const fallT0 = rng.range(0.28, 0.38);
  const fallTop0 = sy + fallT0 * (baseTop - sy);
  const fallPhase = rng.range(0, 6.28);
  const fallX = (y: number) => {
    const t = clamp((y - sy) / (baseTop - sy), 0, 1.2);
    return centreAt(t) + halfAt(t) * 0.44 + 0.006 * Math.sin(y * 31 + fallPhase);
  };
  // Start the fall at the cap of whichever lobe is in front at that point, so it leaves a cleft.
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
  const bank = (cx: number, top: number, w: number, h: number, bottom: number) =>
    makeMound(noise, id++, cx, top, w, h, bottom, rng.range(1.4, 2.0), rng.range(0.9, 1.3), 0.006, rng.range(-0.3, 0.3));
  banks.push(bank(rng.range(0.02, 0.07), rng.range(1.05, 1.08), 0.11, 0.05, 1.36));
  banks.push(ledge);
  banks.push(bank(ledgeCx + 0.13, rng.range(1.17, 1.2), 0.075, 0.035, 1.34));
  banks.push(bank(cascadeX - 0.07, rng.range(1.07, 1.1), 0.05, 0.04, 1.25));
  banks.push(bank(cascadeX + 0.085, rng.range(1.04, 1.07), 0.065, 0.05, 1.27));
  banks.push(bank(rng.range(0.83, 0.88), rng.range(1.0, 1.04), 0.13, 0.07, 1.3));
  banks.push(bank(rng.range(0.95, 1.0), rng.range(1.08, 1.12), 0.08, 0.04, 1.32));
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

  // Foreground boulders, cut by the bottom edge of the paper.
  const boulder = (cx: number, top: number, w: number, h: number) =>
    makeMound(noise, id++, cx, top, w, h, 1.9, rng.range(1.6, 2.4), rng.range(0.6, 0.8), 0.008, rng.range(-0.35, 0.35));
  const foreground: Mound[] = [];
  foreground.push(boulder(rng.range(0.07, 0.12), rng.range(1.5, 1.54), 0.15, 0.07));
  foreground.push(boulder(rng.range(0.0, 0.03), rng.range(1.42, 1.47), 0.075, 0.05));
  foreground.push(boulder(rng.range(0.23, 0.27), rng.range(1.6, 1.64), 0.09, 0.05));
  foreground.push(boulder(rng.range(0.85, 0.9), rng.range(1.57, 1.61), 0.14, 0.06));
  foreground.push(boulder(rng.range(0.98, 1.02), rng.range(1.48, 1.52), 0.08, 0.05));
  foreground.sort((a, b) => a.top - b.top);

  // Pines rooted on the left boulders, two small ones on the right.
  const pines: Pine[] = [];
  const roots: [number, number][] = [
    [rng.range(0.05, 0.09), rng.range(0.34, 0.42)],
    [rng.range(0.13, 0.17), rng.range(0.28, 0.36)],
    [rng.range(0.21, 0.25), rng.range(0.2, 0.26)],
    [rng.range(0.83, 0.87), rng.range(0.13, 0.17)],
    [rng.range(0.91, 0.95), rng.range(0.1, 0.13)],
  ];
  for (const [rx, height] of roots) {
    const m = foreground[frontmostAtX(foreground, rx)];
    const ry = capY(m, rx) + 0.008;
    pines.push(makePine(rng, [rx, ry], height));
  }

  // Far ranges: overlapping peaked hills, palest farthest, clear of the seal.
  const farA: Mound[] = [];
  const nA = 5 + rng.int(2);
  for (let i = 0; i < nA; i++) {
    const cx = -0.1 + (1.2 * (i + rng.range(0.2, 0.8))) / nA;
    const side = Math.min(1, Math.abs(cx - 0.5) * 2);
    const top = lerp(0.54, 0.44, side) + rng.range(-0.035, 0.035);
    farA.push(makeMound(noise, id++, cx, top, rng.range(0.1, 0.17), rng.range(0.06, 0.12), 0.9, rng.range(1.4, 1.8), rng.range(1.0, 1.3), 0.008, rng.range(-0.4, 0.4)));
  }
  farA.sort((a, b) => a.top - b.top);
  const farB: Mound[] = [];
  for (const [lo, hi] of [[-0.05, 0.3], [0.7, 1.05]] as const) {
    const n = 2 + rng.int(2);
    for (let i = 0; i < n; i++) {
      const cx = lo + ((hi - lo) * (i + rng.range(0.2, 0.8))) / n;
      const edge = Math.min(Math.abs(cx), Math.abs(1 - cx));
      const top = 0.58 + edge * 0.25 + rng.range(-0.03, 0.04);
      farB.push(makeMound(noise, id++, cx, top, rng.range(0.08, 0.13), rng.range(0.06, 0.11), 1.0, rng.range(1.5, 2), rng.range(0.9, 1.2), 0.007, rng.range(-0.4, 0.4)));
    }
  }
  farB.sort((a, b) => a.top - b.top);

  const moon = { x: rng.range(0.13, 0.2), y: rng.range(0.13, 0.17), r: rng.range(0.032, 0.038) };
  const seal = { x: 0.873, y: 0.368, size: 0.038, rot: rng.range(-0.03, 0.01) };

  // Occluders, nearest first. Margins keep a hairline of paper between planes.
  const box = (ms: Mound[], pad: number) => ({
    x0: Math.min(...ms.map((m) => m.cx - m.w)) - pad,
    x1: Math.max(...ms.map((m) => m.cx + m.w)) + pad,
    y0: Math.min(...ms.map((m) => m.top)) - pad - 0.02,
    y1: Math.max(...ms.map((m) => m.bottom)) + pad,
  });
  const inAny = (ms: Mound[], pad: number) => (x: number, y: number) => inMoundPadded(ms, x, y, pad);
  // The inscription and the seal keep their paper.
  ctx.occluders.push({
    depth: 1.01, x0: 0.83, x1: 0.95, y0: 0.18, y1: 0.41,
    inside: (x, y) => (x > 0.85 && x < 0.94 && y > 0.19 && y < 0.345) || Math.hypot(x - seal.x, y - seal.y) < 0.032,
  });
  for (const p of pines) {
    const xs = [...p.trunk.map((q) => q[0]), ...p.clumps.flatMap((c) => [c.x - c.rx, c.x + c.rx])];
    const ys = [...p.trunk.map((q) => q[1]), ...p.clumps.flatMap((c) => [c.y - c.ry, c.y + c.ry])];
    const pad = 0.012;
    ctx.occluders.push({
      depth: 0.95, x0: Math.min(...xs) - pad, x1: Math.max(...xs) + pad, y0: Math.min(...ys) - pad, y1: Math.max(...ys) + pad,
      inside: (x, y) => {
        for (const c of p.clumps) if (((x - c.x) / (c.rx * 1.08)) ** 2 + ((y - c.y) / (c.ry * 1.15)) ** 2 < 1) return true;
        if (polyDist(p.trunk, x, y) < p.width / 2 + 0.006) return true;
        for (const b of p.branches) if (polyDist(b, x, y) < 0.006) return true;
        return false;
      },
    });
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
    inside: (x, y) => y > fallTop - 0.004 && y < fallBottom && Math.abs(x - fallX(y)) < 0.022,
  });
  ctx.occluders.push({ depth: 0.4, ...box(peak, 0.008), inside: inAny(peak, 0.008) });
  ctx.occluders.push({ depth: 0.25, ...box(farB, 0.006), inside: inAny(farB, 0.006) });

  // The landing glyph sits on the lit shoulder of an upper lobe, in its outline, clear of the falls.
  let hero = { x: sx, y: sy + 0.06, size: 0.0175 };
  for (let i = 1; i < Math.min(peak.length, 6); i++) {
    const m = peak[i];
    const x = m.cx - 0.32 * m.w;
    const y = capY(m, x) + 0.0175 * 0.3;
    if (frontmost(peak, x, y) === i && Math.abs(x - fallX(y)) > 0.06) {
      hero = { x, y, size: 0.0175 };
      break;
    }
  }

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

function inMoundPadded(ms: readonly Mound[], x: number, y: number, pad: number): boolean {
  for (const m of ms) {
    if (y > m.bottom + pad) continue;
    if (x < m.x0 - pad || x > m.x0 + 2 * m.w + pad) continue;
    const c = capY(m, Math.max(m.x0, Math.min(m.x0 + 2 * m.w, x)));
    if (c !== c) continue;
    if (y >= c - pad) return true;
  }
  return false;
}

/** The mound whose cap is highest at x: the one a tree there would stand on. */
function frontmostAtX(ms: readonly Mound[], x: number): number {
  let best = 0;
  let bestY = Infinity;
  for (let i = 0; i < ms.length; i++) {
    const c = capY(ms[i], x);
    if (c === c && c < bestY) {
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

function polyDist(pts: readonly Pt[], x: number, y: number): number {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
  return d;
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

/**
 * A pine as painters build one: a leaning, kinked trunk; branches that alternate
 * sides up it, longer below; and at the end of each branch a flat fan of needles made
 * of overlapping clumps, with a small crown on top.
 */
function makePine(rng: Rng, root: Pt, h: number): Pine {
  const scale = h / 0.35;
  const width = 0.013 * Math.max(0.6, scale);
  const lean = rng.range(-0.28, 0.28);
  const bend = rng.range(0.01, 0.022) * scale;
  const phase = rng.range(0, 6.28);
  const N = 30;
  const trunk: Pt[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    trunk.push([root[0] + lean * h * t + bend * Math.sin(4.2 * t + phase) * t, root[1] - h * t]);
  }
  const branches: Pt[][] = [];
  const clumps: Clump[] = [];
  const tiers = 4 + rng.int(3);
  let side = rng.chance(0.5) ? 1 : -1;
  for (let k = 0; k < tiers; k++) {
    const t = 0.4 + (0.52 * k) / (tiers - 1) + rng.range(-0.03, 0.03);
    const [tx, ty] = trunk[Math.min(N, Math.round(t * N))];
    const reach = (0.03 + 0.06 * (1 - t)) * scale * rng.range(0.8, 1.15);
    const ex = tx + side * reach;
    const ey = ty - rng.range(0.005, 0.02) * scale;
    branches.push([[tx, ty], [tx + side * reach * 0.5, ty - rng.range(0.004, 0.014) * scale], [ex, ey]]);
    const rx = (0.022 + 0.022 * (1 - t)) * scale * rng.range(0.85, 1.15);
    const ry = rx * rng.range(0.34, 0.46);
    clumps.push({ x: ex, y: ey - ry * 0.3, rx, ry });
    clumps.push({ x: ex - side * rx * rng.range(0.6, 0.9), y: ey - ry * rng.range(0.1, 0.5), rx: rx * 0.7, ry: ry * 0.8 });
    if (rng.chance(0.5)) clumps.push({ x: ex + side * rx * rng.range(0.3, 0.6), y: ey - ry * rng.range(0.6, 1.0), rx: rx * 0.6, ry: ry * 0.75 });
    side = -side;
  }
  const [cx, cy] = trunk[N];
  const crown = 0.026 * scale;
  clumps.push({ x: cx, y: cy, rx: crown, ry: crown * 0.45 });
  clumps.push({ x: cx + rng.range(-0.6, 0.6) * crown, y: cy - crown * 0.3, rx: crown * 0.65, ry: crown * 0.35 });
  return { root, scale, width, trunk, branches, clumps };
}

/* ------------------------------------------------------------- rock forms */

interface RockStyle {
  part: string;
  element: 'mountain' | 'cliff';
  depth: number;
  /** Glyph size for the form's marks. */
  size: number;
  /** Overall darkness of the form, 0 to 1. */
  ink: number;
  blur: number;
  /** Hemp-fibre strokes run down the slopes; axe-cut strokes are short, broad and slanted. */
  cun: 'hemp' | 'axe' | 'strata';
  /** Chance of a moss cluster on each level stretch of crest, by mound index. */
  moss: (i: number) => number;
  /** Share of the row's first character (山 or 岩) at a point. */
  share: (x: number, y: number) => number;
  /** 1 where the form is fully inked, falling to 0 where it dissolves into mist. */
  fade: (x: number, y: number) => number;
  /** Points the form must leave bare. */
  skip: (x: number, y: number) => boolean;
  /** How far the outline runs down each flank, in form heights. */
  flank: number;
  /** How far below the crest texture and wash carry before the form dissolves, in form heights. */
  reach: number;
  /** Share of texture and wash left far below the crest: 0 lets the form dissolve into mist. */
  foot: number;
}

function paintRocks(ctx: Ctx, ms: readonly Mound[], st: RockStyle, rng: Rng): void {
  const noise = ctx.noise;
  const S = st.size;
  const visible = (i: number, x: number, y: number) =>
    frontmost(ms, x, y) === i && !st.skip(x, y) && !occluded(ctx, x, y, st.depth);
  const put = (x: number, y: number, size: number, tone: number) => {
    add(ctx, {
      x, y, size, char: pick(rng, st.element, st.share(x, y)), element: st.element, part: st.part,
      tone: clamp(tone), depth: st.depth, blur: st.blur,
    }, rng, 5);
  };
  // 1. Outlines, nearest form first. Glyphs sit 0.8 em apart, so at full view they join
  //    into one line. The brush presses on the shadow side (larger, darker, a second
  //    row), lifts on the lit side, and breaks in long runs rather than every few marks.
  //    Contours inside the mass are lighter than the silhouette.
  for (let i = ms.length - 1; i >= 0; i--) {
    const m = ms[i];
    const pts = capLine(m, m.h * st.flank);
    const len = polyLen(pts);
    for (const p of walk(pts, () => S * 0.8, rng, 0.08)) {
      const u = clamp((p.x - m.cx) / m.w, -1, 1);
      const sh = shade(u);
      const nx = -p.ty;
      const ny = p.tx;
      const gx = p.x + nx * 0.4 * S;
      const gy = p.y + ny * 0.4 * S;
      if (!visible(i, gx, gy)) continue;
      const f = st.fade(gx, gy);
      if (f < 0.05) continue;
      const outer = frontmost(ms, p.x - nx * 0.8 * S, p.y - ny * 0.8 * S) < 0;
      const run = noise.n((p.s * len) / (S * 11) + m.id * 3.7 + 0.5, m.id * 1.9 + 0.5);
      if (run < (outer ? lerp(-0.3, -0.95, sh) : lerp(0.05, -0.45, sh))) continue;
      const press = noise.n((p.s * len) / (S * 3.5) + m.id * 1.3 + 0.3, 7.7 + m.id);
      const size = S * (1 + 0.18 * sh + 0.08 * press) * rng.range(0.96, 1.04);
      if (!ctx.solid.tryAdd(gx, gy, size * 0.28)) continue;
      const tone = (outer ? 0.78 + 0.22 * sh : 0.52 + 0.32 * sh) + 0.08 * press;
      put(gx, gy, size, (tone * st.ink + rng.range(-0.03, 0.03)) * f);
      if (sh > 0.45 && rng.chance(smoothstep(0.45, 0.95, sh) * (outer ? 0.85 : 0.45))) {
        const s2 = S * rng.range(0.9, 1.0);
        const x2 = gx + nx * 0.8 * size;
        const y2 = gy + ny * 0.8 * size;
        if (visible(i, x2, y2) && ctx.solid.tryAdd(x2, y2, s2 * 0.28)) {
          put(x2, y2, s2, (tone * 0.78 * st.ink + rng.range(-0.04, 0.04)) * st.fade(x2, y2));
        }
      }
      // Moss dots stand on level stretches of crest: the darkest accents on a form.
      if (Math.abs(p.tx) > 0.55 && rng.chance(st.moss(i) * f)) {
        const k = 2 + rng.int(4);
        for (let q = 0; q < k; q++) {
          const ds = S * rng.range(0.5, 0.66);
          const dx = p.x + rng.range(-1.1, 1.1) * S;
          const dy = p.y - ds * rng.range(0.15, 0.95);
          if (st.skip(dx, dy) || occluded(ctx, dx, dy, st.depth) || !ctx.solid.tryAdd(dx, dy, ds * 0.34)) continue;
          add(ctx, {
            x: dx, y: dy, size: ds, char: pick(rng, 'moss', 0.4), element: 'moss', part: 'moss',
            tone: rng.range(0.9, 1) * Math.max(0.45, f), depth: st.depth + 0.01, blur: st.blur * 0.5,
          }, rng, 10);
        }
      }
    }
  }

  // 2. Texture strokes (cun). Each stroke follows the form down its slope and stops
  //    when it comes within a set distance of a stroke already laid, so the face fills
  //    with roughly parallel lines: close on the shadow side and under the crest, wide
  //    on the lit side, and none where the form dissolves into mist. Seeds are taken
  //    top-down, so strokes hang from the crest and later ones fill the gaps below.
  const hemp = st.cun !== 'axe';
  const strata = st.cun === 'strata';
  const lanes = new Placer(S * 2);
  // How far below the crest a point is, in form heights: 1 at the crest, fading down the
  // form toward the mist. Texture and wash gather again in the crease where the form
  // passes behind the one in front.
  const tbody = (m: Mound, x: number, y: number) => Math.exp(-Math.max(0, (y - capY(m, x)) / m.h) / (st.reach * 2.4));
  const sep = (i: number, m: Mound, x: number, y: number) => {
    const sh = shade(clamp((x - m.cx) / m.w, -1, 1));
    const d = ((0.16 + 0.84 * sh) * lerp(st.foot, 1, tbody(m, x, y)) + 0.35 * crevice(ms, i, x, y, 2.2 * S)) * st.fade(x, y);
    const k = hemp ? d : d * 2.2;
    return k < 0.1 ? 0 : (S * (hemp ? 1.1 : 0.95)) / Math.sqrt(Math.min(1, k));
  };
  const trace = (i: number, m: Mound, x0: number, y0: number, n: number, slant: number) => {
    const pts: [number, number, number][] = [];
    let x = x0;
    let y = y0;
    for (let t = 0; t < n; t++) {
      if (!visible(i, x, y) || st.fade(x, y) < 0.06) break;
      const d = sep(i, m, x, y);
      if (d === 0 || !lanes.fits(x, y, d * 0.5) || !ctx.solid.fits(x, y, S * 0.3)) break;
      pts.push([x, y, d]);
      if (strata) {
        // Earth banks are layered: strokes run along the slope, parallel to the crest.
        const e = S * 0.5;
        const dy = (capY(m, x + e) - capY(m, x - e)) / (2 * e);
        // Folded-ribbon strokes stay near level even where the crest falls away steeply,
        // or the sides of a bank stack into columns.
        const g = dy === dy ? clamp(dy, -0.45, 0.45) : 0;
        const ty = slant * g + 0.12 * noise.n(x * 70 + 0.3, y * 70 + m.id + 0.5);
        const l = Math.hypot(1, ty);
        x += (slant / l) * 0.8 * S;
        y += (ty / l) * 0.8 * S;
      } else {
        const u = clamp((x - m.cx) / m.w, -1, 1);
        const dx = hemp ? 0.62 * u + slant + 0.16 * noise.n(x * 70 + 0.3, y * 70 + m.id + 0.5) : slant;
        const l = Math.hypot(dx, 1);
        x += (dx / l) * 0.8 * S;
        y += (1 / l) * 0.8 * S;
      }
    }
    return pts;
  };
  const x0 = Math.max(-0.012, Math.min(...ms.map((m) => m.x0)));
  const x1 = Math.min(1.012, Math.max(...ms.map((m) => m.x0 + 2 * m.w)));
  const y0 = Math.min(...ms.map((m) => m.top));
  const y1 = Math.min(H + 0.012, Math.max(...ms.map((m) => m.bottom)));
  const seeds: [number, number, number][] = [];
  const cell = S * 0.7;
  for (let gy = y0; gy < y1; gy += cell) {
    for (let gx = x0; gx < x1; gx += cell) {
      const x = gx + rng.next() * cell;
      const y = gy + rng.next() * cell;
      seeds.push([x, y, y + rng.range(0, 6) * S]);
    }
  }
  seeds.sort((p, q) => p[2] - q[2]);
  for (const [x, y] of seeds) {
    const i = frontmost(ms, x, y);
    if (i < 0) continue;
    const m = ms[i];
    const u = clamp((x - m.cx) / m.w, -1, 1);
    const sh = shade(u);
    const slant = strata ? (rng.chance(0.5) ? 1 : -1)
      : hemp ? rng.range(-0.1, 0.1) : (u + rng.range(-0.35, 0.35) >= 0 ? 1 : -1) * rng.range(0.4, 0.75);
    const n = hemp ? Math.round(rng.range(4, 11) * (0.75 + 0.4 * sh)) : 2 + rng.int(3);
    const pts = trace(i, m, x, y, n, slant);
    if (pts.length < (hemp ? 3 : 2)) continue;
    const base = (hemp ? 0.52 + 0.42 * sh : 0.7 + 0.3 * sh) * st.ink;
    pts.forEach(([px, py, d], t) => {
      const tt = t / Math.max(1, pts.length - 1);
      lanes.add(px, py, d * 0.5);
      const size = S * (1 - 0.16 * tt) * rng.range(0.95, 1.04);
      ctx.solid.add(px, py, size * 0.28);
      const tone = base * lerp(0.6, 1, tbody(m, px, py)) * (1 - 0.35 * tt);
      put(px, py, size, (tone + rng.range(-0.04, 0.04)) * st.fade(px, py));
    });
    // An axe stroke is a broad brush laid on its side: a second, paler row along it.
    if (!hemp) {
      const l = Math.hypot(slant, 1);
      const ox = ((slant > 0 ? -1 : 1) / l) * 0.8 * S;
      const oy = (Math.abs(slant) / l) * 0.8 * S;
      pts.forEach(([px, py, d], t) => {
        const tt = t / Math.max(1, pts.length - 1);
        if (tt > 0.7) return;
        const qx = px + ox;
        const qy = py + oy;
        if (!visible(i, qx, qy) || !ctx.solid.fits(qx, qy, S * 0.28)) return;
        const size = S * (1 - 0.16 * tt) * rng.range(0.92, 1.02);
        lanes.add(qx, qy, d * 0.5);
        ctx.solid.add(qx, qy, size * 0.28);
        const tone = base * 0.82 * lerp(0.6, 1, tbody(m, qx, qy)) * (1 - 0.35 * tt);
        put(qx, qy, size, (tone + rng.range(-0.04, 0.04)) * st.fade(qx, qy));
      });
    }
  }

  // 3. Wash where the light does not reach: the shadow side under the crest, and the
  //    creases. Small glyphs set closer than their own width merge into a tone at full
  //    view; the tone, not the spacing, falls off toward the edges, so a wash ends softly
  //    instead of thinning into dots. Lit faces stay paper.
  let last = 0;
  const wash = (x: number, y: number) => {
    last = 0;
    const i = frontmost(ms, x, y);
    if (i < 0 || st.skip(x, y)) return 0;
    const f = st.fade(x, y);
    if (f < 0.05) return 0;
    const m = ms[i];
    const u = clamp((x - m.cx) / m.w, -1, 1);
    const w = smoothstep(0.3, 0.95, shade(u)) * lerp(st.foot * 0.5, 1, tbody(m, x, y)) + 0.7 * crevice(ms, i, x, y, 1.8 * S);
    if (w * f < 0.1 || occluded(ctx, x, y, st.depth)) return 0;
    const grain = 1 + 0.3 * noise.n(x * 90 + 0.5, y * 90 + m.id + 0.5);
    last = Math.min(1, w * grain) * f;
    return last;
  };
  // Wash glyphs are kept small enough not to overlap their neighbours, so at deep
  // zoom each one is still a clean, separate character.
  const ws = S * 0.56;
  stipple(ctx.solid, rng, {
    x0, x1, y0, y1,
    size: S * 0.61,
    floor: 0.1,
    tries: 1.6,
    ink: (x, y) => (wash(x, y) > 0.1 ? 1 : 0),
    place: (x, y) => put(x, y, ws * rng.range(0.92, 1.05), (hemp ? 0.1 + 0.52 * last : 0.15 + 0.75 * last) * st.ink + rng.range(-0.02, 0.02)),
  });
}

/* ------------------------------------------------------------- placement */

function placeHero(ctx: Ctx, L: Layout, rng: Rng): void {
  const h = L.landmarks.hero;
  ctx.solid.add(h.x, h.y, h.size * 0.72);
  add(ctx, { x: h.x, y: h.y, size: h.size, char: '山', element: 'mountain', part: 'main-peak', tone: 0.88, depth: 0.4, blur: 0.3 }, rng, 0);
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
  const noise = ctx.noise;
  for (const pine of L.pines) {
    const k = Math.max(0.62, pine.scale);
    const S = 0.0108 * k;
    // Needle fans first: the darkest marks in the painting, with ragged edges.
    for (const c of pine.clumps) {
      const e = (x: number, y: number) =>
        (((x - c.x) / c.rx) ** 2 + ((y - c.y) / c.ry) ** 2) * (1 + 0.3 * noise.n(x * 90 + 0.5, y * 90 + 0.5));
      stipple(ctx.solid, rng, {
        x0: c.x - c.rx * 1.3, x1: c.x + c.rx * 1.3, y0: c.y - c.ry * 1.4, y1: c.y + c.ry * 1.4,
        size: S, floor: 0.3, tries: 4,
        ink: (x, y) => {
          const v = e(x, y);
          return v < 1 ? 1.25 - 0.4 * v : 0;
        },
        place: (x, y) => {
          const v = (y - c.y) / c.ry;
          add(ctx, {
            x, y, size: S * rng.range(0.9, 1.1), char: pick(rng, 'pine', 0.88), element: 'pine', part: 'pine',
            tone: clamp(0.98 - 0.14 * Math.max(0, v) + rng.range(-0.04, 0.02)), depth: 0.95,
          }, rng, 5);
        },
      });
    }
    // Branches: chains of 木 from the trunk out to each fan.
    for (const b of pine.branches) {
      for (const p of walk(b, () => S * 0.8, rng, 0.15)) {
        const s = 0.0098 * k * rng.range(0.92, 1.05);
        if (ctx.solid.tryAdd(p.x, p.y, s * 0.36)) {
          add(ctx, { x: p.x, y: p.y, size: s, char: '木', element: 'pine', part: 'pine', tone: rng.range(0.88, 0.95), depth: 0.95 }, rng, 5);
        }
      }
    }
    // Trunk: two columns of 木 where it is broad, tapering to one.
    for (const p of walk(pine.trunk, () => S * 0.78, rng, 0.1)) {
      const w = pine.width * (1 - 0.7 * p.s);
      const s = S * (1.05 - 0.2 * p.s);
      const cols = w > 1.1 * S ? 2 : 1;
      for (let c = 0; c < cols; c++) {
        const off = cols === 1 ? 0 : (c - 0.5) * w * 0.9;
        const x = p.x - p.ty * off;
        const y = p.y + p.tx * off;
        if (!ctx.solid.tryAdd(x, y, s * 0.36)) continue;
        add(ctx, {
          x, y, size: s * rng.range(0.94, 1.04), char: rng.chance(0.85) ? '木' : '松', element: 'pine', part: 'pine',
          tone: rng.range(0.88, 0.97), depth: 0.95,
        }, rng, 3);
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

function placeRiver(ctx: Ctx, L: Layout, rng: Rng): void {
  const noise = ctx.noise;
  const sizeAt = (s: number) => 0.0094 + 0.0036 * s;
  const glyph = (x: number, y: number, size: number, rot: number, tone: number, shimmerChance: number) => {
    const shimmer = rng.chance(shimmerChance);
    const phase = rng.next();
    const char = shimmer ? SHIMMER[Math.floor(phase * 3) % 3] : rng.weighted([['江', 0.45], ['水', 0.3], ['波', 0.13], ['流', 0.12]] as const);
    add(ctx, {
      x, y, size, rot, char, element: 'river', part: 'river', tone: clamp(tone), depth: 0.7,
      anim: shimmer ? Anim.Shimmer : Anim.Static, p: [phase, rng.range(0.6, 0.95), 0, 0],
    }, rng, 0);
  };
  // Glyphs follow the water but never turn upside down.
  const upright = (tx: number, ty: number) => {
    let rot = Math.atan2(ty, tx);
    if (rot > Math.PI / 2) rot -= Math.PI;
    if (rot < -Math.PI / 2) rot += Math.PI;
    return rot;
  };

  // The water's edge, marked where it runs level, as a painter marks a sandbar.
  for (const side of [-1, 1]) {
    const pts: Pt[] = [];
    for (let i = 0; i < L.river.length; i++) {
      const a = L.river[Math.max(0, i - 1)];
      const b = L.river[Math.min(L.river.length - 1, i + 1)];
      const tx = b[0] - a[0];
      const ty = b[1] - a[1];
      const len = Math.hypot(tx, ty) || 1;
      const hw = L.riverHalf(i / (L.river.length - 1));
      pts.push([L.river[i][0] - (ty / len) * side * hw, L.river[i][1] + (tx / len) * side * hw]);
    }
    for (const p of walk(pts, (s) => sizeAt(s) * 0.8, rng, 0.08)) {
      const level = 1 - smoothstep(0.3, 0.7, Math.abs(p.ty));
      if (noise.n(p.s * 26 + side * 5.3 + 0.5, 0.5) < lerp(0.75, 0.15, level)) continue;
      if (p.y < 1.2 || p.y > 1.84 || occluded(ctx, p.x, p.y, 0.7)) continue;
      const size = sizeAt(p.s) * rng.range(0.92, 1.06);
      if (!ctx.solid.tryAdd(p.x, p.y, size * 0.3)) continue;
      glyph(p.x, p.y, size, upright(p.tx, p.ty) + rng.range(-0.06, 0.06), 0.36 + 0.1 * p.s + rng.range(-0.04, 0.04), 0.6);
    }
  }

  // Ripples: short, nearly level dashes, more of them toward the shores and around the boat.
  const seeds = new Placer(0.03);
  const b = L.landmarks.boat;
  for (let k = 0; k < 900; k++) {
    const x = rng.next();
    const y = rng.range(1.2, 1.84);
    const r = L.riverDist(x, y);
    const half = L.riverHalf(r.s);
    if (r.d > 0.86 * half || occluded(ctx, x, y, 0.7)) continue;
    const edge = r.d / half;
    const nearBoat = Math.exp(-(((x - b.x) / 0.06) ** 2 + ((y - b.y) / 0.02) ** 2));
    if (!rng.chance(0.06 + 0.5 * edge ** 3 + 0.8 * nearBoat) || !seeds.tryAdd(x, y, 0.024)) continue;
    let dx = r.tx < 0 ? -r.tx : r.tx;
    let dy = r.tx < 0 ? -r.ty : r.ty;
    dx = lerp(dx, 1, 0.7);
    dy = lerp(dy, 0, 0.7);
    const l = Math.hypot(dx, dy);
    dx /= l;
    dy /= l;
    const n = 2 + rng.int(4);
    const size = sizeAt(r.s) * rng.range(0.9, 1.05);
    const step = size * 0.82;
    for (let t = 0; t < n; t++) {
      const tt = n === 1 ? 0.5 : t / (n - 1);
      const gx = x + dx * step * (t - (n - 1) / 2);
      const gy = y + dy * step * (t - (n - 1) / 2);
      const rr = L.riverDist(gx, gy);
      if (rr.d > 0.95 * L.riverHalf(rr.s) || occluded(ctx, gx, gy, 0.7)) continue;
      if (!ctx.solid.tryAdd(gx, gy, size * 0.3)) continue;
      glyph(gx, gy, size, Math.atan2(dy, dx) + rng.range(-0.05, 0.05), (0.32 + 0.08 * edge) * (1 - 0.35 * Math.abs(2 * tt - 1)), 0.78);
    }
  }

  // A few wake ripples around the boat.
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

/** Small trees along the banks' crests: groves far off, with foliage dots. */
function placeGroves(ctx: Ctx, L: Layout, rng: Rng): void {
  const ms = L.banks;
  ms.forEach((m, i) => {
    if (m === L.ledge || rng.chance(0.35)) return;
    const n = 2 + rng.int(4);
    for (let k = 0; k < n; k++) {
      const x = m.cx + rng.range(-0.7, 0.7) * m.w;
      const y = capY(m, x) - 0.006;
      if (frontmost(ms, x, y + 0.008) !== i || occluded(ctx, x, y, 0.62) || nearCascade(L, x, y)) continue;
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

function placeFalls(ctx: Ctx, L: Layout, rng: Rng): void {
  const noise = ctx.noise;
  const S = 0.0094;
  const hw = 0.0095;
  // Dark rock lips on both sides make the pale ribbon between them read as falling water.
  // They are heaviest just under each crest the water drops over and fade down the face,
  // so the fall shows in stages between the rocks instead of as one long channel.
  const lips = (
    xAt: (y: number) => number, y0: number, y1: number, depth: number, fade: (y: number) => number,
    ms: readonly Mound[], reach: number,
  ) => {
    const rock = (x: number, y: number) => {
      const i = frontmost(ms, x, y);
      if (i < 0) return 0;
      const m = ms[i];
      return Math.exp(-Math.max(0, (y - capY(m, x)) / m.h) / reach);
    };
    for (const side of [-1, 1]) {
      for (const [gap, base, gate] of [[0.55, 0.94, -0.7], [1.45, 0.62, -0.1]] as const) {
        const pts: Pt[] = [];
        for (let k = 0; k <= 60; k++) {
          const y = y0 + ((y1 - y0) * k) / 60;
          pts.push([xAt(y) + side * (hw + gap * S), y]);
        }
        for (const p of walk(pts, () => S * 0.8, rng, 0.1)) {
          const x = p.x + side * rng.range(-0.1, 0.3) * S;
          const f = fade(p.y) * lerp(0.2, 1, rock(x, p.y));
          if (f < 0.3 || noise.n(p.y * 90 + side * 7.1 + gap * 3 + 0.5, 0.5 + depth) < gate) continue;
          if (occluded(ctx, x, p.y, depth)) continue;
          const size = S * rng.range(0.92, 1.06);
          if (!ctx.solid.tryAdd(x, p.y, size * 0.3)) continue;
          add(ctx, {
            x, y: p.y, size, char: pick(rng, 'cliff', 0.5), element: 'cliff', part: 'waterfall-rock',
            tone: clamp((base + rng.range(-0.06, 0.06)) * f), depth, blur: 0.2,
          }, rng, 5);
        }
      }
    }
  };
  lips(L.fallX, L.fallTop - 0.004, L.fallBottom, 0.45,
    (y) => (1 - smoothstep(0.8, L.fallBottom, y)) * smoothstep(L.fallTop - 0.004, L.fallTop + 0.01, y), L.peak, 0.45);
  lips(() => L.cascadeX, L.cascadeTop - 0.006, L.cascadeBottom, 0.61,
    (y) => smoothstep(L.cascadeTop - 0.01, L.cascadeTop + 0.012, y), L.banks, 0.6);

  // The water itself: pale 瀑 and 泉 streaming down the bare ribbon in two columns.
  // p = [speed, top, bottom, path]: path 1 follows landmarks.fallPath, path 0 falls straight down.
  const stream = (path: 0 | 1, y0: number, y1: number, size: number, xAt: (y: number) => number, depth: number) => {
    const len = y1 - y0;
    for (let c = 0; c < 2; c++) {
      const off = (c * 2 - 1) * 0.46 * size;
      const n = Math.floor(len / (size * 1.12));
      const phase = rng.next();
      for (let i = 0; i < n; i++) {
        const y = y0 + ((i + phase) / n) * len;
        add(ctx, {
          x: xAt(y) + off, y, size: size * rng.range(0.94, 1.04), char: rng.weighted([['瀑', 0.74], ['泉', 0.26]] as const),
          element: 'waterfall', part: 'waterfall', tone: rng.range(0.13, 0.18), depth,
          anim: Anim.Stream, p: [0.045 * (0.92 + 0.12 * c), y0, y1, path],
        }, rng, 0);
      }
    }
  };
  stream(1, L.fallTop + 0.004, L.fallBottom - 0.02, 0.0088, L.fallX, 0.46);
  stream(0, L.cascadeTop + 0.012, L.cascadeBottom - 0.005, 0.0094, () => L.cascadeX, 0.63);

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

/** Distant ranges in the boneless manner: a soft ridge, tone hanging below it, gone into mist. */
function placeRange(ctx: Ctx, ms: Mound[], far: boolean, rng: Rng): void {
  const noise = ctx.noise;
  const S = far ? 0.0074 : 0.0086;
  const tone0 = far ? 0.2 : 0.32;
  const blur = far ? 1.3 : 0.9;
  const mistAt = far ? 0.68 : 0.88;
  const depth = far ? 0.1 : 0.25;
  const fade = (x: number, y: number) => 1 - smoothstep(mistAt - 0.14, mistAt, y + 0.03 * noise.n(x * 6 + 0.5, depth * 10 + 0.5));
  const put = (x: number, y: number, size: number, tone: number) =>
    add(ctx, { x, y, size, char: pick(rng, 'mountain', 0.6), element: 'mountain', part: 'far-range', tone: clamp(tone), depth, blur }, rng, 4);
  ms.forEach((m, i) => {
    for (const p of walk(capPts(m), () => S * 0.9, rng, 0.2)) {
      const gy = p.y + 0.3 * S;
      if (p.x < -0.012 || p.x > 1.012 || frontmost(ms, p.x, gy) !== i || occluded(ctx, p.x, gy, depth)) continue;
      if (noise.n(p.x * 40 + m.id + 0.5, 0.5 + m.id) < (far ? -0.05 : -0.35)) continue;
      const f = fade(p.x, gy);
      if (f < 0.1) continue;
      const size = S * rng.range(0.95, 1.06);
      if (!ctx.solid.tryAdd(p.x, gy, size * 0.4)) continue;
      const u = clamp((p.x - m.cx) / m.w, -1, 1);
      put(p.x, gy, size, (tone0 * (0.85 + 0.3 * shade(u)) + rng.range(-0.03, 0.03)) * f);
    }
  });
  // The body is a wash: close-set glyphs whose tone, not spacing, fades down into the mist.
  let last = 0;
  stipple(ctx.solid, rng, {
    x0: -0.012, x1: 1.012, y0: Math.min(...ms.map((m) => m.top)) - 0.01, y1: mistAt, size: S * 0.8, floor: 0.5, tries: 1.4,
    ink: (x, y) => {
      last = 0;
      const i = frontmost(ms, x, y);
      if (i < 0) return 0;
      const m = ms[i];
      const dc = y - capY(m, x);
      const u = clamp((x - m.cx) / m.w, -1, 1);
      const streak = 0.65 + 0.35 * smoothstep(-0.3, 0.5, noise.n(u * 5 + m.id * 2.3 + 0.5, dc * 30 + 0.5));
      const d = (0.9 * Math.exp(-dc / (far ? 0.024 : 0.032)) * streak + 0.5 * crevice(ms, i, x, y, 1.8 * S)) * (0.75 + 0.35 * shade(u)) * fade(x, y);
      if (d < 0.12 || occluded(ctx, x, y, depth)) return 0;
      last = Math.min(1, d);
      return 1;
    },
    place: (x, y) => put(x, y, S * rng.range(0.66, 0.74), tone0 * (0.25 + 1.0 * last) + rng.range(-0.015, 0.015)),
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
  stipple(ctx.solid, rng, {
    x0: x - r, x1: x + r, y0: y - r, y1: y + r, size: 0.0076, floor: 0.1, tries: 3,
    ink: (px, py) => (Math.hypot(px - x, py - y) < r * 0.78 ? 0.45 : 0),
    place: (px, py) => {
      add(ctx, { x: px, y: py, size: 0.0076, char: '月', element: 'moon', part: 'moon', tone: rng.range(0.07, 0.12), depth: 0.01, blur: 0.8 }, rng, 3);
    },
  });
}

function placeBirds(ctx: Ctx, L: Layout, rng: Rng): void {
  const hero = L.landmarks.hero;
  const n = 3 + rng.int(3);
  const bx = rng.range(0.66, 0.76);
  const by = rng.range(0.29, 0.34);
  for (let k = 0; k < n; k++) {
    const x = bx + k * rng.range(0.012, 0.022);
    const y = by + rng.range(-0.014, 0.014) + k * 0.004;
    const s = rng.range(0.0058, 0.0068);
    if (Math.hypot(x - hero.x, y - hero.y) < 0.04 || !ctx.air.tryAdd(x, y, s * 0.5)) continue;
    add(ctx, {
      x, y, size: s, char: '鳥', element: 'bird', part: 'bird', tone: rng.range(0.78, 0.9), depth: 0.3,
      anim: Anim.Fly, p: [-0.0035 * rng.range(0.85, 1.15), 0.0012, rng.range(1.2, 1.8), rng.next() * 6.28],
    }, rng, 3);
  }
}

/** Mist is mostly empty paper; a few pale 霧 and 煙 drift through it to show the air moving. */
function placeMist(ctx: Ctx, _L: Layout, rng: Rng): void {
  const bands = [
    { y0: 0.84, y1: 1.04, tone: 0.06, density: 0.8, speed: 0.0055, depth: 0.5 },
    { y0: 1.22, y1: 1.3, tone: 0.055, density: 0.6, speed: -0.004, depth: 0.72 },
  ];
  const noise = ctx.noise;
  for (const b of bands) {
    stipple(ctx.air, rng, {
      x0: -0.08, x1: 1.08, y0: b.y0, y1: b.y1, size: 0.015, floor: 0.12,
      ink: (x, y) => {
        const lens = Math.sin((Math.PI * (y - b.y0)) / (b.y1 - b.y0));
        // Mist gathers in long level wisps with bare paper between them; an even
        // scatter of pale glyphs reads as speckle at full view.
        return b.density * lens * smoothstep(0.05, 0.6, noise.n(x * 4 + 0.3, y * 24 + b.depth * 10 + 0.5));
      },
      place: (x, y) => {
        add(ctx, {
          x, y, size: 0.015 * rng.range(0.85, 1.15), char: pick(rng, 'mist', 0.65), element: 'mist', part: 'mist',
          tone: b.tone * rng.range(0.75, 1.15), depth: b.depth, blur: 0.9, anim: Anim.Drift,
          p: [b.speed * rng.range(0.8, 1.2), -0.08, 1.08, rng.next() * 6.28],
        }, rng, 5);
      },
    });
  }
}

/** Cloud wisps among the far ranges, either side of the peak, drifting away from it. */
function placeClouds(ctx: Ctx, _L: Layout, rng: Rng): void {
  const noise = ctx.noise;
  const n = 2 + rng.int(2);
  for (let k = 0; k < n; k++) {
    const left = k % 2 === 0;
    const cx = left ? rng.range(0.08, 0.26) : rng.range(0.74, 0.92);
    const cy = rng.range(0.5, 0.66);
    const rx = rng.range(0.07, 0.12);
    const ry = rng.range(0.014, 0.022);
    const lo = left ? cx - rx - 0.12 : cx - rx - 0.02;
    const hi = left ? cx + rx + 0.02 : cx + rx + 0.12;
    const speed = rng.range(0.002, 0.004) * (left ? -1 : 1);
    stipple(ctx.air, rng, {
      x0: cx - rx, x1: cx + rx, y0: cy - ry * 1.6, y1: cy + ry, size: 0.012, floor: 0.12, tries: 3,
      ink: (x, y) => {
        if (occluded(ctx, x, y, 0.15)) return 0;
        const u = (x - cx) / rx;
        const scallop = 0.4 * Math.abs(Math.sin(u * 5.5 + k));
        const v = (y - cy) / (ry * (1 + scallop));
        const e = u * u + v * v;
        return e < 1 ? 0.32 * (1 - e) * (0.5 + smoothstep(-0.3, 0.4, noise.n(x * 30 + 0.5, y * 30 + k + 0.5))) : 0;
      },
      place: (x, y) => {
        add(ctx, {
          x, y, size: 0.012 * rng.range(0.9, 1.15), char: pick(rng, 'cloud', 0.65), element: 'cloud', part: 'cloud',
          tone: rng.range(0.1, 0.15), depth: 0.15, blur: 0.9, anim: Anim.Drift,
          p: [speed * rng.range(0.85, 1.15), lo, hi, rng.next() * 6.28],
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
