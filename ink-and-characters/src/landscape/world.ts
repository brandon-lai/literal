import { bounds, type Box, type P } from './geom';
import { clamp, smoothstep } from './noise';
import { H } from './types';
import type { ValueNoise } from './vnoise';

/*
 * The painting's forms and what each one hides. A form is a closed outline at a depth
 * (0 farthest, 1 nearest). As in a scroll painted back to front, every form is filled
 * with paper before the nearer ones go over it, so a nearer form hides whatever lies
 * behind its outline: characters, washes, everything. The owner raster records which
 * form is frontmost at each point; a character is kept only if nothing nearer covers it.
 *
 * Washes are laid in a separate buffer, in four channels a palette colours later:
 * ink (grey), rock (the body of a mountain), earth (its foot) and cool (distance,
 * water, foliage). Strokes deposit ink wash where they shade a flank; forms contribute
 * a fill. Both stop at nearer forms the same way characters do.
 */

/** Owner raster: one texel per 1/1080 of the painting's width, square. */
export const OWNER_W = 1080;
export const OWNER_H = 1920;
/** Wash texture: half the owner raster, each texel averaging 2x2 owner samples. */
export const WASH_W = 540;
export const WASH_H = 960;
/** Depth texture for characters that move (mist, cloud): a quarter of the owner raster. */
export const OCC_W = 270;
export const OCC_H = 480;

export const Ch = { Ink: 0, Rock: 1, Earth: 2, Cool: 3 } as const;
export type Ch = (typeof Ch)[keyof typeof Ch];

export interface Fill {
  /** The form's vertical extent for its gradient: 0 at `top`, 1 at `bottom`. */
  top: number;
  bottom: number;
  ink?: number;
  rock?: number;
  earth?: number;
  cool?: number;
  /** Extra ink wash at a point, for forms whose wash is their whole body (far ranges). */
  inkAt?: (x: number, y: number) => number;
  /** Share of the wash that survives the mist at a point, 1 for all of it. */
  keep?: (x: number, y: number) => number;
  /**
   * Where on the gradient the wash starts thinning toward the base (0 at `top`, 1 at
   * `bottom`), so a bank's foot dissolves into the water instead of ending on a line.
   */
  foot?: number;
}

export interface Form {
  id: number;
  name: string;
  depth: number;
  poly: P[];
  box: Box;
  fill: Fill | null;
}

export interface Baked {
  wash: { w: number; h: number; data: Uint8Array };
  occ: { w: number; h: number; data: Uint8Array };
}

const SX = OWNER_W;
const SY = OWNER_H / H;

export class World {
  readonly forms: Form[] = [];
  private depths: number[] = [-1];
  private owner = new Uint16Array(OWNER_W * OWNER_H);
  /** The form each owner covered, so a wash can show through a nearer form's mist. */
  private under = new Uint16Array(OWNER_W * OWNER_H);
  private acc = new Float32Array(WASH_W * WASH_H * 4);
  private rastered = false;
  private reserves: { depth: number; f: (x: number, y: number) => number }[] = [];

  add(name: string, depth: number, poly: P[], fill: Fill | null = null): Form {
    if (this.rastered) throw new Error('forms must all be added before the raster is built');
    const form: Form = { id: this.forms.length + 1, name, depth, poly, box: bounds(poly), fill };
    this.forms.push(form);
    this.depths.push(depth);
    return form;
  }

  /**
   * Leave paper bare: wherever the frontmost form lies at or behind `depth`, every wash
   * is scaled by f (1 keeps it, 0 leaves bare paper). A painter washes around a waterfall
   * rather than up to a ruled edge, so the wash thins toward the water and the rock
   * strokes, not the wash, draw the channel.
   */
  reserve(depth: number, f: (x: number, y: number) => number): void {
    this.reserves.push({ depth, f });
  }

  /** Fill every form back to front, so each texel holds the nearest form covering it. */
  raster(): void {
    const order = [...this.forms].sort((a, b) => a.depth - b.depth || a.id - b.id);
    for (const f of order) this.scanFill(f);
    this.rastered = true;
  }

