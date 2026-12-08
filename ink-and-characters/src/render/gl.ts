/** Small WebGL2 helpers: compile, link, look up uniforms, upload atlas strips. */

export function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('createShader failed');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log}`);
  }
  return sh;
}

export function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram();
  if (!p) throw new Error('createProgram failed');
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`program link failed: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

export type Uniforms = Record<string, WebGLUniformLocation | null>;

export function uniforms(gl: WebGL2RenderingContext, p: WebGLProgram): Uniforms {
  const out: Uniforms = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, '');
    out[name] = gl.getUniformLocation(p, info.name);
  }
  return new Proxy(out, { get: (t, k: string) => t[k] ?? null });
}

/** Decode a PNG without colour management or premultiplication, so texel values are data. */
export async function loadBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const blob = await res.blob();
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

/**
 * Upload a vertical strip of square cells as a 2D texture array, one layer per cell.
 * WebGL2 slices a TexImageSource into layers of the given height, in order.
 *
 * `means` (RGBA per layer) replaces the 1x1 mip level. generateMipmap halves an odd size by
 * sampling rather than averaging: a 192 texel cell ends 6, 3, 1, and the 3 to 1 step keeps
 * only the centre texel, where a glyph's ink is. The smallest glyphs read that level, so
 * without the true mean they print several times too dark.
 */
export function arrayTexture(
  gl: WebGL2RenderingContext,
  strip: ImageBitmap,
  cell: number,
  mips: boolean,
  means?: Uint8Array,
): WebGLTexture {
  const layers = Math.round(strip.height / cell);
  const tex = gl.createTexture();
  if (!tex) throw new Error('createTexture failed');
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  const levels = mips ? Math.floor(Math.log2(cell)) + 1 : 1;
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, cell, cell, layers);
  gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, cell, cell, layers, gl.RGBA, gl.UNSIGNED_BYTE, strip);
  if (mips) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  if (mips && means) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, levels - 1, 0, 0, 0, 1, 1, layers, gl.RGBA, gl.UNSIGNED_BYTE, means);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/** FNV-1a over the drawing buffer, for comparing frames across runs. */
export function frameHash(gl: WebGL2RenderingContext): string {
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let a = 0x811c9dc5;
  let b = 0xcbf29ce4;
  for (let i = 0; i < px.length; i++) {
    a = Math.imul(a ^ px[i], 0x01000193) >>> 0;
    if ((i & 3) === 3) b = Math.imul(b ^ a, 0x01000193) >>> 0;
  }
  return `${w}x${h}:${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}
