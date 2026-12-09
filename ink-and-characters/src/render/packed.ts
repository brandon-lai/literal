import atlasMeta from '../data/glyphs.json';
import { Paint, type Anim, type ElementId, type Glyph, type Landmarks, type Raster, type Scene } from '../landscape/types';

/**
 * Floats per glyph in the renderer's instance buffer:
 * [x y size rot] [p0 p1 p2 p3] [tone blur bleed birth] [layer anim paint depth].
 */
export const FLOATS = 16;
const SEAL_GLYPH = 0.74;

/** The atlas's layers in order: the font's own cells, then the emboldened ones (see BOLD in tools/build_glyphs.py). */
export const LAYERS: readonly { char: string; bold: boolean }[] = [
  ...atlasMeta.chars.map((char) => ({ char, bold: false })),
  ...Object.keys(atlasMeta.bold).map((char) => ({ char, bold: true })),
];
const layerOf = new Map(LAYERS.map((l, i) => [`${l.bold ? 'bold:' : ''}${l.char}`, i] as const));

export function layer(char: string, bold = false): number {
  const i = layerOf.get(bold ? `bold:${char}` : char);
  if (i === undefined) throw new Error(`no atlas cell for ${bold ? 'bold ' : ''}${char}`);
  return i;
}

/** The seal's character, drawn as the scene's last instance so it lands on top. */
export function sealGlyph(lm: Landmarks): Glyph {
  const s = lm.seal;
  return {
    x: s.x, y: s.y, size: s.size * SEAL_GLYPH, rot: s.rot, char: '賴',
    element: 'seal', part: 'seal', tone: 0.94, blur: 0, bleed: 0, birth: 0, depth: 1,
    anim: 0, p: [0, 0, 0, 0], paint: Paint.Cinnabar,
  };
}

/** Write glyph `g` into instance `i` of `inst`. */
export function writeGlyph(inst: Float32Array, i: number, g: Glyph): void {
  const o = i * FLOATS;
  inst[o] = g.x;
  inst[o + 1] = g.y;
  inst[o + 2] = g.size;
  inst[o + 3] = g.rot;
  inst[o + 4] = g.p[0];
  inst[o + 5] = g.p[1];
  inst[o + 6] = g.p[2];
  inst[o + 7] = g.p[3];
  inst[o + 8] = g.tone;
  inst[o + 9] = g.blur;
  inst[o + 10] = g.bleed;
  inst[o + 11] = g.birth;
  inst[o + 12] = layer(g.char, g.bold);
  inst[o + 13] = g.anim;
  inst[o + 14] = g.paint;
  inst[o + 15] = g.depth;
}

/**
 * A composed scene as the worker hands it over. Every glyph lives in typed arrays that move
 * across without a copy, so a painting's arrival costs the page well under a millisecond.
 * Sent as tens of thousands of objects, it cost a 105 ms copy and a 40 ms unpacking on the
 * page's thread, a stutter in the opening bloom of the record take.
 */
export interface Packed {
  seed: string;
  landmarks: Landmarks;
  wash: Raster;
  occ: Raster;
  /** The renderer's instance data, FLOATS a glyph, with the seal's glyph last. */
  inst: Float32Array<ArrayBuffer>;
  /** Each glyph's element and part, as indices into `elements` and `parts`. */
  tags: Uint16Array<ArrayBuffer>;
  elements: ElementId[];
  parts: string[];
}

export function packScene(scene: Scene): Packed {
  const n = scene.glyphs.length + 1;
  const inst = new Float32Array(n * FLOATS);
  const tags = new Uint16Array(n * 2);
  const elements: ElementId[] = [];
  const parts: string[] = [];
  const elementAt = new Map<string, number>();
  const partAt = new Map<string, number>();
  const seal = sealGlyph(scene.landmarks);
  for (let i = 0; i < n; i++) {
    const g = i < n - 1 ? scene.glyphs[i] : seal;
    writeGlyph(inst, i, g);
    let e = elementAt.get(g.element);
    if (e === undefined) elementAt.set(g.element, (e = elements.push(g.element) - 1));
    let p = partAt.get(g.part);
    if (p === undefined) partAt.set(g.part, (p = parts.push(g.part) - 1));
    tags[i * 2] = e;
    tags[i * 2 + 1] = p;
  }
  return { seed: scene.seed, landmarks: scene.landmarks, wash: scene.wash, occ: scene.occ, inst, tags, elements, parts };
}

/** The buffers `postMessage` moves rather than copies. */
export function transfers(p: Packed): ArrayBuffer[] {
  return [p.inst.buffer, p.tags.buffer, p.wash.data.buffer as ArrayBuffer, p.occ.data.buffer as ArrayBuffer];
}

/**
 * A packed scene's glyphs, the seal's last, as the renderer draws them (positions and tones
 * rounded to the GPU's 32-bit floats). Hover reads the numbers straight from the typed
 * arrays; a `Glyph` object is built only for a glyph someone asks about.
 */
export class GlyphTable {
  readonly length: number;
  private readonly made: (Glyph | undefined)[] = [];
  private every: readonly Glyph[] | null = null;

  constructor(readonly packed: Packed) {
    this.length = packed.inst.length / FLOATS;
  }

  get(i: number): Glyph | undefined {
    if (!(i >= 0 && i < this.length)) return undefined;
    return (this.made[i] ??= this.make(i));
  }

  /** Every glyph as an object, built on first call: for tests and tools, not the page's own paths. */
  all(): readonly Glyph[] {
    if (!this.every) this.every = Object.freeze(Array.from({ length: this.length }, (_, i) => this.get(i)!));
    return this.every;
  }

  private make(i: number): Glyph {
    const d = this.packed.inst;
    const o = i * FLOATS;
    const cell = LAYERS[d[o + 12]];
    const g: Glyph = {
      x: d[o],
      y: d[o + 1],
      size: d[o + 2],
      rot: d[o + 3],
      char: cell.char,
      element: this.packed.elements[this.packed.tags[i * 2]],
      part: this.packed.parts[this.packed.tags[i * 2 + 1]],
      tone: d[o + 8],
      blur: d[o + 9],
      bleed: d[o + 10],
      birth: d[o + 11],
      depth: d[o + 15],
      anim: d[o + 13] as Anim,
      p: [d[o + 4], d[o + 5], d[o + 6], d[o + 7]],
      paint: d[o + 14] as Paint,
    };
    if (cell.bold) g.bold = true;
    return g;
  }
}
