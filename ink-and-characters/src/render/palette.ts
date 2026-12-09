/*
 * The painting's three materials and the wall around it, as sRGB triplets for the
 * shaders. They mirror --painting-paper, --painting-ink, --seal and --wall in
 * styles/tokens.css; the PRD gives paper around #F2EAD8, ink from #111, and seal red
 * around #B22222. The wall is paper-900, oklch(21.5% 0.008 86.9).
 */
function hex(h: string): Float32Array {
  const n = parseInt(h.slice(1), 16);
  return new Float32Array([(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]);
}

export const palette = {
  paper: hex('#f2ead8'),
  ink: hex('#111111'),
  cinnabar: hex('#b22222'),
  mount: hex('#1b1915'),
};

/*
 * Washes. The scene lays four channels of soft wash (ink, the rock of a mountain's
 * body, the earth at its foot, and cool for distance, water and needles); a palette
 * says what pigment each channel is. A pigment is the colour fully loaded paper would
 * take, and it glazes: washes multiply over the paper and each other, the way thin
 * watercolour does. `rockHigh` is the rock pigment near the top of the painting, for
 * palettes that grade the mountains from one mineral to another.
 */
export interface WashPalette {
  name: string;
  /** The medium, as a museum label gives it. */
  medium: string;
  ink: string;
  rock: string;
  rockHigh: string;
  earth: string;
  cool: string;
  /** Strength of each channel: ink, rock, earth, cool. */
  k: [number, number, number, number];
}

export const WASHES = {
  /** Ink only (水墨): every channel a grey of the same ink. */
  a: { name: 'ink', medium: 'Ink on paper', ink: '#3b3936', rock: '#8e8a83', rockHigh: '#8e8a83', earth: '#a29d95', cool: '#7f8386', k: [1, 0.5, 0.45, 0.55] },
  /** Light crimson (淺絳): ochre and burnt sienna on the rock, indigo in the distance. */
  b: { name: 'light colour', medium: 'Ink and light colour on paper', ink: '#3b3936', rock: '#c9a26c', rockHigh: '#c9a26c', earth: '#a8754a', cool: '#5d7386', k: [1, 0.75, 0.75, 0.7] },
  /** Blue-green (青綠): azurite on the peaks, malachite below, ochre at the feet. */
  c: { name: 'blue-green', medium: 'Ink and mineral colour on paper', ink: '#3b3936', rock: '#5fa08a', rockHigh: '#3d6e9e', earth: '#c49a5a', cool: '#4f8a86', k: [1, 0.85, 0.75, 0.75] },
} as const satisfies Record<string, WashPalette>;

export type WashKey = keyof typeof WASHES;
/** C ships as the default while Brandon chooses; ?palette=a and ?palette=b switch to the others. */
export const DEFAULT_WASH: WashKey = 'c';

/** A pigment as the filter it applies to the paper: its colour over the paper's, per channel. */
export function filterOf(pigment: string): Float32Array {
  const c = hex(pigment);
  return c.map((v, i) => Math.min(1, v / palette.paper[i]));
}
