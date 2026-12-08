import type { Painter, Stroke } from './brush';
import type { P } from './geom';
import { clamp } from './noise';
import type { Rng } from './rng';
import { weighted } from './rows';
import type { ValueNoise } from './vnoise';
import type { Fill, World } from './world';

/*
 * Trees, after shan-shui-inf's tree01, tree02 and tree04 (MIT, © 2018 Lingdong Huang):
 * a big pine is a trunk bent at two joints, branches from its upper half drooping to
 * either side, and twigs that end in fans of dark needle tufts; far trees are clusters
 * of small vertical dabs, and grove trees a thin trunk with level dabs narrowing to the
 * top. Ported to this painting's units and drawn in characters.
 */

/** Teardrop pressure: fuller toward the end, as a dab of needles hangs. */
const teardrop = (t: number) => Math.sqrt(Math.max(0, Math.sin(Math.PI * t) * t)) / 0.8;

interface Limb {
  spine: P[];
  left: P[];
  right: P[];
  /** Half-width along the spine. */
  half: number[];
}

/** A bent limb, after branch(): three segments, each turning by up to `ben`, tapering to half width. */
function limb(vn: ValueNoise, rng: Rng, root: P, hei: number, wid: number, ang: number, n0: number): Limb {
  const ben = Math.PI * 0.2;
  const g = 3;
  const t: [number, number][] = [[0, 0]];
  let a0 = 0;
  let nx = 0;
  let ny = 0;
  for (let i = 0; i < g; i++) {
    a0 += (ben / 2 + (rng.next() * ben) / 2) * (rng.chance(0.5) ? -1 : 1);
    nx += (Math.cos(a0) * hei) / g;
    ny -= (Math.sin(a0) * hei) / g;
    t.push([nx, ny]);
  }
  const ta = Math.atan2(t[g][1], t[g][0]);
  for (const q of t) {
    const a = Math.atan2(q[1], q[0]);
    const d = Math.hypot(q[0], q[1]);
    q[0] = d * Math.cos(a - ta + ang);
    q[1] = d * Math.sin(a - ta + ang);
  }
  const det = 10;
  const tl = g * det;
  const spine: P[] = [];
  const left: P[] = [];
  const right: P[] = [];
  const half: number[] = [];
  for (let i = 0; i <= tl; i++) {
    const a = t[Math.floor(i / det)];
    const b = t[Math.min(g, Math.ceil(i / det))];
    const p = (i % det) / det;
    const x = a[0] * (1 - p) + b[0] * p;
    const y = a[1] * (1 - p) + b[1] * p;
    spine.push([root[0] + x, root[1] + y]);
  }
  for (let i = 0; i <= tl; i++) {
    const q0 = spine[Math.max(0, i - 1)];
    const q1 = spine[Math.min(tl, i + 1)];
    const ang2 = Math.atan2(q1[1] - q0[1], q1[0] - q0[0]);
    const woff = (vn.noise(i * 0.3, n0) - 0.468) * wid * hei * 12.5;
    const bump = i % det === 0 && i > 0 && i < tl ? rng.next() * wid * 0.6 : 0;
    const nw = wid * (((tl - i) / tl) * 0.5 + 0.5) * (i === tl ? 0.4 : 1);
    const [x, y] = spine[i];
    left.push([x + Math.cos(ang2 + Math.PI / 2) * (nw + woff + bump), y + Math.sin(ang2 + Math.PI / 2) * (nw + woff + bump)]);
    right.push([x + Math.cos(ang2 - Math.PI / 2) * (nw - woff + bump), y + Math.sin(ang2 - Math.PI / 2) * (nw - woff + bump)]);
    half.push(nw + bump);
  }
  return { spine, left, right, half };
}

export interface Tuft {
  x: number;
  y: number;
  ang: number;
  len: number;
  wid: number;
  dark: number;
}

export interface Pine {
  depth: number;
  hei: number;
  trunk: Limb;
  limbs: Limb[];
  twigs: P[][];
  tufts: Tuft[];
}

/** A twig, after twig(): a curve that ends in a fan of five needle tufts, branching once or twice. */
function twig(rng: Rng, at: P, dep: number, o: { wid: number; ang: number; sca: number; dir: number }, pine: Pine): void {
  const tl = 10;
  const hs = rng.next() * 0.5 + 0.5;
  const a0 = ((rng.next() * Math.PI) / 6) * o.dir + o.ang;
  const line: P[] = [];
  for (let i = 0; i < tl; i++) {
    const f = -1 / Math.pow(i / tl + 1, 5) + 1;
    const mx = o.dir * f * 0.05 * o.sca * hs;
    const my = -i * 0.005 * o.sca;
    const a = Math.atan2(my, mx);
    const d = Math.hypot(mx, my);
    const x = Math.cos(a + a0) * d + at[0];
    const y = Math.sin(a + a0) * d + at[1];
    line.push([x, y]);
    if ((i === Math.floor(tl / 3) || i === Math.floor((tl * 2) / 3)) && dep > 0) {
      twig(rng, [x, y], dep - 1, { ...o, sca: o.sca * 0.8, dir: o.dir * (rng.chance(0.5) ? -1 : 1) }, pine);
    }
    if (i === tl - 1) {
      for (let j = 0; j < 5; j++) {
        const dj = (j - 2.5) * 0.005;
        pine.tufts.push({
          x: x + Math.cos(o.ang) * dj * o.wid,
          y: y + (Math.sin(o.ang) * dj - 0.012 / (dep + 1)) * o.wid,
          wid: (0.006 + 0.003 * rng.next()) * o.wid,
          len: (0.015 + 0.012 * rng.next()) * o.wid,
          ang: o.ang / 2 + Math.PI / 2 + Math.PI * 0.2 * (rng.next() - 0.5),
          dark: 0.5 + dep * 0.2,
        });
      }
    }
  }
  pine.twigs.push(line);
}

