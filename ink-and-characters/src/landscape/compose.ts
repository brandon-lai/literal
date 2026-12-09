import dictionary from '../data/dictionary.json';
import { inkArea, inkScale, Painter } from './brush';
import { bounds, type P } from './geom';
import { InkMap } from './inkmap';
import { clamp, lerp, smoothstep } from './noise';
import { boat as makeBoat, building, paintBirds, paintMoon, type Boat, type Building } from './objects';
import { Rng } from './rng';
import { chooser, rowOf, SHIMMER } from './rows';
import { flanks, flatMount, mountain, paintMount, rock, type Mount, type MountStyle } from './shapes';
import { groveTree, growPine, paintPine, registerPine, treeCluster, type Pine, type TreeStyle } from './trees';
import { Anim, FALL_SAMPLES, H, Paint, type Glyph, type Landmarks, type Scene } from './types';
import { ValueNoise } from './vnoise';
import { fall as makeFall, paintFall, paintRiver, paintShore, paintWisps, river as makeRiver, type Fall, type River } from './water';
import { World, type Fill, type Form } from './world';

/*
 * The painting is composed the way a hanging scroll is painted. First the forms, each
 * a closed outline at a depth: far ranges, the main peak and its shoulders, the banks,
 * the river, rocks and pines. Each one hides what lies behind it. Then the brushwork,
 * nearest first: every outline, texture stroke, branch, roof and water line is a path
 * with a width and an ink load, and small characters from the element's dictionary
 * row are set along it (brush.ts). Last, the soft washes the palette colours.
 * The shapes and drawing methods follow Lingdong Huang's shan-shui-inf (MIT, © 2018).
 */

export { H, rowOf, SHIMMER };

/** Em size of the 山 in the patch the record sequence lands on. */
const PATCH_SIZE = 0.0014;
/** Widths the held view may take, in those 山, smallest first. */
const FRAMES = [5.5, 6, 6.5];
/**
 * Radius of that patch, inside which nothing but its own 山 is set: room for the widest
 * held view upright (the reel, a phone) or on its side (a desktop window), centred up to
 * a character from the patch's centre, with half a character to spare at its corners.
 * Any larger, and at full view it shows as a paler disc in the darkest rock.
 */
const PATCH_R = Math.hypot((FRAMES[2] * 16) / 9 / 2 + 1.5, FRAMES[2] / 2 + 1.5) * PATCH_SIZE;

/** Depths, from 0 (farthest) to 1 (nearest). */
const D = {
  moon: 0.02,
  farA: 0.05,
  farB: 0.1,
  cloud: 0.2,
  bird: 0.25,
  summit: 0.3,
  fall: 0.31,
  shoulder: 0.33,
  foothill: 0.38,
  mist1: 0.5,
  bank: 0.55,
  island: 0.58,
  ledge: 0.6,
  river: 0.65,
  boat: 0.75,
  rock: 0.85,
  pine: 0.94,
  paper: 1,
} as const;

type Keep = (x: number, y: number) => number;

interface Hill {
  m: Mount;
  form: Form;
  depth: number;
  keep: Keep;
}

interface Layout {
  summit: Hill;
  shoulders: Hill[];
  foothills: Hill[];
  farA: Hill[];
  farB: Hill[];
  banks: Hill[];
  ledge: Hill;
  island: Hill;
  nearBanks: Hill[];
  boulders: Hill[];
  shores: { x0: number; x1: number; y: number; depth: number; scale: number }[];
  rocks: Hill[];
  pines: Pine[];
  pavilion: Building;
  house: Building;
  fall: Fall;
  river: River;
  riverForm: Form;
  boat: Boat;
  boatAt: P;
  moon: { x: number; y: number; r: number };
  birds: P;
  seal: Landmarks['seal'];
}

export function composeScene(seed: string): Scene {
  const rng = (label: string) => new Rng(seed, label);
  const vn = new ValueNoise(rng('noise'));
  const world = new World();
  const L = layout(world, vn, rng('layout'));
  world.raster();
  const fallBottom = visibleBottom(world, L.fall, D.fall, 0.86);
  const p = new Painter(world, vn);
  const spot = paint(p, L, rng, fallBottom);
  const hero = heroFrame(p.glyphs, spot);
  const baked = world.bake(vn);

  computeBleed(p.glyphs);
  computeBirths(p.glyphs, rng('bloom'));

  const order = (g: Glyph) => (g.paint === Paint.Ink ? 0 : g.paint === Paint.Paper ? 1 : 2);
  const glyphs = p.glyphs
    .map((g, i) => ({ g, i }))
    .sort((a, b) => order(a.g) - order(b.g) || a.g.depth - b.g.depth || a.i - b.i)
    .map(({ g }) => g);

  return { seed, glyphs, landmarks: landmarks(L, fallBottom, hero), wash: baked.wash, occ: baked.occ };
}

/* ------------------------------------------------------------------ helpers */

/** Height of a contour drawn left to right at x, NaN beyond its ends. */
function ridgeAt(line: readonly P[], x: number): number {
  const n = line.length - 1;
  const x0 = line[0][0];
  const x1 = line[n][0];
  if (!(x >= x0 && x <= x1) || x1 <= x0) return NaN;
  let i = Math.min(n - 1, Math.floor(((x - x0) / (x1 - x0)) * n));
  while (i > 0 && line[i][0] > x) i--;
  while (i < n - 1 && line[i + 1][0] < x) i++;
  const [ax, ay] = line[i];
  const [bx, by] = line[i + 1];
  return bx > ax ? ay + ((x - ax) / (bx - ax)) * (by - ay) : ay;
}

/** Highest point of a closed outline at x (Infinity if the outline doesn't reach x). */
function topAt(poly: readonly P[], x: number): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    if (ax <= x !== bx <= x) {
      const y = ay + ((x - ax) / (bx - ax)) * (by - ay);
      if (y < best) best = y;
    }
  }
  return best;
}

function highest(line: readonly P[]): P {
  let best = line[0];
  for (const q of line) if (q[1] < best[1]) best = q;
  return best;
}

/** The river's centre line at height y. */
function riverAt(rv: River, y: number): number {
  const c = rv.centre;
  if (y <= c[0][1]) return c[0][0];
  for (let i = 1; i < c.length; i++) {
    const [ax, ay] = c[i - 1];
    const [bx, by] = c[i];
    if (y <= by && by > ay) return ax + ((y - ay) / (by - ay)) * (bx - ax);
  }
  return c[c.length - 1][0];
}

/** The stretch of water a level line at y crosses nearest x, or null. */
function waterSpan(poly: readonly P[], y: number, x: number): [number, number] | null {
  const xs: number[] = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    if (ay <= y !== by <= y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
  }
  xs.sort((a, b) => a - b);
  let best: [number, number] | null = null;
  let bd = Infinity;
  for (let k = 0; k + 1 < xs.length; k += 2) {
    const d = x < xs[k] ? xs[k] - x : x > xs[k + 1] ? x - xs[k + 1] : 0;
    if (d < bd) {
      bd = d;
      best = [xs[k], xs[k + 1]];
    }
  }
  return best;
}

/**
 * Where a form thins into mist: fully kept above y0, gone below y1. The edge rises into
 * the valleys and runs down the ridges in long tongues that differ from form to form,
 * so no two bases are cut at one height. `amp` scales the tongues (small for banks).
 */
function mistFade(vn: ValueNoise, y0: number, y1: number, salt: number, amp = 1): Keep {
  return (x, y) => {
    // Value noise has a spread of about 0.1, so the edge wanders by about 0.035 (times amp);
    // the second term varies with height too, so it breaks into lobes rather than teeth.
    const n = 0.3 * (vn.noise(x * 3 + salt, salt * 0.7) - 0.47) + 0.18 * (vn.noise(x * 7 + salt * 2.3, y * 5 + salt) - 0.47);
    return 1 - smoothstep(y0, y1, y + amp * n);
  };
}

/**
 * A mist fade that has always finished by the form's feet: the skirt below them is there
 * only to overlap the form in front, and must never show as an edge of its own.
 */
function sunk(vn: ValueNoise, m: Mount, keep: Keep, w = 0.08): Keep {
  const salt = m.cx * 17.3;
  return (x, y) => {
    const lift = Math.max(0, 0.3 * (vn.noise(x * 4 + salt, salt * 0.3) - 0.42));
    return keep(x, y) * (1 - smoothstep(m.base - w - lift, m.base - 0.004 - lift, y));
  };
}

function hill(world: World, name: string, m: Mount, depth: number, keep: Keep, fill: Omit<Fill, 'keep'> | null): Hill {
  const form = world.add(name, depth, m.poly, fill ? { ...fill, keep } : null);
  return { m, form, depth, keep };
}

/** How far down the falls can be seen before a nearer form or the mist takes them. */
function visibleBottom(world: World, f: Fall, depth: number, cap: number): number {
  for (let y = f.y0 + 0.03; y < cap; y += 0.002) {
    if (world.depthAt(f.x(y), y) > depth + 1e-6) return y;
  }
  return cap;
}

function landmarks(L: Layout, fallBottom: number, hero: Landmarks['hero']): Landmarks {
  const f = L.fall;
  return {
    hero,
    waterfall: { x0: f.x(f.y0), y0: f.y0, x1: f.x(fallBottom), y1: fallBottom },
    fallPath: {
      y0: f.y0,
      y1: fallBottom,
      xs: Array.from({ length: FALL_SAMPLES }, (_, i) => f.x(f.y0 + ((fallBottom - f.y0) * i) / (FALL_SAMPLES - 1))),
    },
    riverHead: { x: L.river.centre[0][0], y: L.river.centre[0][1] - 0.012 },
    boat: { x: L.boat.centre[0], y: L.boat.centre[1] },
    seal: L.seal,
  };
}

