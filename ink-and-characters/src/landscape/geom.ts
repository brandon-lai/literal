/** Plane geometry for brush paths and form outlines, in world units (y down). */

export type P = [number, number];

export function pathLength(pts: readonly P[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return len;
}

/** Points every `step` along a polyline, keeping both ends. */
export function resample(pts: readonly P[], step: number): P[] {
  if (pts.length < 2) return pts.map((p) => [p[0], p[1]]);
  const out: P[] = [[pts[0][0], pts[0][1]]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    let s = step - carry;
    while (s <= len) {
      const t = s / len;
      out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
      s += step;
    }
    carry = len - (s - step);
  }
  const last = pts[pts.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > step * 0.25) out.push([last[0], last[1]]);
  return out;
}

/** Chaikin corner cutting: a smoother line through the same region. Keeps the ends. */
export function smooth(pts: readonly P[], rounds = 2): P[] {
  let cur = pts.map((p) => [p[0], p[1]] as P);
  for (let r = 0; r < rounds; r++) {
    if (cur.length < 3) return cur;
    const next: P[] = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const [ax, ay] = cur[i];
      const [bx, by] = cur[i + 1];
      next.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    next.push(cur[cur.length - 1]);
    cur = next;
  }
  return cur;
}

/** Linear subdivision: `n` points per segment. */
export function subdivide(pts: readonly P[], n: number): P[] {
  const out: P[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t]);
    }
  }
  if (pts.length) out.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
  return out;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function bounds(pts: readonly P[]): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

/** Even-odd point in polygon. */
export function inside(poly: readonly P[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function translate(pts: readonly P[], dx: number, dy: number): P[] {
  return pts.map(([x, y]) => [x + dx, y + dy]);
}