  private scanFill(f: Form): void {
    const poly = f.poly;
    const r0 = Math.max(0, Math.ceil(f.box.y0 * SY - 0.5));
    const r1 = Math.min(OWNER_H - 1, Math.floor(f.box.y1 * SY - 0.5));
    if (r1 < r0) return;
    const rows: number[][] = Array.from({ length: r1 - r0 + 1 }, () => []);
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      let [ax, ay] = poly[j];
      let [bx, by] = poly[i];
      if (ay === by) continue;
      if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
      const ra = Math.max(r0, Math.ceil(ay * SY - 0.5));
      const rb = Math.min(r1, Math.ceil(by * SY - 0.5) - 1);
      const k = (bx - ax) / (by - ay);
      for (let r = ra; r <= rb; r++) rows[r - r0].push(ax + ((r + 0.5) / SY - ay) * k);
    }
    for (let r = r0; r <= r1; r++) {
      const xs = rows[r - r0].sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil(xs[k] * SX - 0.5));
        const c1 = Math.min(OWNER_W - 1, Math.floor(xs[k + 1] * SX - 0.5));
        if (c1 < c0) continue;
        // Where a form has gone wholly into mist it hides nothing: what lies behind shows
        // until its own mist takes it, rather than ending on the lost form's outline.
        const keep = f.fill?.keep;
        const y = (r + 0.5) / SY;
        const claim = (from: number, to: number) => {
          for (let c = from; c <= to; c++) {
            const at = r * OWNER_W + c;
            this.under[at] = this.owner[at];
            this.owner[at] = f.id;
          }
        };
        if (!keep) {
          claim(c0, c1);
          continue;
        }
        // The mist changes over tens of texels, so test it every eighth and look closer
        // only where a span crosses the edge.
        let ka = keep((c0 + 0.5) / SX, y);
        for (let a = c0; ; a += 8) {
          const b = Math.min(c1, a + 8);
          const kb = b > a ? keep((b + 0.5) / SX, y) : ka;
          const end = b === c1 ? b : b - 1;
          if (ka > 0.08 && kb > 0.08) claim(a, end);
          else if (ka > 0.02 || kb > 0.02) {
            for (let c = a; c <= end; c++) if (keep((c + 0.5) / SX, y) > 0.04) claim(c, c);
          }
          if (b === c1) break;
          ka = kb;
        }
      }
    }
  }

  /** Id of the frontmost form at a point, 0 for bare paper. */
  ownerAt(x: number, y: number): number {
    const c = Math.floor(x * SX);
    const r = Math.floor(y * SY);
    if (c < 0 || r < 0 || c >= OWNER_W || r >= OWNER_H) return 0;
    return this.owner[r * OWNER_W + c];
  }

  depthAt(x: number, y: number): number {
    return this.depths[this.ownerAt(x, y)];
  }

  /** Whether a nearer form covers any of a disc around the point. */
  hidden(x: number, y: number, r: number, depth: number): boolean {
    const lim = depth + 1e-6;
    if (this.depthAt(x, y) > lim) return true;
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3 + 0.4;
      if (this.depthAt(x + r * Math.cos(a), y + r * Math.sin(a)) > lim) return true;
    }
    return false;
  }

  /**
   * Lay a soft round dab of wash, stopping where a nearer form covers the paper and,
   * given an owner, wherever that form doesn't reach.
   */
  dab(ch: Ch, x: number, y: number, radius: number, amount: number, depth: number, owner?: number): void {
    const s = WASH_W;
    const cx = x * s - 0.5;
    const cy = y * s - 0.5;
    const rt = radius * s;
    const reach = Math.ceil(rt * 2);
    const i0 = Math.max(0, Math.floor(cx) - reach);
    const i1 = Math.min(WASH_W - 1, Math.ceil(cx) + reach);
    const j0 = Math.max(0, Math.floor(cy) - reach);
    const j1 = Math.min(WASH_H - 1, Math.ceil(cy) + reach);
    const inv = 1 / (2 * rt * rt);
    const lim = depth + 1e-6;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d2 = (i - cx) ** 2 + (j - cy) ** 2;
        if (d2 > 4 * rt * rt) continue;
        const o = this.owner[(2 * j + 1) * OWNER_W + 2 * i + 1];
        if (this.depths[o] > lim || (owner !== undefined && o !== owner)) continue;
        this.acc[(j * WASH_W + i) * 4 + ch] += amount * Math.exp(-d2 * inv);
      }
    }
  }

  /**
   * Chamfer distance, in wash texels and within the same form, from each texel to that
   * form's own silhouette: where it meets paper or a farther form. A nearer form's
   * outline crossing it doesn't count, so a wash never pulls back from what hides it.
   */
  private edgeDistance(): Float32Array {
    const W = WASH_W;
    const id = new Uint16Array(W * WASH_H);
    for (let j = 0; j < WASH_H; j++) for (let i = 0; i < W; i++) id[j * W + i] = this.owner[(2 * j + 1) * OWNER_W + 2 * i + 1];
    const d = new Float32Array(W * WASH_H).fill(1e9);
    const dep = this.depths;
    const behind = (v: number, n: number) => n !== v && dep[n] < dep[v];
    for (let j = 0; j < WASH_H; j++) {
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        const v = id[k];
        if (!v) continue;
        if ((i > 0 && behind(v, id[k - 1])) || (i < W - 1 && behind(v, id[k + 1])) || (j > 0 && behind(v, id[k - W])) || (j < WASH_H - 1 && behind(v, id[k + W]))) d[k] = 0;
      }
    }
    const R2 = Math.SQRT2;
    const relax = (k: number, n: number, step: number) => {
      if (id[n] === id[k] && d[n] + step < d[k]) d[k] = d[n] + step;
    };
    for (let j = 0; j < WASH_H; j++) {
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        if (i > 0) relax(k, k - 1, 1);
        if (j > 0) {
          relax(k, k - W, 1);
          if (i > 0) relax(k, k - W - 1, R2);
          if (i < W - 1) relax(k, k - W + 1, R2);
        }
      }
    }
    for (let j = WASH_H - 1; j >= 0; j--) {
      for (let i = W - 1; i >= 0; i--) {
        const k = j * W + i;
        if (i < W - 1) relax(k, k + 1, 1);
        if (j < WASH_H - 1) {
          relax(k, k + W, 1);
          if (i < W - 1) relax(k, k + W + 1, R2);
          if (i > 0) relax(k, k + W - 1, R2);
        }
      }
    }
    return d;
  }

  /** The finished wash and depth textures. */
  bake(noise: ValueNoise): Baked {
    // Pigment never lies evenly: a slow mottle, sampled on a coarse grid and interpolated.
    const MW = 136;
    const MH = 241;
    const mottle = new Float32Array(MW * MH);
    for (let j = 0; j < MH; j++) {
      for (let i = 0; i < MW; i++) {
        const x = i / (MW - 1);
        const y = (j / (MH - 1)) * H;
        mottle[j * MW + i] = 0.55 + 0.9 * (noise.noise(x * 9, y * 9, 41.5) - 0.47) + 0.6 * (noise.noise(x * 31, y * 31, 17.2) - 0.47);
      }
    }
    const mottleAt = (x: number, y: number) => {
      const u = clamp(x, 0, 1) * (MW - 1);
      const v = clamp(y / H, 0, 1) * (MH - 1);
      const i = Math.min(MW - 2, Math.floor(u));
      const j = Math.min(MH - 2, Math.floor(v));
      const fu = u - i;
      const fv = v - j;
      const a = mottle[j * MW + i] + fu * (mottle[j * MW + i + 1] - mottle[j * MW + i]);
      const b = mottle[(j + 1) * MW + i] + fu * (mottle[(j + 1) * MW + i + 1] - mottle[(j + 1) * MW + i]);
      return a + fv * (b - a);
    };

    const data = new Uint8Array(WASH_W * WASH_H * 4);
    const ids = [0, 0, 0, 0];
    const unders = [0, 0, 0, 0];
    const chan = [0, 0, 0, 0];
    // A loose brush leaves the colour short of the outline here and reaching it there.
    const edge = this.edgeDistance();
    const loose = (x: number, y: number, d: number) => {
      if (d > 5) return 1;
      const gap = -1.5 + 4 * smoothstep(0.4, 0.56, noise.noise(x * 14, y * 14, 23.1));
      return smoothstep(gap - 1.2, gap + 1.2, d);
    };
    /** Add a form's wash at a point with weight w, returning how much of it the mist kept. */
    const lay = (id: number, w: number, x: number, y: number, inset = 1): number => {
      const f = this.forms[id - 1].fill;
      if (!f) return 1;
      const keep = f.keep ? f.keep(x, y) : 1;
      if (keep <= 0) return 0;
      const t = clamp((y - f.top) / (f.bottom - f.top));
      const m = mottleAt(x, y);
      const thin = f.foot === undefined ? 1 : 1 - smoothstep(f.foot, 1, t + 0.25 * (m - 0.55) * (1 - f.foot));
      const v = w * keep * thin;
      chan[0] += v * ((f.ink ?? 0) * m + (f.inkAt ? f.inkAt(x, y) : 0));
      chan[1] += v * inset * (f.rock ?? 0) * (1 - smoothstep(0.45, 0.95, t)) * m;
      chan[2] += v * inset * (f.earth ?? 0) * smoothstep(0.3, 0.85, t) * (0.6 + 0.4 * m);
      chan[3] += v * (f.cool ?? 0) * m;
      return keep;
    };
    for (let j = 0; j < WASH_H; j++) {
      for (let i = 0; i < WASH_W; i++) {
        const x = (i + 0.5) / WASH_W;
        const y = (j + 0.5) / WASH_W;
        const s00 = 2 * j * OWNER_W + 2 * i;
        const at = [s00, s00 + 1, s00 + OWNER_W, s00 + OWNER_W + 1];
        for (let k = 0; k < 4; k++) {
          ids[k] = this.owner[at[k]];
          unders[k] = this.under[at[k]];
        }
        chan[0] = chan[1] = chan[2] = chan[3] = 0;
        const inset = loose(x, y, edge[j * WASH_W + i]);
        // How much of the paper here the mist has left to the forms, for the brush washes.
        let veil = 0;
        for (let k = 0; k < 4; k++) {
          const id = ids[k];
          if (!id) {
            veil += 0.25;
            continue;
          }
          let same = 0;
          for (let m = 0; m < k; m++) if (ids[m] === id && unders[m] === unders[k]) same = 1;
          if (same) continue;
          let share = 0;
          for (let m = k; m < 4; m++) if (ids[m] === id && unders[m] === unders[k]) share += 0.25;
          // A form going into mist thins like paper going white, and a form close behind
          // it shows through as much as it has thinned, so the nearer one's outline
          // doesn't cut across it. Distant ranges stay hidden behind the mist.
          const keep = lay(id, share, x, y, inset);
          veil += share * keep;
          const u = unders[k];
          if (keep < 1 && u && this.depths[id] - this.depths[u] < 0.12) lay(u, share * (1 - keep), x, y);
        }
        const o = (j * WASH_W + i) * 4;
        let bare = 1;
        if (this.reserves.length) {
          const d = this.depths[ids[3]];
          for (const r of this.reserves) if (d <= r.depth + 1e-6) bare *= r.f(x, y);
        }
        for (let c = 0; c < 4; c++) {
          const v = (chan[c] + (1 - Math.exp(-this.acc[o + c])) * veil) * bare;
          data[o + c] = Math.round(clamp(v) * 255);
        }
      }
    }

    const occ = new Uint8Array(OCC_W * OCC_H);
    for (let j = 0; j < OCC_H; j++) {
      for (let i = 0; i < OCC_W; i++) {
        const d = this.depths[this.owner[(4 * j + 2) * OWNER_W + 4 * i + 2]];
        occ[j * OCC_W + i] = d < 0 ? 0 : Math.round(clamp(d) * 255);
      }
    }
    return { wash: { w: WASH_W, h: WASH_H, data }, occ: { w: OCC_W, h: OCC_H, data: occ } };
  }
}

/** Depth of the frontmost form at a point from the baked depth texture, as the shader reads it. */
export function occDepth(occ: Baked['occ'], x: number, y: number): number {
  const u = clamp(x, 0, 1) * occ.w - 0.5;
  const v = clamp(y / H, 0, 1) * occ.h - 0.5;
  const i = Math.max(0, Math.min(occ.w - 2, Math.floor(u)));
  const j = Math.max(0, Math.min(occ.h - 2, Math.floor(v)));
  const fu = clamp(u - i);
  const fv = clamp(v - j);
  const at = (a: number, b: number) => occ.data[b * occ.w + a] / 255;
  const top = at(i, j) + fu * (at(i + 1, j) - at(i, j));
  const bot = at(i, j + 1) + fu * (at(i + 1, j + 1) - at(i, j + 1));
  return top + fv * (bot - top);
}
