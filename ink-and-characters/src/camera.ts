import { H, W } from './landscape/types';

/** A camera on the painting: the centre in world units and the width of world it shows. */
export interface Cam {
  x: number;
  y: number;
  /** Visible width as a fraction of the full view's; the zoom is its inverse. */
  w: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 256;

export const FULL: Cam = { x: W / 2, y: H / 2, w: 1 };

/** A visible width held to the zoom range. */
export const clampW = (w: number): number => Math.min(1 / MIN_ZOOM, Math.max(1 / MAX_ZOOM, w));

/** Pixels per world unit at zoom 1: the whole painting, contained, inside the margins. */
export function fitScale(width: number, height: number, margin = 0): number {
  return Math.min((width - 2 * margin) / W, (height - 2 * margin) / H);
}

/**
 * Keep the painting filling the screen once it is larger than the screen, and centred
 * on any axis where it is still smaller.
 */
export function clampCam(c: Cam, width: number, height: number, fit: number): Cam {
  const w = clampW(c.w);
  const scale = fit / w;
  const halfW = width / (2 * scale);
  const halfH = height / (2 * scale);
  const x = halfW * 2 >= W ? W / 2 : Math.min(W - halfW, Math.max(halfW, c.x));
  const y = halfH * 2 >= H ? H / 2 : Math.min(H - halfH, Math.max(halfH, c.y));
  return { x, y, w };
}

/**
 * The smooth zoom-and-pan path of van Wijk and Nuij ("Smooth and efficient zooming and
 * panning", InfoVis 2003): the route between two views along which the perceived speed
 * is constant and the destination stays in sight. Returns its length and a sampler
 * taking the fraction travelled.
 */
export function zoomPath(a: Cam, b: Cam, rho = 1.3): { length: number; at: (f: number) => Cam } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  const r2 = rho * rho;
  if (d2 < 1e-12) {
    const k = Math.log(b.w / a.w);
    return {
      length: Math.abs(k) / rho,
      at: (f) => ({ x: a.x + dx * f, y: a.y + dy * f, w: a.w * Math.exp(k * f) }),
    };
  }
  const d = Math.sqrt(d2);
  const b0 = (b.w * b.w - a.w * a.w + r2 * r2 * d2) / (2 * a.w * r2 * d);
  const b1 = (b.w * b.w - a.w * a.w - r2 * r2 * d2) / (2 * b.w * r2 * d);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  const c0 = Math.cosh(r0);
  return {
    length: S,
    at: (f) => {
      if (f >= 1) return { ...b };
      const s = f * S;
      const u = (a.w / (r2 * d)) * (c0 * Math.tanh(rho * s + r0) - Math.sinh(r0));
      return { x: a.x + dx * u, y: a.y + dy * u, w: (a.w * c0) / Math.cosh(rho * s + r0) };
    },
  };
}

/**
 * Zoom from a wide view into a target, interpolating the width in log space while the
 * target drifts from where it sits on screen to the centre. Each view nests inside
 * the one before (the drift never outruns the zoom by more than about an eighth), so a
 * zoom that starts on the whole painting never shows anything beyond its edges. The van
 * Wijk path pans ahead of the zoom and would. Run it backwards to pull back out.
 */
export function zoomInto(a: Cam, b: Cam): { at: (f: number) => Cam } {
  const k = Math.log(b.w / a.w);
  const ox = (b.x - a.x) / a.w;
  const oy = (b.y - a.y) / a.w;
  return {
    at: (f) => {
      if (f <= 0) return { ...a };
      if (f >= 1) return { ...b };
      const w = a.w * Math.exp(k * f);
      const g = 1 - f * f * (3 - 2 * f);
      return { x: b.x - w * ox * g, y: b.y - w * oy * g, w };
    },
  };
}

/**
 * Travel from rest to rest: speed rises along a half cosine over the first `a` of the
 * time, holds, and falls over the last `b`. Acceleration stays continuous, so there is
 * no jolt where one move ends and the next begins.
 */
export function ramp(f: number, a: number, b: number): number {
  if (f <= 0) return 0;
  if (f >= 1) return 1;
  const v = 1 / (1 - a / 2 - b / 2);
  const rise = (t: number, len: number) => v * (t / 2 - (len / (2 * Math.PI)) * Math.sin((Math.PI * t) / len));
  if (f < a) return rise(f, a);
  if (f > 1 - b) return 1 - rise(1 - f, b);
  return v * (a / 2 + (f - a));
}

/** Zoom by `factor` about a point given in world units, keeping that point under the cursor. */
export function zoomAbout(c: Cam, factor: number, px: number, py: number): Cam {
  const w = clampW(c.w / factor);
  const k = w / c.w;
  return { x: px + (c.x - px) * k, y: py + (c.y - py) * k, w };
}
