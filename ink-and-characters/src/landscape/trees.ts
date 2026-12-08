import type { Painter, Stroke } from './brush';
import type { P } from './geom';
import { clamp } from './noise';
import type { Rng } from './rng';
import { weighted } from './rows';
import type { ValueNoise } from './vnoise';
import { Ch, type Fill, type World } from './world';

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

/** Catmull-Rom through the joints, so a trunk bends; `kink` pulls it toward the straight segments, for a limb's elbows. */
function through(t: P[], det: number, kink = 0): P[] {
  const g = t.length - 1;
  const at = (k: number): P => {
    if (k < 0) return [2 * t[0][0] - t[1][0], 2 * t[0][1] - t[1][1]];
    if (k > g) return [2 * t[g][0] - t[g - 1][0], 2 * t[g][1] - t[g - 1][1]];
    return t[k];
  };
  const out: P[] = [];
  for (let i = 0; i <= g * det; i++) {
    const k = Math.min(g - 1, Math.floor(i / det));
    const u = i / det - k;
    const [p0, p1, p2, p3] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
    const u2 = u * u;
    const u3 = u2 * u;
    const f = (a: number, b: number, c: number, d: number) =>
      0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
    const lx = p1[0] + (p2[0] - p1[0]) * u;
    const ly = p1[1] + (p2[1] - p1[1]) * u;
    out.push([f(p0[0], p1[0], p2[0], p3[0]) * (1 - kink) + lx * kink, f(p0[1], p1[1], p2[1], p3[1]) * (1 - kink) + ly * kink]);
  }
  return out;
}

/**
 * A bent limb, after branch(): three segments, each turning by up to `ben`, tapering to
 * half width, drawn as a curve through the joints. `flare` widens the foot (a trunk's).
 */
