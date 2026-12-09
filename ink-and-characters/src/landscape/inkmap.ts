import { inkArea, inkFringe } from './brush';
import { Anim, Paint, type Glyph } from './types';

/**
 * How dark the ink lies over a window of the painting, from the characters set so far.
 * Each character's ink, with the halo it bleeds, is spread evenly over its em square, and
 * ink that overlaps combines as it does on paper, 1 − Π(1 − a). At full view, where a character is a pixel
 * or two across, this is the tone the eye sees. Means over boxes come from a
 * summed-area table.
 */
export class InkMap {
  readonly nx: number;
  readonly ny: number;
  /** Optical depth of each cell, −ln(1 − darkness), row by row. */
  readonly depth: Float32Array;
  private readonly sat: Float64Array;

  constructor(
    glyphs: readonly Glyph[],
    readonly x0: number,
    readonly y0: number,
    x1: number,
    y1: number,
    readonly cell: number,
    only: (g: Glyph) => boolean = () => true,
  ) {
    const nx = (this.nx = Math.max(1, Math.ceil((x1 - x0) / cell)));
    const ny = (this.ny = Math.max(1, Math.ceil((y1 - y0) / cell)));
    const depth = (this.depth = new Float32Array(nx * ny));
    for (const g of glyphs) {
      // Mist, cloud and birds move, so they are not part of any one place's tone.
      if (g.paint !== Paint.Ink || g.anim === Anim.Drift || g.anim === Anim.Fly || !only(g)) continue;
      const h = g.size / 2;
      const gx0 = (g.x - h - x0) / cell;
      const gx1 = (g.x + h - x0) / cell;
      const gy0 = (g.y - h - y0) / cell;
      const gy1 = (g.y + h - y0) / cell;
      if (gx1 <= 0 || gy1 <= 0 || gx0 >= nx || gy0 >= ny) continue;
      const v = -Math.log(1 - Math.min(0.95, g.tone * (inkArea(g.char, g.bold) + g.bleed * inkFringe(g.char, g.bold))));
      for (let iy = Math.max(0, Math.floor(gy0)); iy < Math.min(ny, Math.ceil(gy1)); iy++) {
        const oy = Math.min(iy + 1, gy1) - Math.max(iy, gy0);
        for (let ix = Math.max(0, Math.floor(gx0)); ix < Math.min(nx, Math.ceil(gx1)); ix++) {
          depth[iy * nx + ix] += v * oy * (Math.min(ix + 1, gx1) - Math.max(ix, gx0));
        }
      }
    }
    const w = nx + 1;
    const sat = (this.sat = new Float64Array(w * (ny + 1)));
    for (let iy = 0; iy < ny; iy++) {
      let row = 0;
      for (let ix = 0; ix < nx; ix++) {
        row += 1 - Math.exp(-depth[iy * nx + ix]);
        sat[(iy + 1) * w + ix + 1] = sat[iy * w + ix + 1] + row;
      }
    }
  }

  /** Mean darkness over the square centred on (x, y) with half-side h, within the window. */
  mean(x: number, y: number, h: number): number {
    const c = this.cell;
    const ix0 = Math.max(0, Math.min(this.nx, Math.round((x - h - this.x0) / c)));
    const ix1 = Math.max(0, Math.min(this.nx, Math.round((x + h - this.x0) / c)));
    const iy0 = Math.max(0, Math.min(this.ny, Math.round((y - h - this.y0) / c)));
    const iy1 = Math.max(0, Math.min(this.ny, Math.round((y + h - this.y0) / c)));
    const n = (ix1 - ix0) * (iy1 - iy0);
    if (n <= 0) return 0;
    const w = this.nx + 1;
    const s = this.sat;
    return (s[iy1 * w + ix1] - s[iy0 * w + ix1] - s[iy1 * w + ix0] + s[iy0 * w + ix0]) / n;
  }

  /** Mean darkness over a disc, taken as the square of the same area. */
  disc(x: number, y: number, r: number): number {
    return this.mean(x, y, (r * Math.sqrt(Math.PI)) / 2);
  }
}