/* ------------------------------------------------------------------ layout */

/** The same mountain moved sideways. */
function shifted(m: Mount, dx: number): Mount {
  const mv = (q: P): P => [q[0] + dx, q[1]];
  return { ...m, layers: m.layers.map((l) => l.map(mv)), poly: m.poly.map(mv), cx: m.cx + dx };
}

function layout(world: World, vn: ValueNoise, r: Rng): Layout {
  const seed = () => r.range(0, 1000);
  // Each painting composes itself afresh: where the peak stands and which way it leans,
  // which flank the falls come down, how the shoulders gather round it, and which way
  // the river winds and so which side the pines, the ledge and the banks take. The light
  // always comes from the left, and the inscription keeps the top right.
  const flip = r.chance(0.5);
  const fx = (x: number) => (flip ? 1 - x : x);
  const fs = flip ? -1 : 1;

  // The main peak: one tall massif of nested contours, standing anywhere across the
  // middle of the paper and leaning either way, fading into the mist band below its waist.
  let sm = mountain(vn, r, {
    cx: r.range(0.38, 0.62), base: 0.8, wid: r.range(0.46, 0.56), hei: r.range(0.6, 0.67), seed: seed(),
    layers: 10, reso: 80, pow: r.range(1.0, 1.45), amp: r.range(0.45, 0.7), apex: r.range(-0.2, 0.2), skirt: 0.06, sway: 0.12,
  });
  // Clear of the inscription.
  let over = 0;
  for (const [x, y] of sm.layers[0]) if (y > 0.15 && y < 0.38) over = Math.max(over, x - 0.8);
  if (over > 0) sm = shifted(sm, -over);
  const L0 = sm.layers[0];
  let apexI = 0;
  for (let i = 1; i < L0.length; i++) if (L0[i][1] < L0[apexI][1]) apexI = i;
  const apexY = L0[apexI][1];
  const apexX = L0[apexI][0];
  // The mist takes each form at its own height, and across the summit its line tilts,
  // so the band never runs level through the massif.
  const mistY = r.range(0.7, 0.79);
  const tilt = r.range(-0.12, 0.12);
  const smMist = mistFade(vn, mistY, mistY + 0.12, 1.3, 1.3);
  const summit = hill(world, 'summit', sm, D.summit, sunk(vn, sm, (x, y) => smMist(x, y + tilt * (x - sm.cx))), {
    top: apexY, bottom: sm.base, rock: 0.5, earth: 0.45, ink: 0.08,
  });

  // The falls drop from a cleft in one flank, more often the shaded right one, in two or
  // three stages. At each ledge the water narrows over the lip and comes down a little
  // to one side; the channel wanders and widens as it goes, drifting away from the peak,
  // and vanishes behind a shoulder or into mist.
  const fallSide = r.chance(0.7) ? 1 : -1;
  const fallTop = r.range(0.37, 0.5);
  let k = apexI;
  while (k > 0 && k < L0.length - 1 && L0[k][1] < fallTop) k += fallSide;
  const xTop = L0[k][0] - fallSide * r.range(0.05, 0.09);
  const ph = r.range(0, 100);
  const drops = 2 + r.int(2);
  const ledges = Array.from({ length: drops - 1 }, (_, j) => fallTop + (0.3 * (j + 1 + r.range(-0.15, 0.15))) / drops);
  const shifts = ledges.map(() => r.range(0.005, 0.011) * (r.chance(0.5) ? 1 : -1));
  const fallX = (y: number) => {
    let x = xTop + fallSide * 0.03 * (y - fallTop) + 0.008 * (vn.noise(y * 12, ph) - 0.47);
    ledges.forEach((l, j) => (x += shifts[j] * smoothstep(l - 0.002, l + 0.014, y)));
    return x;
  };
  const fallHalf = (y: number) => {
    let w = (0.0036 + 0.004 * clamp((y - fallTop) / 0.4)) * (0.8 + 0.45 * vn.noise(y * 25, ph + 7));
    for (const l of ledges) w *= 1 - 0.45 * smoothstep(l - 0.014, l, y) * (1 - smoothstep(l + 0.002, l + 0.03, y));
    return w;
  };
  const fallF = makeFall(fallX, fallHalf, fallTop, 0.9, ledges);
  world.add('falls', D.fall, fallF.poly, null);
  world.reserve(D.fall, (x, y) => {
    if (y < fallTop - 0.012 || y > 0.92) return 1;
    const h = fallHalf(y);
    const dx = Math.abs(x - fallX(y));
    // The water comes over a rounded lip: its top is a low dome, narrowed into the notch.
    const top = fallTop + 0.008 * Math.min(1, dx / (h * 1.3 + 0.0012)) ** 2;
    const k = smoothstep(top - 0.002, top + 0.006, y);
    const n = 0.55 + 0.45 * smoothstep(fallTop, fallTop + 0.012, y);
    return 1 - k * (1 - smoothstep(h * n * 0.95, h * n * 1.3 + 0.0012, dx));
  });

  // Shoulders gather round the peak: one on each side, two stacked on one side with the
  // other left open to the far ranges, or one big one with a low hill across from it.
  // Each leans away from the peak.
  const plan = r.weighted([['both', 0.45], ['stack', 0.3], ['one', 0.25]] as const);
  const side = r.chance(0.5) ? -1 : 1;
  const specs: { cx: number; hei: number; wid: number; base: number }[] = [];
  if (plan === 'both') {
    const tall = r.chance(0.5) ? -1 : 1;
    for (const s of [-1, 1]) {
      specs.push({ cx: sm.cx + s * r.range(0.19, 0.26), hei: s === tall ? r.range(0.33, 0.39) : r.range(0.26, 0.32), wid: r.range(0.32, 0.4), base: 0.88 + 0.02 * r.next() });
    }
  } else if (plan === 'stack') {
    specs.push({ cx: sm.cx + side * r.range(0.17, 0.22), hei: r.range(0.34, 0.4), wid: r.range(0.32, 0.38), base: 0.87 });
    specs.push({ cx: sm.cx + side * r.range(0.32, 0.4), hei: r.range(0.22, 0.28), wid: r.range(0.3, 0.36), base: 0.91 });
  } else {
    specs.push({ cx: sm.cx + side * r.range(0.2, 0.26), hei: r.range(0.35, 0.42), wid: r.range(0.38, 0.44), base: 0.89 });
    specs.push({ cx: sm.cx - side * r.range(0.3, 0.36), hei: r.range(0.16, 0.22), wid: r.range(0.28, 0.34), base: 0.92 });
  }
  // None may hide the upper falls: the reel follows the water a long way down.
  const hidesFalls = (m: Mount) => {
    for (let y = fallTop; y <= fallTop + 0.26; y += 0.01) {
      const ry = ridgeAt(m.layers[0], fallX(y));
      if (ry === ry && ry < y + 0.01) return true;
    }
    return false;
  };
  const shoulders = specs.map((o, j) => {
    const out = Math.sign(o.cx - sm.cx) || 1;
    let m = mountain(vn, r, {
      cx: o.cx, base: o.base, wid: o.wid, hei: o.hei, seed: seed(),
      layers: 8, reso: 60, pow: 1.1, amp: 0.6, apex: out * r.range(-0.1, 0.25), skirt: 0.06, sway: 0.12,
    });
    for (let step = 0; step < 24 && hidesFalls(m); step++) m = shifted(m, out * 0.01);
    const y0 = o.base - r.range(0.05, 0.14);
    return hill(world, `shoulder-${j}`, m, D.shoulder + 0.01 * j, sunk(vn, m, mistFade(vn, y0, y0 + 0.1, 2.2 + j * 0.9, 1.6)), {
      top: o.base - o.hei, bottom: o.base, rock: 0.45, earth: 0.45, ink: 0.06,
    });
  });

  const foothills: Hill[] = [];
  const nF = 3 + r.int(2);
  for (let j = 0; j < nF; j++) {
    const base = r.range(0.95, 1.01);
    const m = mountain(vn, r, {
      cx: -0.05 + (1.1 * (j + r.range(0.3, 0.7))) / nF, base, wid: r.range(0.3, 0.42), hei: r.range(0.13, 0.18), seed: seed(),
      layers: 6, reso: 50, pow: 1, amp: 0.7, apex: r.range(-0.3, 0.3), skirt: 0.05, sway: 0.1,
    });
    // Each foothill sinks into the mist at its own height (from noise, not the layout's stream).
    const sink = clamp(0.5 * (vn.noise(j * 3.7, 11.3) - 0.47), -0.06, 0.06);
    foothills.push(hill(world, `foothill-${j}`, m, D.foothill + 0.006 * r.int(5) + 0.001 * j, sunk(vn, m, mistFade(vn, 0.92 + sink, 0.99 + sink, 5 + j, 1.8), 0.07), {
      top: base - m.hei, bottom: base, rock: 0.35, earth: 0.5, ink: 0.05,
    }));
  }

  // Far ranges: pale, outlineless shapes behind the peak, lower tops nearer.
  const far = (n: number, depth: number, place: (j: number) => { cx: number; top: number; wid: number }, base: number, fade: Keep, ink: number) => {
    const specs = Array.from({ length: n }, (_, j) => place(j));
    const ranks = specs.map((s, j) => ({ s, j })).sort((p, q) => p.s.top - q.s.top);
    return ranks.map(({ s }, rank) => {
      // Each range its own wet pass: some rounder, some paler, each pulled out at its own rate.
      const m = mountain(vn, r, {
        cx: s.cx, base, wid: s.wid, hei: base - s.top, seed: seed(), layers: 3, reso: 60, pow: r.range(0.7, 1.2), amp: r.range(0.4, 0.8),
        apex: r.range(-0.3, 0.3), skirt: 0.02,
      });
      const L = m.layers[0];
      const own = ink * r.range(0.6, 1.3);
      const fall = r.range(0.025, 0.065);
      return hill(world, 'far', m, depth + 0.004 * rank, sunk(vn, m, fade, 0.05), {
        top: s.top, bottom: base, cool: 0.12 * r.range(0.7, 1.3),
        inkAt: (x, y) => {
          const ry = ridgeAt(L, x);
          return ry === ry ? own * (0.3 + 0.7 * Math.exp(-(y - ry) / fall)) : 0;
        },
      });
    });
  };
  const nA = 5 + r.int(2);
  const farA = far(nA, D.farA, (j) => {
    const cx = -0.1 + (1.2 * (j + r.range(0.2, 0.8))) / nA;
    const side = Math.min(1, Math.abs(cx - 0.5) * 2);
    return { cx, top: lerp(0.52, 0.42, side) + r.range(-0.03, 0.03), wid: r.range(0.26, 0.4) };
  }, 0.74, mistFade(vn, 0.58, 0.74, 7.7), 0.16);
  const sides: [number, number][] = [[-0.05, 0.3], [0.7, 1.05]];
  const farB = sides.flatMap(([lo, hi], s) => {
    const n = 2 + r.int(2);
    return far(n, D.farB + 0.02 * s, (j) => {
      const cx = lo + ((hi - lo) * (j + r.range(0.2, 0.8))) / n;
      const edge = Math.min(Math.abs(cx), Math.abs(1 - cx));
      return { cx, top: 0.58 + edge * 0.25 + r.range(-0.03, 0.04), wid: r.range(0.2, 0.3) };
    }, 0.8, mistFade(vn, 0.66, 0.8, 8.8 + s), 0.24);
  });

  // Below the mist an island stands in the water, and the river comes out from its foot.
  const headX = fallX(0.86) + r.range(-0.03, 0);
  const isM = flatMount(vn, r, { cx: headX + r.range(-0.02, 0.02), base: 1.21, wid: 0.34, hei: 0.068, seed: seed(), layers: 5, plateau: 0.78 });
  const island = hill(world, 'island', isM, D.island, mistFade(vn, 1.19, 1.25, 4.1, 0.4), {
    top: 1.13, bottom: 1.21, rock: 0.3, earth: 0.45, ink: 0.05, foot: 0.55,
  });

  const bankFill = (m: Mount): Omit<Fill, 'keep'> => ({ top: m.base - m.hei, bottom: m.base, rock: 0.3, earth: 0.45, ink: 0.05, foot: 0.5 });
  const leftM = flatMount(vn, r, { cx: fx(r.range(0, 0.06)), base: 1.15, wid: 0.28, hei: 0.06, seed: seed(), plateau: 0.8 });
  const rightM = flatMount(vn, r, { cx: fx(r.range(0.84, 0.9)), base: 1.13, wid: 0.3, hei: 0.08, seed: seed(), plateau: 0.85 });
  const banks = [
    hill(world, 'bank-l', leftM, D.bank, mistFade(vn, 1.12, 1.17, 6.1, 0.4), bankFill(leftM)),
    hill(world, 'bank-r', rightM, D.bank + 0.01, mistFade(vn, 1.1, 1.15, 6.6, 0.4), bankFill(rightM)),
  ];
  const ledgeM = flatMount(vn, r, { cx: fx(r.range(0.17, 0.24)), base: 1.17, wid: 0.22, hei: 0.05, seed: seed(), plateau: 0.7 });
  const ledge = hill(world, 'ledge', ledgeM, D.ledge, mistFade(vn, 1.15, 1.2, 6.9, 0.4), bankFill(ledgeM));

  // A pavilion on the ledge's level top, a small house beside it.
  const pv = ledgeM.flat.length >= 2 ? ledgeM.flat[Math.floor(ledgeM.flat.length / 2)] : highest(ledgeM.layers[0]);
  const pavilion = building(pv[0], pv[1] + 0.002, 0.05, 'pavilion', D.ledge + 0.006);
  world.add('pavilion', D.ledge + 0.006, pavilion.poly, null);
  const hx = pv[0] + (r.chance(0.5) ? 1 : -1) * r.range(0.052, 0.062);
  const hy = ridgeAt(ledgeM.layers[0], hx);
  const house = building(hx, (hy === hy ? hy : pv[1]) + 0.002, 0.028, 'house', D.ledge + 0.005);
  world.add('house', D.ledge + 0.005, house.poly, null);

  // The river zig-zags toward the viewer, widening as it comes.
  const jit = () => r.range(-0.025, 0.025);
  const bend = fx(0.33 + jit());
  const rv = makeRiver([
    [headX, 1.215],
    [(headX + bend) / 2 + jit(), 1.26],
    [bend, 1.3],
    ...([[0.24, 1.36], [0.36, 1.43], [0.62, 1.49], [0.66, 1.56], [0.5, 1.64], [0.4, 1.72], [0.36, 1.84]] as const).map(
      ([x, y]): P => [fx(x + jit()), y],
    ),
  ], (s) => 0.012 + 0.095 * Math.pow(clamp(s), 1.05));
  // Water is the paper itself: the river takes no wash, only its level lines.
  const riverForm = world.add('river', D.river, rv.poly, null);

  // A fishing boat on a calm, wide stretch.
  const bi = Math.round(r.range(0.42, 0.5) * (rv.centre.length - 1));
  const boatAt: P = [rv.centre[bi][0] + r.range(-0.02, 0.02), rv.centre[bi][1] + r.range(-0.004, 0.006)];
  const bt = makeBoat(r, boatAt[0], boatAt[1], 0.092, r.chance(0.5) ? 1 : -1);
  world.add('boat', D.boat, bt.hull, null);
  world.add('fisherman', D.boat, bt.man, null);

  // Banks either side of the river, after the zig-zag of the old masters: promontories
  // run in from the edges of the paper, alternating sides, and end in the water, so the
  // river reads as the paper left between them. Nearer ones are lower, bigger and darker,
  // and each has a smaller spur in front of its tip.
  const bankDepth = (base: number) => D.river + 0.01 + 0.19 * clamp((base - 1.25) / 0.4);
  const nearBanks: Hill[] = [];
  const shores: Layout['shores'] = [];
  const tips: { x: number; base: number; side: number; depth: number; scale: number }[] = [];
  const proms: [side: number, base: number, hei: number][] = [
    [-fs, r.range(1.28, 1.31), r.range(0.045, 0.055)],
    [fs, r.range(1.36, 1.39), r.range(0.06, 0.075)],
    [-fs, r.range(1.5, 1.53), r.range(0.08, 0.095)],
    [fs, r.range(1.6, 1.63), r.range(0.075, 0.09)],
  ];
  const by = boatAt[1];
  proms.forEach(([side, base, hei], j) => {
    const yb = base - hei * 0.3;
    const c = riverAt(rv, yb);
    const span = waterSpan(rv.poly, yb, c);
    const edge = span ? (side < 0 ? span[0] : span[1]) : c - side * 0.06;
    let tip = edge - side * r.range(0.005, 0.025);
    // Leave open water around the boat, and behind the fisherman, his hat and his rod: a
    // bank whose foot, spur or shore lines would reach that high stands clear to the side.
    const near = by > base - hei - 0.03 && base + 0.05 > bt.box.y0 - 0.03;
    if (near) tip = side < 0 ? Math.min(tip, bt.box.x0 - 0.04) : Math.max(tip, bt.box.x1 + 0.04);
    const far = side < 0 ? r.range(-0.6, -0.45) : r.range(1.45, 1.6);
    const cx = (tip + far) / 2;
    const wid = Math.abs(far - tip);
    // The crest stands back from the water by a few heights, so the bank slopes to the
    // river and stays full where the paper cuts it.
    const vis = side < 0 ? tip : 1 - tip;
    const crest = tip + side * Math.min(vis * 0.9, Math.max(2.6 * hei, vis * r.range(0.25, 0.45)));
    const depth = bankDepth(base) + 0.001 * j;
    const m = flatMount(vn, r, {
      cx, base, wid, hei, seed: seed(), layers: 6, reso: 90, apex: clamp((crest - cx) / wid, -0.4, 0.4),
      plateau: r.chance(0.3) ? r.range(0.9, 0.97) : undefined, freq: wid / 0.4,
    });
    nearBanks.push(hill(world, `bank-${j}`, m, depth, mistFade(vn, base - 0.012, base + 0.035, 9.1 + j, 0.3), bankFill(m)));
    const sw = r.range(0.12, 0.2);
    const sb = base + r.range(0.01, 0.018);
    const sm2 = flatMount(vn, r, {
      cx: tip + side * sw * 0.5, base: sb, wid: sw, hei: hei * r.range(0.45, 0.6), seed: seed(), layers: 5,
      apex: -side * r.range(0, 0.15),
    });
    nearBanks.push(hill(world, `spur-${j}`, sm2, depth + 0.004, mistFade(vn, sb - 0.01, sb + 0.03, 9.6 + j, 0.3), bankFill(sm2)));
    tips.push({ x: tip, base: sb, side, depth: depth + 0.006, scale: 0.6 + 0.5 * clamp((base - 1.25) / 0.4) });
    shores.push({
      x0: side < 0 ? tip - 0.22 : tip - 0.1, x1: side < 0 ? tip + 0.1 : tip + 0.22,
      y: sb + 0.002, depth: depth + 0.005, scale: 0.85 + 0.3 * clamp((base - 1.25) / 0.4),
    });
  });

  // Boulders where the banks meet the water.
  const boulders: Hill[] = [];
  for (const t of tips) {
    const n = 1 + r.int(2);
    for (let k = 0; k < n; k++) {
      const w = r.range(0.03, 0.05) * t.scale;
      const x = t.x + t.side * r.range(0.01, 0.06);
      const m = rock(vn, { cx: x, base: t.base + r.range(-0.004, 0.004), wid: w, hei: w * r.range(0.55, 0.8), seed: seed(), layers: 6, reso: 40 });
      boulders.push(hill(world, 'boulder', m, t.depth + 0.001 * k, () => 1, { top: m.base - m.hei, bottom: m.base, rock: 0.35, earth: 0.3, ink: 0.08 }));
    }
  }

  // Foreground boulders, cut by the bottom edge of the paper.
  const boulder = (cx: number, base: number, wid: number, hei: number, depth: number) => {
    const m = rock(vn, { cx, base, wid, hei, seed: seed(), layers: 10, reso: 60 });
    return hill(world, 'rock', m, depth, () => 1, { top: base - hei, bottom: base, rock: 0.35, earth: 0.3, ink: 0.1 });
  };
  const big = r.range(0.17, 0.24);
  const rocks = [
    boulder(fx(0.12 + jit()), 1.77, big, big * r.range(0.65, 0.8), D.rock + 0.03),
    boulder(fx(0.29 + jit()), 1.8, r.range(0.1, 0.14), r.range(0.06, 0.09), D.rock + 0.01),
    boulder(fx(0.88 + jit()), 1.79, r.range(0.14, 0.22), r.range(0.08, 0.13), D.rock + 0.02),
  ];

  // Pines on the near rocks: a big twisted one, often with a smaller one beside it, and
  // one or two small ones across the water, leaning out over it.
  const rootOn = (ms: Hill[], x: number): P => {
    let y = Infinity;
    for (const h of ms) y = Math.min(y, topAt(h.m.poly, x));
    return [x, (Number.isFinite(y) ? y : 1.65) + 0.006];
  };
  const pines = [growPine(vn, r, rootOn([rocks[0]], fx(r.range(0.06, 0.15))), r.range(0.28, 0.37), D.pine + 0.02, fs * r.range(-0.14, 0.06))];
  if (r.chance(0.7)) {
    pines.push(growPine(vn, r, rootOn([rocks[0], rocks[1]], fx(r.range(0.19, 0.27))), r.range(0.16, 0.23), D.pine + 0.01, fs * r.range(-0.05, 0.12)));
  }
  pines.push(growPine(vn, r, rootOn([rocks[2]], fx(r.range(0.82, 0.9))), r.range(0.12, 0.18), D.pine, fs * r.range(-0.08, 0.1)));
  if (r.chance(0.35)) {
    pines.push(growPine(vn, r, rootOn([rocks[2]], fx(r.range(0.92, 0.97))), r.range(0.09, 0.12), D.pine - 0.005, fs * r.range(0, 0.12)));
  }
  pines.forEach((pine, j) => registerPine(world, pine, `pine-${j}`));

  // The moon and the birds keep to the open sky across from the summit.
  const away = apexX < 0.5 ? 1 : -1;
  const moon = { x: away > 0 ? r.range(0.62, 0.72) : r.range(0.14, 0.22), y: r.range(0.1, 0.15), r: r.range(0.033, 0.037) };
  const birds: P = [clamp(apexX + away * r.range(0.2, 0.28), 0.12, 0.78), r.range(0.27, 0.32)];

  // The inscription and the seal keep their paper.
  const seal = { x: 0.873, y: 0.368, size: 0.038, rot: r.range(-0.03, 0.01) };
  world.add('inscription', D.paper, [[0.85, 0.19], [0.94, 0.19], [0.94, 0.35], [0.85, 0.35]], null);
  const sq = 0.028;
  world.add('seal', D.paper, [[seal.x - sq, seal.y - sq], [seal.x + sq, seal.y - sq], [seal.x + sq, seal.y + sq], [seal.x - sq, seal.y + sq]], null);

  return {
    summit, shoulders, foothills, farA, farB, banks, ledge, island, nearBanks, boulders, shores, rocks, pines,
    pavilion, house, fall: fallF, river: rv, riverForm, boat: bt, boatAt, moon, birds, seal,
  };
}

