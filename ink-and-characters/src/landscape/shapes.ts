import type { Painter, Stroke } from './brush';
import { type P } from './geom';
import { clamp, smoothstep } from './noise';
import type { Rng } from './rng';
import type { ElementId } from './types';
import type { ValueNoise } from './vnoise';
import { Ch, type Form } from './world';

/*
 * Landforms, after Lingdong Huang's shan-shui-inf (MIT, © 2018; see
 * licenses/shan-shui-inf-LICENSE.txt). A mountain there is a set of nested contour
 * lines, each a cosine hump scaled by noise and shrinking toward the base; the outer
 * one is the silhouette and the inner ones guide the texture strokes (皴), which run
 * along them, bunched on the two flanks with the crown left bare. Feet are short
 * strokes curling out from the ends of the contours. The geometry here is ported from
 * that idea into this painting's units (the painting is 1 wide, y down); the noise is
 * this project's own.
 */

export interface Mount {
  /** Nested contours, outermost first, each from the left foot to the right. */
  layers: P[][];
  /** Silhouette: the outer contour closed below the base. */
  poly: P[];
  cx: number;
  base: number;
  wid: number;
  hei: number;
}

export interface MountOpts {
  cx: number;
  base: number;
  wid: number;
  /** Height of the outer contour's highest point. */
  hei: number;
  seed: number;
  layers?: number;
  reso?: number;
  /** Downward drift per inner contour, as a share of the height. */
  drop?: number;
  /** Profile exponent: above 1 narrows the summit, below 1 makes it fuller. */
  pow?: number;
  /** Ridge noise strength; 1 is the reference's. */
  amp?: number;
  /** Ridge noise frequency; 1 is the reference's. */
  freq?: number;
  /** Summit offset from the centre, -0.4 to 0.4. */
  apex?: number;
  /** How far below the base the silhouette closes. */
  skirt?: number;
  /** How far the inner contours sway sideways, as a share of the width. */
  sway?: number;
}

export function mountain(vn: ValueNoise, rng: Rng, o: MountOpts): Mount {
  const nl = o.layers ?? 10;
  const reso = o.reso ?? 50;
  const a = o.apex ?? 0;
  const raw: [number, number, number][][] = [];
  let hoff = 0;
  let top = 0;
  for (let j = 0; j < nl; j++) {
    hoff += rng.next() * (o.drop ?? 0.012) * o.hei;
    const p = 1 - j / nl;
    // Each inner contour sways a little to one side, so their crests don't stack in a
    // column down the middle of the form, which reads as a spine.
    const sway = j === 0 ? 0 : (vn.noise(j * 1.7 + 3.3, 41.2, o.seed) / 0.468 - 1) * (o.sway ?? 0) * o.wid * (1 - p);
    const row: [number, number, number][] = [];
    for (let i = 0; i <= reso; i++) {
      const u = i / reso - 0.5;
      const v = u < a ? ((u - a) / (0.5 + a)) * 0.5 : ((u - a) / (0.5 - a)) * 0.5;
      const c = Math.pow(Math.max(0, Math.cos(Math.PI * v)), o.pow ?? 1);
      const m = Math.max(0.08, 1 + (o.amp ?? 1) * (vn.noise(u * Math.PI * (o.freq ?? 1) + 10, j * 0.15, o.seed) / 0.468 - 1));
      const h = c * m * p;
      if (j === 0) top = Math.max(top, h);
      row.push([o.cx + u * o.wid * p + sway, h, hoff]);
    }
    raw.push(row);
  }
  // Scale so the outer contour's highest point is exactly `hei` above the base.
  const k = o.hei / (top || 1);
  const layers = raw.map((row) => row.map(([x, h, off]): P => [x, o.base - h * k + off]));
  const outer = layers[0];
  const skirt = o.skirt ?? 0.02;
  const poly: P[] = [...outer, [outer[outer.length - 1][0], o.base + skirt], [outer[0][0], o.base + skirt]];
  return { layers, poly, cx: o.cx, base: o.base, wid: o.wid, hei: o.hei };
}

