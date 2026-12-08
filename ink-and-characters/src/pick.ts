import { pose } from './landscape/anim';
import { smoothstep } from './landscape/noise';
import { Anim, Paint, type Glyph, type Landmarks, type Raster } from './landscape/types';

/**
 * The glyph under a point, for hover and tap. Mirrors what the shader shows at time t:
 * the glyph's pose, whether its ink has landed, and how visible it is. Among glyphs
 * whose em box holds the point, the most visible wins, so faint mist over a dark peak
 * still reports the peak. With none, the nearest within `slop` world units.
 */
export function pick(
  glyphs: readonly Glyph[],
  lm: Landmarks,
  t: number,
  bloom: number,
  sealAlpha: number,
  wx: number,
  wy: number,
  slop: number,
  occ?: Raster,
): number {
  let inside = -1;
  let insideVis = 0;
  let near = -1;
  let nearDist = slop;
  for (let i = glyphs.length - 1; i >= 0; i--) {
    const g = glyphs[i];
    // Glyphs that travel (drift, stream, fly) need their pose; the rest stay within a
    // glyph or so of home, which rules most of them out cheaply.
    const travels = g.anim === Anim.Drift || g.anim === Anim.Stream || g.anim === Anim.Fly;
    const reach = g.size + slop;
    if (!travels && (Math.abs(wx - g.x) > reach || Math.abs(wy - g.y) > reach)) continue;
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