/* ------------------------------------------------------------------- paint */

const mountainRow = rowOf('mountain');

/**
 * The massif is mostly 山, with 峰 and 嶺 among it. Around the patch the zoom lands on,
 * which is chosen once the peak is painted, landingChars() draws the characters again.
 */
const peakChars: MountStyle['chars'] = (rng) => (rng.next() < 0.62 ? mountainRow[0] : mountainRow[1 + rng.int(mountainRow.length - 1)]);

/**
 * Near the landing the massif's characters are drawn again: all but a few are 山 within
 * 2.4 patch radii, and most out to 0.07, so the last seconds of the zoom are nearly all 山.
 */
function landingChars(glyphs: readonly Glyph[], spot: P, r: Rng): void {
  for (const g of glyphs) {
    if (g.element !== 'mountain' || g.part !== 'main-peak' || g.bold) continue;
    const d = Math.hypot(g.x - spot[0], g.y - spot[1]);
    if (d >= 0.07) continue;
    const share = d < PATCH_R * 2.4 ? 0.97 : 0.92;
    const c = r.next() < share ? mountainRow[0] : mountainRow[1 + r.int(mountainRow.length - 1)];
    if (c === g.char) continue;
    // Painter.add scaled the tone for the old character's ink; scale it for the new one.
    g.tone = clamp((g.tone / inkScale(g.char)) * inkScale(c));
    g.char = c;
  }
}

