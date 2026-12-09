import atlasMeta from '../data/glyphs.json';
import { pathLength, type P } from './geom';
import { clamp, smoothstep } from './noise';
import { Placer } from './placer';
import type { Rng } from './rng';
import { Anim, Paint, type ElementId, type Glyph } from './types';
import type { ValueNoise } from './vnoise';
import type { Ch, World } from './world';

/*
 * The brush. A stroke is a path with a width and an ink load; the brush walks it and
 * sets small characters along it, close enough that at full view they join into a line
 * and far enough apart that zoomed in each one reads. Pressure follows the path the way
 * a brush does: it swells in the middle of a stroke and lifts at the ends, and noise
 * makes it waver. Where the stroke is wider than one character it lays rows side by
 * side. A dry brush skips. Characters hidden by a nearer form are never set.
 */

export interface Stroke {
  element: ElementId;
  part: string;
  depth: number;
  /** Em size at full pressure. */
  size: number;
  /** Ink at full pressure. */
  tone: number;
  /** Width at full pressure; one row of characters when omitted. */
  width?: number;
  /** Pressure along the stroke, 0 to 1, for t from 0 to 1. Defaults to sin(πt). */
  taper?: (t: number) => number;
  /** How much the pressure wavers (0 to 1). */
  noi?: number;
  /** Wavelength of that wavering, in ems: short flickers, long swells. */
  wave?: number;
  /** How dry the brush is: the share of the stroke left as gaps, about. */
  dry?: number;
  chars: (rng: Rng, x: number, y: number) => string;
  blur?: number;
  /** Keep every character's centre on this form (texture strokes inside a silhouette). */
  owner?: number;
  /** Rotation jitter in degrees. */
  jitter?: number;
  /** How far characters turn to follow the path, 0 (upright) to 1. */
  follow?: number;
  /** Size at zero pressure, as a share of full size. */
  pressMin?: number;
  /** Spacing along the path, in ems. */
  spacing?: number;
  /**
   * How tightly the characters pack, 1 for the usual spacing. Below 1 they overlap, for
   * the darkest marks (needle clumps), where one row of characters cannot carry the ink.
   */
  pack?: number;
  /**
   * Where the rows sit across the path: 0.5 centres them on it, 0 keeps the first row on
   * the path and lays the rest to its left, so an outline keeps a clean outer edge.
   */
  align?: number;
  /** Share of the ink that survives the mist at a point, 1 for all of it. */
  keep?: (x: number, y: number) => number;
  motion?: (rng: Rng, x: number, y: number) => { anim: Anim; p: [number, number, number, number]; char?: string };
  /** Mist and cloud live in their own placer: they move, so they may cross anything. */
  air?: boolean;
  /** Set even where a nearer form covers it (things that move in front of everything). */
  ignoreCover?: boolean;
  /** Ink by default; paper lifts the ink it crosses, as mist veils a mountain's foot. */
  paint?: Paint;
  /** A further test of a spot, beyond the placer's spacing. */
  fits?: (x: number, y: number, size: number) => boolean;
}

/*
 * A dense character carries twice the ink of a sparse one (霧 covers 40% of its em, 人
 * 13%), so at full view, where a glyph is a few pixels across, tone alone would draw the
 * mist and the waterfall far darker than intended. Scaling tone toward a common ink area
 * makes the painting's tone follow the brush whatever characters land where.
 */
const AREA = new Map(Object.entries(atlasMeta.metrics).map(([c, m]) => [c, m.area] as const));
const BOLD_AREA = new Map(Object.entries(atlasMeta.bold).map(([c, m]) => [c, m.area] as const));
export const inkScale = (char: string) => clamp(Math.pow(0.25 / (AREA.get(char) ?? 0.25), 0.75), 0.55, 1.2);
/** The share of its em square a character inks, in its regular or emboldened cell. */
export const inkArea = (char: string, bold = false) => (bold ? BOLD_AREA : AREA).get(char) ?? 0.25;

/** How strongly a character's bleed halo inks the paper around it (the glyph shader's gain). */
export const BLEED_GAIN = 0.32;
const CELL_PER_EM = (atlasMeta.cell / atlasMeta.em) ** 2;
const fringeOf = (m: { mean: number[] }) => (1 - m.mean[0] / 255) * (m.mean[1] / 255) * CELL_PER_EM;
const FRINGE = new Map(Object.entries(atlasMeta.metrics).map(([c, m]) => [c, fringeOf(m)] as const));
const BOLD_FRINGE = new Map(Object.entries(atlasMeta.bold).map(([c, m]) => [c, fringeOf(m)] as const));
/**
 * The ink a character's bleed halo adds at full view, per em² at bleed 1. Where a glyph is
 * a pixel or two across the shader blends the cell's mean coverage with its mean halo, so
 * a dark cluster, whose characters bleed, lies a fifth darker than their area alone says.
 */
