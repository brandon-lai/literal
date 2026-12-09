import { pose } from './landscape/anim';
import { smoothstep } from './landscape/noise';
import { Anim, H, Paint, W, type Landmarks, type Raster } from './landscape/types';
import { FLOATS, type GlyphTable } from './render/packed';

/**
 * The glyph under a point, for hover and tap. Mirrors what the shader shows at time t:
 * the glyph's pose, whether its ink has landed, how visible it is, and the paper's edge,
 * where the shader clips every glyph. Among glyphs whose em box holds the point, the most
 * visible wins, so faint mist over a dark peak still reports the peak. With none, the
 * nearest within `slop` world units. Off the paper there is nothing to name.
 */
export function pick(
  glyphs: GlyphTable,
  lm: Landmarks,
  t: number,
  bloom: number,
  sealAlpha: number,
  wx: number,
  wy: number,
  slop: number,
  occ?: Raster,
): number {
  if (wx < 0 || wx > W || wy < 0 || wy > H) return -1;
  let inside = -1;
  let insideVis = 0;
  let near = -1;
  let nearDist = slop;
  const d = glyphs.packed.inst;
  for (let i = glyphs.length - 1; i >= 0; i--) {
    // Glyphs that travel (drift, stream, fly) need their pose; the rest stay within a
    // glyph or so of home, which rules most of them out cheaply, straight from the numbers.
    const o = i * FLOATS;
    const anim = d[o + 13];
    const travels = anim === Anim.Drift || anim === Anim.Stream || anim === Anim.Fly;
    const reach = d[o + 2] + slop;
    if (!travels && (Math.abs(wx - d[o]) > reach || Math.abs(wy - d[o + 1]) > reach)) continue;
    const g = glyphs.get(i)!;
    const landed = g.paint === Paint.Cinnabar ? sealAlpha : smoothstep(g.birth, g.birth + 0.45, bloom);
    const p = pose(g, t, lm, occ);
    const vis = g.tone * p.alpha * landed;
    if (vis < 0.06) continue;
    const dx = wx - p.x;
    const dy = wy - p.y;
    const c = Math.cos(p.rot);
    const s = Math.sin(p.rot);
    const lx = dx * c + dy * s;
    const ly = -dx * s + dy * c;
    const half = g.size * 0.5;
    // A glyph wholly off the paper is clipped away, though its box may be within slop.
    const ext = half * (Math.abs(c) + Math.abs(s));
    if (p.x + ext <= 0 || p.x - ext >= W || p.y + ext <= 0 || p.y - ext >= H) continue;
    const out = Math.max(Math.abs(lx) - half, Math.abs(ly) - half, 0);
    if (out === 0) {
      if (vis > insideVis + 0.05) {
        inside = i;
        insideVis = vis;
      }
    } else if (out < nearDist) {
      near = i;
      nearDist = out;
    }
  }
  return inside >= 0 ? inside : near;
}
