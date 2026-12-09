import atlasMeta from '../data/glyphs.json';
import { Rng } from '../landscape/rng';
import { FALL_SAMPLES, H, type Landmarks } from '../landscape/types';
import { SHIMMER } from '../landscape/rows';
import { arrayTexture, program, uniforms, type Uniforms } from './gl';
import { FLOATS, LAYERS, layer, sealGlyph, writeGlyph, type Packed } from './packed';
import { FULLSCREEN_VS, GLYPH_FS, GLYPH_VS, PAPER_FS, SEAL_FS, SEAL_VS, WASH_FS } from './shaders';
import { DEFAULT_WASH, filterOf, palette, WASHES, type WashKey } from './palette';

/** Where the camera is, in drawing-buffer pixels. */
export interface View {
  cx: number;
  cy: number;
  /** Drawing-buffer pixels per world unit. */
  scale: number;
  /** Magnification over the full view; drives the atmospheric softening. */
  zoom: number;
  width: number;
  height: number;
}

export interface Frame {
  /** Motion clock, seconds. */
  time: number;
  /** Seconds into the opening bloom. Glyphs whose birth is past this have landed. */
  bloom: number;
  seal: { alpha: number; scale: number; splash: number };
  /** Instance index of the hovered glyph, or -1. */
  hover: number;
}

const CELL_SCALE = atlasMeta.cell / atlasMeta.em;

// Each cell's exact mean coverage and halos, for the coverage texture's 1x1 mip level.
const coverMeans = Uint8Array.from(
  LAYERS.flatMap((l) => [
    ...(l.bold ? atlasMeta.bold[l.char as keyof typeof atlasMeta.bold] : atlasMeta.metrics[l.char as keyof typeof atlasMeta.metrics]).mean.map(Math.round),
    255,
  ]),
);