/**
 * Low banks with level tops, after flatMount: a wide hump clipped flat where it rises
 * past `plateau`, so a pavilion or a grove has somewhere to stand.
 */
export function flatMount(vn: ValueNoise, rng: Rng, o: MountOpts & { plateau?: number }): Mount & { flat: P[] } {
  const nl = o.layers ?? 5;
  const reso = o.reso ?? 50;
  const a = o.apex ?? 0;
  const layers: P[][] = [];
  const flat: P[] = [];
  let hoff = 0;
  for (let j = 0; j < nl; j++) {
    hoff += rng.next() * (o.drop ?? 0.02) * o.hei;
    const p = 1 - (j / nl) * 0.6;
    const row: P[] = [];
    for (let i = 0; i <= reso; i++) {
      const u = i / reso - 0.5;
      const v = u < a ? ((u - a) / (0.5 + a)) * 0.5 : ((u - a) / (0.5 - a)) * 0.5;
      const y = (Math.cos(2 * Math.PI * v) + 1) * 0.5 * (vn.noise(u * Math.PI * (o.freq ?? 1) + 10, j * 0.1, o.seed) / 0.468);
      let h = y * o.hei * p;
      const cap = (o.plateau ?? Infinity) * o.hei;
      // Not a mesa: past a knee the height eases off toward the cap, and the low top
      // rolls a little, as a bank or an island worn down by water does.
      const knee = 0.75 * cap;
      if (h > knee) {
        const roll = 0.6 * o.hei * p * (vn.noise(u * 7 + 3.1, j * 0.1 + 5, o.seed) - 0.47);
        h = knee + (cap - knee) * Math.tanh((h - knee) / (cap - knee)) + roll * smoothstep(knee, cap, y * o.hei * p);
        if (j === 0 && y * o.hei * p > cap) flat.push([o.cx + u * o.wid * p, o.base - h + hoff]);
      }
      row.push([o.cx + u * o.wid * p, o.base - h + hoff]);
    }
    layers.push(row);
  }
  const outer = layers[0];
  const skirt = o.skirt ?? 0.02;
  const poly: P[] = [...outer, [outer[outer.length - 1][0], o.base + skirt], [outer[0][0], o.base + skirt]];
  return { layers, poly, cx: o.cx, base: o.base, wid: o.wid, hei: o.hei, flat };
}

/**
 * A boulder, after rock(): nested noisy ellipses, the lower half squashed flat so it
 * sits on the ground.
 */
export function rock(vn: ValueNoise, o: { cx: number; base: number; wid: number; hei: number; seed: number; layers?: number; reso?: number }): Mount {
  const nl = o.layers ?? 10;
  const reso = o.reso ?? 50;
  const layers: P[][] = [];
  for (let i = 0; i < nl; i++) {
    const ns: number[] = [];
    for (let j = 0; j < reso; j++) ns.push(vn.noise(i, j * 0.2, o.seed));
    const loop = loopNoise(ns);
    const row: P[] = [];
    for (let j = 0; j < reso; j++) {
      const a = (j / reso) * Math.PI * 2 - Math.PI / 2;
      let l = (o.wid * o.hei) / Math.sqrt((o.hei * Math.cos(a)) ** 2 + (o.wid * Math.sin(a)) ** 2);
      l *= 0.7 + 0.3 * loop[j];
      const p = 1 - i / nl;
      const nx = Math.cos(a) * l * p;
      let ny = -Math.sin(a) * l * p;
      if (Math.PI < a || a < 0) ny *= 0.2;
      ny += o.hei * (i / nl) * 0.2;
      row.push([o.cx + nx, o.base + ny]);
    }
    // Each contour starts and ends at the bottom, so a stroke along it is heaviest on top.
    row.push([row[0][0], row[0][1]]);
    layers.push(row);
  }
  const outer = layers[0];
  return { layers, poly: outer, cx: o.cx, base: o.base, wid: o.wid, hei: o.hei };
}