export const inkFringe = (char: string, bold = false) => BLEED_GAIN * ((bold ? BOLD_FRINGE : FRINGE).get(char) ?? 0.2);

export type GlyphInit = Partial<Glyph> & Pick<Glyph, 'x' | 'y' | 'size' | 'char' | 'element' | 'part' | 'tone' | 'depth'>;

export class Painter {
  readonly glyphs: Glyph[] = [];
  readonly solid = new Placer(0.004);
  readonly air = new Placer(0.012);
  /**
   * Where the stroke being drawn gives out in the mist, as a value of its keep: each
   * stroke stops at its own height and lifts off there, so the edge of a mist band is
   * ragged rather than a fade. Below 0, each glyph draws its own.
   */
  private cut = -1;
  /** Patches already painted in full, which no later character enters. */
  private held: { x0: number; y0: number; x1: number; y1: number; inside: (x: number, y: number) => boolean }[] = [];

  constructor(readonly world: World, readonly noise: ValueNoise) {}

  /** Keep every later character out of a patch, given its bounds and its shape. */
  hold(box: { x0: number; y0: number; x1: number; y1: number }, inside: (x: number, y: number) => boolean): void {
    this.held.push({ ...box, inside });
  }

  private isHeld(x: number, y: number): boolean {
    for (const h of this.held) {
      if (x > h.x0 && x < h.x1 && y > h.y0 && y < h.y1 && h.inside(x, y)) return true;
    }
    return false;
  }

  add(g: GlyphInit, rng: Rng, jitterDeg = 4): Glyph {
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
    this.glyphs.push(glyph);
    return glyph;
  }

  /** Set one character if the spot is free and visible. Returns whether it was set. */
  put(s: Stroke, rng: Rng, x: number, y: number, size: number, tone: number, rot = 0): boolean {
    if (s.keep) {
      const k = s.keep(x, y);
      const c = this.cut >= 0 ? this.cut : rng.range(0.05, 0.7);
      if (k <= c) return false;
      tone *= smoothstep(c, c + 0.12, k) * (0.6 + 0.4 * k);
    }
    if (tone < 0.025) return false;
    if (this.held.length && this.isHeld(x, y)) return false;
    if (s.owner !== undefined && this.world.ownerAt(x, y) !== s.owner) return false;
    if (!s.ignoreCover && this.world.hidden(x, y, 0.3 * size, s.depth)) return false;
    if (s.fits && !s.fits(x, y, size)) return false;
    if (!(s.air ? this.air : this.solid).tryAdd(x, y, 0.36 * size * (s.pack ?? 1))) return false;
    const m = s.motion?.(rng, x, y);
    const jitter = ((rng.next() * 2 - 1) * (s.jitter ?? 4) * Math.PI) / 180;
    this.add({
      x, y, size, tone, char: m?.char ?? s.chars(rng, x, y), element: s.element, part: s.part, depth: s.depth,
      blur: s.blur ?? 0, rot: rot + jitter, anim: m?.anim ?? Anim.Static, p: m?.p ?? [0, 0, 0, 0], paint: s.paint ?? Paint.Ink,
    }, rng, 0);
    return true;
  }

  /** Brush a path. Returns how many characters landed. */
  stroke(path: readonly P[], s: Stroke, rng: Rng): number {
    const n = path.length;
    if (n < 2) return 0;
    const cum = new Float64Array(n);
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    const L = cum[n - 1];
    if (L <= 0) return 0;
    const taper = s.taper ?? ((t: number) => Math.sin(Math.PI * t));
    const noi = s.noi ?? 0.5;
    const pmin = s.pressMin ?? 0.62;
    const pack = s.pack ?? 1;
    const spacing = (s.spacing ?? 0.82) * pack;
    const pitch = 0.8 * pack;
    const wave = s.wave ?? 5;
    const align = s.align ?? 0.5;
    const n0 = rng.next() * 200;
    const n1 = rng.next() * 200;
    // Gaps where the noise is lowest: dry 0.3 leaves roughly 30% of the stroke bare.
    const dryCut = s.dry ? 0.29 + 0.36 * clamp(s.dry) : -1;
    let placed = 0;
    let k = 1;
    let d = s.size * spacing * rng.next() * 0.5;
    const outer = this.cut;
    this.cut = s.keep ? rng.range(0.08, 0.75) : -1;
    while (d <= L) {
      while (k < n - 1 && cum[k] < d) k++;
      const seg = cum[k] - cum[k - 1] || 1e-12;
      const f = clamp((d - cum[k - 1]) / seg);
      const ax = path[k - 1][0];
      const ay = path[k - 1][1];
      const tx = (path[k][0] - ax) / seg;
      const ty = (path[k][1] - ay) / seg;
      const x = ax + (path[k][0] - ax) * f;
      const y = ay + (path[k][1] - ay) * f;
      const t = d / L;
      let w = Math.max(0, taper(t));
      w = w * (1 - noi) + w * noi * 2.1 * this.noise.noise(d / (wave * s.size), n0);
      const press = clamp(w, 0, 1.15);
      const size = s.size * (pmin + (1 - pmin) * Math.min(1, press)) * rng.range(0.94, 1.06);
      if (!(dryCut > 0 && this.noise.noise(d / (2.6 * s.size), n1) < dryCut)) {
        const tone = s.tone * (0.42 + 0.58 * Math.min(1, press)) * rng.range(0.9, 1.08);
        let rot = 0;
        if (s.follow) {
          let a = Math.atan2(ty, tx);
          if (a > Math.PI / 2) a -= Math.PI;
          if (a < -Math.PI / 2) a += Math.PI;
          rot = a * s.follow;
        }
        const rows = s.width ? Math.max(1, Math.round((s.width * press) / (pitch * s.size))) : 1;
        for (let r = 0; r < rows; r++) {
          const off = (r - (rows - 1) * align) * pitch * s.size + rng.range(-0.1, 0.1) * s.size * (align < 0.5 && r === 0 ? 0.3 : 1);
          // Rows slip against each other at random, so no lattice forms between them.
          const along = rows > 1 ? rng.range(-0.45, 0.45) * spacing * size : 0;
          const px = x + tx * along - ty * off;
          const py = y + ty * along + tx * off;
          if (this.put(s, rng, px, py, size * (rows > 1 ? rng.range(0.9, 1.04) : 1), tone, rot)) placed++;
        }
      }
      // Uneven steps, so a row never falls into step with its neighbours the way a line
      // of type does; with steady ones the parallel strokes of a texture read as a print.
      d += size * spacing * rng.range(0.85, 1.3);
    }
    this.cut = outer;
    return placed;
  }

