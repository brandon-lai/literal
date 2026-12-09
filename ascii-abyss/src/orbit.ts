import { KEY_DIST } from './config';
import type { Pose } from './render/stage';
import { offAngle } from './camera';

/*
 * Interactive camera: drag orbits the pivot, scroll or pinch flies in and out, and both
 * carry on a little after release. Near the key view a magnet takes over: inside the
 * capture cone it pulls the camera in, gently at first and then all at once, and locks it
 * exactly on the key pose, so the picture snaps from streaks to sharp in the last instant.
 */
const MIN_DIST = 1.6;
const MAX_DIST = 34;
const MAX_PITCH = 78;
/** Inside this cone (degrees) and distance band a released camera is pulled into alignment. */
const CAPTURE = 6;
const CAPTURE_DIST = 2.6;
/** While dragging, the key view is sticky inside this cone, a detent you can feel. */
const DETENT = 0.9;

/** An alignment in two parts: a glide to the edge of the capture cone, then the snap. */
export interface Snap {
  from: Pose;
  via: Pose;
  start: number;
  glide: number;
  pull: number;
}

export class Orbit {
  pose: Pose;
  /** Velocity in degrees and log-distance per second, for the glide after release. */
  private vel = { yaw: 0, pitch: 0, dist: 0 };
  private raw: Pose;
  dragging = false;
  snap: Snap | null = null;
  locked = false;
  onLock: (locked: boolean) => void = () => {};

  constructor(start: Pose) {
    this.pose = { ...start };
    this.raw = { ...start };
  }

  set(p: Pose): void {
    this.pose = { ...p };
    this.raw = { ...p };
    this.vel = { yaw: 0, pitch: 0, dist: 0 };
    this.snap = null;
    this.setLocked(isKey(p));
  }

  beginDrag(): void {
    this.dragging = true;
    this.snap = null;
    this.raw = { ...this.pose };
    this.vel = { yaw: 0, pitch: 0, dist: 0 };
  }

  /** Drag by a number of degrees; dt is the time since the last move, for the release glide. */
  drag(dyaw: number, dpitch: number, dt: number): void {
    this.raw.yaw = wrap(this.raw.yaw + dyaw);
    this.raw.pitch = clamp(this.raw.pitch + dpitch, -MAX_PITCH, MAX_PITCH);
    if (dt > 0) {
      const k = Math.min(1, dt / 0.05);
      this.vel.yaw += (dyaw / dt - this.vel.yaw) * k;
      this.vel.pitch += (dpitch / dt - this.vel.pitch) * k;
    }
    this.pose = detent(this.raw);
    this.setLocked(isKey(this.pose));
  }

  endDrag(idleMs: number): void {
    this.dragging = false;
    if (idleMs > 80) this.vel = { yaw: 0, pitch: 0, dist: 0 };
    this.raw = { ...this.pose };
  }

  /** Fly in (positive) or out by a factor in log-distance. */
  fly(amount: number, glide = true): void {
    this.snap = null;
    if (glide) this.vel.dist += amount * 6;
    else {
      this.pose.dist = clamp(this.pose.dist * Math.exp(-amount), MIN_DIST, MAX_DIST);
      this.raw = { ...this.pose };
    }
    this.setLocked(isKey(this.pose));
  }

  nudge(dyaw: number, dpitch: number): void {
    this.snap = null;
    this.vel = { yaw: 0, pitch: 0, dist: 0 };
    this.pose = { yaw: wrap(this.pose.yaw + dyaw), pitch: clamp(this.pose.pitch + dpitch, -MAX_PITCH, MAX_PITCH), dist: this.pose.dist };
    this.raw = { ...this.pose };
    this.setLocked(isKey(this.pose));
  }