/* ------------------------------------------------------------- the landing */

interface HeroSpot {
  x: number;
  y: number;
  /** The way the texture strokes run there (the contours'), pointing right. */
  ux: number;
  uy: number;
  /** How dark the flank lies around it at full view (InkMap), which the patch matches. */
  tone: number;
}

/** How dark the flank around the landing should lie (InkMap): shaded rock. */
const LANDING_TONE = 0.28;
/**
 * How dark the rock the held view shows should lie: as dark as the patch's 山 can carry
 * alone, so up close they stand black on the paler 山 under them. Darker, and the strokes
 * under them must keep more of their ink, which up close is a murky ground.
 */
const CORE_TONE = 0.36;
/** The flank's tone is read in discs this far from the landing, and this large, in PATCH_R. */
const RING_AT = 2.3;
const RING_R = 0.6;
/** How far right of the falls, or of the summit's crest, the landing may lie. */
const REACH = 0.18;

/**
 * Where the zoom lands: on the summit's shaded flank beside the falls, where the strokes
 * already painted lie dark and even, so that the patch set there is one more stretch of
 * dark rock at full view. It needs room for the patch inside the summit, clear of the
 * falls, the mist, the trees and the shoulders.
 */
function heroSpot(world: World, L: Layout, r: Rng, glyphs: Glyph[]): HeroSpot {
  const f = L.fall;
  const id = L.summit.form.id;
  const rings = [0.008, 0.014, 0.02, 0.026, 0.032, 0.038];
  const room = PATCH_R * 1.35 + 0.006;
  // The shaded right flank: beside the falls where they come down it, else right of the
  // summit's crest.
  let top = L.summit.m.layers[0][0];
  for (const q of L.summit.m.layers[0]) if (q[1] < top[1]) top = q;
  const byFalls = f.x(f.y0) > top[0];
  const y0 = byFalls ? f.y0 : top[1] + 0.07;
  const edgeAt = (y: number) => (byFalls ? f.x(y) + f.half(y) : top[0]);
  let ex0 = Infinity;
  let ex1 = -Infinity;
  for (let y = y0; y <= 0.69; y += 0.005) {
    ex0 = Math.min(ex0, edgeAt(y));
    ex1 = Math.max(ex1, edgeAt(y));
  }
  const pad = (RING_AT + RING_R) * PATCH_R + 0.004;
  const win = [ex0 - pad, y0 - pad, Math.min(1, ex1 + REACH) + pad, 0.68 + pad] as const;
  // The flank's tone as it will render, halos and all: its characters are all set by now.
  computeBleed(glyphs, (g) => g.x > win[0] - 0.003 && g.x < win[2] + 0.003 && g.y > win[1] - 0.003 && g.y < win[3] + 0.003);
  const ink = new InkMap(glyphs, ...win, 0.0005);
  // Anything but the summit's own rock and moss, which the patch cannot be painted over.
  const foreign = new InkMap(glyphs, ...win, 0.001, (g) => g.depth !== D.summit || (g.element !== 'mountain' && g.element !== 'moss'));
  const ring: number[] = [];
  const toneAround = (x: number, y: number) => {
    ring.length = 0;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * 2 * Math.PI;
      ring.push(ink.disc(x + RING_AT * PATCH_R * Math.cos(a), y + RING_AT * PATCH_R * Math.sin(a), RING_R * PATCH_R));
    }
    ring.sort((a, b) => a - b);
    return { med: (ring[5] + ring[6]) / 2, spread: ring[9] - ring[2] };
  };
  let best = { s: -Infinity, x: NaN, y: NaN, tone: LANDING_TONE };
  let fallback = { s: -Infinity, x: edgeAt(y0 + 0.08) + 0.04, y: y0 + 0.08 };
  for (let y = y0 + 0.03; y <= 0.68; y += 0.003) {
    const edge = edgeAt(y);
    for (let x = edge + PATCH_R * 1.35; x < Math.min(1, edge + REACH); x += 0.003) {
      if (world.ownerAt(x, y) !== id || L.summit.keep(x, y) < 0.98) continue;
      let clear = 0.044;
      search: for (const rad of rings) {
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * 2 * Math.PI;
          const qx = x + rad * Math.cos(a);
          const qy = y + rad * Math.sin(a);
          if (world.ownerAt(qx, qy) !== id || L.summit.keep(qx, qy) < 0.9) {
            clear = rad;
            break search;
          }
        }
      }
      // Near the water rather than out on the flank, and high.
      const far = 0.3 * Math.max(0, x - edge - 0.05) + 0.04 * Math.max(0, y - y0 - 0.12);
      const soft = Math.min(clear, room) - far;
      if (soft > fallback.s) fallback = { s: soft, x, y };
      if (clear <= room || foreign.mean(x, y, room + 0.003) > 0) continue;
      // Then where the rock the held view shows lies as dark as the patch can carry, and
      // the flank around it dark and even.
      // Evenly, too: the more of it there is paper, the fewer 山 the held view holds.
      const t = toneAround(x, y);
      const core = ink.disc(x, y, 0.56 * PATCH_R);
      let inked = 0;
      let all = 0;
      for (let i = -4; i <= 4; i++) {
        for (let j = -4; j <= 4; j++) {
          if (i * i + j * j > 16) continue;
          all++;
          if (ink.mean(x + i * 0.14 * PATCH_R, y + j * 0.14 * PATCH_R, 0.7 * PATCH_SIZE) > 0.12) inked++;
        }
      }
      const s = -Math.abs(core - CORE_TONE) - 0.3 * (1 - inked / all) - 0.3 * Math.abs(t.med - LANDING_TONE) - 0.15 * t.spread - far + 0.002 * r.next();
      if (s > best.s) best = { s, x, y, tone: t.med };
    }
  }
  if (!(best.s > -Infinity)) best = { s: 0, x: fallback.x, y: fallback.y, tone: toneAround(fallback.x, fallback.y).med };
  // The way the texture strokes run there: along the contours around it, so the patch's
  // lines run on with them. Doubled angles, so a contour counts the same either way along.
  let cxx = 0;
  let cxy = 0;
  for (const line of L.summit.m.layers) {
    for (let i = 1; i + 1 < line.length; i++) {
      const d2 = (line[i][0] - best.x) ** 2 + (line[i][1] - best.y) ** 2;
      if (d2 > (2 * PATCH_R) ** 2) continue;
      const tx = line[i + 1][0] - line[i - 1][0];
      const ty = line[i + 1][1] - line[i - 1][1];
      const l2 = tx * tx + ty * ty;
      if (!(l2 > 0)) continue;
      const w = Math.exp(-d2 / PATCH_R ** 2) / l2;
      cxx += w * (tx * tx - ty * ty);
      cxy += w * 2 * tx * ty;
    }
  }
  if (cxx * cxx + cxy * cxy > 1e-12) {
    const a = 0.5 * Math.atan2(cxy, cxx);
    return { x: best.x, y: best.y, ux: Math.cos(a), uy: Math.sin(a), tone: best.tone };
  }
  // Else the nearest contour's.
  let ux = 1;
  let uy = 0.6;
  let bd = Infinity;
  for (const line of L.summit.m.layers) {
    for (let i = 1; i + 1 < line.length; i++) {
      const d = (line[i][0] - best.x) ** 2 + (line[i][1] - best.y) ** 2;
      if (d < bd) {
        bd = d;
        ux = line[i + 1][0] - line[i - 1][0];
        uy = line[i + 1][1] - line[i - 1][1];
      }
    }
  }
  const l = Math.hypot(ux, uy);
  const s = ux < 0 ? -1 : 1;
  return { x: best.x, y: best.y, ux: (s * ux) / l, uy: (s * uy) / l, tone: best.tone };
}