  /** A soft wash along a path, stopping at nearer forms. */
  wash(path: readonly P[], ch: Ch, amount: number, radius: number, depth: number, owner?: number, taper: (t: number) => number = (t) => Math.sin(Math.PI * t)): void {
    const L = pathLength(path);
    if (L <= 0) return;
    const step = radius * 0.7;
    let d = 0;
    let k = 1;
    const cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    while (d <= L) {
      while (k < path.length - 1 && cum[k] < d) k++;
      const seg = cum[k] - cum[k - 1] || 1e-12;
      const f = clamp((d - cum[k - 1]) / seg);
      const x = path[k - 1][0] + (path[k][0] - path[k - 1][0]) * f;
      const y = path[k - 1][1] + (path[k][1] - path[k - 1][1]) * f;
      this.world.dab(ch, x, y, radius, amount * taper(d / L), depth, owner);
      d += step;
    }
  }

  /**
   * Fill a region with scattered characters, spaced by ink density (dark areas pack
   * tight, light areas stay sparse), for needle clumps, foliage and mist.
   */
  scatter(
    box: { x0: number; y0: number; x1: number; y1: number },
    s: Stroke,
    rng: Rng,
    density: (x: number, y: number) => number,
    tries = 2.5,
    toneAt: (x: number, y: number, d: number) => number = (_x, _y, d) => s.tone * (0.5 + 0.5 * Math.min(1, d)),
  ): number {
    const r0 = s.size * 0.36;
    const area = (box.x1 - box.x0) * (box.y1 - box.y0);
    const darts = Math.ceil((area / (Math.PI * r0 * r0)) * tries);
    let placed = 0;
    const placer = s.air ? this.air : this.solid;
    for (let i = 0; i < darts; i++) {
      const x = box.x0 + (box.x1 - box.x0) * rng.next();
      const y = box.y0 + (box.y1 - box.y0) * rng.next();
      const dn = density(x, y);
      if (!(dn > 0.05)) continue;
      const size = s.size * rng.range(0.9, 1.08);
      const r = (0.36 * size) / Math.sqrt(Math.min(dn, 1.4));
      if (!placer.fits(x, y, r)) continue;
      let tone = toneAt(x, y, dn);
      if (s.keep) tone *= s.keep(x, y);
      if (tone < 0.025) continue;
      if (this.held.length && this.isHeld(x, y)) continue;
      if (s.owner !== undefined && this.world.ownerAt(x, y) !== s.owner) continue;
      if (!s.ignoreCover && this.world.hidden(x, y, 0.3 * size, s.depth)) continue;
      placer.add(x, y, r);
      const m = s.motion?.(rng, x, y);
      const jitter = ((rng.next() * 2 - 1) * (s.jitter ?? 4) * Math.PI) / 180;
      this.add({
        x, y, size, tone, char: m?.char ?? s.chars(rng, x, y), element: s.element, part: s.part, depth: s.depth,
        blur: s.blur ?? 0, rot: jitter, anim: m?.anim ?? Anim.Static, p: m?.p ?? [0, 0, 0, 0], paint: s.paint ?? Paint.Ink,
      }, rng, 0);
      placed++;
    }
    return placed;
  }
}
