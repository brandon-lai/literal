import type { Grid } from '../cloud';
import { srgbToLinear } from '../cloud';
import { REEL_H, REEL_W } from '../config';
import { canvasToGrid, frameCanvas } from './frame';

export class DecodeError extends Error {}

/**
 * Decode a dropped file in the browser and sample it to cells. Nothing leaves the page.
 * The picture is fitted inside the 9:16 frame on black, so transparent pixels and any
 * margin are void, then levelled so its darkest and brightest cells use the full ramp.
 */
export async function gridFromFile(file: Blob): Promise<Grid> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new DecodeError('decode');
  }
  try {
    const { canvas, ctx } = frameCanvas();
    const s = Math.min(REEL_W / bitmap.width, REEL_H / bitmap.height);
    const w = bitmap.width * s;
    const h = bitmap.height * s;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, (REEL_W - w) / 2, (REEL_H - h) / 2, w, h);
    const grid = canvasToGrid(canvas);
    levels(grid);
    return grid;
  } finally {
    bitmap.close();
  }
}

/** Stretch lightness so the 1st percentile of lit cells is black and the 99.5th is white. */
export function levels(grid: Grid): void {
  const lit: number[] = [];
  for (let i = 0; i < grid.light.length; i++) if (grid.light[i] > 0.02) lit.push(grid.light[i]);
  if (lit.length < 50) return;
  lit.sort((a, b) => a - b);
  const lo = lit[Math.floor(lit.length * 0.01)];
  const hi = lit[Math.min(lit.length - 1, Math.floor(lit.length * 0.995))];
  if (hi - lo < 0.08) return;
  for (let i = 0; i < grid.light.length; i++) {
    const l = grid.light[i];
    if (l <= 0.02) continue;
    const t = Math.min(1, Math.max(0, (l - lo) / (hi - lo)));
    const before = srgbToLinear(l);
    const after = srgbToLinear(t);
    const k = before > 1e-6 ? after / before : 0;
    grid.light[i] = t;
    for (let a = 0; a < 3; a++) grid.rgb[i * 3 + a] = Math.min(1, grid.rgb[i * 3 + a] * k);
  }
}