/**
 * Distance from the patch's centre in units of its edge, which wanders between 1 and 1.3
 * of PATCH_R so the patch has no clean outline: below 1 is inside it.
 */
function patchEdge(noise: ValueNoise, spot: HeroSpot): (x: number, y: number) => number {
  return (x, y) => {
    const dx = x - spot.x;
    const dy = y - spot.y;
    const d = Math.hypot(dx, dy) / PATCH_R;
    if (d > 2) return d;
    const a = Math.atan2(dy, dx);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const rag = 0.2 * clamp(noise.noise(3 + 1.4 * c, 3 + 1.4 * s, spot.x * 97) / 0.936) + 0.1 * clamp(noise.noise(7 + 4 * c, 7 + 4 * s, spot.y * 89) / 0.936);
    return d / (1 + rag);
  };
}

/** The least of its ink the flank keeps under the patch, where the patch's 山 can carry the rest. */
const UNDER = 0.1;

/**
 * Under the patch the summit's strokes stay, drawn again as 山: the first layer of ink,
 * which the patch's 山 are laid over as a painter lays darker ink over paler (積墨). Moss
 * is taken out. paintHeroPatch() pales them as far as its own 山 take their place.
 */
function underPatch(p: Painter, edge: (x: number, y: number) => number): void {
  const gs = p.glyphs;
  const c = mountainRow[0];
  let n = 0;
  for (const g of gs) {
    if (g.depth === D.summit && (g.element === 'mountain' || g.element === 'moss') && edge(g.x, g.y) < 1) {
      if (g.element === 'moss') continue;
      g.tone = clamp((g.tone / inkScale(g.char)) * inkScale(c));
      g.char = c;
    }
    gs[n++] = g;
  }
  gs.length = n;
}

/**
 * The patch the zoom lands on: lines of 山 running the way the flank's texture strokes run
 * there, gathered into bands, as close as 山 can stand and still be read one by one, and
 * set in the emboldened cell (tools/build_glyphs.py), laid over the flank's own strokes.
 * Their ink is matched to the flank's place by place, not on average: the strokes under
 * the patch pale as far as the 山 laid over them can stand in for them, and a 山 is set
 * only where the ink taken out still wants one. So the flank's streaks and the paper
 * between them run on through the patch, and at full view it has no outline at all, where
 * an even field of 山, however its tone was matched, showed as a disc. At the end of the
 * zoom a few dozen of them fill the frame, black over the paler 山 beneath.
 */
