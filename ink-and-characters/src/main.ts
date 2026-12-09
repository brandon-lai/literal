import './styles/tokens.css';
import './styles/app.css';
import coverUrl from './assets/glyphs/cover.png';
import msdfUrl from './assets/glyphs/msdf.png';
import { clampCam, clampW, FULL, MAX_ZOOM, zoomAbout, type Cam } from './camera';
import { attach } from './interact';
import { charAt, pose, type Pose } from './landscape/anim';
import { H, W, type Glyph, type Scene } from './landscape/types';
import { GlyphTable, type Packed } from './render/packed';
import { pick } from './pick';
import { frameHash, loadBitmap } from './render/gl';
import { DEFAULT_WASH, WASHES, type WashKey } from './render/palette';
import { Renderer, type Frame, type View } from './render/renderer';
import { compose } from './scene';
import { buildSequence, DURATION, SEAL_AFTER_BLOOM, SEAL_AT, sealAt, type Sequence } from './sequence';
import { dictionaryHtml } from './ui/about';
import { announcement, Card, type Side } from './ui/card';
import { describeHtml, grouped } from './ui/describe';
import { rail } from './ui/rail';

/*
 * Modes, from the query string:
 *   ?record=1    no interface; the 20 s sequence plays once from the start, fixed seed
 *   ?frame=reel  an exact 1080×1920 drawing buffer, shown at 1080/devicePixelRatio CSS px
 *   ?seed=…      any string; the same seed always paints the same picture
 *   ?t=…         render that exact time and stop (sequence time in record mode)
 *   ?palette=…   the washes' pigments: a (ink only), b (light colour) or c (blue-green)
 *   ?wash=0      characters on bare paper, no washes
 * window.__ink.renderAt(t) does what ?t= does and returns a hash of the pixels.
 */

const q = new URLSearchParams(location.search);
const RECORD = q.get('record') === '1';
const REEL = q.get('frame') === 'reel';
const tParam = q.get('t');
const paletteParam = q.get('palette') ?? '';
const WASH: WashKey = Object.hasOwn(WASHES, paletteParam) ? (paletteParam as WashKey) : DEFAULT_WASH;
const WASH_ON = q.get('wash') !== '0';
const FIXED_T = tParam !== null && tParam.trim() !== '' && Number.isFinite(Number(tParam)) ? Number(tParam) : null;
/** The seed record mode uses unless told otherwise, and the painting a first visit sees. */
export const DEFAULT_SEED = 'heron';
const NOTHING_AT_CENTRE = 'No character at the centre. Zoom in or move, then try again.';
const REEL_W = 1080;
const REEL_H = 1920;
/** Where a still painting stops: mist part-way along, the water mid-shimmer. */
const STILL_TIME = 6;
const BUTTON_ZOOM = 1.6;
/** How far from a glyph's box, in CSS px, the mouse (hover and click) and a finger still find it. */
const MOUSE_SLOP = 4;
const TOUCH_SLOP = 14;

const root = document.documentElement;
root.dataset.mode = RECORD ? 'record' : 'interactive';
root.dataset.frame = REEL ? 'reel' : 'fill';

type Pt = { x: number; y: number };

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T;

export interface InkHook {
  ready: boolean;
  seed: string;
  glyphs: number;
  /** Draw the exact time `t` and stop; returns "WxH:hash" of the pixels. */
  renderAt(t: number): string;
  /** Start the record take again from t = 0 (record mode). */
  play(): void;
  /** Draw the current frame again and hash it (a ?t= frame hashes the same as renderAt). */
  hash(): string;
  cam(): Cam;
  setCam(c: Partial<Cam>): void;
  sequenceCam(t: number): Cam | null;
  info(): Record<string, unknown>;
  scene(): Scene | null;
  drawn(): readonly Glyph[];
  /** The glyph under a point in CSS pixels of the viewport, as hover finds it (slop defaults to the mouse's). */
  pickAt(x: number, y: number, slopPx?: number): { index: number; char: string; part: string } | null;
  /** Where drawn glyph `i` is at the current time, after drift, falls and sway, in world units. */
  poseOf(i: number): (Pose & { char: string }) | null;
  /** World position of a glyph right now, in viewport CSS pixels. */
  toScreen(wx: number, wy: number): { x: number; y: number };
  /** Turn the falls' deepening up close on or off, so the tone gate can measure the rest. */
  fallsDeepen(on: boolean): void;
  frames: number[];
}

