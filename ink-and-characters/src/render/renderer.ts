import atlasMeta from '../data/glyphs.json';
import { Rng } from '../landscape/rng';
import { H, Paint, type Glyph, type Landmarks, type Scene } from '../landscape/types';
import { SHIMMER } from '../landscape/compose';
import { arrayTexture, program, uniforms, type Uniforms } from './gl';
import { FULLSCREEN_VS, GLYPH_FS, GLYPH_VS, PAPER_FS, SEAL_FS, SEAL_VS } from './shaders';
import { palette } from './palette';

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

const FLOATS = 16;
const CELL_SCALE = atlasMeta.cell / atlasMeta.em;
const SEAL_GLYPH = 0.74;

const layerOf = new Map(atlasMeta.chars.map((c, i) => [c, i] as const));
// Each cell's exact mean coverage and halos, for the coverage texture's 1x1 mip level.
const coverMeans = Uint8Array.from(
  atlasMeta.chars.flatMap((c) => [...atlasMeta.metrics[c as keyof typeof atlasMeta.metrics].mean.map(Math.round), 255]),
);

export function layer(char: string): number {
  const i = layerOf.get(char);
  if (i === undefined) throw new Error(`no atlas cell for ${char}`);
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

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private glyphProg: WebGLProgram;
  private paperProg: WebGLProgram;
  private sealProg: WebGLProgram;
  private gu: Uniforms;
  private pu: Uniforms;
  private su: Uniforms;
  private vao: WebGLVertexArrayObject;
  private tri: WebGLVertexArrayObject;
  private instances: WebGLBuffer;
  private msdf: WebGLTexture;
  private cover: WebGLTexture;
  private count = 0;
  private landmarks: Landmarks | null = null;
  private drops: Float32Array<ArrayBuffer> = new Float32Array(24);

  constructor(gl: WebGL2RenderingContext, msdf: ImageBitmap, cover: ImageBitmap) {
    this.gl = gl;
    this.glyphProg = program(gl, GLYPH_VS, GLYPH_FS);
    this.paperProg = program(gl, FULLSCREEN_VS, PAPER_FS);
    this.sealProg = program(gl, SEAL_VS, SEAL_FS);
    this.gu = uniforms(gl, this.glyphProg);
    this.pu = uniforms(gl, this.paperProg);
    this.su = uniforms(gl, this.sealProg);
    this.msdf = arrayTexture(gl, msdf, atlasMeta.cell, false);
    this.cover = arrayTexture(gl, cover, atlasMeta.cell, true, coverMeans);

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

  /** Upload a scene. The seal's glyph is appended, so instance indices match `drawn`. */
  setScene(scene: Scene): Glyph[] {
    const drawn = [...scene.glyphs, sealGlyph(scene.landmarks)];
    const data = new Float32Array(drawn.length * FLOATS);
    drawn.forEach((g, i) => {
      const o = i * FLOATS;
      data.set([g.x, g.y, g.size, g.rot], o);
      data.set(g.p, o + 4);
      data.set([g.tone, g.blur, g.bleed, g.birth], o + 8);
      data.set([layer(g.char), g.anim, g.paint, g.depth], o + 12);
    });
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    this.count = drawn.length;
    this.landmarks = scene.landmarks;
    this.drops = splash(scene.seed);
    return drawn;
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
    gl.uniform1i(u.uMsdf, 0);
    gl.uniform1i(u.uCover, 1);
    gl.uniform2f(u.uCenter, view.cx, view.cy);
    gl.uniform1f(u.uScale, view.scale);
    gl.uniform2f(u.uViewport, view.width, view.height);
    gl.uniform1f(u.uZoom, view.zoom);
    gl.uniform1f(u.uTime, frame.time);
    gl.uniform1f(u.uBloom, frame.bloom);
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

