import type { Grid } from '../cloud';
import { BLACK_CUT, KEY_ASPECT } from '../config';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The lit part of a picture, as fractions of the key frame (0 at the top left, 1 at the bottom right). */
export function pictureBounds(grid: Grid): Box {
  let c0 = grid.cols;
  let c1 = -1;
  let r0 = grid.rows;
  let r1 = -1;
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      if (grid.light[r * grid.cols + c] < BLACK_CUT) continue;
      if (c < c0) c0 = c;
      if (c > c1) c1 = c;
      if (r < r0) r0 = r;
      if (r > r1) r1 = r;
    }
  }
  if (c1 < 0) return { left: 0, top: 0, right: 0, bottom: 0 };
  return { left: c0 / grid.cols, top: r0 / grid.rows, right: (c1 + 1) / grid.cols, bottom: (r1 + 1) / grid.rows };
}

/**
 * Where the key frame goes in a w × h viewport so that no plate covers the picture. The frame
 * is fitted whole ("contain") and centred; a plate that overlaps the picture pushes it down
 * (plates in the top half) or up (bottom half) by `shift` px, and only when the room between
 * the plates is shorter than the picture does it shrink, by `scale`, about the viewport centre.
 */
export function fitFrame(w: number, h: number, picture: Box, plates: readonly Box[], gap: number): { shift: number; scale: number } {
  const none = { shift: 0, scale: 1 };
  const fh = Math.min(h, w / KEY_ASPECT);
  const fw = fh * KEY_ASPECT;
  const fx = (w - fw) / 2;
  const fy = (h - fh) / 2;
  const x0 = fx + picture.left * fw;
  const x1 = fx + picture.right * fw;
  const y0 = fy + picture.top * fh;
  const y1 = fy + picture.bottom * fh;
  if (y1 <= y0) return none;
  let top = 0;
  let bottom = h;
  for (const p of plates) {
    if (p.bottom <= p.top || p.right <= x0 || p.left >= x1) continue;
    if (p.top + p.bottom < h) top = Math.max(top, p.bottom + gap);
    else bottom = Math.min(bottom, p.top - gap);
  }
  if (y0 >= top && y1 <= bottom) return none;
  const room = bottom - top;
  const tall = y1 - y0;
  if (room <= 0) return none;
  if (tall <= room) return { shift: y0 < top ? top - y0 : bottom - y1, scale: 1 };
  // Never below 0.6: past that a plate over the edge of a picture beats a postage stamp.
  const scale = Math.max(0.6, room / tall);
  const cy = h / 2;
  return { shift: (top + bottom) / 2 - (cy + ((y0 + y1) / 2 - cy) * scale), scale };
}