/** Make a list of noise samples meet itself at the ends, rescaled to [0, 1]. */
function loopNoise(ns: number[]): number[] {
  const n = ns.length;
  const dif = ns[n - 1] - ns[0];
  const out = ns.map((v, i) => v + (dif * (n - 1 - i)) / (n - 1));
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of out) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return out.map((v) => (v - lo) / (hi - lo || 1));
}

export interface TexOpts {
  /** How many strokes. */
  n: number;
  /** Longest half-stroke as a share of a contour. */
  len?: number;
  /** Where along the contour a stroke is centred, 0 to 1. Defaults to the flanks. */
  dis?: (rng: Rng) => number;
  /** Jitter at a layer (counted from 1), in world units. */
  noi?: (layer: number) => number;
  /** Most strokes in one bunch after its lead. */
  per?: number;
  /** Whether a bunch may start here, as where the form is in sight. */
  ok?: (x: number, y: number) => boolean;
  /**
   * The contours are a mountain's, scaled copies of the silhouette nested toward its
   * foot. Their crests stack in a column down the middle and the inner ones are narrow,
   * so seed bunches by area and stop each stroke short of its contour's crest; otherwise
   * the strokes pile into a spine of chevrons there.
   */
  crest?: boolean;
}

/** Anywhere along a contour but thicker toward the flanks, the crown kept lighter. */
export const spread = (rng: Rng): number => {
  for (;;) {
    const m = rng.range(0.03, 0.97);
    if (rng.chance(0.3 + 0.7 * Math.abs(2 * m - 1))) return m;
  }
};

export const flanks = (lo = 0, hi = 1 / 3) => (rng: Rng) =>
  rng.next() > 0.5 ? lo + (hi - lo) * rng.next() : 1 - lo - (hi - lo) * rng.next();

export interface TexStroke {
  path: P[];
  layer: number;
  mid: number;
  /** The first stroke of its bunch. */
  lead: boolean;
  /** On the shaded flank, right of the summit. */
  right: boolean;
  /** Whether the path runs downhill as it goes. */
  down: boolean;
  /** How hard the brush bears down: 0 is a hairline, 1 the darkest accent. */
  weight: number;
  /** Character size, as a share of the texture's. */
  scale: number;
}

/**
 * Texture strokes, after texture(): pieces of contour lines interpolated between the
 * nested layers, nervous on the outer layers and calmer inside. They come in bunches,
 * the way hemp-fibre strokes (披麻皴) are laid: a lead stroke and a few lighter ones
 * beside it on the neighbouring contours, then bare rock before the next bunch. Two in
 * three bunches go to the shaded right flank, leaving the lit left face mostly paper.
 *
 * No two strokes are alike: lengths run from short flicks to long sweeps, the weight
 * from a hairline to a near-black accent, the characters from small to large, and the
 * brush sometimes lifts partway and comes down again. On the shaded flank a lead may
 * fork, a branch leaving it and drifting off across the contours, and some bunches are
 * crossed by a short stroke cutting down through them.
 */