/** A big twisted pine, after tree04. `hei` is the trunk's length; `lean` tilts it from vertical. */
export function growPine(vn: ValueNoise, rng: Rng, root: P, hei: number, depth: number, lean = 0): Pine {
  const wid = hei * 0.022;
  const n0 = rng.next() * 100;
  const trunk = limb(vn, rng, root, hei, wid, -Math.PI / 2 + lean, n0);
  const pine: Pine = { depth, hei, trunk, limbs: [], twigs: [], tufts: [] };
  const outline = [...trunk.left, ...[...trunk.right].reverse()];
  const n = outline.length;
  const k = hei / 0.3;
  for (let i = 0; i < n; i++) {
    const tip = i === Math.floor(n / 2) - 1;
    if (!((i >= n * 0.3 && i <= n * 0.7 && rng.chance(0.1)) || tip)) continue;
    const ba = Math.PI * 0.2 - Math.PI * 1.4 * (i > n / 2 ? 1 : 0);
    const b = limb(vn, rng, outline[i], hei * (rng.next() + 1) * 0.3, wid * 0.5, ba, n0 + i);
    pine.limbs.push(b);
    const ang = ba > -Math.PI / 2 ? ba : ba + Math.PI;
    const dir = ba > -Math.PI / 2 ? 1 : -1;
    for (let j = 1; j < b.left.length; j++) {
      if (rng.chance(0.2) || j === b.left.length - 1) twig(rng, b.left[j], 1, { wid: k, ang, sca: 0.5 * k, dir }, pine);
    }
  }
  return pine;
}

function tuftPoly(t: Tuft): P[] {
  const out: P[] = [];
  const c = Math.cos(t.ang);
  const s = Math.sin(t.ang);
  for (let i = 0; i <= 20; i++) {
    const p = (i / 20) * 2;
    const along = p <= 1 ? -t.len / 2 + p * t.len : t.len / 2 - (p - 1) * t.len;
    const side = (p <= 1 ? 1 : -1) * (teardrop(p <= 1 ? p : 2 - p) * 0.8 * t.wid) / 2;
    out.push([t.x + c * along - s * side, t.y + s * along + c * side]);
  }
  return out;
}

const limbPoly = (l: Limb): P[] => [...l.left, ...[...l.right].reverse()];

/** Register the pine's trunk, limbs and needle tufts as forms, so they hide what is behind them. */
export function registerPine(world: World, pine: Pine, name: string): void {
  const bark: Fill = { top: pine.trunk.spine[pine.trunk.spine.length - 1][1], bottom: pine.trunk.spine[0][1], earth: 0.22, ink: 0.06 };
  world.add(`${name}-trunk`, pine.depth, limbPoly(pine.trunk), bark);
  for (const l of pine.limbs) world.add(`${name}-limb`, pine.depth, limbPoly(l), bark);
  for (const t of pine.tufts) world.add(`${name}-tuft`, pine.depth, tuftPoly(t), { top: 0, bottom: 1, cool: 0.55, ink: 0.16 });
}

export interface TreeStyle {
  part: string;
  depth: number;
  /** Glyph size for the needles; wood is drawn a little larger. */
  size: number;
  tone: number;
  keep?: (x: number, y: number) => number;
  blur?: number;
}

const needles = weighted([['松', 0.86], ['林', 0.08], ['木', 0.06]]);
const wood = weighted([['木', 0.82], ['松', 0.18]]);

