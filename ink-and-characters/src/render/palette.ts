/*
 * The painting's three materials, as sRGB triplets for the shaders. They mirror the
 * --paper, --ink and --cinnabar tokens in styles/tokens.css; the PRD gives paper
 * around #F2EAD8, ink from #111, and seal red around #B22222.
 */
function hex(h: string): Float32Array {
  const n = parseInt(h.slice(1), 16);
  return new Float32Array([(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]);
}

export const palette = {
  paper: hex('#f2ead8'),
  ink: hex('#111111'),
  cinnabar: hex('#b22222'),
  mount: hex('#2b3036'),
};
