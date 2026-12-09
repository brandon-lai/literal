import './styles/tokens.css';
import './styles/app.css';
import { buildCloud, type Cloud, type Grid } from './cloud';
import { BUDGET, REEL_H, REEL_W, STRAYS, TAKE } from './config';
import { offAngle, takePose } from './camera';
import { loadCjk, loadMono, type GlyphSet, type Glyphs } from './atlas';
import { DecodeError, gridFromFile } from './images/sample';
import { isKey, KEY, Orbit } from './orbit';
import { hashString } from './rng';
import { Stage, type Look, type Pose } from './render/stage';
import { buildStrays, tintStrays, type Strays } from './render/strays';
import { exportReel, reelSupport, type ReelJob, type ReelResult } from './reel';
import { describe, PICTURES, spokenFor, type PictureKey } from './ui/describe';
import { fitFrame, pictureBounds } from './ui/fit';

/*
 * Modes, from the query string:
 *   ?record=1      no interface; the 20 s take plays from the start and loops, fixed seed
 *   ?frame=reel    an exact 1080×1920 drawing buffer, shown at 1080/devicePixelRatio CSS px
 *   ?t=…           draw that exact time and stop (take time in record mode)
 *   ?seed=…        any string; the same seed always builds the same cloud
 *   ?picture=…     dial (default) or tree
 *   ?glyphs=cjk    the Chinese characters from Demo 1 instead of the ASCII ramp
 * window.__abyss.renderAt(t) does what ?t= does and returns a hash of the pixels.
 */
const q = new URLSearchParams(location.search);
const RECORD = q.get('record') === '1';
const REEL = q.get('frame') === 'reel';
const tParam = q.get('t');
const FIXED_T = tParam !== null && tParam.trim() !== '' && Number.isFinite(Number(tParam)) ? Number(tParam) : null;
const DEFAULT_SEED = 'abyss';
const pictureParam = q.get('picture') ?? '';
const START_PICTURE: PictureKey = Object.hasOwn(PICTURES, pictureParam) ? (pictureParam as PictureKey) : 'dial';
const START_GLYPHS: GlyphSet = q.get('glyphs') === 'cjk' ? 'cjk' : 'mono';
/** Where an interactive visit starts: well off the key view, so the picture has to be found. */
const START_POSE: Pose = { yaw: -24, pitch: 9, dist: 12.5 };
const ARRIVE_S = 0.6;

const root = document.documentElement;
root.dataset.mode = RECORD ? 'record' : 'interactive';
root.dataset.frame = REEL ? 'reel' : 'fill';

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T;

export interface RebuildTimes {
  decode: number;
  build: number;
  upload: number;
  total: number;
  glyphs: number;
}

export interface AbyssHook {
  ready: boolean;
  seed: string;
  /** Draw time `t` (of the take in record mode) and stop; returns "WxH:hash" of the pixels. */
  renderAt(t: number): string;
  /** Draw a camera pose at time `t` and stop; returns the hash. */
  view(pose: Pose, t: number): string;
  /** Start the take again from 0 (record mode), or let the interactive scene run again. */
  play(): void;
  /** Draw the current frame again and hash it. */
  hash(): string;
  /** The current frame as a PNG data URL, drawn and read in one go. */
  png(): string;
  /** The picture the cloud was built from, as drawn before it was cut into cells. */
  sourcePng(): string;
  info(): Record<string, unknown>;
  pose(): Pose;
  takePose(t: number): Pose;
  setPicture(key: PictureKey): Promise<RebuildTimes>;
  setGlyphs(set: GlyphSet): Promise<void>;
  lastRebuild: RebuildTimes | null;
  lastReel: { bytes: number; seconds: number; mime: string } | null;
  frames: number[];
  /** Tune the look live (bloom, fog, gain); used for checks and tuning, not by the page. */
  look(l: Partial<Look>): void;
}

declare global {
  interface Window {
    __abyss?: AbyssHook;
  }
}

function randomSeed(): string {
  const a = crypto.getRandomValues(new Uint32Array(2));
  return (a[0].toString(36) + a[1].toString(36)).slice(0, 8);
}