export function bunches(vn: ValueNoise, rng: Rng, layers: P[][], o: TexOpts): TexStroke[] {
  const nl = layers.length;
  const N = layers[0].length;
  const dis = o.dis ?? spread;
  const len = o.len ?? 0.2;
  const noi = o.noi ?? ((l: number) => 0.022 / l);
  const outer = layers[0];
  let apex = outer[0];
  for (const q of outer) if (q[1] < apex[1]) apex = q;
  // Where each contour peaks, as an index along it.
  const crestAt = layers.map((row) => {
    let k = 0;
    for (let i = 1; i < row.length; i++) if (row[i][1] < row[k][1]) k = i;
    return k;
  });
  const crestX = (l: number) => layers[clamp(Math.round(l), 0, nl - 1)][crestAt[clamp(Math.round(l), 0, nl - 1)]][0];
  const at = (layer: number, j: number): P => {
    const l = clamp(layer, 0, nl - 1);
    const lo = Math.floor(l);
    const hi = Math.min(nl - 1, lo + 1);
    const f = l - lo;
    const jj = clamp(j, 0, N - 1);
    const i0 = Math.floor(jj);
    const i1 = Math.min(N - 1, i0 + 1);
    const g = jj - i0;
    const pt = (row: P[]): P => [row[i0][0] * (1 - g) + row[i1][0] * g, row[i0][1] * (1 - g) + row[i1][1] * g];
    const a = pt(layers[lo]);
    const b = pt(layers[hi]);
    return [a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f];
  };
  // A path from (layer l0, index j0) to (l1, j1), one point per contour index or per
  // tenth of a layer, whichever is more, with the nervous wobble of the contours. Points
  // beyond the outer or inner contour are left out, not piled up at the edge.
  const trace = (l0: number, j0: number, l1: number, j1: number): P[] => {
    const n = Math.max(2, Math.ceil(Math.max(Math.abs(j1 - j0), 10 * Math.abs(l1 - l0))));
    const path: P[] = [];
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const l = l0 + (l1 - l0) * u;
      const j = j0 + (j1 - j0) * u;
      if (j < 0 || j > N - 1 || l < 0 || l > nl - 1) continue;
      const [x, y] = at(l, j);
      const amp = noi(clamp(l, 0, nl - 1) + 1);
      path.push([x + amp * (vn.noise(x * 600, j * 0.5) - 0.468), y + amp * (vn.noise(y * 600, j * 0.5 + 31.7) - 0.468)]);
    }
    return path;
  };
  // A stroke of its own in the picture plane rather than along the contours: from `q`
  // heading `ang` (radians, y down) for `len`, turning by `bend` as it goes, with a
  // slight tremor. Off the contour grid, no two of them line up.
  const sweep = (q: P, ang: number, len: number, bend: number, tremor: number): P[] => {
    const n = Math.max(6, Math.ceil(len / 0.0015));
    const ph = rng.range(0, 64);
    const path: P[] = [];
    let [x, y] = q;
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      path.push([x + tremor * (vn.noise(ph + u * 5, 3.3) - 0.468), y + tremor * (vn.noise(ph + u * 5, 9.1) - 0.468)]);
      const a = ang + bend * u;
      x += (Math.cos(a) * len) / n;
      y += (Math.sin(a) * len) / n;
    }
    return path;
  };
  // Heading along a path at `u`, pointed the way the path runs downhill.
  const heading = (path: readonly P[], u: number): number => {
    const k = clamp(Math.round(u * (path.length - 1)), 1, path.length - 2);
    let dx = path[k + 1][0] - path[k - 1][0];
    let dy = path[k + 1][1] - path[k - 1][1];
    if (path[path.length - 1][1] < path[0][1]) {
      dx = -dx;
      dy = -dy;
    }
    return Math.atan2(dy, dx);
  };
  // Keep a stroke drawn off the grid from running straight down the picture, where a few
  // of them would read as a ruled line: at least `min` radians off the vertical.
  const offPlumb = (ang: number, min: number): number => {
    const d = Math.atan2(Math.sin(ang - Math.PI / 2), Math.cos(ang - Math.PI / 2));
    if (Math.abs(d) >= min) return ang;
    return Math.PI / 2 + (d >= 0 ? 1 : -1) * min;
  };
  const lengthOf = (path: readonly P[]) => {
    let s = 0;
    for (let i = 1; i < path.length; i++) s += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    return s;
  };
  const out: TexStroke[] = [];
  const push = (path: P[], layer: number, mid: number, lead: boolean, right: boolean, weight: number, scale: number, brk: number) => {
    // A stroke too short to run is a dot, and a dot of overlapping characters is a blot.
    if (path.length < 3 || lengthOf(path) < 0.004) return;
    const down = path[path.length - 1][1] > path[0][1];
    // The brush lifts for a moment and comes down again further on.
    if (path.length >= 8 && rng.chance(brk)) {
      const a = Math.floor(path.length * rng.range(0.25, 0.7));
      const gap = Math.max(1, Math.round(path.length * rng.range(0.06, 0.16)));
      const w2 = weight * rng.range(0.6, 1);
      if (a >= 3) out.push({ path: path.slice(0, a), layer, mid, lead, right, down, weight, scale });
      if (path.length - a - gap >= 3) out.push({ path: path.slice(a + gap), layer, mid, lead: false, right, down, weight: w2, scale });
      return;
    }
    out.push({ path, layer, mid, lead, right, down, weight, scale });
  };
  for (let i = 0; i < o.n; i++) {
    const shaded = rng.chance(0.75);
    let m0 = 0;
    let l0 = 0;
    let q: P = [0, 0];
    let found = false;
    for (let t = 0; t < 16 && !found; t++) {
      m0 = dis(rng);
      // Shade gathers toward the shadowed edge, so shaded bunches favour the outer contours.
      l0 = (shaded ? rng.next() ** 1.5 : rng.next()) * (nl - 1);
      q = at(l0, m0 * (N - 1));
      found = (t >= 12 || q[0] >= apex[0] === shaded) && (!o.ok || o.ok(q[0], q[1])) &&
        // An inner contour is a smaller copy of the outer, so by area it gets fewer bunches,
        // and fewer still near its crest, where the crests below would stack them in a column.
        (!o.crest || rng.chance((1 - l0 / nl) ** 0.5 * (l0 < 1 ? 1 : 0.3 + 0.7 * smoothstep(0.002, 0.016, Math.abs(q[0] - crestX(l0))))));
    }
    if (!found) continue;
    const right = q[0] >= apex[0];
    // In shade a bunch is many fibres laid close, a band of tone; in the light, a few.
    const step = (right ? rng.range(0.07, 0.16) : rng.range(0.1, 0.24)) * (rng.chance(0.5) ? 1 : -1);
    const k = 1 + rng.int((o.per ?? 3) + 1) + (right ? 1 + rng.int(3) : 0);
    // On the shaded flank most bunches are of middle weight, building up the tone, and
    // one in four is a short, near-black accent. Lengths spread evenly on a log scale,
    // from a short flick to a long sweep, the heaviest strokes the shortest.
    const w0 = right ? (rng.chance(0.25) ? rng.range(0.8, 1) : rng.range(0.35, 0.72)) : rng.range(0.12, 0.42);
    const h0 = Math.exp(rng.range(Math.log(0.25), 0)) * len * (right ? 1.15 - 0.55 * w0 : 0.7);
    let leadPath: P[] = [];
    let leadMid = 0;
    for (let s = 0; s <= k; s++) {
      const layer = clamp(l0 + s * step * rng.range(0.7, 1.3), 0, nl - 1);
      const mid = Math.floor(clamp(m0 + rng.range(-0.012, 0.012)) * N);
      const hlen = Math.floor(h0 * (s === 0 ? 1 : rng.range(0.3, 0.95)) * N);
      let j0 = mid - hlen;
      let j1 = mid + hlen;
      let lit = false;
      if (o.crest && layer >= 1) {
        // Texture runs down from a crest on one side; it doesn't arch over it. The gap
        // left is ragged, so the crest isn't a clean parting either. The near face of an
        // inner ridge catches the light: strokes climbing it stop further short of the
        // crest, and go lightly where they reach it.
        const ia = crestAt[Math.round(layer)];
        if (mid < ia) {
          const end = ia - (rng.range(1.2, 3.6) * (N - 1)) / 50;
          lit = j1 > end;
          j1 = Math.min(j1, end);
        } else j0 = Math.max(j0, ia + (rng.range(0.4, 2.4) * (N - 1)) / 50);
      }
      const path = trace(layer, j0, layer, j1);
      let weight = s === 0 ? w0 : w0 * (right ? rng.range(0.5, 0.9) : rng.range(0.3, 0.8));
      // Near-level strokes, where a contour flattens over its crest, are kept light: dark
      // ones stack into a column of dashes down the middle of the peak.
      if (o.crest && layer >= 1 && path.length >= 2) {
        const dx = Math.abs(path[path.length - 1][0] - path[0][0]);
        const dy = Math.abs(path[path.length - 1][1] - path[0][1]);
        if (lit || dy < 0.45 * dx) weight = Math.min(weight, 0.3 + 0.15 * (dy / (0.45 * dx + 1e-9)));
      }
      const scale = (s === 0 ? rng.range(0.9, 1.3) : rng.range(0.75, 1.15)) * (right ? 1.3 : 0.9);
      if (s === 0) {
        leadPath = path;
        leadMid = mid;
      }
      push(path, layer, mid / N, s === 0, right, weight, scale, s === 0 ? 0.18 : 0.35);
    }
    if (!right || leadPath.length < 6) continue;
    const leadWorld = lengthOf(leadPath);
    const tremor = 0.2 * noi(clamp(l0, 0, nl - 1) + 1);
    // A fork: partway down the lead a branch leaves it, turning off downhill across the
    // contours, lighter than the lead and narrowing away from it.
    if (rng.chance(0.4)) {
      const u = rng.range(0.3, 0.7);
      const a = heading(leadPath, u);
      const turn = Math.cos(a) >= 0 ? 1 : -1;
      const k = Math.round(u * (leadPath.length - 1));
      const bend = turn * rng.range(0, 0.3);
      const ang = offPlumb(a + turn * rng.range(0.25, 0.6), rng.range(0.35, 0.55) + Math.abs(bend));
      const path = sweep(leadPath[k], ang, clamp(leadWorld * rng.range(0.35, 0.7), 0.01, 0.06), bend, tremor);
      push(path, l0, leadMid / N, false, right, w0 * rng.range(0.45, 0.8), rng.range(0.8, 1.15), 0.2);
    }
    // A short stroke cutting down through the bunch, across its contours, each at a
    // slant of its own.
    if (rng.chance(0.3)) {
      const u = rng.range(0.15, 0.85);
      const a = heading(leadPath, u);
      const down = a + (Math.cos(a) >= 0 ? 1 : -1) * Math.PI / 2;
      const bend = rng.range(-0.3, 0.3);
      const ang = offPlumb(down + rng.range(0.2, 0.6) * (rng.chance(0.5) ? 1 : -1), rng.range(0.3, 0.5) + Math.abs(bend) / 2);
      const len = clamp(leadWorld * rng.range(0.25, 0.55), 0.008, 0.05);
      const k = Math.round(u * (leadPath.length - 1));
      const back = len * rng.range(0.25, 0.45);
      const q: P = [leadPath[k][0] - Math.cos(ang) * back, leadPath[k][1] - Math.sin(ang) * back];
      push(sweep(q, ang - bend / 2, len, bend, tremor), l0, leadMid / N, false, right, rng.range(0.3, 0.75), rng.range(0.75, 1.1), 0.15);
    }
  }
  return out;
}