  /** Start the snap into the key view from wherever the camera is. */
  align(now: number, instant = false): void {
    this.vel = { yaw: 0, pitch: 0, dist: 0 };
    if (instant || isKey(this.pose)) {
      this.set(KEY);
      return;
    }
    const from = { ...this.pose };
    const off = offAngle(from);
    const far = off > CAPTURE * 0.75 || Math.abs(from.dist - KEY_DIST) > CAPTURE_DIST * 0.5;
    // The glide ends 4° out, on the same side, at the key distance; the snap does the rest.
    const k = off > 1e-6 ? Math.min(1, 4 / off) : 0;
    const via = far ? { yaw: from.yaw * k, pitch: from.pitch * k, dist: KEY_DIST * Math.pow(from.dist / KEY_DIST, 0.08) } : from;
    const glide = far ? clamp(0.3 + off * 0.012 + Math.abs(Math.log(from.dist / KEY_DIST)) * 0.5, 0.35, 1.3) : 0;
    this.snap = { from, via, start: now, glide, pull: clamp(0.2 + offAngle(via) * 0.05, 0.24, 0.5) };
  }

  /** Advance the glide and the magnet. Returns true while anything is still moving. */
  step(now: number, dt: number): boolean {
    if (this.dragging) return false;
    if (this.snap) {
      const { from, via, start, glide, pull } = this.snap;
      const t = now - start;
      if (t < glide) {
        this.pose = mix(from, via, easeInOut(t / glide));
        this.setLocked(false);
        return true;
      }
      const s = clamp((t - glide) / pull, 0, 1);
      if (s >= 1) {
        this.set(KEY);
        return false;
      }
      this.pose = mix(via, KEY, snapEase(s));
      this.setLocked(false);
      return true;
    }
    const damp = Math.exp(-dt / 0.32);
    const moving = Math.abs(this.vel.yaw) + Math.abs(this.vel.pitch) > 0.4 || Math.abs(this.vel.dist) > 0.01;
    if (moving) {
      this.pose = {
        yaw: wrap(this.pose.yaw + this.vel.yaw * dt),
        pitch: clamp(this.pose.pitch + this.vel.pitch * dt, -MAX_PITCH, MAX_PITCH),
        dist: clamp(this.pose.dist * Math.exp(-this.vel.dist * dt), MIN_DIST, MAX_DIST),
      };
      this.vel.yaw *= damp;
      this.vel.pitch *= damp;
      this.vel.dist *= damp;
      this.raw = { ...this.pose };
    } else this.vel = { yaw: 0, pitch: 0, dist: 0 };
    // The magnet: once the glide has nearly settled inside the capture cone, snap in.
    const speed = Math.hypot(this.vel.yaw, this.vel.pitch);
    if (!isKey(this.pose) && inCapture(this.pose) && speed < 12) {
      this.align(now);
      return true;
    }
    this.setLocked(isKey(this.pose));
    return moving;
  }

  private setLocked(v: boolean): void {
    if (v === this.locked) return;
    this.locked = v;
    this.onLock(v);
  }
}

export const KEY: Pose = { yaw: 0, pitch: 0, dist: KEY_DIST };

export function isKey(p: Pose): boolean {
  return Math.abs(p.yaw) < 1e-6 && Math.abs(p.pitch) < 1e-6 && Math.abs(p.dist - KEY_DIST) < 1e-6;
}

function inCapture(p: Pose): boolean {
  return offAngle(p) < CAPTURE && Math.abs(p.dist - KEY_DIST) < CAPTURE_DIST;
}

/** Slow to start, then all at once: the camera is drawn in, and clicks into place. */
export function snapEase(s: number): number {
  return Math.pow(clamp(s, 0, 1), 2.6);
}

function easeInOut(s: number): number {
  const x = clamp(s, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function mix(a: Pose, b: Pose, e: number): Pose {
  return {
    yaw: a.yaw + (b.yaw - a.yaw) * e,
    pitch: a.pitch + (b.pitch - a.pitch) * e,
    dist: Math.exp(Math.log(a.dist) + (Math.log(b.dist) - Math.log(a.dist)) * e),
  };
}

/** While dragging, angles inside the detent read as exactly aligned, and the rest is eased out of it. */
function detent(raw: Pose): Pose {
  const a = offAngle(raw);
  const nearDist = Math.abs(raw.dist - KEY_DIST) < 0.4;
  if (!nearDist || a >= DETENT * 3) return { ...raw };
  if (a < DETENT) return { ...KEY };
  const k = (a - DETENT) / (DETENT * 2);
  const scale = (DETENT * 3 * k) / a;
  return { yaw: raw.yaw * scale, pitch: raw.pitch * scale, dist: raw.dist };
}

function wrap(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v));
}
