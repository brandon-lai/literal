import {
  AdditiveBlending,
  BufferAttribute,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  NoColorSpace,
  NoToneMapping,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Vector3,
  WebGLRenderer,
  type IUniform,
} from 'three';
import { BloomEffect, EffectComposer, EffectPass, RenderPass } from 'postprocessing';
import { COLS, KEY_ASPECT, KEY_DIST, ROWS, TAKE, TAN_X, TAN_Y } from '../config';
import type { Cloud } from '../cloud';
import { cloudVertex, glyphFragment, strayVertex } from './shaders';
import type { Strays } from './strays';

export interface Atlas {
  image: ImageBitmap;
  size: [number, number];
  /** Glyph cells per atlas row. */
  grid: number;
  pitch: [number, number];
  /** The part of each pitch the quad maps to, in atlas pixels: x, y, width, height. */
  box: [number, number, number, number];
  pxRange: number;
}

/** Camera pose about the pivot at the origin: degrees of yaw and pitch, and distance. */
export interface Pose {
  yaw: number;
  pitch: number;
  dist: number;
}

export const KEY_POSE: Pose = { yaw: 0, pitch: 0, dist: KEY_DIST };

export function posePosition(p: Pose, out = new Vector3()): Vector3 {
  const y = (p.yaw * Math.PI) / 180;
  const x = (p.pitch * Math.PI) / 180;
  return out.set(Math.cos(x) * Math.sin(y), Math.sin(x), Math.cos(x) * Math.cos(y)).multiplyScalar(p.dist);
}

const KEY = new Vector3(0, 0, KEY_DIST);

export interface Look {
  bloom: number;
  threshold: number;
  fogAbs: number;
  fogStart: number;
  fogRel: number;
  /** Extra exposure for the scattered cloud, off-axis. It falls to 1 as the camera aligns. */
  gain: number;
  /** The most exposure added for pulling back past the key distance, off-axis. */
  away: number;
}

export const LOOK: Look = { bloom: 0.75, threshold: 0.5, fogAbs: 0.065, fogStart: 7, fogRel: 0.05, gain: 1.8, away: 1.8 };

export class Stage {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(36, KEY_ASPECT, 0.03, 200);
  private readonly scene = new Scene();
  private readonly composer: EffectComposer;
  private readonly bloom: BloomEffect;
  private readonly shared: Record<string, IUniform>;
  private readonly cloudMat: ShaderMaterial;
  private readonly strayMat: ShaderMaterial;
  private readonly cloudGeo = new InstancedBufferGeometry();
  private readonly strayGeo = new InstancedBufferGeometry();
  private capacity = 0;
  private texture: Texture | null = null;
  private readonly tmp = new Vector3();
  count = 0;
  /** Picture fade-in after a rebuild, 0..1. */
  arrive = 1;
  private gain: number;
  private away: number;