/** How sharply a path turns along its length, smoothed and scaled so its sharpest turn is 1. */
export function turning(path: readonly P[]): (u: number) => number {
  const n = path.length;
  const a = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const a1 = Math.atan2(path[i][1] - path[i - 1][1], path[i][0] - path[i - 1][0]);
    const a2 = Math.atan2(path[i + 1][1] - path[i][1], path[i + 1][0] - path[i][0]);
    const d = Math.abs(a2 - a1);
    a[i] = d > Math.PI ? 2 * Math.PI - d : d;
  }
  const sm = new Float64Array(n);
  let max = 0.15;
  for (let i = 0; i < n; i++) {
    let acc = 0;
    let c = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++, c++) acc += a[j];
    sm[i] = acc / c;
    max = Math.max(max, sm[i]);
  }
  return (u) => sm[Math.min(n - 1, Math.max(0, Math.round(u * (n - 1))))] / max;
}

/** Feet, after foot()after foot(): short strokes curling out from the ends of the contours. */
export function feet(vn: ValueNoise, rng: Rng, layers: P[][], scale: number): P[][] {
  const out: P[][] = [];
  const span = 10;
  let ni = 0;
  for (let i = 0; i < layers.length - 2; i++) {
    if (i !== ni) continue;
    ni = Math.min(ni + (rng.chance(0.5) ? 1 : 2), layers.length - 1);
    const a = layers[i];
    const b = layers[ni];
    const L: P[] = [];
    const R: P[] = [];
    const n = Math.min(Math.floor(a.length / 8), 10);
    for (let j = 0; j < n; j++) {
      const off = vn.noise(j * 0.1, i, 7.7) * 0.01 * scale;
      L.push([a[j][0] + off, a[j][1]]);
      R.push([a[a.length - 1 - j][0] - off, a[a.length - 1 - j][1]]);
    }
    L.reverse();
    R.reverse();
    for (let j = 0; j < span; j++) {
      const p = j / span;
      const vib = -1.7 * (p - 1) * Math.pow(p, 1 / 5);
      const lift = (vib * 0.005 + vn.noise(i * 0.3, 5.5, 3.1) * 0.005) * scale;
      L.push([a[0][0] * (1 - p) + b[0][0] * p, a[0][1] * (1 - p) + b[0][1] * p + lift]);
      R.push([a[a.length - 1][0] * (1 - p) + b[b.length - 1][0] * p, a[a.length - 1][1] * (1 - p) + b[b.length - 1][1] * p + lift]);
    }
    out.push(L, R);
  }
  return out;
}

