import monoUrl from './assets/mono-msdf.png';
import mono from './data/mono.json';
import type { Ramp } from './cloud';
import type { Atlas } from './render/stage';

export type GlyphSet = 'mono' | 'cjk';

export interface Glyphs {
  set: GlyphSet;
  atlas: Atlas;
  ramp: Ramp;
  /** Characters of the ramp, darkest first, for the text alternative and the About panel. */
  rampChars: string;
  strays: number[];
}

async function bitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`atlas ${res.status}`);
  // The atlas holds distances, not colours: no colour management, no premultiplying.
  return createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

export async function loadMono(): Promise<Glyphs> {
  const image = await bitmap(monoUrl);
  const index = (c: string) => mono.chars.indexOf(c);
  return {
    set: 'mono',
    atlas: {
      image,
      size: [image.width, image.height],
      grid: mono.grid,
      pitch: mono.pitch as [number, number],
      box: [mono.pad, mono.pad, mono.cell[0], mono.cell[1]],
      pxRange: mono.pxRange,
    },
    ramp: { glyphs: [...mono.ramp].map(index) },
    rampChars: mono.ramp,
    strays: [...mono.strays].map(index),
  };
}

/*
 * The optional glyph set: the Chinese characters from Demo 1, copied from its built atlas.
 * Each sits square in its em box; the quad keeps the cell's 0.77 aspect, so the box is
 * widened to the em and lengthened top and bottom, and the shader clips it to the glyph's
 * own atlas cell.
 */
export async function loadCjk(): Promise<Glyphs> {
  const [{ default: url }, { default: meta }] = await Promise.all([
    import('./assets/cjk/msdf.png'),
    import('./assets/cjk/glyphs.json'),
  ]);
  const image = await bitmap(url);
  const cell = meta.cell;
  const em = meta.emBox.size * cell;
  const left = meta.emBox.left * cell;
  const top = meta.emBox.top * cell;
  const aspect = (mono.cell[0] / mono.cell[1]);
  const h = em / aspect;
  const chars = meta.chars as string[];
  const metrics = meta.metrics as Record<string, { area: number }>;
  const byInk = [...chars].sort((a, b) => metrics[a].area - metrics[b].area);
  // Ten steps from the lightest character to the densest, evenly by ink.
  const lo = metrics[byInk[0]].area;
  const hi = metrics[byInk[byInk.length - 1]].area;
  const ramp: string[] = [];
  for (let s = 0; s < 10; s++) {
    const want = lo + ((hi - lo) * s) / 9;
    let best = byInk[0];
    for (const c of byInk) if (Math.abs(metrics[c].area - want) < Math.abs(metrics[best].area - want) && !ramp.includes(c)) best = c;
    if (!ramp.includes(best)) ramp.push(best);
  }
  return {
    set: 'cjk',
    atlas: {
      image,
      size: [image.width, image.height],
      grid: 1,
      pitch: [cell, cell],
      box: [left, top - (h - em) / 2, em, h],
      pxRange: meta.pxRange,
    },
    ramp: { glyphs: ramp.map((c) => chars.indexOf(c)) },
    rampChars: ramp.join(''),
    strays: chars.map((_, i) => i),
  };
}
