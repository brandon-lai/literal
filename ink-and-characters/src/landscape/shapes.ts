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
    const row: [number, number, number][] = [];
    for (let i = 0; i <= reso; i++) {
      const u = i / reso - 0.5;
      const v = u < a ? ((u - a) / (0.5 + a)) * 0.5 : ((u - a) / (0.5 - a)) * 0.5;
      const c = Math.pow(Math.max(0, Math.cos(Math.PI * v)), o.pow ?? 1);
      const m = Math.max(0.08, 1 + (o.amp ?? 1) * (vn.noise(u * Math.PI * (o.freq ?? 1) + 10, j * 0.15, o.seed) / 0.468 - 1));
      const h = c * m * p;
      if (j === 0) top = Math.max(top, h);
      row.push([o.cx + u * o.wid * p, h, hoff]);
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
      if (h > cap) {
        h = cap;
        if (j === 0) flat.push([o.cx + u * o.wid * p, o.base - h + hoff]);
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
}

export const flanks = (lo = 0, hi = 1 / 3) => (rng: Rng) =>
  rng.next() > 0.5 ? lo + (hi - lo) * rng.next() : 1 - lo - (hi - lo) * rng.next();

/**
 * Texture strokes, after texture(): pieces of contour lines interpolated between the
 * nested layers, nervous on the outer layers and calmer inside. Each stroke takes its
 * own place between the layers, so they bunch and part as a brush's do rather than
 * stepping down the form at even intervals like the teeth of a comb.
 */
export function texture(vn: ValueNoise, rng: Rng, layers: P[][], o: TexOpts): { path: P[]; layer: number; mid: number }[] {
  const nl = layers.length;
  const N = layers[0].length;
  const dis = o.dis ?? flanks();
  const len = o.len ?? 0.2;
  const noi = o.noi ?? ((l: number) => 0.022 / l);
  const out: { path: P[]; layer: number; mid: number }[] = [];
  for (let i = 0; i < o.n; i++) {
    const mid = Math.floor(dis(rng) * N);
    const hlen = Math.floor((0.25 + 0.75 * rng.next()) * N * len);
    const start = clamp(mid - hlen, 0, N);
    const end = clamp(mid + hlen, 0, N);
    const layer = rng.next() * (nl - 1);
    const lo = Math.floor(layer);
    const hi = Math.min(nl - 1, Math.ceil(layer));
    const p = layer - lo;
    const amp = noi(layer + 1);
    const path: P[] = [];
    for (let j = start; j < end; j++) {
      const x = layers[lo][j][0] * (1 - p) + layers[hi][j][0] * p;
      const y = layers[lo][j][1] * (1 - p) + layers[hi][j][1] * p;
      path.push([x + amp * (vn.noise(x * 600, j * 0.5) - 0.468), y + amp * (vn.noise(y * 600, j * 0.5 + 31.7) - 0.468)]);
    }
    if (path.length >= 2) out.push({ path, layer, mid: mid / N });
  }
  return out;
}

/** Feet, after foot(): short strokes curling out from the ends of the contours. */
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
  blur?: number;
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
    ...base, size: st.line.size * 0.7, width: st.line.width * 0.75, align: 0, noi: 0.85, wave: 26, pressMin: 0.6, dry: 0.06,
    taper: (t) => lit(t) * (0.45 + 0.55 * Math.sqrt(Math.sin(Math.PI * t))),
  }, rng);
  if (st.foot) {
    for (const f of feet(p.noise, rng, m.layers, st.foot.scale)) {
      p.stroke(f, { ...base, size: st.foot.size, tone: st.foot.tone * rng.range(0.7, 1.1), owner: undefined }, rng);
    }
  }
  // Texture strokes in fine characters, so each reads as an unbroken hairline that
  // swells to two or three rows in the middle of the heavier strokes and lifts to a
  // point at both ends; more of the heavy ones fall on the shadowed right.
  const strokes = texture(p.noise, rng, m.layers, st.tex);
  const ts = st.tex.size * 0.62;
  for (const t of strokes) {
    const heavy = rng.chance(t.mid > 0.5 ? 0.42 : 0.18);
    const tone = Math.min(1, rng.range(st.tex.tone[0], st.tex.tone[1]) * (heavy ? 1.12 : 1));
    p.stroke(t.path, {
      ...base, size: ts, tone, owner: form.id, dry: 0.1, pressMin: 0.45, noi: 0.5, wave: 18, width: heavy ? ts * 2.2 : undefined,
    }, rng);
    // The shading under them is broad and thin, a tone rather than a streak.
    if (st.shade && t.layer <= (st.shade.maxLayer ?? Infinity) && rng.chance(st.shade.share * (t.mid > 0.5 ? 1.5 : 0.6))) {
      p.wash(t.path, Ch.Ink, st.shade.amount * 0.55 * rng.range(0.6, 1.2), st.shade.radius * 1.8, st.depth, form.id);
    }
  }
}