/** Enough of a scene to draw every pass once before the first painting arrives (see `warm`). */
const STAND_IN: Landmarks = {
  hero: { x: 0.5, y: H / 2, size: 0.01, frame: 0.1 },
  waterfall: { x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.6 },
  fallPath: { y0: 0.5, y1: 0.6, xs: Array.from({ length: FALL_SAMPLES }, () => 0.5) },
  riverHead: { x: 0.5, y: 1 },
  boat: { x: 0.5, y: 1.2 },
  seal: { x: 0.5, y: H / 2, size: 0.05, rot: 0 },
};

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private glyphProg: WebGLProgram;
  private paperProg: WebGLProgram;
  private washProg: WebGLProgram;
  private sealProg: WebGLProgram;
  private gu: Uniforms;
  private pu: Uniforms;
  private wu: Uniforms;
  private su: Uniforms;
  private vao: WebGLVertexArrayObject;
  private tri: WebGLVertexArrayObject;
  private instances: WebGLBuffer;
  private msdf: WebGLTexture;
  private cover: WebGLTexture;
  private washTex: WebGLTexture;
  private occTex: WebGLTexture;
  private count = 0;
  /** Whether the washes are laid, and in which palette. */
  washOn = true;
  wash: WashKey = DEFAULT_WASH;
  /** Whether the falls' characters deepen as they grow on screen (see GLYPH_VS). */
  fallsDeepen = true;
  private landmarks: Landmarks | null = null;
  private drops: Float32Array<ArrayBuffer> = new Float32Array(24);

  constructor(gl: WebGL2RenderingContext, msdf: ImageBitmap, cover: ImageBitmap) {
    this.gl = gl;
    this.glyphProg = program(gl, GLYPH_VS, GLYPH_FS);
    this.paperProg = program(gl, FULLSCREEN_VS, PAPER_FS);
    this.washProg = program(gl, FULLSCREEN_VS, WASH_FS);
    this.sealProg = program(gl, SEAL_VS, SEAL_FS);
    this.gu = uniforms(gl, this.glyphProg);
    this.pu = uniforms(gl, this.paperProg);
    this.wu = uniforms(gl, this.washProg);
    this.su = uniforms(gl, this.sealProg);
    this.msdf = arrayTexture(gl, msdf, atlasMeta.cell, false);
    this.cover = arrayTexture(gl, cover, atlasMeta.cell, true, coverMeans);
    this.washTex = plainTexture(gl);
    this.occTex = plainTexture(gl);

    this.tri = gl.createVertexArray()!;
    gl.bindVertexArray(this.tri);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const corners = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.instances = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, FLOATS * 4, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }
    gl.bindVertexArray(null);
  }

  /** Upload a packed scene: its glyphs (the seal's last, so instance indices match), washes and depth. */
  setScene(p: Packed): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, p.inst, gl.STATIC_DRAW);
    this.count = p.inst.length / FLOATS;
    this.landmarks = p.landmarks;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, this.washTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, p.wash.w, p.wash.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, p.wash.data);
    gl.bindTexture(gl.TEXTURE_2D, this.occTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, p.occ.w, p.occ.h, 0, gl.RED, gl.UNSIGNED_BYTE, p.occ.data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    this.drops = splash(p.seed);
  }

  /**
   * Build every pass's GPU pipeline now: draw each pass once into one pixel with a stand-in
   * glyph, then wait for the GPU. A program's first draw builds its pipeline, 30 to 120 ms
   * on a Mac, which would otherwise land in the bloom or the take. Call it once, before the
   * first painting arrives; the next full frame covers the pixel.
   */
  warm(): void {
    if (this.landmarks) return;
    const gl = this.gl;
    const one = new Float32Array(FLOATS);
    writeGlyph(one, 0, sealGlyph(STAND_IN));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, one, gl.STATIC_DRAW);
    this.count = 1;
    this.landmarks = STAND_IN;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    const washOn = this.washOn;
    this.washOn = true;
    this.draw(
      { cx: 0.5, cy: H / 2, scale: Math.min(w, h / H), zoom: 1, width: w, height: h },
      { time: 0, bloom: 1e6, seal: { alpha: 1, scale: 1, splash: 1 }, hover: -1 },
    );
    this.washOn = washOn;
    gl.disable(gl.SCISSOR_TEST);
    gl.finish();
    this.count = 0;
    this.landmarks = null;
  }

  draw(view: View, frame: Frame): void {
    const gl = this.gl;
    const lm = this.landmarks;
    gl.viewport(0, 0, view.width, view.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // Paper and mount, opaque.
    gl.disable(gl.BLEND);
    gl.useProgram(this.paperProg);
    gl.bindVertexArray(this.tri);
    const pu = this.pu;
    gl.uniform2f(pu.uCenter, view.cx, view.cy);
    gl.uniform1f(pu.uScale, view.scale);
    gl.uniform2f(pu.uViewport, view.width, view.height);
    gl.uniform3fv(pu.uPaper, palette.paper);
    gl.uniform3fv(pu.uMount, palette.mount);
    gl.uniform1f(pu.uH, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!lm) return;

    // Washes, glazed over the paper.
    if (this.washOn) {
      const pal = WASHES[this.wash];
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.DST_COLOR, gl.ZERO);
      gl.useProgram(this.washProg);
      const wu = this.wu;
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.washTex);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.occTex);
      gl.uniform1i(wu.uWash, 2);
      gl.uniform1i(wu.uOcc, 3);
      gl.uniform2f(wu.uCenter, view.cx, view.cy);
      gl.uniform1f(wu.uScale, view.scale);
      gl.uniform2f(wu.uViewport, view.width, view.height);
      gl.uniform1f(wu.uH, H);
      gl.uniform1f(wu.uBloom, frame.bloom);
      gl.uniform3fv(wu.uInkF, filterOf(pal.ink));
      gl.uniform3fv(wu.uRockF, filterOf(pal.rock));
      gl.uniform3fv(wu.uRockHighF, filterOf(pal.rockHigh));
      gl.uniform3fv(wu.uEarthF, filterOf(pal.earth));
      gl.uniform3fv(wu.uCoolF, filterOf(pal.cool));
      gl.uniform4fv(wu.uK, pal.k);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Glyphs, premultiplied, back to front.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.glyphProg);
    gl.bindVertexArray(this.vao);
    const u = this.gu;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.msdf);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.cover);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.occTex);
    gl.uniform1i(u.uMsdf, 0);
    gl.uniform1i(u.uCover, 1);
    gl.uniform1i(u.uOcc, 3);
    gl.uniform2f(u.uCenter, view.cx, view.cy);
    gl.uniform1f(u.uScale, view.scale);
    gl.uniform2f(u.uViewport, view.width, view.height);
    gl.uniform1f(u.uZoom, view.zoom);
    gl.uniform1f(u.uTime, frame.time);
    gl.uniform1f(u.uBloom, frame.bloom);
    gl.uniform1f(u.uDeepen, this.fallsDeepen ? 1 : 0);
    gl.uniform1fv(u.uFallX, lm.fallPath.xs);
    gl.uniform2f(u.uFallY, lm.fallPath.y0, lm.fallPath.y1);
    gl.uniform3f(u.uShimmer, layer(SHIMMER[0]), layer(SHIMMER[1]), layer(SHIMMER[2]));
    gl.uniform1i(u.uHover, frame.hover);
    gl.uniform2f(u.uSeal, frame.seal.alpha, frame.seal.scale);
    gl.uniform1f(u.uCellScale, CELL_SCALE);
    gl.uniform1f(u.uEmTexels, atlasMeta.em);
    gl.uniform1f(u.uPxRange, atlasMeta.pxRange);
    gl.uniform3fv(u.uInk, palette.ink);
    gl.uniform3fv(u.uPaper, palette.paper);
    gl.uniform3fv(u.uCinnabar, palette.cinnabar);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);

    // The seal's border and splash.
    if (frame.seal.alpha > 0) {
      gl.useProgram(this.sealProg);
      gl.bindVertexArray(this.tri);
      const su = this.su;
      gl.uniform2f(su.uCenter, view.cx, view.cy);
      gl.uniform1f(su.uScale, view.scale);
      gl.uniform2f(su.uViewport, view.width, view.height);
      gl.uniform4f(su.uSealBox, lm.seal.x, lm.seal.y, lm.seal.size, lm.seal.rot);
      gl.uniform1f(su.uStampScale, frame.seal.scale);
      gl.uniform1f(su.uAlpha, frame.seal.alpha);
      gl.uniform1f(su.uSplash, frame.seal.splash);
      gl.uniform4fv(su.uDrops, this.drops);
      gl.uniform3fv(su.uCinnabar, palette.cinnabar);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindVertexArray(null);
  }
}

/** A linear-filtered 2D texture, clamped at the edges, filled when a scene arrives. */
function plainTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('createTexture failed');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/** A few droplets squeezed out where the seal hit, mostly off one corner, in seal units. */
function splash(seed: string): Float32Array<ArrayBuffer> {
  const rng = new Rng(seed, 'seal-splash');
  const out = new Float32Array(24);
  const corner = rng.int(4);
  const cx = corner & 1 ? 0.5 : -0.5;
  const cy = corner & 2 ? 0.5 : -0.5;
  for (let i = 0; i < 6; i++) {
    const big = i === 0;
    const ang = Math.atan2(cy, cx) + rng.range(-0.7, 0.7);
    const dist = big ? rng.range(0.04, 0.1) : rng.range(0.1, 0.3);
    out.set([cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, big ? rng.range(0.03, 0.045) : rng.range(0.008, 0.02), 0], i * 4);
  }
  return out;
}