  constructor(canvas: HTMLCanvasElement, look: Look = LOOK) {
    this.gain = look.gain;
    this.away = look.away;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.setPixelRatio(1);

    const quad = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
    for (const geo of [this.cloudGeo, this.strayGeo]) {
      geo.setAttribute('position', new BufferAttribute(quad, 3));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
      geo.instanceCount = 0;
    }

    this.shared = {
      uTime: { value: 0 },
      uTake: { value: TAKE },
      uRight: { value: new Vector3(1, 0, 0) },
      uUp: { value: new Vector3(0, 1, 0) },
      uFogAbs: { value: look.fogAbs },
      uFogStart: { value: look.fogStart },
      uPxPerUnit: { value: 1000 },
      uBigPx: { value: 120 },
      uAtlas: { value: null },
      uAtlasSize: { value: [1, 1] },
      uGrid: { value: 1 },
      uPitch: { value: [1, 1] },
      uBox: { value: [0, 0, 1, 1] },
      uPxRange: { value: 4 },
    };
    const base = {
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: AdditiveBlending,
    };
    this.cloudMat = new ShaderMaterial({
      ...base,
      vertexShader: cloudVertex,
      fragmentShader: glyphFragment,
      uniforms: {
        ...this.shared,
        uHalf: { value: [TAN_X / COLS, TAN_Y / ROWS] },
        uFogRel: { value: look.fogRel },
        uAlign: { value: 1 },
        uGain: { value: 1 },
        uArrive: { value: 1 },
      },
    });
    this.strayMat = new ShaderMaterial({
      ...base,
      vertexShader: strayVertex,
      fragmentShader: glyphFragment,
      uniforms: {
        ...this.shared,
        uStray: { value: 1 },
        uCellAspect: { value: (TAN_X / COLS) / (TAN_Y / ROWS) },
      },
    });
    const cloud = new Mesh(this.cloudGeo, this.cloudMat);
    const strays = new Mesh(this.strayGeo, this.strayMat);
    cloud.frustumCulled = false;
    strays.frustumCulled = false;
    this.scene.add(cloud, strays);

    this.composer = new EffectComposer(this.renderer, { frameBufferType: HalfFloatType, depthBuffer: false });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: look.threshold,
      luminanceSmoothing: 0.35,
      intensity: look.bloom,
      radius: 0.6,
      levels: 7,
    });
    const pass = new EffectPass(this.camera, this.bloom);
    pass.dithering = true;
    this.composer.addPass(pass);
  }

  setLook(look: Partial<Look>): void {
    if (look.bloom !== undefined) this.bloom.intensity = look.bloom;
    if (look.threshold !== undefined) this.bloom.luminanceMaterial.threshold = look.threshold;
    if (look.fogAbs !== undefined) this.shared.uFogAbs.value = look.fogAbs;
    if (look.fogStart !== undefined) this.shared.uFogStart.value = look.fogStart;
    if (look.fogRel !== undefined) this.cloudMat.uniforms.uFogRel.value = look.fogRel;
    if (look.gain !== undefined) this.gain = look.gain;
    if (look.away !== undefined) this.away = look.away;
  }

  setAtlas(atlas: Atlas): void {
    const tex = new Texture(atlas.image);
    tex.flipY = false;
    tex.generateMipmaps = false;
    tex.minFilter = LinearFilter;
    tex.magFilter = LinearFilter;
    tex.colorSpace = NoColorSpace;
    tex.needsUpdate = true;
    this.texture?.dispose();
    this.texture = tex;
    const u = this.shared;
    u.uAtlas.value = tex;
    u.uAtlasSize.value = atlas.size;
    u.uGrid.value = atlas.grid;
    u.uPitch.value = atlas.pitch;
    u.uBox.value = atlas.box;
    u.uPxRange.value = atlas.pxRange;
  }

  /** Swap in a new cloud, reusing the GPU buffers when the new one fits. */
  setCloud(cloud: Cloud): void {
    const geo = this.cloudGeo;
    const layout: [string, Float32Array, number][] = [
      ['aOrigin', cloud.origin, 3],
      ['aRay', cloud.ray, 3],
      ['aMotion', cloud.motion, 4],
      ['aGlyph', cloud.glyph, 1],
      ['aColor', cloud.color, 3],
    ];
    if (cloud.count > this.capacity) {
      this.capacity = Math.ceil(cloud.count * 1.2);
      for (const [name, data, size] of layout) {
        const arr = new Float32Array(this.capacity * size);
        arr.set(data);
        geo.setAttribute(name, new InstancedBufferAttribute(arr, size));
      }
    } else {
      for (const [name, data, size] of layout) {
        const attr = geo.getAttribute(name) as InstancedBufferAttribute;
        (attr.array as Float32Array).set(data);
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, cloud.count * size);
        attr.needsUpdate = true;
      }
    }
    geo.instanceCount = cloud.count;
    this.count = cloud.count;
  }

  setStrays(s: Strays): void {
    const geo = this.strayGeo;
    geo.setAttribute('aCenter', new InstancedBufferAttribute(s.center, 3));
    geo.setAttribute('aRadius', new InstancedBufferAttribute(s.radius, 3));
    geo.setAttribute('aFreq', new InstancedBufferAttribute(s.freq, 3));
    geo.setAttribute('aPhase', new InstancedBufferAttribute(s.phase, 3));
    geo.setAttribute('aSize', new InstancedBufferAttribute(s.size, 1));
    geo.setAttribute('aGlyph', new InstancedBufferAttribute(s.glyph, 1));
    geo.setAttribute('aColor', new InstancedBufferAttribute(s.color, 3));
    geo.instanceCount = s.count;
  }

  private readonly buffer = { w: 1, h: 1 };
  /** Set through setFit. */
  readonly fit = { shift: 0, scale: 1 };

  /** Size the drawing buffer and fit the 9:16 key frame inside it ("contain"). */
  setSize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height, false);
    this.buffer.w = width;
    this.buffer.h = height;
    this.frame();
  }

  /**
   * Move the key frame down by `shift` buffer pixels and shrink it by `scale`, so the plates
   * over the canvas never cover the picture. Every glyph goes through the same projection, so
   * the key view stays exact.
   */
  setFit(shift: number, scale: number): void {
    if (shift === this.fit.shift && scale === this.fit.scale) return;
    this.fit.shift = shift;
    this.fit.scale = scale;
    this.frame();
  }

  private frame(): void {
    const { w: width, h: height } = this.buffer;
    const aspect = width / height;
    const tanHalf = (aspect < KEY_ASPECT ? (TAN_Y * KEY_ASPECT) / aspect : TAN_Y) / this.fit.scale;
    this.camera.aspect = aspect;
    this.camera.fov = (Math.atan(tanHalf) * 360) / Math.PI;
    if (this.fit.shift !== 0) this.camera.setViewOffset(width, height, 0, -this.fit.shift, width, height);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.shared.uPxPerUnit.value = height / (2 * tanHalf);
    // Glyphs taller than a twentieth of the frame start to fade; by three times that they are gone.
    this.shared.uBigPx.value = height * 0.05;
  }

  /** How far the camera is from the key camera, in world units. */
  offset(pose: Pose): number {
    return posePosition(pose, this.tmp).distanceTo(KEY);
  }

  render(time: number, pose: Pose, opts: { strays?: number } = {}): void {
    const cam = this.camera;
    posePosition(pose, cam.position);
    cam.up.set(0, 1, 0);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    (this.shared.uRight.value as Vector3).set(e[0], e[1], e[2]);
    (this.shared.uUp.value as Vector3).set(e[4], e[5], e[6]);
    this.shared.uTime.value = ((time % TAKE) + TAKE) % TAKE;
    const off = cam.position.distanceTo(KEY);
    this.cloudMat.uniforms.uAlign.value = 1 - smoothstep(0, 2.4, off);
    // Scattered, each glyph carries only a share of its cell, so the chaos is lifted a little;
    // the lift is gone well before the lock, where the shares add back up to the picture.
    // Pulled back past the key distance the glyphs also cover less of the screen, by the
    // square of the distance, so the exposure follows it (capped) like a camera's would.
    const lift = smoothstep(0.3, 2.6, off);
    const away = Math.min(this.away, Math.max(1, (pose.dist / KEY_DIST) ** 2));
    this.cloudMat.uniforms.uGain.value = (1 + (this.gain - 1) * lift) * (1 + (away - 1) * lift);
    this.cloudMat.uniforms.uArrive.value = this.arrive;
    this.strayMat.uniforms.uStray.value = opts.strays ?? smoothstep(0.06, 0.6, off);
    this.composer.render();
  }

  /** Blocks until the GPU has finished everything queued so far, by reading one pixel back. */
  sync(): void {
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  dispose(): void {
    this.composer.dispose();
    this.cloudGeo.dispose();
    this.strayGeo.dispose();
    this.cloudMat.dispose();
    this.strayMat.dispose();
    this.texture?.dispose();
    this.renderer.dispose();
  }
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