declare global {
  interface Window {
    __ink?: InkHook;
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

async function boot(): Promise<void> {
  const canvas = $<HTMLCanvasElement>('#ink');
  const viewport = $('#viewport');
  const status = $('#status');
  const desc = $('#painting-desc');
  const about = $<HTMLDialogElement>('#about');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) {
    showFallback('This painting is drawn live with WebGL2, which this browser has turned off or doesn’t support.');
    return;
  }

  // The first painting is composed in a worker while the atlases load.
  const first = compose(q.get('seed') || DEFAULT_SEED);
  desc.innerHTML = describeHtml(document.querySelector('[data-count]')?.textContent ?? '');
  const bitmaps = await Promise.all([loadBitmap(msdfUrl), loadBitmap(coverUrl)]);
  const makeRenderer = () => {
    const r = new Renderer(gl, bitmaps[0], bitmaps[1]);
    r.wash = WASH;
    r.washOn = WASH_ON;
    r.warm();
    return r;
  };
  let renderer = makeRenderer();

  // ------------------------------------------------------------------ the stage
  /** CSS size of the canvas, buffer pixels per CSS pixel, and the margins at full view. */
  const stage = { cssW: 1, cssH: 1, ratio: 1, mx: 0, my: 0 };
  const fitCss = () => Math.max(1e-3, Math.min(stage.cssW - 2 * stage.mx, (stage.cssH - 2 * stage.my) / H));

  function measure(): void {
    if (REEL) {
      // One buffer pixel per device pixel, so a screen recording is 1:1. Only a window
      // too small to hold it shrinks it.
      const dpr = window.devicePixelRatio || 1;
      const k = Math.min(1, innerWidth / (REEL_W / dpr), innerHeight / (REEL_H / dpr));
      stage.cssW = (REEL_W / dpr) * k;
      stage.cssH = (REEL_H / dpr) * k;
      stage.ratio = REEL_W / stage.cssW;
      stage.mx = 0;
      stage.my = 0;
      if (canvas.width !== REEL_W) canvas.width = REEL_W;
      if (canvas.height !== REEL_H) canvas.height = REEL_H;
      canvas.style.width = `${stage.cssW}px`;
      canvas.style.height = `${stage.cssH}px`;
      return;
    }
    const r = viewport.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    stage.cssW = Math.max(1, r.width);
    stage.cssH = Math.max(1, r.height);
    stage.ratio = dpr;
    // At full view the painting sits inside margins that hold the wall label and the
    // control rail (52 px plate, 12 px above the bottom edge), so nothing covers it.
    const narrow = stage.cssW < 560;
    const safe = safeInsets();
    stage.mx = RECORD ? 0 : narrow ? Math.max(safe.l, safe.r) : 32 + Math.max(safe.l, safe.r);
    stage.my = RECORD ? 0 : (narrow ? 68 : 72) + Math.max(safe.t, safe.b);
    const bw = Math.round(stage.cssW * dpr);
    const bh = Math.round(stage.cssH * dpr);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    if (!RECORD) placeLabel(safe.t);
  }

  /** Where the painting sits at full view, for the wall label to hang beside or above it. */
  function placeLabel(safeTop: number): void {
    const art = () => {
      const w = fitCss();
      const left = (stage.cssW - w) / 2;
      const top = (stage.cssH - w * H) / 2;
      root.style.setProperty('--art-l', `${left.toFixed(1)}px`);
      root.style.setProperty('--art-r', `${(left + w).toFixed(1)}px`);
      root.style.setProperty('--art-t', `${top.toFixed(1)}px`);
      root.style.setProperty('--art-b', `${top.toFixed(1)}px`);
      return { left, top };
    };
    const label = $('.wall-label');
    const margin = parseFloat(getComputedStyle(root).getPropertyValue('--space-lg')) || 16;
    const fitsAcross = () => label.scrollWidth <= label.clientWidth + 1;
    let { left, top } = art();
    // The label is centred in the margin above the painting; this keeps 14 px of wall on
    // either side of it, so it never touches the paper or the window's edge.
    const room = () => labelHeight() + safeTop + 28;
    const fits = () => fitsAcross() && room() <= top + 0.5;
    if (left >= 320) {
      // Beside the painting if the wall holds it: no taller than the painting, and clear of
      // the window's edge with its longest word.
      root.dataset.label = 'side';
      if (fitsAcross() && label.getBoundingClientRect().right <= stage.cssW - margin + 0.5 && labelSpan().top >= top - 0.5) return;
    }
    // Above the painting, starting at its left edge, if that fits the top margin.
    root.dataset.label = 'top';
    if (fits()) return;
    // Otherwise the label takes the page's width, where it wraps least. If it is still too
    // tall, the margins grow to hold it and the painting gives up the room; then the label
    // goes back to the painting's edge if it fits there as well.
    root.dataset.label = 'top-wide';
    if (fits()) return;
    stage.my = room();
    ({ top } = art());
    root.dataset.label = 'top';
    if (fits()) return;
    root.dataset.label = 'top-wide';
  }

  /** From the top of the label's title to the bottom of its last line, as shown. */
  function labelSpan(): { top: number; bottom: number } {
    const shown = [...$('.wall-label').children].filter((e) => e.getClientRects().length > 0);
    if (!shown.length) return { top: 0, bottom: 0 };
    return { top: shown[0].getBoundingClientRect().top, bottom: shown[shown.length - 1].getBoundingClientRect().bottom };
  }
  function labelHeight(): number {
    const s = labelSpan();
    return s.bottom - s.top;
  }

  function safeInsets(): { t: number; r: number; b: number; l: number } {
    const cs = getComputedStyle($('.safe-probe'));
    const n = (v: string) => parseFloat(v) || 0;
    return { t: n(cs.paddingTop), r: n(cs.paddingRight), b: n(cs.paddingBottom), l: n(cs.paddingLeft) };
  }

  const view = (c: Cam): View => {
    const scale = (fitCss() * stage.ratio) / c.w;
    return { cx: c.x, cy: c.y, scale, zoom: 1 / c.w, width: canvas.width, height: canvas.height };
  };
  const toWorld = (c: Cam, x: number, y: number) => ({
    x: c.x + ((x - stage.cssW / 2) * c.w) / fitCss(),
    y: c.y + ((y - stage.cssH / 2) * c.w) / fitCss(),
  });
  const toScreen = (c: Cam, wx: number, wy: number) => ({
    x: stage.cssW / 2 + ((wx - c.x) * fitCss()) / c.w,
    y: stage.cssH / 2 + ((wy - c.y) * fitCss()) / c.w,
  });
  /** World width across the frame's shorter side at full view. */
  const shortSide = () => Math.min(stage.cssW, stage.cssH) / fitCss();

  // ------------------------------------------------------------------ state
  let seed = q.get('seed') || DEFAULT_SEED;
  let scene: Packed | null = null;
  let drawn: GlyphTable | null = null;
  let seq: Sequence | null = null;
  let sceneAt = performance.now();
  let cam: Cam = FULL;
  let anim: { from: Cam; to: Cam; t0: number; dur: number; anchor: { x: number; y: number } | null } | null = null;
  let paused = reduced.matches;
  let motionT = paused ? STILL_TIME : 0;
  let lastNow = performance.now();
  let hover = -1;
  let frozen: number | null = FIXED_T;
  let recordStart = performance.now();
  let raf = 0;
  let contextLost = false;
  const frames: number[] = [];

  const setCam = (c: Cam) => {
    cam = clampCam(c, stage.cssW, stage.cssH, fitCss());
  };

  // A continuous zoom (wheel ticks under a pointer that stays put, or one pinch) holds the
  // world point it began on. Each step puts that point under the pointer at the new width and
  // only then clamps, so where the clamp must centre a painting still smaller than the screen
  // the point drifts for a moment and comes back, rather than being lost for the gesture.
  interface Grip {
    x: number;
    y: number;
    w: number;
    sx: number;
    sy: number;
    cam: Cam;
  }
  let wheelGrip: Grip | null = null;
  let pinchGrip: Grip | null = null;
  const gripAt = (sx: number, sy: number): Grip => ({ ...toWorld(cam, sx, sy), w: cam.w, sx, sy, cam });
  const holdGrip = (g: Grip, w: number, sx: number, sy: number) => {
    setCam({ x: g.x - ((sx - stage.cssW / 2) * w) / fitCss(), y: g.y - ((sy - stage.cssH / 2) * w) / fitCss(), w });
    g.cam = cam;
  };

  function install(s: Packed): GlyphTable {
    const table = new GlyphTable(s);
    scene = s;
    drawn = table;
    renderer.setScene(s);
    seq = buildSequence(s.landmarks, shortSide());
    root.dataset.seed = s.seed;
    const count = grouped(table.length);
    for (const el of document.querySelectorAll('[data-count]')) el.textContent = count;
    const medium = document.querySelector('[data-medium]');
    if (medium) medium.textContent = WASH_ON ? WASHES[WASH].medium : WASHES.a.medium;
    // The bloom and the take count from here, and their first frame is drawn at once.
    sceneAt = performance.now();
    recordStart = sceneAt;
    lastNow = sceneAt;
    draw(sceneAt);
    return table;
  }

  /** Ease to a camera over ~260 ms; zooms keep `anchor` (a world point) fixed on screen. */
  function animateTo(to: Cam, anchor: { x: number; y: number } | null = null): void {
    if (reduced.matches) {
      anim = null;
      setCam(to);
      return;
    }
    anim = { from: { ...cam }, to, t0: performance.now(), dur: 260, anchor };
  }

  function stepAnim(now: number): void {
    if (!anim) return;
    const { from, to, anchor } = anim;
    const f = Math.min(1, (now - anim.t0) / anim.dur);
    const e = 1 - (1 - f) ** 3;
    const w = from.w * (to.w / from.w) ** e;
    const k = w / from.w;
    const x = anchor ? anchor.x + (from.x - anchor.x) * k : from.x + (to.x - from.x) * e;
    const y = anchor ? anchor.y + (from.y - anchor.y) * k : from.y + (to.y - from.y) * e;
    setCam({ x, y, w });
    if (f >= 1) anim = null;
  }

  const bloomNow = () => (reduced.matches ? 1e6 : (performance.now() - sceneAt) / 1000);

  function frameFor(now: number): { frame: Frame; c: Cam; live: boolean } {
    if (RECORD) {
      const t = frozen ?? Math.min(DURATION, (now - recordStart) / 1000);
      return {
        frame: { time: t, bloom: t, seal: sealAt(t, SEAL_AT), hover: -1 },
        c: seq ? seq.cam(t) : FULL,
        live: frozen === null && t < DURATION,
      };
    }
    if (frozen !== null) {
      return { frame: { time: frozen, bloom: 1e6, seal: sealAt(1e6, 0), hover }, c: cam, live: false };
    }
    const dt = Math.min(0.1, Math.max(0, now - lastNow) / 1000);
    lastNow = now;
    if (!paused) motionT += dt;
    stepAnim(now);
    const bloom = bloomNow();
    return {
      frame: { time: motionT, bloom, seal: sealAt(bloom, SEAL_AFTER_BLOOM), hover },
      c: cam,
      live: !paused || anim !== null || bloom < SEAL_AFTER_BLOOM + 0.6,
    };
  }

  function draw(now: number): boolean {
    if (!scene) {
      renderer.draw(view(FULL), { time: 0, bloom: -1, seal: sealAt(0, 1), hover: -1 });
      return false;
    }
    const f = frameFor(now);
    if (RECORD) cam = f.c;
    renderer.draw(view(f.c), f.frame);
    if (!RECORD) syncChrome();
    return f.live;
  }

  /** The label steps away once you zoom in, and the zoom tools disable at their limits. */
  let chrome = '';
  function syncChrome(): void {
    syncRing();
    const target = anim ? anim.to : cam;
    const zoomed = cam.w < 0.985;
    const atMax = target.w <= (1 / MAX_ZOOM) * 1.001;
    const atFull = target.w >= 0.999;
    const key = `${zoomed}${atMax}${atFull}`;
    if (key === chrome) return;
    chrome = key;
    root.dataset.zoomed = String(zoomed);
    const set = (action: string, off: boolean) => {
      const b = document.querySelector(`[data-action=${action}]`);
      if (!b) return;
      if (off) b.setAttribute('aria-disabled', 'true');
      else b.removeAttribute('aria-disabled');
    };
    set('zoom-in', atMax);
    set('zoom-out', atFull);
    set('reset', atFull);
  }

  /** The painting's edges on screen, clamped to the window, for the canvas's focus ring. */
  let ring = '';
  function syncRing(): void {
    const a = toScreen(cam, 0, 0);
    const b = toScreen(cam, W, H);
    const inset = [a.y, stage.cssW - b.x, stage.cssH - b.y, a.x].map((v) => `${Math.max(0, v).toFixed(1)}px`).join(' ');
    if (inset === ring) return;
    ring = inset;
    viewport.style.setProperty('--ring-inset', inset);
  }

  function loop(now: number): void {
    raf = 0;
    frames.push(now);
    if (frames.length > 4000) frames.splice(0, frames.length - 4000);
    if (draw(now)) wake();
  }
  function wake(): void {
    if (raf || document.hidden || contextLost) return;
    raf = requestAnimationFrame(loop);
  }
  /** Draw now if nothing is animating (a frozen frame), otherwise let the loop do it. */
  function redraw(): void {
    if (frozen !== null) draw(performance.now());
    else wake();
  }

  // ------------------------------------------------------------------ resize, visibility, context
  measure();
  function relayout(): void {
    // A page that is hidden or collapsed for a moment (a minimised window, a full-page
    // capture) measures a pixel or less. Clamping the camera to that would throw it back
    // to the centre for good, so wait for a real size.
    if (REEL ? innerWidth < 2 || innerHeight < 2 : viewport.clientWidth < 2 || viewport.clientHeight < 2) return;
    measure();
    if (scene) seq = buildSequence(scene.landmarks, shortSide());
    setCam(cam);
    draw(performance.now());
  }
  new ResizeObserver(relayout).observe(REEL ? document.body : viewport);
  // The label's title is set in the web font, and its height can change once that arrives.
  if (!RECORD) document.fonts.addEventListener('loadingdone', relayout);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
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
    renderer = makeRenderer();
    if (scene) renderer.setScene(scene);
    draw(performance.now());
    wake();
  });

  // ------------------------------------------------------------------ picking and the card
  const card = new Card($('#card'));
  const timeNow = () =>
    frozen !== null ? frozen : RECORD ? Math.min(DURATION, (performance.now() - recordStart) / 1000) : motionT;

  /** The painting as it stands on screen: the camera and the moment the last frame drew. */
  interface Moment {
    c: Cam;
    t: number;
    bloom: number;
    seal: number;
  }
  const momentNow = (): Moment => {
    const bloom = frozen !== null ? 1e6 : bloomNow();
    return { c: cam, t: timeNow(), bloom, seal: sealAt(bloom, frozen !== null ? 0 : SEAL_AFTER_BLOOM).alpha };
  };

  function pickAtCss(x: number, y: number, slopPx: number, at: Moment = momentNow()): number {
    if (!scene || !drawn) return -1;
    const p = toWorld(at.c, x, y);
    return pick(drawn, scene.landmarks, at.t, at.bloom, at.seal, p.x, p.y, (slopPx * at.c.w) / fitCss(), scene.occ);
  }

  /** Sides for the slip, best first; hover passes the pointer's motion so the slip trails it. */
  let slipSides: readonly Side[] | undefined;

  function showCard(i: number, speak: boolean): void {
    const g = i < 0 ? undefined : drawn?.get(i);
    if (!g) {
      card.hide();
      if (hover !== -1) {
        hover = -1;
        redraw();
      }
      return;
    }
    const t = timeNow();
    const info = { char: charAt(g, t), part: g.part };
    // The card hangs beside the glyph's box as drawn (moved and turned), not beside the pointer.
    const p = scene ? pose(g, t, scene.landmarks, scene.occ) : g;
    const at = toScreen(cam, p.x, p.y);
    const fr = canvas.getBoundingClientRect();
    const r = ((g.size * fitCss()) / cam.w / 2) * (Math.abs(Math.cos(p.rot)) + Math.abs(Math.sin(p.rot)));
    // Held inside the drawn frame, so a recording of the reel frame keeps the slip whole.
    card.show(info, { x: fr.left + at.x, y: fr.top + at.y, r }, fr, slipSides);
    if (speak) status.textContent = announcement(info);
    if (hover !== i) {
      hover = i;
      redraw();
    }
  }

  // ------------------------------------------------------------------ the hook
  const hook: InkHook = {
    ready: false,
    seed,
    glyphs: 0,
    renderAt(t) {
      frozen = t;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      draw(performance.now());
      return frameHash(gl);
    },
    play() {
      frozen = null;
      recordStart = performance.now();
      frames.length = 0;
      wake();
    },
    hash() {
      // Once a frame is composited the drawing buffer reads back as cleared, so draw it again.
      draw(performance.now());
      return frameHash(gl);
    },
    cam: () => ({ ...cam }),
    setCam(c) {
      anim = null;
      setCam({ ...cam, ...c });
      redraw();
    },
    sequenceCam: (t) => (seq ? seq.cam(t) : null),
    info: () => ({
      buffer: [canvas.width, canvas.height],
      css: [stage.cssW, stage.cssH],
      dpr: window.devicePixelRatio,
      fit: fitCss(),
      record: RECORD,
      reel: REEL,
      paused,
      reduced: reduced.matches,
      seed,
      maxZoom: MAX_ZOOM,
      renderer: gl.getParameter(gl.RENDERER),
      /** The glyph the slip names, or -1. */
      hover,
    }),
    scene() {
      if (!scene || !drawn) return null;
      const all = drawn;
      // The glyphs are built into objects only if a caller reads them (tests and tools do).
      return {
        seed: scene.seed,
        landmarks: scene.landmarks,
        wash: scene.wash,
        occ: scene.occ,
        get glyphs() {
          return all.all().slice(0, -1);
        },
      };
    },
    drawn: () => drawn?.all() ?? [],
    pickAt(x, y, slopPx = MOUSE_SLOP) {
      const i = pickAtCss(x, y, slopPx);
      const g = drawn?.get(i);
      return g ? { index: i, char: charAt(g, timeNow()), part: g.part } : null;
    },
    poseOf(i) {
      const g = drawn?.get(i);
      return g && scene ? { ...pose(g, timeNow(), scene.landmarks, scene.occ), char: charAt(g, timeNow()) } : null;
    },
    toScreen: (wx, wy) => toScreen(cam, wx, wy),
    fallsDeepen(on) {
      renderer.fallsDeepen = on;
      redraw();
    },
    frames,
  };
  window.__ink = hook;

  // ------------------------------------------------------------------ input
  if (RECORD) {
    // No interface in record mode. R or Space starts the take again.
    addEventListener('keydown', (e) => {
      if (e.key === 'r' || e.key === 'R' || e.key === ' ') {
        e.preventDefault();
        hook.play();
      }
    });
  } else {
    const motionBtn = $('[data-action=motion]');
    const setPaused = (p: boolean) => {
      paused = p;
      motionBtn.setAttribute('aria-label', p ? 'Play motion' : 'Pause motion');
      motionBtn.dataset.state = p ? 'paused' : 'playing';
      lastNow = performance.now();
      wake();
    };
    setPaused(paused);
    reduced.addEventListener('change', () => {
      if (reduced.matches) setPaused(true);
      redraw();
    });

    const zoomStep = (factor: number) => {
      const base = anim ? anim.to : cam;
      animateTo(zoomAbout(base, factor, cam.x, cam.y), { x: cam.x, y: cam.y });
    };
    const panStep = (fx: number, fy: number) => {
      const base = anim ? anim.to : cam;
      const k = base.w / fitCss();
      animateTo({ ...base, x: base.x + fx * stage.cssW * k, y: base.y + fy * stage.cssH * k });
    };

    const noticeEl = $('#notice');
    let noticeTimer = 0;
    /** Show a line over the painting; it stays until `unnotice` when `ms` is 0. */
    const notice = (text: string, ms = 6000) => {
      noticeEl.textContent = text;
      noticeEl.hidden = false;
      clearTimeout(noticeTimer);
      if (ms > 0) noticeTimer = window.setTimeout(() => (noticeEl.hidden = true), ms);
    };
    const unnotice = (text: string) => {
      if (noticeEl.textContent !== text) return;
      clearTimeout(noticeTimer);
      noticeEl.hidden = true;
    };

    // WCAG 1.4.13. The pointer can travel from a mark onto its slip: once it has lingered on
    // the mark, and while it heads for the slip inside the hull of where it left the mark and
    // the slip's box, the marks it crosses don't take over (the safe area menus use). The slip
    // hangs on the side the pointer came from, so sweeping across the painting never runs
    // into it. Escape closes the slip from anywhere, and it stays closed until the pointer
    // finds another mark.
    const cardEl = $('#card');
    let aim: { x: number; y: number; d: number } | null = null;
    let lastPtr: { x: number; y: number } | null = null;
    let trend = { x: 0, y: 0 };
    let shownAt = 0;
    let holdTimer = 0;
    let onSlip = false;
    let dismissed = -1;
    let pressed: (Moment & { x: number; y: number; scene: Packed | null }) | null = null;
    const LINGER_MS = 200;
    const trailing = (): readonly Side[] => {
      const { x, y } = trend;
      if (Math.hypot(x, y) < 0.75) return ['right', 'left', 'below', 'above'];
      if (Math.abs(x) >= Math.abs(y)) return x > 0 ? ['left', 'above', 'below', 'right'] : ['right', 'below', 'above', 'left'];
      return y > 0 ? ['above', 'right', 'left', 'below'] : ['below', 'right', 'left', 'above'];
    };
    const slipRect = () => (card.info && !cardEl.hidden ? cardEl.getBoundingClientRect() : null);
    const distTo = (r: DOMRect, x: number, y: number) =>
      Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    const side = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const inTriangle = (p: Pt, a: Pt, b: Pt, c: Pt) => {
      const [d1, d2, d3] = [side(p, a, b), side(p, b, c), side(p, c, a)];
      return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    };
    const headingForSlip = (x: number, y: number) => {
      const r = slipRect();
      if (!aim || !r) return false;
      const pad = 4;
      const c: Pt[] = [
        { x: r.left - pad, y: r.top - pad },
        { x: r.right + pad, y: r.top - pad },
        { x: r.right + pad, y: r.bottom + pad },
        { x: r.left - pad, y: r.bottom + pad },
      ];
      if (![0, 1, 2, 3].some((k) => inTriangle({ x, y }, aim!, c[k], c[(k + 1) % 4]))) return false;
      // Only while it closes in; drifting back releases the slip at once.
      const d = distTo(r, x, y);
      if (d > aim.d + 2) return false;
      aim.d = Math.min(aim.d, d);
      return true;
    };
    const anchor = (x: number, y: number) => {
      const r = slipRect();
      aim = r ? { x, y, d: distTo(r, x, y) } : null;
    };
    const hoverAt = (x: number, y: number) => {
      clearTimeout(holdTimer);
      const fr = canvas.getBoundingClientRect();
      const cx = fr.left + x;
      const cy = fr.top + y;
      const i = pickAtCss(x, y, MOUSE_SLOP);
      if (i >= 0 && i === hover && card.info) return anchor(cx, cy);
      if (hover >= 0 && card.info && performance.now() - shownAt >= LINGER_MS && headingForSlip(cx, cy)) {
        // Resting short of the slip lets it go after a moment.
        holdTimer = window.setTimeout(() => {
          aim = null;
          if (!onSlip && lastPtr) hoverAt(lastPtr.x, lastPtr.y);
        }, 300);
        return;
      }
      if (i !== dismissed) dismissed = -1;
      slipSides = trailing();
      showCard(i === dismissed ? -1 : i, false);
      slipSides = undefined;
      shownAt = performance.now();
      if (i >= 0 && i !== dismissed) anchor(cx, cy);
      else aim = null;
    };
    const dismiss = () => {
      if (!card.info) return false;
      dismissed = hover;
      clearTimeout(holdTimer);
      aim = null;
      showCard(-1, false);
      return true;
    };
    cardEl.addEventListener('pointerenter', () => {
      onSlip = true;
      clearTimeout(holdTimer);
    });
    cardEl.addEventListener('pointerleave', (e) => {
      onSlip = false;
      aim = null;
      // Back over the painting, its own pointermove picks again.
      if (!(e.relatedTarget instanceof Node && viewport.contains(e.relatedTarget))) showCard(-1, false);
    });
    // The slip floats over the painting, so a wheel or trackpad pinch on it still zooms.
    cardEl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        viewport.dispatchEvent(new WheelEvent('wheel', e));
      },
      { passive: false },
    );
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !about.open && dismiss()) e.preventDefault();
    });

    attach(viewport, {
      pan(dx, dy) {
        anim = null;
        card.hide();
        setCam({ x: cam.x - (dx * cam.w) / fitCss(), y: cam.y - (dy * cam.w) / fitCss(), w: cam.w });
        redraw();
      },
      zoom(factor, x, y, animated) {
        card.hide();
        if (animated) {
          const p = toWorld(cam, x, y);
          animateTo(zoomAbout(anim ? anim.to : cam, factor, p.x, p.y), p);
        } else {
          anim = null;
          const g = wheelGrip;
          wheelGrip = g && g.cam === cam && Math.hypot(x - g.sx, y - g.sy) <= 2 ? g : gripAt(x, y);
          wheelGrip.w = clampW(wheelGrip.w / factor);
          holdGrip(wheelGrip, wheelGrip.w, x, y);
        }
        redraw();
      },
      pinch(scale, x, y, begin) {
        card.hide();
        anim = null;
        wheelGrip = null;
        if (begin || !pinchGrip) pinchGrip = gripAt(x, y);
        holdGrip(pinchGrip, clampW(pinchGrip.w / scale), x, y);
        redraw();
      },
      hover(x, y, mx, my) {
        // The first move onto the painting has no previous point here, so it uses the
        // browser's own movement, which counts from wherever the pointer was.
        const k = 0.5;
        trend = lastPtr ? { x: trend.x * k + (x - lastPtr.x) * (1 - k), y: trend.y * k + (y - lastPtr.y) * (1 - k) } : { x: mx, y: my };
        lastPtr = { x, y };
        hoverAt(x, y);
      },
      leave(to) {
        lastPtr = null;
        trend = { x: 0, y: 0 };
        if (to instanceof Node && cardEl.contains(to)) return;
        clearTimeout(holdTimer);
        aim = null;
        showCard(-1, false);
      },
      press(x, y) {
        pressed = { x, y, scene, ...momentNow() };
      },
      tap(x, y, kind) {
        clearTimeout(holdTimer);
        dismissed = -1;
        // A mark in the falls moves its own height in about a tenth of a second, less than a
        // tap lasts, so name what the finger came down on, not what has moved under it since.
        const at = pressed?.scene === scene ? pressed : null;
        pressed = null;
        const slop = kind === 'touch' ? TOUCH_SLOP : MOUSE_SLOP;
        const i = at ? pickAtCss(at.x, at.y, slop, at) : pickAtCss(x, y, slop);
        if (kind === 'mouse') slipSides = trailing();
        showCard(i, true);
        slipSides = undefined;
        // A click is intent enough: the slip holds for the pointer at once.
        shownAt = -Infinity;
        const fr = canvas.getBoundingClientRect();
        if (i >= 0 && kind === 'mouse') anchor(fr.left + x, fr.top + y);
        else aim = null;
      },
      key(e) {
        const step = e.shiftKey ? 0.4 : 0.12;
        switch (e.key) {
          case 'ArrowLeft':
            panStep(-step, 0);
            break;
          case 'ArrowRight':
            panStep(step, 0);
            break;
          case 'ArrowUp':
            panStep(0, -step);
            break;
          case 'ArrowDown':
            panStep(0, step);
            break;
          case '+':
          case '=':
            zoomStep(BUTTON_ZOOM);
            break;
          case '-':
          case '_':
            zoomStep(1 / BUTTON_ZOOM);
            break;
          case '0':
            animateTo(FULL);
            break;
          case 'Enter':
          case ' ': {
            const cx = stage.cssW / 2;
            const cy = stage.cssH / 2;
            const i = pickAtCss(cx, cy, 24);
            if (i < 0) {
              status.textContent = NOTHING_AT_CENTRE;
              notice(NOTHING_AT_CENTRE);
            }
            dismissed = -1;
            aim = null;
            showCard(i, true);
            return true;
          }
          case 'Escape':
            return dismiss();
          default:
            return false;
        }
        card.hide();
        redraw();
        return true;
      },
      touched() {
        lastNow = Math.max(lastNow, performance.now() - 16);
      },
    }, canvas);

    const regenerate = $('[data-action=regenerate]');
    const seedInUrl = () => new URLSearchParams(location.search).get('seed') || DEFAULT_SEED;
    let busy = false;
    /** Paint `next`: a new painting gets its own history entry; Back and Forward repaint theirs. */
    async function paint(next: string, fresh: boolean): Promise<void> {
      if (busy) return;
      busy = true;
      const from = location.search;
      let overtaken = false;
      regenerate.setAttribute('aria-disabled', 'true');
      regenerate.dataset.busy = 'true';
      // Painting takes a second or two: say so at once, on screen as well as to a screen
      // reader, and let the old painting fall back while the new one is made.
      const painting = fresh ? 'Painting a new landscape…' : 'Painting this landscape again…';
      status.textContent = painting;
      notice(painting, 0);
      canvas.dataset.busy = 'true';
      showCard(-1, false);
      try {
        const s = await compose(next);
        // Back or Forward pressed while it was painting wins: this painting is dropped
        // and the one the address now names is painted instead.
        overtaken = location.search !== from;
        if (!overtaken) {
          seed = next;
          if (fresh) {
            const url = new URL(location.href);
            url.searchParams.set('seed', seed);
            history.pushState(null, '', url);
          }
          // Back to full view first: the new painting's first frame is drawn as it installs.
          frozen = null;
          anim = null;
          setCam(FULL);
          hook.glyphs = install(s).length;
          hook.seed = seed;
          status.textContent = fresh ? 'A new painting is ready.' : 'The painting is ready.';
        }
      } catch {
        status.textContent = 'The new painting didn’t finish. Try again.';
        notice('The new painting didn’t finish. Try again.');
      } finally {
        busy = false;
        regenerate.removeAttribute('aria-disabled');
        delete regenerate.dataset.busy;
        delete canvas.dataset.busy;
        unnotice(painting);
        wake();
      }
      // The address names another painting now. After a failure, don't retry the same seed.
      if (seedInUrl() !== seed && (overtaken || seedInUrl() !== next)) void paint(seedInUrl(), false);
      else if (overtaken) status.textContent = '';
    }
    const newPainting = () => paint(randomSeed(), true);
    window.addEventListener('popstate', () => {
      if (seedInUrl() !== seed) void paint(seedInUrl(), false);
    });

    const dict = $('#dictionary');
    dict.innerHTML = dictionaryHtml();
    // When large text or a narrow screen makes the table scroll sideways, it joins the tab
    // order so the arrow keys can scroll it too.
    const scrollable = new ResizeObserver(() => {
      if (dict.scrollWidth > dict.clientWidth + 1) dict.tabIndex = 0;
      else dict.removeAttribute('tabindex');
    });
    scrollable.observe(dict);
    scrollable.observe(dict.firstElementChild!);
    rail($('.rail'));
    document.addEventListener('click', (e) => {
      const btn = (e.target as Element).closest<HTMLElement>('[data-action]');
      if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
      switch (btn.dataset.action) {
        case 'zoom-in':
          zoomStep(BUTTON_ZOOM);
          break;
        case 'zoom-out':
          zoomStep(1 / BUTTON_ZOOM);
          break;
        case 'reset':
          animateTo(FULL);
          break;
        case 'motion':
          setPaused(!paused);
          break;
        case 'regenerate':
          void newPainting();
          break;
        case 'about':
          $('#about-desc').innerHTML = desc.innerHTML;
          about.showModal();
          sheetMore();
          break;
        case 'close-about':
          about.close();
          break;
        default:
          return;
      }
      redraw();
    });
    about.addEventListener('click', (e) => {
      // A contents link scrolls the sheet to its heading and moves focus there, without
      // touching the address or the history.
      const link = (e.target as Element).closest<HTMLAnchorElement>('.sheet-toc a');
      if (link) {
        e.preventDefault();
        const heading = about.querySelector<HTMLElement>(link.hash);
        heading?.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'auto' : 'smooth' });
        heading?.focus({ preventScroll: true });
        return;
      }
      // A click on the backdrop lands on the dialog element itself.
      if (e.target === about) about.close();
    });
    // The foot's rule shows only while there is more of the sheet below it.
    const sheetMore = () => {
      about.dataset.more = String(about.scrollTop + about.clientHeight < about.scrollHeight - 1);
    };
    about.addEventListener('scroll', sheetMore, { passive: true });
    const sheetSize = new ResizeObserver(sheetMore);
    sheetSize.observe(about);
    sheetSize.observe($('.sheet-body'));
  }

  // ------------------------------------------------------------------ go
  draw(performance.now());
  hook.glyphs = install(await first).length;
  hook.seed = seed;
  if (frozen === null) wake();
  hook.ready = true;
  root.dataset.ready = 'true';
}

boot().catch((err: unknown) => {
  console.error(err);
  showFallback('Something went wrong while starting the painting. Reloading the page usually fixes it.');
});
