import { KEY_DIST, TAKE } from './config';
import type { Pose } from './render/stage';

/*
 * The record take, 20 s, PRD page 7:
 *   0–4 s    fly forward into the cloud; glyphs stream past
 *   4–10 s   a slow arc through the cloud, then out; still chaos
 *   10–13 s  ease into the key view, lock at 11 s and hold
 *   13–18 s  a slow orbit off-axis; the picture shears into streaks
 *   18–20 s  back toward alignment, so the last frame runs into the first
 * Everything except the lock is one smooth spline that wraps from 13 s round to 10.6 s;
 * the lock is its own short segment that arrives fast and stops dead, which is the snap.
 */
type Key = [time: number, yaw: number, pitch: number, dist: number];

const LOCK_FROM = 10.55;
export const LOCK_AT = 11;
export const HOLD_UNTIL = 13;

const PATH: Key[] = [
  [13, 0, 0, KEY_DIST],
  [15, 2.4, 0.4, KEY_DIST],
  [17, 7.2, -0.8, 10.15],
  [18, 8.2, 0.2, 10.2],
  [20, 3.2, 1.4, 10.5],
  [24, 8, -3, 3.0],
  [26, -12, 5, 3.1],
  [28, -26, 14, 3.6],
  [29.2, -10, 18, 6.2],
  [30, 14, 10, 11.4],
  [20 + LOCK_FROM, 4.2, 1.6, 10.25],
];

type Vec = [number, number, number];

const toVec = (k: Key): Vec => [k[1], k[2], Math.log(k[3])];

function tangents(keys: Key[]): Vec[] {
  return keys.map((_, i) => {
    if (i === 0) return [0, 0, 0];
    const a = toVec(keys[i - 1]);
    const b = toVec(keys[Math.min(keys.length - 1, i + 1)]);
    const dt = keys[Math.min(keys.length - 1, i + 1)][0] - keys[i - 1][0];
    const m: Vec = [(b[0] - a[0]) / dt, (b[1] - a[1]) / dt, (b[2] - a[2]) / dt];
    // The last key hands over to the lock still moving towards it, a little slower.
    return i === keys.length - 1 ? (m.map((v) => v * 0.6) as Vec) : m;
  });
}

const TANGENTS = tangents(PATH);

function hermite(p0: Vec, m0: Vec, p1: Vec, m1: Vec, dt: number, s: number): Vec {
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  return [0, 1, 2].map((a) => h00 * p0[a] + h10 * dt * m0[a] + h01 * p1[a] + h11 * dt * m1[a]) as Vec;
}

function spline(t: number): Vec {
  let i = 0;
  while (i < PATH.length - 2 && t > PATH[i + 1][0]) i++;
  const k0 = PATH[i];
  const k1 = PATH[i + 1];
  const dt = k1[0] - k0[0];
  const s = Math.min(1, Math.max(0, (t - k0[0]) / dt));
  return hermite(toVec(k0), TANGENTS[i], toVec(k1), TANGENTS[i + 1], dt, s);
}

const fromVec = (v: Vec): Pose => ({ yaw: v[0], pitch: v[1], dist: Math.exp(v[2]) });

const KEY_VEC: Vec = [0, 0, Math.log(KEY_DIST)];

/** Speed at the lock, as a multiple of the average speed over the lock segment. */
const SNAP = 2.6;

/** The camera pose at time t of the record take. */
export function takePose(time: number): Pose {
  const t = ((time % TAKE) + TAKE) % TAKE;
  if (t >= LOCK_AT && t < HOLD_UNTIL) return { yaw: 0, pitch: 0, dist: KEY_DIST };
  if (t >= LOCK_FROM && t < LOCK_AT) {
    const p0 = toVec(PATH[PATH.length - 1]);
    const m0 = TANGENTS[TANGENTS.length - 1];
    const dt = LOCK_AT - LOCK_FROM;
    const m1 = [0, 1, 2].map((a) => ((KEY_VEC[a] - p0[a]) / dt) * SNAP) as Vec;
    return fromVec(hermite(p0, m0, KEY_VEC, m1, dt, (t - LOCK_FROM) / dt));
  }
  return fromVec(spline(t < LOCK_FROM ? t + TAKE : t));
}

/** Angle between the camera's direction from the pivot and the key direction, in degrees. */
export function offAngle(p: Pose): number {
  const y = (p.yaw * Math.PI) / 180;
  const x = (p.pitch * Math.PI) / 180;
  const c = Math.cos(x) * Math.cos(y);
  return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
}
