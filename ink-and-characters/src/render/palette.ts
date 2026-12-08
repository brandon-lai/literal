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