function showFallback(reason: string): void {
  root.dataset.gl = 'none';
  const fb = $('#fallback');
  fb.hidden = false;
  const why = fb.querySelector('[data-why]');
  if (why) why.textContent = reason;
}

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  const canvas = $<HTMLCanvasElement>('#abyss');
  const viewport = $('#viewport');
  const status = $('#status');
  const desc = $('#picture-desc');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  if (!hasWebGL2()) {
    showFallback('The letters are drawn live with WebGL2, which this browser has turned off or doesn’t support.');
    return;
  }

  const seed = q.get('seed') ?? (RECORD ? DEFAULT_SEED : randomSeed());
  const seedNum = hashString(seed);
  let glyphs: Glyphs = START_GLYPHS === 'cjk' ? await loadCjk() : await loadMono();
  let stage = new Stage(canvas);
  stage.setAtlas(glyphs.atlas);

  let picture: PictureKey | 'yours' = START_PICTURE;
  let grid: Grid = PICTURES[START_PICTURE].draw();
  let source: HTMLCanvasElement | null = null;
  let cloud: Cloud = buildCloud(grid, glyphs.ramp, { seed: seedNum, budget: BUDGET });
  stage.setCloud(cloud);
  let strays: Strays = buildStrays(STRAYS, glyphs.strays, seedNum);
  tintStrays(strays, grid, seedNum);
  stage.setStrays(strays);

  // ------------------------------------------------------------------ size
  const size = { w: 1, h: 1 };
  /** True while an export holds the buffer at 1080 × 1920 whatever the window. */
  let exporting = false;
  let reelJob: ReelJob | null = null;
  let reelSecond = -1;
  const progress = $('[data-progress]');
  const railEl = $('.rail');
  function measure(): void {
    if (REEL || exporting) {
      const dpr = window.devicePixelRatio || 1;
      // An export keeps the rail up for Stop, so its preview is centred in the room above it,
      // with the same 8 px gap at the top as above the rail.
      const clear = exporting && !REEL ? Math.max(0, Math.round(innerHeight - railEl.getBoundingClientRect().top) + 8) : 0;
      const gap = clear ? 8 : 0;
      const k = Math.min(1, innerWidth / (REEL_W / dpr), (innerHeight - clear - gap) / (REEL_H / dpr));
      canvas.style.width = `${(REEL_W / dpr) * k}px`;
      canvas.style.height = `${(REEL_H / dpr) * k}px`;
      canvas.style.marginTop = gap ? `${gap}px` : '';
      canvas.style.marginBottom = clear ? `${clear}px` : '';
      size.w = REEL_W;
      size.h = REEL_H;
    } else {
      const r = viewport.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.width = '';
      canvas.style.height = '';
      canvas.style.marginTop = '';
      canvas.style.marginBottom = '';
      size.w = Math.max(1, Math.round(r.width * dpr));
      size.h = Math.max(1, Math.round(r.height * dpr));
    }
    stage.setSize(size.w, size.h);
    fitPicture();
  }
  let bounds = pictureBounds(grid);
  const plates = [...document.querySelectorAll<HTMLElement>('.title, .readout, .rail')];
  /**
   * Keep the picture out from under the plates (interactive only: the Reel frame has none),
   * and hang the notices just clear of them, however the title and the rail wrap.
   */
  function fitPicture(): void {
    if (RECORD) return;
    const r = viewport.getBoundingClientRect();
    if (r.height < 1) return;
    const rects = plates.map((p) => p.getBoundingClientRect());
    const [title, readout, rail] = rects;
    root.style.setProperty('--below-plates', `${Math.round(Math.max(title.bottom, readout.bottom) - r.top) + 8}px`);
    root.style.setProperty('--above-rail', `${Math.round(r.bottom - rail.top) + 8}px`);
    if (REEL || exporting) {
      stage.setFit(0, 1);
      return;
    }
    const fit = fitFrame(r.width, r.height, bounds, rects, 8);
    stage.setFit(Math.round(fit.shift * (size.h / r.height)), fit.scale);
  }
  measure();

  // ------------------------------------------------------------------ time and camera
  const orbit = new Orbit(reduced.matches && !RECORD ? KEY : START_POSE);
  let recordStart = performance.now();
  let motionT = 0;
  let lastNow = performance.now();
  /** A frozen frame: a fixed time and pose that the loop leaves alone. */
  let frozen: { t: number; pose: Pose } | null = null;
  let arriveFrom = -1;
  let raf = 0;
  let contextLost = false;
  const frames: number[] = [];
  let lastFrame = 0;
  let paused = false;

  const takeTime = (now: number) => (now - recordStart) / 1000;

  function currentPose(now: number): Pose {
    if (RECORD || exporting) return takePose(takeTime(now));
    return orbit.pose;
  }

  function draw(now: number): boolean {
    let animating = true;
    let t: number;
    let pose: Pose;
    if (frozen) {
      t = frozen.t;
      pose = frozen.pose;
      animating = false;
    } else if (exporting) {
      t = takeTime(now);
      if (t >= TAKE) {
        // The take is over: stop on its last frame, so the file loops into its first.
        reelJob?.finish();
        return false;
      }
      pose = takePose(t);
      const sec = Math.floor(t);
      if (sec !== reelSecond) {
        reelSecond = sec;
        progress.textContent = `${sec} / ${TAKE} s`;
      }
    } else if (RECORD) {
      t = takeTime(now);
      pose = takePose(t);
    } else {
      const dt = Math.min(0.1, (now - lastNow) / 1000);
      const calm = reduced.matches || paused;
      if (!calm) motionT += dt;
      const moving = orbit.step(now / 1000, dt);
      t = motionT;
      pose = orbit.pose;
      animating = !calm || moving || orbit.dragging || arriveFrom >= 0;
    }
    lastNow = now;
    if (arriveFrom >= 0) {
      const s = Math.min(1, (now - arriveFrom) / 1000 / ARRIVE_S);
      stage.arrive = 1 - Math.pow(1 - s, 3);
      if (s >= 1) arriveFrom = -1;
    }
    stage.render(t, pose);
    if (!RECORD) updateReadout(pose);
    return animating;
  }

  function loop(now: number): void {
    raf = 0;
    // A frame requested during a long task (boot, the start of an export) can carry a
    // timestamp from before the clock was set: it would draw the take at t < 0.
    now = Math.max(now, lastNow);
    if (lastFrame) frames.push(now - lastFrame);
    if (frames.length > 4000) frames.splice(0, frames.length - 4000);
    lastFrame = now;
    if (draw(now)) wake();
    else lastFrame = 0;
  }
  function wake(): void {
    if (raf || document.hidden || contextLost) return;
    raf = requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------------ readout and status
  const readout = $('[data-readout]');
  let lastReadout = '';
  function updateReadout(pose: Pose): void {
    const aligned = isKey(pose);
    const off = offAngle(pose);
    const text = aligned ? 'aligned' : off < 0.05 ? `${Math.abs(pose.dist - 10).toFixed(1)} off` : `${off.toFixed(1)}° off`;
    if (text === lastReadout) return;
    lastReadout = text;
    readout.textContent = text;
    root.dataset.aligned = aligned ? 'true' : 'false';
  }

  function say(text: string): void {
    status.textContent = '';
    // A fresh node, so the same sentence twice is still read out.
    requestAnimationFrame(() => (status.textContent = text));
  }

  function describeNow(): void {
    desc.textContent = describe(picture, glyphs.set, cloud.count);
  }
  describeNow();

  orbit.onLock = (locked) => {
    if (RECORD) return;
    if (locked) say(`Aligned. ${spokenFor(picture)}`);
  };

  // ------------------------------------------------------------------ rebuilds
  /** Set by the interface, so the picture buttons follow every rebuild, the hook's included. */
  let onPicture = (): void => {};
  async function rebuild(next: Grid, label: PictureKey | 'yours', t0: number, decodeMs: number): Promise<RebuildTimes> {
    const t1 = performance.now();
    cloud = buildCloud(next, glyphs.ramp, { seed: seedNum, budget: BUDGET });
    tintStrays(strays, next, seedNum);
    const t2 = performance.now();
    stage.setCloud(cloud);
    stage.setStrays(strays);
    grid = next;
    picture = label;
    bounds = pictureBounds(next);
    fitPicture();
    if (!RECORD && !reduced.matches && !frozen) {
      arriveFrom = performance.now();
      stage.arrive = 0;
    }
    draw(performance.now());
    // Reading one pixel back waits for the GPU, so the time includes the upload and a frame.
    const gl = stage.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    const t3 = performance.now();
    describeNow();
    wake();
    const times = { decode: decodeMs, build: t2 - t1, upload: t3 - t2, total: t3 - t0, glyphs: cloud.count };
    hook.lastRebuild = times;
    root.dataset.picture = label;
    onPicture();
    clearError();
    return times;
  }

  async function setPicture(key: PictureKey): Promise<RebuildTimes> {
    const t0 = performance.now();
    const next = PICTURES[key].draw();
    source = null;
    return rebuild(next, key, t0, performance.now() - t0);
  }

  async function fromFile(file: File): Promise<RebuildTimes | null> {
    const t0 = performance.now();
    try {
      const next = await gridFromFile(file);
      return await rebuild(next, 'yours', t0, performance.now() - t0);
    } catch (e) {
      if (e instanceof DecodeError) notice('That file isn’t an image this browser can open. Try a JPEG, PNG or WebP.', { error: true });
      else notice('Couldn’t read that image. Try another file, or reload the page.', { error: true });
      return null;
    }
  }

  async function setGlyphs(set: GlyphSet): Promise<void> {
    if (set === glyphs.set) return;
    glyphs = set === 'cjk' ? await loadCjk() : await loadMono();
    stage.setAtlas(glyphs.atlas);
    strays = buildStrays(STRAYS, glyphs.strays, seedNum);
    tintStrays(strays, grid, seedNum);
    cloud = buildCloud(grid, glyphs.ramp, { seed: seedNum, budget: BUDGET });
    stage.setCloud(cloud);
    stage.setStrays(strays);
    root.dataset.glyphs = set;
    describeNow();
    redraw();
  }
  root.dataset.glyphs = glyphs.set;
  root.dataset.picture = picture;

  function redraw(): void {
    if (frozen) draw(performance.now());
    else wake();
  }

  // ------------------------------------------------------------------ hashing
  function frameHash(): string {
    const gl = stage.renderer.getContext();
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

  // ------------------------------------------------------------------ hook
  const hook: AbyssHook = {
    ready: false,
    seed,
    renderAt(t) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      frozen = { t, pose: RECORD ? takePose(t) : { ...orbit.pose } };
      stage.arrive = 1;
      arriveFrom = -1;
      draw(performance.now());
      return frameHash();
    },
    view(pose, t) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      frozen = { t, pose: { ...pose } };
      stage.arrive = 1;
      arriveFrom = -1;
      draw(performance.now());
      return frameHash();
    },
    play() {
      frozen = null;
      recordStart = performance.now();
      lastNow = performance.now();
      frames.length = 0;
      lastFrame = 0;
      wake();
    },
    hash() {
      draw(performance.now());
      return frameHash();
    },
    png() {
      draw(performance.now());
      return canvas.toDataURL('image/png');
    },
    sourcePng() {
      if (!source) {
        source = document.createElement('canvas');
        source.width = grid.cols;
        source.height = grid.rows;
        const ctx = source.getContext('2d');
        if (ctx) {
          const img = ctx.createImageData(grid.cols, grid.rows);
          for (let i = 0; i < grid.cols * grid.rows; i++) {
            for (let a = 0; a < 3; a++) img.data[i * 4 + a] = Math.round(255 * Math.pow(grid.rgb[i * 3 + a], 1 / 2.2));
            img.data[i * 4 + 3] = 255;
          }
          ctx.putImageData(img, 0, 0);
        }
      }
      return source.toDataURL('image/png');
    },
    info() {
      const gl = stage.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        glyphs: cloud.count,
        lit: cloud.lit,
        skipped: cloud.skipped,
        strays: strays.count,
        picture,
        set: glyphs.set,
        buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        css: [canvas.clientWidth, canvas.clientHeight],
        fit: { ...stage.fit },
        dpr: devicePixelRatio,
        renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        pose: RECORD ? takePose(takeTime(performance.now())) : orbit.pose,
        frozen,
        reduced: reduced.matches,
        record: RECORD,
        reel: REEL,
      };
    },
    pose: () => (frozen ? frozen.pose : currentPose(performance.now())),
    takePose,
    setPicture,
    setGlyphs,
    lastRebuild: null,
    lastReel: null,
    look(l) {
      stage.setLook(l);
      redraw();
    },
    frames,
  };
  window.__abyss = hook;

  // ------------------------------------------------------------------ resize, visibility, context
  new ResizeObserver(() => {
    if (innerWidth < 2 || innerHeight < 2) return;
    measure();
    redraw();
    if (frozen) draw(performance.now());
  }).observe(REEL ? document.body : viewport);
  // The plates change size when the bundled face arrives and when the hint swaps for the keyboard one.
  if (!RECORD) {
    const replate = new ResizeObserver(() => {
      fitPicture();
      redraw();
    });
    for (const p of plates) replate.observe(p);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastFrame = 0;
    } else {
      lastNow = performance.now();
      wake();
    }
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    stage = new Stage(canvas);
    stage.setAtlas(glyphs.atlas);
    stage.setCloud(cloud);
    stage.setStrays(strays);
    measure();
    redraw();
  });

  // ------------------------------------------------------------------ notices
  const noticeEl = $('#notice');
  const noticeText = $('[data-notice-text]');
  const noticeX = $<HTMLButtonElement>('[data-action=dismiss]');
  let noticeTimer = 0;
  /** A line over the canvas. News goes after 6 s; an error stays until it is dismissed or put right. */
  function notice(text: string, { error = false } = {}): void {
    noticeText.textContent = text;
    noticeEl.dataset.kind = error ? 'error' : 'news';
    noticeX.hidden = !error;
    noticeEl.hidden = false;
    say(text);
    clearTimeout(noticeTimer);
    if (!error) noticeTimer = window.setTimeout(hideNotice, 6000);
  }
  function hideNotice(): void {
    clearTimeout(noticeTimer);
    noticeEl.hidden = true;
    noticeEl.dataset.kind = '';
  }
  function clearError(): void {
    if (noticeEl.dataset.kind === 'error') hideNotice();
  }
  noticeX.addEventListener('click', () => {
    hideNotice();
    viewport.focus({ preventScroll: true });
  });

  // ------------------------------------------------------------------ input
  if (RECORD) {
    addEventListener('keydown', (e) => {
      if (e.key === 'r' || e.key === 'R' || e.key === ' ') {
        e.preventDefault();
        hook.play();
      }
    });
  } else {
    wireInteractive();
  }

  function wireInteractive(): void {
    // Drag to orbit. Degrees per CSS pixel: a full-width drag turns about 70°.
    const degPerPx = () => 70 / Math.max(320, viewport.clientWidth);
    const pointers = new Map<number, { x: number; y: number }>();
    let lastMove = 0;
    let pinch = 0;
    viewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      viewport.focus({ preventScroll: true });
      try {
        viewport.setPointerCapture(e.pointerId);
      } catch {
        /* the pointer is already gone */
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) orbit.beginDrag();
      if (pointers.size === 2) pinch = spread();
      lastMove = performance.now();
      root.dataset.dragging = 'true';
      wake();
    });
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    viewport.addEventListener('pointermove', (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const now = performance.now();
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (pointers.size >= 2) {
        const s = spread();
        if (pinch > 0 && s > 0) orbit.fly(Math.log(s / pinch), false);
        pinch = s;
      } else {
        orbit.drag(-dx * degPerPx(), dy * degPerPx(), (now - lastMove) / 1000);
      }
      lastMove = now;
      wake();
    });
    const release = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size === 0) {
        orbit.endDrag(performance.now() - lastMove);
        root.dataset.dragging = 'false';
      } else if (pointers.size === 1) {
        orbit.beginDrag();
      }
      wake();
    };
    viewport.addEventListener('pointerup', release);
    viewport.addEventListener('pointercancel', release);
    viewport.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        orbit.fly(-(e.deltaY * unit) / 900);
        wake();
      },
      { passive: false },
    );

    viewport.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.shiftKey ? 0.5 : 3;
      let handled = true;
      switch (e.key) {
        case 'ArrowLeft':
          orbit.nudge(-step, 0);
          break;
        case 'ArrowRight':
          orbit.nudge(step, 0);
          break;
        case 'ArrowUp':
          orbit.nudge(0, step);
          break;
        case 'ArrowDown':
          orbit.nudge(0, -step);
          break;
        case '+':
        case '=':
          orbit.fly(0.12, false);
          break;
        case '-':
        case '_':
          orbit.fly(-0.12, false);
          break;
        case 'k':
        case 'K':
        case 'Enter':
          align();
          break;
        case 'r':
        case 'R':
          orbit.set(START_POSE);
          say('Back in the abyss. The letters are scattered again.');
          break;
        default:
          handled = false;
      }
      if (handled) {
        e.preventDefault();
        wake();
      }
    });

    function align(): void {
      orbit.align(performance.now() / 1000, reduced.matches);
      wake();
    }

    $('[data-action=align]').addEventListener('click', align);

    // Pictures.
    // `button`, because the root element carries data-picture too: without it every click on
    // the page rebuilt the cloud and replayed the arrival (and opened each Reel on a fade).
    const pictureButtons = [...document.querySelectorAll<HTMLButtonElement>('button[data-picture]')];
    const markPicture = () => {
      for (const b of pictureButtons) b.setAttribute('aria-pressed', String(b.dataset.picture === picture));
    };
    markPicture();
    onPicture = markPicture;
    for (const b of pictureButtons) {
      b.addEventListener('click', async () => {
        const key = b.dataset.picture as PictureKey | 'yours';
        if (key === 'yours') {
          fileInput.click();
          return;
        }
        await setPicture(key);
        say(`${PICTURES[key].name}. ${orbit.locked ? PICTURES[key].spoken : 'Find the angle where the letters line up.'}`);
      });
    }
    const fileInput = $<HTMLInputElement>('#file');
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      const r = await fromFile(f);
      if (r) say(`Your image is in the cloud: ${r.glyphs.toLocaleString('en')} letters.`);
    });

    // Drag and drop anywhere on the page.
    const drop = $('#drop');
    let depth = 0;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    addEventListener('dragenter', (e) => {
      if (!hasFiles(e) || exporting) return;
      e.preventDefault();
      depth++;
      drop.hidden = false;
    });
    addEventListener('dragover', (e) => {
      if (!hasFiles(e) || exporting) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) drop.hidden = true;
    });
    addEventListener('drop', async (e) => {
      if (!hasFiles(e) || exporting) return;
      e.preventDefault();
      depth = 0;
      drop.hidden = true;
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      const r = await fromFile(f);
      if (r) say(`Your image is in the cloud: ${r.glyphs.toLocaleString('en')} letters.`);
    });

    // Glyph set.
    const setBtn = $<HTMLButtonElement>('[data-action=glyphs]');
    const markSet = () => setBtn.setAttribute('aria-pressed', String(glyphs.set === 'cjk'));
    markSet();
    setBtn.addEventListener('click', async () => {
      setBtn.setAttribute('aria-busy', 'true');
      await setGlyphs(glyphs.set === 'cjk' ? 'mono' : 'cjk');
      setBtn.removeAttribute('aria-busy');
      markSet();
      say(glyphs.set === 'cjk' ? 'Written in Chinese characters from Ink and Characters.' : 'Written in the ASCII ramp.');
    });

    // Motion.
    const motionBtn = $<HTMLButtonElement>('[data-action=motion]');
    const setPaused = (p: boolean) => {
      paused = p;
      motionBtn.dataset.state = p ? 'paused' : 'playing';
      motionBtn.setAttribute('aria-label', p ? 'Play drift' : 'Pause drift');
      lastNow = performance.now();
      wake();
    };
    setPaused(reduced.matches);
    motionBtn.addEventListener('click', () => setPaused(!paused));
    reduced.addEventListener('change', () => {
      setPaused(reduced.matches);
      if (reduced.matches) orbit.align(0, true);
      wake();
    });

    // Export.
    const exportBtn = $<HTMLButtonElement>('[data-action=export]');
    // While the take records it drives the camera, so everything but Stop is out of reach,
    // for the keyboard and screen readers as well as the pointer.
    const locked = [viewport, ...[...railEl.children].filter((e) => e !== exportBtn)] as HTMLElement[];
    const support = reelSupport();
    if (!support) {
      exportBtn.disabled = true;
      exportBtn.setAttribute('aria-describedby', 'export-note');
      $('#export-note').hidden = false;
    }
    exportBtn.addEventListener('click', async () => {
      if (!support) return;
      if (reelJob) {
        reelJob.cancel('cancelled');
        return;
      }
      exporting = true;
      root.dataset.exporting = 'true';
      for (const e of locked) e.inert = true;
      clearError();
      exportBtn.querySelector('[data-label]')!.textContent = 'Stop';
      let result: ReelResult = { ok: false, reason: 'error' };
      let onHide: (() => void) | null = null;
      // Whatever throws on the way in (the stream, the recorder, its start), the page is given
      // back below and the failure is said, rather than left locked with only Stop to press.
      try {
        measure();
        frozen = null;
        stage.arrive = 1;
        arriveFrom = -1;
        reelSecond = -1;
        say('Recording the 20 second take at 1080 by 1920. Keep this tab in front.');
        // The resize to 1080 × 1920 reallocates every render target. Draw the first frame and
        // wait for it before the recorder and the clock start, so the file doesn't open on a stall.
        recordStart = performance.now();
        draw(recordStart);
        stage.sync();
        const job = exportReel(canvas, support);
        reelJob = job;
        recordStart = performance.now();
        wake();
        onHide = () => {
          if (document.hidden) job.cancel('hidden');
        };
        document.addEventListener('visibilitychange', onHide);
        result = await job.done;
      } catch {
        /* reported as a failed recording */
      } finally {
        if (onHide) document.removeEventListener('visibilitychange', onHide);
      }
      reelJob = null;
      exporting = false;
      root.dataset.exporting = 'false';
      for (const e of locked) e.inert = false;
      exportBtn.querySelector('[data-label]')!.textContent = 'Export Reel';
      progress.textContent = '';
      measure();
      lastNow = performance.now();
      wake();
      if (result.ok) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(result.blob);
        a.download = `ascii-abyss-${picture}.webm`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
        hook.lastReel = { bytes: result.blob.size, seconds: result.seconds, mime: support.mime };
        notice(`Saved ${a.download}: ${(result.blob.size / 1e6).toFixed(1)} MB, 1080 × 1920, ${result.seconds.toFixed(1)} s.`);
      } else if (result.reason === 'hidden') {
        notice('Recording stopped because the tab was hidden. Export again, and keep this tab in front for all 20 seconds.', { error: true });
      } else if (result.reason === 'cancelled') {
        notice('Recording stopped. Nothing was saved.');
      } else {
        notice('The recording failed. Try Export Reel again, or reload the page.', { error: true });
      }
    });

    // About.
    const about = $<HTMLDialogElement>('#about');
    $('[data-action=about]').addEventListener('click', () => about.showModal());
    about.addEventListener('click', (e) => {
      if (e.target === about) about.close();
    });
    $('[data-action=close-about]').addEventListener('click', () => about.close());
  }

  // ------------------------------------------------------------------ start
  if (FIXED_T !== null) {
    frozen = { t: FIXED_T, pose: RECORD ? takePose(FIXED_T) : { ...orbit.pose } };
    draw(performance.now());
  } else {
    // Draw the first frame once, and wait for it, before the clock starts. It carries every
    // shader compile and pipeline build (83 ms on an M3 Pro), which would otherwise be a
    // stall in the take's first second.
    draw(performance.now());
    stage.sync();
    recordStart = lastNow = performance.now();
    wake();
  }
  hook.ready = true;
  root.dataset.ready = 'true';
}

boot().catch((e: unknown) => {
  console.error(e);
  showFallback('Something went wrong starting the scene.');
});