function paintHeroPatch(p: Painter, r: Rng, spot: HeroSpot, form: Form, edge: (x: number, y: number) => number): void {
  const { x, y, ux, uy } = spot;
  // Across the strokes, the downhill side.
  const nx = uy > 0 ? uy : -uy;
  const ny = uy > 0 ? -ux : ux;
  const sx = ny < 0 ? -nx : nx;
  const sy = ny < 0 ? -ny : ny;
  const at = (u: number, v: number): P => [x + ux * u + sx * v, y + uy * u + sy * v];
  const S = PATCH_SIZE;
  const ext = PATCH_R * 1.3;
  const isNear = (g: Glyph) => Math.abs(g.x - x) < ext + 0.004 && Math.abs(g.y - y) < ext + 0.004;
  const isUnder = (g: Glyph) => g.depth === D.summit && g.element === 'mountain' && edge(g.x, g.y) < 1;
  // The ink the patch must match: the flank as painted, moss and all.
  const C = S / 6;
  const X0 = x - ext;
  const Y0 = y - ext;
  const before = new InkMap(p.glyphs.filter(isNear), X0, Y0, x + ext, y + ext, C);
  underPatch(p, edge);
  const near = p.glyphs.filter(isNear);
  // The flank's characters around the patch: a line may run in among them, not onto one.
  const around = near.filter((g) => !isUnder(g));
  const under = near.filter(isUnder);
  const set: { x: number; y: number; size: number; tone: number }[] = [];
  // Up close every 山 stands clear of its neighbours: side by side they may come about as
  // close as the glyph is wide, but one above another they never touch, which reads as 出.
  const free = (gx: number, gy: number, size: number) => {
    for (const q of set) {
      const m = (size + q.size) / 2;
      if (((gx - q.x) / (0.88 * m)) ** 2 + ((gy - q.y) / m) ** 2 < 0.9) return false;
    }
    for (const g of around) {
      const m = (size + g.size) / 2;
      if (((gx - g.x) / (0.62 * m)) ** 2 + ((gy - g.y) / (0.72 * m)) ** 2 < 1) return false;
    }
    return true;
  };
  // How far apart, in em, two 山 must stand along a line at angle a.
  const gap = (a: number) => Math.sqrt(0.9 / ((Math.cos(a) / 0.88) ** 2 + Math.sin(a) ** 2));
  // How far apart lines at angle a must lie for 山 on neighbouring lines never to meet,
  // wherever along them they fall.
  const across = (a: number) => {
    const c = Math.cos(a);
    const sn = Math.sin(a);
    let w = 0.8;
    for (let clash = true; clash && w < 1.4; w += 0.005) {
      clash = false;
      for (let d = -1.2; d <= 1.2 && !clash; d += 0.02) clash = ((d * c - w * sn) / 0.88) ** 2 + (d * sn + w * c) ** 2 < 0.9;
    }
    return w;
  };
  const rowAngle = Math.atan2(uy, ux);
  // Lines on a band's own line, plus room for one character's lean and jitter.
  const pitch = across(rowAngle) + 0.06;
  // The ink of 山 as close as they stand, and so the most the patch can carry.
  const deep = (t: number) => -Math.log(1 - Math.min(0.95, t * inkArea(mountainRow[0], true)));
  const most = deep(1) / (gap(rowAngle) * 1.04 * pitch * 1.03);
  // The strokes under the patch pale only as far as that can stand in for them: in the
  // darkest streaks most of their ink stays, under the paler ones a tenth. Toward the
  // patch's ragged edge they come back to full.
  const full = new InkMap(under, X0, Y0, x + ext, y + ext, C);
  const tau = (m: InkMap, qx: number, qy: number, h: number) => -Math.log(1 - Math.min(0.999, m.mean(qx, qy, h)));
  const keep = under.map((g) => {
    const u = clamp(1 - (0.9 * most) / Math.max(1e-6, tau(full, g.x, g.y, 0.75 * S)), UNDER, 1);
    return lerp(u, 1, smoothstep(0.75, 1, edge(g.x, g.y)));
  });
  under.forEach((g, i) => (g.tone *= keep[i]));
  // What was taken out, cell by cell, is what the patch's 山 must put back.
  const after = new InkMap(near, X0, Y0, x + ext, y + ext, C);
  const want = after.depth.map((d, i) => Math.max(0, before.depth[i] - d));
  const left = Float32Array.from(want);
  // Sums over a 山's em square, and taking its ink off what is left.
  const cells = (qx: number, qy: number, h: number, f: (i: number, w: number) => void) => {
    const gx0 = (qx - h - X0) / C;
    const gx1 = (qx + h - X0) / C;
    const gy0 = (qy - h - Y0) / C;
    const gy1 = (qy + h - Y0) / C;
    for (let iy = Math.max(0, Math.floor(gy0)); iy < Math.min(after.ny, Math.ceil(gy1)); iy++) {
      const oy = Math.min(iy + 1, gy1) - Math.max(iy, gy0);
      for (let ix = Math.max(0, Math.floor(gx0)); ix < Math.min(after.nx, Math.ceil(gx1)); ix++) {
        f(iy * after.nx + ix, oy * (Math.min(ix + 1, gx1) - Math.max(ix, gx0)));
      }
    }
  };
  const meanOf = (a: Float32Array, qx: number, qy: number, h: number) => {
    let s = 0;
    let n = 0;
    cells(qx, qy, h, (i, w) => {
      s += a[i] * w;
      n += w;
    });
    return n > 0 ? s / n : 0;
  };
  // A 山 goes where what is left wants at least half of its ink, so the 山 come close
  // where the flank's streaks are dark and thin out over its paper. Where the flank is
  // paler they are paler too, so more of them stand there.
  const fits = (q: P, size: number, tone: number) => {
    const t = tone * lerp(0.72, 1, smoothstep(0.2, 0.6, meanOf(want, q[0], q[1], 1.5 * size) / most));
    const v = deep(t);
    if (meanOf(left, q[0], q[1], size / 2) < 0.5 * v) return 0;
    cells(q[0], q[1], size / 2, (i, w) => (left[i] -= v * w));
    return t;
  };
  // March along a line, setting a 山 wherever one fits, nudged off the line a little
  // where a neighbour is in the way; a dry brush skips a few.
  const nudges = [0, 0.1, -0.1, 0.2, -0.2];
  const run = (pos: (t: number) => P, len: number, angle: number, side: P, o: { reach: number; tone: number; scale: number; dry: number }) => {
    for (let t = 0; t <= len; ) {
      const size = S * o.scale * r.range(0.97, 1.03);
      const j = r.range(-0.03, 0.03);
      const q0 = pos(t);
      let q: P | null = null;
      for (const nu of nudges) {
        const c: P = [q0[0] + side[0] * (j + nu) * size, q0[1] + side[1] * (j + nu) * size];
        if (edge(c[0], c[1]) < o.reach && p.world.ownerAt(c[0], c[1]) === form.id && !p.world.hidden(c[0], c[1], 0.3 * size, D.summit) && free(c[0], c[1], size)) {
          q = c;
          break;
        }
      }
      if (!q || r.chance(o.dry)) {
        t += (q ? gap(angle) : 0.08) * size;
        continue;
      }
      const tone = fits(q, size, o.tone);
      if (!tone) {
        t += 0.3 * size;
        continue;
      }
      set.push({ x: q[0], y: q[1], size, tone });
      t += gap(angle) * size * r.range(1, 1.08);
    }
  };
  // Half the time a stroke forks off across the lines, laid first so they part around it,
  // as a lead on the shaded flank sometimes does.
  if (r.chance(0.5)) {
    const d = (r.chance(0.5) ? 1 : -1) * r.range(0.3, 0.5);
    const dx = ux * Math.cos(d) + sx * Math.sin(d);
    const dy = uy * Math.cos(d) + sy * Math.sin(d);
    const fa = Math.atan2(dy, dx);
    const [px, py] = at(r.range(-0.9, -0.5) * PATCH_R, r.range(-0.4, 0.4) * PATCH_R);
    const len = r.range(1.2, 1.9) * PATCH_R;
    const cols = 1 + r.int(2);
    const o = { reach: 1.2, tone: r.range(0.9, 1), scale: r.range(0.95, 1.05), dry: 0 };
    for (let c = 0; c < cols; c++) {
      const w = c * across(fa) * S * 1.03;
      run((t) => [px + dx * t - dy * w, py + dy * t + dx * w], len, fa, [-dy, dx], o);
    }
  }
  // Then the lines across the whole patch. Lines laid side by side make a band, turned
  // and bent a little its own way, so bands converge and part, and some lines break
  // where the brush runs dry.
  let band = { turn: 0, bend: 0, scale: 1, left: 0 };
  for (let v = -ext + r.range(0, 0.6) * S; v < ext; v += pitch * S * 1.03) {
    if (band.left <= 0) band = { turn: r.range(-0.04, 0.04), bend: r.range(-2.5, 2.5), scale: r.range(0.96, 1), left: 2 + r.int(4) };
    band.left--;
    const half = Math.sqrt(Math.max(0, ext * ext - v * v));
    if (half <= 2 * S) continue;
    const u0 = r.range(-1, 1) * S - half;
    const len = 2 * half;
    const tk = band.turn + r.range(-0.004, 0.004);
    const bend = band.bend;
    const flip = r.chance(0.5);
    const pos = (t: number): P => {
      const tt = flip ? len - t : t;
      const c = tt - half;
      return at(u0 + tt * Math.cos(tk), v + tt * Math.sin(tk) + bend * (c * c - half * half) * 0.5);
    };
    run(pos, len, rowAngle + tk, [sx, sy], { reach: 1.2, tone: r.range(0.92, 1), scale: band.scale, dry: r.chance(0.3) ? r.range(0.04, 0.14) : 0 });
  }
  for (const q of set) {
    const g = p.add({ x: q.x, y: q.y, size: q.size, char: mountainRow[0], element: 'mountain', part: 'main-peak', tone: 1, depth: D.summit, blur: 0.05 }, r);
    g.tone = q.tone;
    g.bold = true;
    p.solid.add(q.x, q.y, 0.36 * q.size);
  }
  // Nothing else enters: the held view shows the patch alone.
  const b = 1.3 * PATCH_R;
  p.hold({ x0: x - b, y0: y - b, x1: x + b, y1: y + b }, (gx, gy) => edge(gx, gy) < 1);
}

/**
 * The held view: the 9:16 frame, centred on a 山 within a character of the patch's
 * centre, that is filled best, at the smallest size that still holds a few dozen whole
 * characters.
 */
function heroFrame(glyphs: readonly Glyph[], spot: HeroSpot): Landmarks['hero'] {
  const near = glyphs.filter(
    (g) => g.bold && g.paint === Paint.Ink && g.anim === Anim.Static && Math.abs(g.x - spot.x) < 2 * PATCH_R && Math.abs(g.y - spot.y) < 2 * PATCH_R,
  );
  const dist = (g: Glyph) => Math.hypot(g.x - spot.x, g.y - spot.y);
  const ones = near.filter((g) => g.char === mountainRow[0] && g.size > PATCH_SIZE * 0.8).sort((a, b) => dist(a) - dist(b));
  const centres = ones.filter((g) => dist(g) < PATCH_SIZE);
  if (!centres.length && ones.length) centres.push(ones[0]);
  const sizes = FRAMES.map((k) => k * PATCH_SIZE);
  const widest = sizes[sizes.length - 1];
  let pick = { g: centres[0] ?? near[0], frame: widest, fill: -1 };
  let most = { g: pick.g, count: -1 };
  for (const frame of sizes) {
    const hw = frame / 2;
    const hh = (frame * 16) / 9 / 2;
    for (const c of centres) {
      let count = 0;
      let ink = 0;
      for (const g of near) {
        const m = g.size * 0.42;
        if (Math.abs(g.x - c.x) > hw - m || Math.abs(g.y - c.y) > hh - m) continue;
        count++;
        ink += g.size * g.size;
      }
      const fill = ink / (4 * hw * hh);
      if (count >= 48 && fill > pick.fill) pick = { g: c, frame, fill };
      if (frame === widest && count > most.count) most = { g: c, count };
    }
    if (pick.fill > 0) break;
  }
  const g = pick.fill > 0 ? pick.g : most.g;
  return { x: g.x, y: g.y, size: g.size, frame: pick.frame };
}