function limb(vn: ValueNoise, rng: Rng, root: P, hei: number, wid: number, ang: number, n0: number, flare = 0, kink = 0): Limb {
  const ben = Math.PI * (0.2 + 0.1 * kink);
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
  for (const [x, y] of through(t, det, kink)) spine.push([root[0] + x, root[1] + y]);
  for (let i = 0; i <= tl; i++) {
    const q0 = spine[Math.max(0, i - 1)];
    const q1 = spine[Math.min(tl, i + 1)];
    const ang2 = Math.atan2(q1[1] - q0[1], q1[0] - q0[0]);
    const woff = (vn.noise(i * 0.3, n0) - 0.468) * wid * hei * 12.5;
    const bump = i % det === 0 && i > 0 && i < tl ? rng.next() * wid * 0.6 : 0;
    const nw = wid * (((tl - i) / tl) * 0.5 + 0.5) * (i === tl ? 0.4 : 1) * (1 + flare * Math.exp(-i / (0.07 * tl)));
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
  /** Form ids of the trunk and then each limb, once registered. */
  ids: number[];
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
  const wid = hei * 0.028;
  const n0 = rng.next() * 100;
  const trunk = limb(vn, rng, root, hei, wid, -Math.PI / 2 + lean, n0, 0.7);
  const pine: Pine = { depth, hei, trunk, limbs: [], twigs: [], tufts: [], ids: [] };
  const outline = [...trunk.left, ...[...trunk.right].reverse()];
  const n = outline.length;
  const k = hei / 0.3;
  for (let i = 0; i < n; i++) {
    const tip = i === Math.floor(n / 2) - 1;
    if (!((i >= n * 0.3 && i <= n * 0.7 && rng.chance(0.1)) || tip)) continue;
    const ba = Math.PI * 0.2 - Math.PI * 1.4 * (i > n / 2 ? 1 : 0);
    const b = limb(vn, rng, outline[i], hei * (0.55 * rng.next() + 0.65) * 0.3, wid * 0.6, ba, n0 + i, 0.35, 0.7);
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
  const bark: Fill = { top: pine.trunk.spine[pine.trunk.spine.length - 1][1], bottom: pine.trunk.spine[0][1], earth: 0.14, ink: 0.07 };
  pine.ids = [world.add(`${name}-trunk`, pine.depth, limbPoly(pine.trunk), bark).id];
  for (const l of pine.limbs) pine.ids.push(world.add(`${name}-limb`, pine.depth, limbPoly(l), bark).id);
  for (const t of pine.tufts) world.add(`${name}-tuft`, pine.depth, tuftPoly(t), { top: 0, bottom: 1, cool: 0.14, ink: 0.2 });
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

/**
 * Paint a big pine: needle tufts first (the darkest marks, characters packed until they
 * overlap, as needles are laid stroke over stroke), then twigs, limbs, trunk and bark.
 */
export function paintPine(p: Painter, rng: Rng, pine: Pine, st: TreeStyle): void {
  const base: Stroke = { element: 'pine', part: st.part, depth: pine.depth, size: st.size, tone: st.tone, chars: needles, keep: st.keep, blur: st.blur };
  // Each tuft is a fan of needles, single lines of characters spreading from where it
  // leaves the twig, the middle ones longest; fans overlap into the dark mass.
  // A twig's five tufts make one clump and take one tone, dark clumps over pale ones,
  // so the crown reads as clumps rather than one even grey.
  const clumps: number[] = [];
  pine.tufts.forEach((t, ti) => {
    const ci = Math.floor(ti / 5);
    clumps[ci] ??= rng.chance(0.45) ? rng.range(0.85, 1) : rng.range(0.42, 0.62);
    const c = Math.cos(t.ang);
    const s = Math.sin(t.ang);
    const ox = t.x - c * t.len * 0.45;
    const oy = t.y - s * t.len * 0.45;
    const n = 4 + rng.int(4);
    const spread = rng.range(1.5, 2.3);
    const tone = clamp(st.tone * (0.85 + 0.3 * t.dark)) * clumps[ci] * rng.range(0.9, 1.05);
    for (let k = 0; k < n; k++) {
      const v = k / (n - 1) - 0.5;
      const a = t.ang + spread * v + rng.range(-0.07, 0.07);
      const len = t.len * rng.range(0.75, 1.05) * (1 - 0.45 * Math.abs(v));
      const r0 = t.len * 0.1;
      p.stroke([[ox + Math.cos(a) * r0, oy + Math.sin(a) * r0], [ox + Math.cos(a) * len, oy + Math.sin(a) * len]], {
        ...base, width: st.size * 0.5, tone: tone * rng.range(0.82, 1), pack: 0.75, noi: 0.3, pressMin: 0.85,
        taper: (u) => 1 - 0.45 * u, jitter: 3,
      }, rng);
    }
  });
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
    // The lit side (on the left of a rising trunk, which is the limb's `right`) is one
    // light, broken line; the shadow side is heavier and two rows deep, laid inward,
    // with a wash of shadow inside it.
    const lit = { ...base, size: woodSize, tone: st.tone * 0.72, chars: wood, taper: () => 0.8, noi: 0.8, wave: 22, dry: 0.12, pressMin: 0.7, align: 0 };
    p.stroke(l.right, lit, rng);
    p.stroke([...l.left].reverse(), { ...lit, tone: st.tone, width: woodSize * 1.8, pack: 0.8, taper: () => 0.9, dry: 0.05 }, rng);
    const id = pine.ids[li];
    if (id !== undefined) p.wash(l.left, Ch.Ink, 0.22, l.half[0] * 0.8, pine.depth, id, () => 1);
    // Bark, after barkify: scales, short arcs across the trunk, and a few dark knots.
    const n = l.spine.length;
    for (let i = 2; i < n - 1; i++) for (let rep = 0; rep < 2; rep++) {
      if (!rng.chance(li === 0 ? 0.9 : 0.35)) continue;
      const q = rng.range(0.25, 0.75);
      const half = rng.range(0.25, 0.4);
      const sag = (l.half[i] * rng.range(0.3, 0.6)) / Math.max(1e-9, Math.hypot(l.right[i][0] - l.left[i][0], l.right[i][1] - l.left[i][1]));
      const at = (u: number): P => [l.left[i][0] * (1 - u) + l.right[i][0] * u, l.left[i][1] * (1 - u) + l.right[i][1] * u];
      const dx = l.spine[i + 1][0] - l.spine[i - 1][0];
      const dy = l.spine[i + 1][1] - l.spine[i - 1][1];
      const dl = Math.hypot(dx, dy) || 1;
      const path: P[] = [];
      for (let j = 0; j <= 6; j++) {
        const u = q - half + (2 * half * j) / 6;
        const [x, y] = at(u);
        // Bow each scale toward the root, the way bark plates overlap.
        const b = Math.sin((Math.PI * j) / 6) * sag * Math.hypot(l.right[i][0] - l.left[i][0], l.right[i][1] - l.left[i][1]);
        path.push([x - (dx / dl) * b, y - (dy / dl) * b]);
      }
      const knot = rng.chance(0.15);
      p.stroke(path, {
        ...base, size: st.size * 0.8, chars: wood, tone: st.tone * (knot ? 0.9 : rng.range(0.5, 0.72)),
        width: knot ? st.size * 1.4 : undefined, pressMin: 0.7, taper: (t) => Math.sin(Math.PI * t) ** 0.5,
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