/** Paint a big pine: needle tufts first (the darkest marks), then twigs, limbs, trunk and bark. */
export function paintPine(p: Painter, rng: Rng, pine: Pine, st: TreeStyle): void {
  const base: Stroke = { element: 'pine', part: st.part, depth: pine.depth, size: st.size, tone: st.tone, chars: needles, keep: st.keep, blur: st.blur };
  for (const t of pine.tufts) {
    const c = Math.cos(t.ang);
    const s = Math.sin(t.ang);
    const path: P[] = [[t.x - c * t.len * 0.5, t.y - s * t.len * 0.5], [t.x + c * t.len * 0.5, t.y + s * t.len * 0.5]];
    p.stroke(path, { ...base, width: t.wid, taper: teardrop, tone: st.tone * clamp(0.75 + 0.35 * t.dark), noi: 0.4, pressMin: 0.8, jitter: 4 }, rng);
  }
  for (const tw of pine.twigs) {
    p.stroke(tw, { ...base, size: st.size * 0.8, tone: st.tone * 0.8, chars: wood, taper: (t) => Math.cos((t * Math.PI) / 2), pressMin: 0.75 }, rng);
  }
  const woodSize = st.size * 1.1;
  const limbs = [pine.trunk, ...pine.limbs];
  limbs.forEach((l, li) => {
    const w = l.half[0] * 2;
    if (w < woodSize * 1.6) {
      // A thin limb is one band of characters.
      p.stroke(l.spine, { ...base, size: woodSize * 0.9, tone: st.tone * 0.9, chars: wood, width: w, taper: () => 1, noi: 0.6, pressMin: 0.8 }, rng);
      return;
    }
    for (const side of [l.left, l.right]) {
      p.stroke(side, { ...base, size: woodSize, tone: st.tone * 0.92, chars: wood, taper: () => 0.85, noi: 0.9, pressMin: 0.8 }, rng);
    }
    // Bark, after barkify: short marks along the grain, some dark knots.
    const n = l.spine.length;
    for (let i = 2; i < n - 1; i++) {
      if (!rng.chance(li === 0 ? 0.7 : 0.35)) continue;
      const q = rng.next();
      const x = l.left[i][0] * (1 - q) + l.right[i][0] * q;
      const y = l.left[i][1] * (1 - q) + l.right[i][1] * q;
      const a = Math.atan2(l.spine[i + 1][1] - l.spine[i - 1][1], l.spine[i + 1][0] - l.spine[i - 1][0]);
      const len = (0.01 + 0.01 * rng.next()) * (pine.hei / 0.3);
      const knot = rng.chance(0.2);
      const path: P[] = [[x - Math.cos(a) * len * 0.5, y - Math.sin(a) * len * 0.5], [x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5]];
      p.stroke(path, {
        ...base, size: st.size * 0.85, chars: wood, tone: st.tone * (knot ? 0.9 : 0.55),
        width: knot ? st.size * 1.6 : undefined, pressMin: 0.7,
      }, rng);
    }
  });
}

/** Far trees, after tree02: a cluster of small dark vertical dabs. `s` scales it (1 is the reference's size). */
export function treeCluster(p: Painter, rng: Rng, x: number, y: number, s: number, clu: number, st: TreeStyle): void {
  for (let i = 0; i < clu; i++) {
    const cx = x + rng.normal() * clu * 0.004 * s * 0.5;
    const cy = y + rng.normal() * clu * 0.004 * s * 0.35;
    const wid = (rng.next() * 0.75 + 0.5) * 0.008 * s;
    const len = (rng.next() * 0.75 + 0.5) * 0.016 * s;
    p.stroke([[cx, cy - len / 2], [cx, cy + len / 2]], {
      element: 'pine', part: st.part, depth: st.depth, size: st.size, tone: st.tone * rng.range(0.8, 1.05),
      chars: needles, width: wid, taper: teardrop, noi: 0.3, pressMin: 0.75, keep: st.keep, blur: st.blur,
    }, rng);
  }
}

/** A grove tree, after tree01: a thin trunk with level dabs of foliage, widest low down. */
export function groveTree(p: Painter, rng: Rng, x: number, y: number, hei: number, st: TreeStyle): void {
  const reso = 10;
  const k = hei / 0.05;
  const base: Stroke = { element: 'pine', part: st.part, depth: st.depth, size: st.size, tone: st.tone, chars: needles, keep: st.keep, blur: st.blur };
  for (let i = Math.ceil(reso / 4); i < reso; i++) {
    const ny = y - (i * hei) / reso;
    for (let j = 0; j < (reso - i) / 5; j++) {
      const bx = x + (rng.next() - 0.5) * 0.003 * 1.2 * (reso - i) * k;
      const by = ny + (rng.next() - 0.5) * 0.003 * k;
      const len = (rng.next() * 0.02 * (reso - i) * 0.2 + 0.01) * k;
      const wid = (rng.next() * 0.006 + 0.003) * k;
      const a = ((rng.next() - 0.5) * Math.PI) / 6;
      const c = Math.cos(a) * len * 0.5;
      const s = Math.sin(a) * len * 0.5;
      p.stroke([[bx - c, by - s], [bx + c, by + s]], { ...base, width: wid, tone: st.tone * rng.range(0.75, 1), noi: 0.4, pressMin: 0.75 }, rng);
    }
  }
  p.stroke([[x, y], [x + (rng.next() - 0.5) * 0.002 * k, y - hei]], { ...base, chars: wood, size: st.size * 0.9, tone: st.tone * 0.75, taper: (t) => 1 - 0.5 * t, pressMin: 0.8 }, rng);
}