/**
 * Trees on a mountain, after vegetate(): small clusters along the ridge where the noise
 * allows, and a few more on the upper face. The landing is chosen clear of them.
 */
function vegetate(p: Painter, r: Rng, h: Hill, o: { rim: number; top: number; scale: number; salt: number; style: TreeStyle }): void {
  const m = h.m;
  const vn = p.noise;
  const outer = m.layers[0];
  const reso = outer.length - 1;
  const ok = (x: number, y: number) => h.keep(x, y) > 0.35;
  for (let j = 0; j <= reso; j++) {
    const [x, y] = outer[j];
    const ns = vn.noise((j * 0.1 * 50) / reso, o.salt);
    if (ns ** 3 >= o.rim || (m.base - y) / m.hei <= 0.2 || !ok(x, y)) continue;
    // Uneven, with gaps, so the ridge isn't fringed with copies of one tree.
    if (r.chance(0.35)) continue;
    const sc = o.scale * r.range(0.55, 1.25);
    treeCluster(p, r, x + r.range(-0.004, 0.004), y - 0.005 * sc, sc, 1 + r.int(3), o.style);
  }
  for (let i = 1; i < Math.min(m.layers.length, 6); i++) {
    for (let j = 0; j <= reso; j += 2) {
      const [x, y] = m.layers[i][j];
      const ns = vn.noise(i * 0.1, j * 0.1, o.salt + 2);
      if (ns ** 3 >= o.top || (m.base - y) / m.hei <= 0.5 || !ok(x, y)) continue;
      treeCluster(p, r, x, y, o.scale * 0.9, 3, o.style);
    }
  }
}

/** A few grove trees along a hill's top where the noise allows. */
function groves(p: Painter, r: Rng, h: Hill, o: { n: number; hei: [number, number]; size: number; tone: number; salt: number }): void {
  const outer = h.m.layers[0];
  const reso = outer.length - 1;
  let placed = 0;
  for (let t = 0; t < o.n * 6 && placed < o.n; t++) {
    const j = Math.floor(reso * r.range(0.15, 0.85));
    const [x, y] = outer[j];
    if (p.noise.noise(x * 12, o.salt) > 0.5 || h.keep(x, y) < 0.5) continue;
    groveTree(p, r, x, y + 0.002, r.range(o.hei[0], o.hei[1]), {
      part: 'grove', depth: h.depth + 0.002, size: o.size, tone: o.tone, keep: h.keep,
    });
    placed++;
  }
}

/** Far ranges in the boneless manner: no outline, pale characters massed under the ridge. */
function paintFar(p: Painter, r: Rng, h: Hill, size: number, tone0: number, salt: number): void {
  const outer = h.m.layers[0];
  const tone = 0.75 * tone0 * r.range(0.75, 1.2);
  const vn = p.noise;
  const b = bounds(outer);
  p.scatter(
    { x0: b.x0, y0: b.y0, x1: b.x1, y1: h.m.base },
    {
      element: 'mountain', part: 'far-range', depth: h.depth, size, tone, chars: chooser('mountain', 0.75),
      owner: h.form.id, blur: 1, keep: h.keep,
    },
    r,
    (x, y) => {
      const ry = ridgeAt(outer, x);
      if (!(y >= ry)) return 0;
      // Close-set under the ridge and gone a little below it, so the body is wash, not grain.
      const band = Math.exp(-(y - ry) / 0.026);
      return band * (0.55 + 1.1 * (vn.noise(x * 18 + salt, y * 18) - 0.47));
    },
    1.6,
    (_x, _y, d) => tone * (0.2 + 0.8 * Math.min(1, d / 0.6)),
  );
}

