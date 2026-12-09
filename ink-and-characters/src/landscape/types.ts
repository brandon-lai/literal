export const W = 1;
export const H = 16 / 9;
/** Samples in Landmarks.fallPath; the vertex shader declares a uniform array of this length. */
export const FALL_SAMPLES = 32;

export type ElementId =
  | 'mountain' | 'cliff' | 'river' | 'waterfall' | 'mist' | 'cloud' | 'pine'
  | 'moss' | 'pavilion' | 'boat' | 'fisherman' | 'moon' | 'bird' | 'seal' | 'inscription';

/** How a glyph moves. Every motion is a pure function of time (see anim.ts and the vertex shader). */
export const Anim = { Static: 0, Drift: 1, Stream: 2, Shimmer: 3, Bob: 4, Fly: 5 } as const;
export type Anim = (typeof Anim)[keyof typeof Anim];

/** What the glyph is painted with. Paper lifts the ink (the waterfall); cinnabar is the seal. */
export const Paint = { Ink: 0, Paper: 1, Cinnabar: 2 } as const;
export type Paint = (typeof Paint)[keyof typeof Paint];

export interface Glyph {
  x: number;
  y: number;
  /** Em size in world units (the painting is 1 wide and 16/9 tall). */
  size: number;
  rot: number;
  char: string;
  element: ElementId;
  /** Where in the picture: 'main-peak', 'far-range', 'foreground-rock' and so on. */
  part: string;
  /** Ink opacity, 0 to 1. */
  tone: number;
  /** Softening in screen pixels at full view; the shader caps it. */
  blur: number;
  /** Halo strength, 0 to 1, from how much ink sits around the glyph. */
  bleed: number;
  /** Seconds into the opening bloom when this glyph's ink lands. */
  birth: number;
  /** Depth from 0 (farthest) to 1 (nearest). */
  depth: number;
  anim: Anim;
  p: [number, number, number, number];
  paint: Paint;
  /** Drawn from the character's emboldened cell (the 山 the reel's zoom lands on). */
  bold?: boolean;
}

export interface Landmarks {
  /**
   * Where the reel's zoom lands: the centre of a dense patch of 山 on the main peak's
   * shaded flank, the em size of its characters, and `frame`, the width of painting the
   * held view shows along its shorter side.
   */
  hero: { x: number; y: number; size: number; frame: number };
  waterfall: { x0: number; y0: number; x1: number; y1: number };
  /** The fall's centre line, sampled evenly from y0 to y1, so streaming glyphs can follow it. */
  fallPath: { y0: number; y1: number; xs: number[] };
  /** Where the river comes out from behind the island below the mist. */
  riverHead: { x: number; y: number };
  boat: { x: number; y: number };
  seal: { x: number; y: number; size: number; rot: number };
}

/** A single-texture image: RGBA for the wash, one byte a texel for depth. */
export interface Raster {
  w: number;
  h: number;
  data: Uint8Array;
}

export interface Scene {
  seed: string;
  glyphs: Glyph[];
  landmarks: Landmarks;
  /** Soft washes in four channels (ink, rock, earth, cool) that the palette colours. */
  wash: Raster;
  /** Depth of the frontmost form at each texel, 0 to 255, for characters that move. */
  occ: Raster;
}