/* ------------------------------------------------------------- brushwork */

export interface MountStyle {
  element: ElementId;
  part: string;
  depth: number;
  chars: (rng: Rng, x: number, y: number) => string;
  /** Outline: em size, ink, width at full pressure. */
  line: { size: number; tone: number; width: number };
  tex: TexOpts & { size: number; tone: [number, number] };
  foot?: { size: number; tone: number; scale: number };
  /** Ink wash laid along this share of the texture strokes, heavier on the shadowed right. */
  shade?: { share: number; amount: number; radius: number; maxLayer?: number };
  keep?: (x: number, y: number) => number;
  /** The keep for the texture strokes alone, where it differs from the outline's. */
  texKeep?: (x: number, y: number) => number;
  blur?: number;
  /** How many moss dots (苔點) along the ridges and at the feet of the texture. */
  moss?: number;
  /** Where no moss goes. */
  spare?: (x: number, y: number) => boolean;
}

/** Paint a mountain in characters: outline, feet, texture strokes and their shading. */
export function paintMount(p: Painter, rng: Rng, m: Mount, form: Form, st: MountStyle): void {
  const base: Stroke = {
    element: st.element, part: st.part, depth: st.depth, chars: st.chars, keep: st.keep, blur: st.blur,
    size: st.line.size, tone: st.line.tone,
  };
  // The outline is one line whose outer edge follows the silhouette while its weight
  // swells and thins in long waves, lighter down the lit left flank than the right.
  const lit = (t: number) => 0.62 + 0.38 * smoothstep(0.25, 0.7, t);
  p.stroke(m.layers[0], {
    ...base, size: st.line.size * 0.7, width: st.line.width * 0.75, align: 0, noi: 0.85, wave: 26, pressMin: 0.6, dry: 0.06, pack: 0.66,
    taper: (t) => lit(t) * (0.45 + 0.55 * Math.sqrt(Math.sin(Math.PI * t))),
  }, rng);
  if (st.foot) {
    for (const f of feet(p.noise, rng, m.layers, st.foot.scale)) {
      p.stroke(f, { ...base, size: st.foot.size, tone: st.foot.tone * rng.range(0.7, 1.1), owner: undefined }, rng);
    }
  }
  // Texture strokes in bunches of fine characters. The brush goes in at a stroke's upper
  // end and lifts as it runs down the flank, bearing down again where the contour turns.
  // A stroke's weight sets everything else: a heavy one is several rows of close-set,
  // overlapping characters, near-black, and a light one a single dry row. The heaviest
  // go down first, so they claim their ground before the paler ones around them.
  const texKeep = st.texKeep ?? st.keep;
  const strokes = bunches(p.noise, rng, m.layers, {
    ...st.tex, ok: (x, y) => p.world.ownerAt(x, y) === form.id && (texKeep?.(x, y) ?? 1) > 0.3,
  }).sort((a, b) => b.weight - a.weight);
  const ts = st.tex.size * 0.62;
  const [lo, hi] = st.tex.tone;
  const feetAt: P[] = [];
  for (const t of strokes) {
    const w = t.weight;
    const size = ts * t.scale;
    const tone = Math.min(1, (lo + (hi - lo) * w) * (t.right ? 1 : 0.8) * rng.range(0.92, 1.05));
    const turn = turning(t.path);
    const down = t.down ? (u: number) => u : (u: number) => 1 - u;
    p.stroke(t.path, {
      ...base, keep: texKeep, size, tone, owner: form.id,
      // A loaded brush never skips; any dryness at all leaves a quarter of the stroke bare.
      dry: w > 0.7 ? 0 : 0.42 * (1 - w) ** 1.5 + (t.right ? 0 : 0.1),
      pressMin: 0.45, noi: 0.3, wave: 24,
      width: size * (t.right ? 1 + 2.2 * w : 0.8 + 0.6 * w),
      pack: 1 - 0.55 * w,
      taper: (u) => {
        const v = down(u);
        return Math.min(1, 4 * v, 3 * (1 - v)) * (1 - 0.45 * v) * (0.72 + 0.5 * turn(u));
      },
    }, rng);
    if (t.lead) feetAt.push(t.down ? t.path[t.path.length - 1] : t.path[0]);
    // The shading under them is broad and thin, a tone rather than a streak.
    if (st.shade && t.layer <= (st.shade.maxLayer ?? Infinity) && rng.chance(st.shade.share * (t.right ? (t.lead ? 2.2 : 1.2) : 0.3))) {
      p.wash(t.path, Ch.Ink, st.shade.amount * 0.55 * rng.range(0.6, 1.2), st.shade.radius * 1.8, st.depth, form.id);
    }
  }
  if (st.moss) mossDots(p, rng, m, form, st, feetAt);
}