/** Paint the scene, and return where the zoom lands. */
function paint(p: Painter, L: Layout, rng: (label: string) => Rng, fallBottom: number): HeroSpot {
  placeInscription(p, rng('inscription'));

  // Then nearest first, so the foreground claims its space before anything behind it.
  {
    const r = rng('pines');
    L.pines.forEach((pine, i) => paintPine(p, r, pine, { part: 'pine', depth: pine.depth, size: i === 0 ? 0.0034 : 0.003, tone: 1 }));
  }
  {
    const r = rng('rocks');
    for (const h of L.rocks) {
      paintMount(p, r, h.m, h.form, {
        element: 'cliff', part: 'foreground-rock', depth: h.depth, chars: chooser('cliff', 0.55),
        line: { size: 0.0036, tone: 0.95, width: 0.008 },
        tex: { n: 32, len: 0.2, dis: flanks(0.1, 0.38), size: 0.0038, tone: [0.6, 1] },
        shade: { share: 0.5, amount: 0.03, radius: 0.0055 },
        moss: 6,
      });
    }
  }
  {
    const r = rng('near-banks');
    for (const h of L.boulders) {
      paintMount(p, r, h.m, h.form, {
        element: 'cliff', part: 'bank', depth: h.depth, chars: chooser('cliff', 0.5),
        line: { size: 0.0028, tone: 0.92, width: 0.0052 },
        tex: { n: 5, len: 0.2, dis: flanks(0.1, 0.38), size: 0.0026, tone: [0.5, 0.95] },
        shade: { share: 0.5, amount: 0.03, radius: 0.0045 },
        moss: 2,
      });
    }
    for (const h of L.nearBanks) {
      const t = clamp((h.depth - D.river) / 0.19);
      const spur = h.form.name.startsWith('spur');
      if (!spur && t < 0.5) groves(p, r, h, { n: 2 + r.int(3), hei: [0.025, 0.045], size: 0.0026, tone: 0.82, salt: 5.5 + h.depth * 10 });
      // Texture only where the bank is on the paper.
      const b = bounds(h.m.layers[0]);
      const u0 = clamp(-b.x0 / (b.x1 - b.x0)) + 0.02;
      const u1 = clamp((1 - b.x0) / (b.x1 - b.x0)) - 0.02;
      paintMount(p, r, h.m, h.form, {
        element: 'cliff', part: 'bank', depth: h.depth, chars: chooser('cliff', 0.55), keep: h.keep,
        line: { size: lerp(0.0026, 0.0031, t), tone: lerp(0.88, 0.95, t), width: lerp(0.0046, 0.0062, t) },
        tex: {
          n: Math.max(4, Math.round(lerp(8, 15, t) * Math.min(1.4, (u1 - u0) * h.m.wid / 0.35))), len: 0.28,
          dis: (rr) => rr.range(u0, u1), size: lerp(0.0029, 0.0035, t), tone: [0.5, 0.9],
        },
        foot: { size: lerp(0.0026, 0.0031, t), tone: 0.6, scale: lerp(0.8, 1, t) },
        shade: { share: 0.3, amount: 0.03, radius: 0.007, maxLayer: 2.5 },
        moss: 3,
      });
    }
  }
  {
    const r = rng('shore-near');
    for (const s of L.shores) {
      paintShore(p, r, { x0: s.x0, x1: s.x1, y: s.y, depth: s.depth, size: 0.0024 * s.scale, n: 4 + r.int(3), tone: 0.5, clear: L.boat.box });
    }
  }
  L.boat.draw(p, rng('boat'));
  paintRiver(p, rng('river'), L.river, L.riverForm.id, D.river, L.boatAt, L.boat.box);

  // The middle distance: buildings, groves, then the banks.
  {
    const r = rng('middle');
    L.pavilion.draw(p, r);
    L.house.draw(p, r);
    groves(p, r, L.banks[1], { n: 7, hei: [0.03, 0.05], size: 0.0026, tone: 0.8, salt: 1.1 });
    groves(p, r, L.banks[0], { n: 3, hei: [0.025, 0.04], size: 0.0026, tone: 0.8, salt: 2.1 });
    groves(p, r, L.ledge, { n: 2, hei: [0.03, 0.04], size: 0.0026, tone: 0.85, salt: 3.1 });
    for (const h of [L.ledge, L.island, ...L.banks]) {
      const b = bounds(h.m.layers[0]);
      paintShore(p, r, { x0: b.x0 - 0.03, x1: b.x1 + 0.04, y: h.m.base + 0.001, depth: h.depth + 0.001, size: 0.0022, n: 3 + r.int(3), tone: 0.45, clear: L.boat.box });
      paintMount(p, r, h.m, h.form, {
        element: 'cliff', part: 'bank', depth: h.depth, chars: chooser('cliff', 0.55), keep: h.keep,
        line: { size: 0.0027, tone: 0.9, width: 0.0048 },
        tex: { n: 9, len: 0.3, size: 0.0029, tone: [0.45, 0.9] },
        foot: { size: 0.0028, tone: 0.55, scale: 0.8 },
        shade: { share: 0.4, amount: 0.035, radius: 0.006 },
        moss: 3,
      });
    }
  }

  // The massif: foothills, shoulders, the falls and the summit, each with its trees.
  const peak = peakChars;
  {
    const r = rng('foothills');
    L.foothills.forEach((h, j) => {
      groves(p, r, h, { n: 3, hei: [0.025, 0.04], size: 0.0024, tone: 0.75, salt: 4.1 + j });
      paintMount(p, r, h.m, h.form, {
        element: 'mountain', part: 'main-peak', depth: h.depth, chars: peak, keep: h.keep,
        line: { size: 0.0027, tone: 0.85, width: 0.005 },
        tex: { n: 16, len: 0.22, size: 0.0025, tone: [0.5, 0.95], crest: true },
        foot: { size: 0.0026, tone: 0.5, scale: 0.8 },
        shade: { share: 0.35, amount: 0.035, radius: 0.006 },
        moss: 4,
      });
    });
  }
  {
    const r = rng('shoulders');
    L.shoulders.forEach((h, j) => {
      vegetate(p, r, h, {
        rim: 0.08, top: 0.015, scale: 1, salt: 11 + j,
        style: { part: 'grove', depth: h.depth, size: 0.0022, tone: 0.8, keep: h.keep },
      });
      paintMount(p, r, h.m, h.form, {
        element: 'mountain', part: 'main-peak', depth: h.depth, chars: peak, keep: h.keep,
        line: { size: 0.0028, tone: 0.9, width: 0.0058 },
        tex: { n: 40, len: 0.24, size: 0.0025, tone: [0.55, 1], crest: true },
        shade: { share: 0.35, amount: 0.04, radius: 0.006 },
        moss: 8,
      });
    });
  }
  paintFall(p, rng('falls'), { ...L.fall, y1: fallBottom }, {
    depth: D.fall, size: 0.0034, lip: 0.0026, path: 1, speed: 0.03,
    fade: (y) => smoothstep(L.fall.y0 - 0.004, L.fall.y0 + 0.012, y) * (1 - smoothstep(fallBottom - 0.08, fallBottom, y)),
  });
  {
    const r = rng('summit');
    vegetate(p, r, L.summit, {
      rim: 0.1, top: 0.02, scale: 1.2, salt: 21,
      style: { part: 'grove', depth: D.summit, size: 0.0022, tone: 0.85, keep: L.summit.keep },
    });
    paintMount(p, r, L.summit.m, L.summit.form, {
      element: 'mountain', part: 'main-peak', depth: D.summit, chars: peak, keep: L.summit.keep,
      line: { size: 0.0029, tone: 0.95, width: 0.0068 },
      tex: { n: 112, len: 0.26, size: 0.0026, tone: [0.6, 1], crest: true },
      shade: { share: 0.35, amount: 0.05, radius: 0.006 },
      moss: 22,
      blur: 0.1,
    });
  }
  // The landing, chosen on the painted flank: its strokes are taken out and the patch of
  // 山 set in their place, and the characters around it drawn again as 山.
  const spot = heroSpot(p.world, L, rng('hero-spot'), p.glyphs);
  const heroP: P = [spot.x, spot.y];
  const edge = patchEdge(p.noise, spot);
  landingChars(p.glyphs, heroP, rng('hero-chars'));
  paintHeroPatch(p, rng('hero'), spot, L.summit.form, edge);
  // A few tree tops standing out of the mist below the massif, their trunks giving out
  // before they reach the ground, so the bottom of the mist band is no straight edge.
  {
    const r = rng('mist-trees');
    const n = 3 + r.int(3);
    for (let k = 0; k < n; k++) {
      const x = r.range(0.06, 0.94);
      const yb = r.range(0.985, 1.05);
      const tone = r.range(0.42, 0.62);
      const m = 2 + r.int(3);
      for (let q = 0; q < m; q++) {
        const hei = r.range(0.026, 0.044);
        const ty = yb + r.range(-0.004, 0.006);
        const keep = (_x: number, y: number) => 1 - 0.7 * smoothstep(ty - 0.7 * hei, ty - 0.1 * hei, y);
        groveTree(p, r, x + r.range(-0.025, 0.025), ty, hei, { part: 'grove', depth: D.mist1 - 0.03, size: 0.0024, tone, keep });
      }
      // The low mound they stand on: one broad, pale, dry stroke that the mist takes at both ends.
      const half = r.range(0.024, 0.04);
      const lean = r.range(-0.15, 0.15);
      const y0 = yb + 0.008;
      const path: P[] = [];
      for (let i = 0; i <= 20; i++) {
        const u = i / 20;
        const sx = x - half + 2 * half * u;
        path.push([sx, y0 - 0.009 * Math.sin(Math.PI * u) ** 1.5 + lean * (sx - x) * 0.2]);
      }
      p.stroke(path, {
        element: 'cliff', part: 'bank', depth: D.mist1 - 0.03, size: 0.0022, tone: tone * r.range(0.4, 0.55),
        chars: chooser('cliff', 0.5), dry: 0.5, noi: 0.5, wave: 20, pressMin: 0.5, width: 0.0045,
        taper: (u) => Math.sin(Math.PI * u) ** 0.8,
      }, r);
    }
  }
  {
    const r = rng('far');
    L.farB.forEach((h, j) => paintFar(p, r, h, 0.0026, 0.26, 30 + j));
    L.farA.forEach((h, j) => paintFar(p, r, h, 0.0024, 0.18, 40 + j));
  }

  // The sky and the air: moon, birds, clouds and the mist band across the peak's waist.
  paintMoon(p, rng('moon'), L.moon.x, L.moon.y, L.moon.r);
  paintBirds(p, rng('birds'), L.birds[0], L.birds[1], heroP);
  {
    const r = rng('clouds');
    const n = 2 + r.int(2);
    for (let k = 0; k < n; k++) {
      const left = k % 2 === 0;
      const cx = left ? r.range(0.06, 0.24) : r.range(0.76, 0.94);
      const cy = r.range(0.5, 0.64);
      paintWisps(p, r, {
        element: 'cloud', y0: cy, y1: cy + 0.01, x0: cx - 0.01, x1: cx + 0.01, n: 1, depth: D.cloud, size: 0.0045,
        tone: 0.45, len: [0.12, 0.2], speed: r.range(0.002, 0.004) * (left ? -1 : 1),
        lo: left ? cx - 0.25 : cx - 0.1, hi: left ? cx + 0.1 : cx + 0.25,
      });
    }
  }
  paintWisps(p, rng('mist-1'), {
    element: 'mist', y0: 0.76, y1: 0.96, x0: -0.05, x1: 1.05, n: 10, depth: D.mist1, size: 0.0065, tone: 0.42,
    len: [0.18, 0.42], speed: 0.0055, lo: -0.1, hi: 1.1,
  });
  return spot;
}

/**
 * The inscription, written rather than set: each column starts wet, with a little bleed,
 * and dries as it goes down; the column drifts off its line, and the characters vary in
 * size, spacing and lean as a hand's do.
 */
function placeInscription(p: Painter, rng: Rng): void {
  const lines = dictionary.inscription.lines;
  const size = 0.024;
  const top = 0.205;
  lines.forEach((line, col) => {
    let x = 0.917 - col * 0.044;
    let y = top + rng.range(0.1, 0.5) * size * col;
    let lean = rng.range(-0.0012, 0.0012);
    [...line].forEach((ch, i) => {
      // A calligrapher writes dense characters larger, and the brush dries down the
      // column until it is dipped again for the next one.
      const s = size * (0.84 + 0.018 * (STROKES[ch] ?? 9)) * rng.range(0.95, 1.05);
      p.add({
        x: x + rng.range(-0.0035, 0.0035), y: y + s / 2, size: s, char: ch,
        element: 'inscription', part: 'inscription', tone: clamp(1 - 0.085 * i * rng.range(0.8, 1.2)), depth: D.paper,
        blur: 0, bleed: i === 0 ? rng.range(0.4, 0.55) : rng.range(0.02, 0.14) * (1 - i / 6), p: [col * 5 + i, 0, 0, 0],
      }, rng, 4);
      lean += rng.range(-0.0006, 0.0006);
      x += lean;
      y += s * rng.range(0.98, 1.2);
    });
  });
}

/** Stroke counts for the inscription's characters, so denser ones are written larger. */
const STROKES: Record<string, number> = { 行: 6, 到: 8, 水: 4, 窮: 15, 處: 11, 坐: 7, 看: 9, 雲: 12, 起: 10, 時: 10 };

/* ---------------------------------------------------------------- finishing */

/**
 * Halo strength from the ink around each glyph: dark clusters bleed, lone glyphs stay
 * clean, and so do the landing's 山, so the field the camera holds on is crisp.
 */
function computeBleed(glyphs: Glyph[], only: (g: Glyph) => boolean = () => true): void {
  const cell = 0.008;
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
    if (g.paint !== Paint.Ink || g.anim === Anim.Drift || g.element === 'inscription' || !only(g)) continue;
    if (g.bold) {
      g.bleed = 0;
      continue;
    }
    const R = g.size * 1.6;
    const R2 = R * R;
    let ink = 0;
    const ix = Math.floor(g.x / cell);
    const iy = Math.floor(g.y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bin = grid.get(key(ix + dx, iy + dy));
        if (!bin) continue;
        for (const j of bin) {
          const o = glyphs[j];
          const ex = o.x - g.x;
          const ey = o.y - g.y;
          const d2 = ex * ex + ey * ey;
          if (d2 < R2) ink += ((o.tone * o.size * o.size) / (g.size * g.size)) * (1 - Math.sqrt(d2) / R);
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