/**
 * Moss dots (苔點): small, dense clusters of 苔 set just inside the ridge, in twos and
 * threes, thicker toward the top, and a few at the lower ends of the texture bunches.
 */
function mossDots(p: Painter, rng: Rng, m: Mount, form: Form, st: MountStyle, feetAt: readonly P[]): void {
  const s: Stroke = {
    element: 'moss', part: 'moss', depth: st.depth, chars: () => '苔', keep: st.keep, blur: st.blur,
    size: st.line.size, tone: 1, owner: form.id, pack: 0.4, jitter: 30,
  };
  const dot = (x: number, y: number) => {
    if (st.spare?.(x, y)) return;
    const sz = st.line.size * rng.range(0.8, 1.05);
    const k = 2 + rng.int(3);
    for (let q = 0; q < k; q++) {
      p.put(s, rng, x + rng.range(-0.45, 0.45) * sz, y + rng.range(-0.35, 0.35) * sz, sz, rng.range(0.85, 1), 0);
    }
  };
  const ridge = m.layers[0];
  const N = ridge.length;
  let top = Infinity;
  for (const q of ridge) top = Math.min(top, q[1]);
  const span = Math.max(1e-6, m.base - top);
  let placed = 0;
  for (let tries = 0; placed < (st.moss ?? 0) && tries < (st.moss ?? 0) * 12; tries++) {
    const j = 2 + rng.int(N - 4);
    if (!rng.chance(1 - 0.8 * clamp((ridge[j][1] - top) / span))) continue;
    const n = 1 + rng.int(3);
    for (let g = 0; g < n; g++) {
      const jj = clamp(j + g * (2 + rng.int(3)), 1, N - 2);
      const tx = ridge[jj + 1][0] - ridge[jj - 1][0];
      const ty = ridge[jj + 1][1] - ridge[jj - 1][1];
      const l = Math.hypot(tx, ty) || 1;
      const inset = rng.range(0.0022, 0.006);
      dot(ridge[jj][0] - (ty / l) * inset, ridge[jj][1] + (tx / l) * inset);
    }
    placed++;
  }
  for (const f of feetAt) if (rng.chance(0.3)) dot(f[0], f[1]);
}
