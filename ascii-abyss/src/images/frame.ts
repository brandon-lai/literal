import { COLS, REEL_H, REEL_W, ROWS } from '../config';
import type { Grid } from '../cloud';
import { linearToSrgb } from '../cloud';

/** Canvas pixels per cell, each way, when a picture is drawn before it is averaged into cells. */
const SS = 4;

export const SRGB_TO_LINEAR = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    t[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  return t;
})();

/**
 * A black canvas the picture is drawn on, in key-frame coordinates (1080 × 1920, the Reel).
 * Each cell is SS × SS canvas pixels, so the transform scales x and y differently; what is
 * round in key-frame coordinates is round on screen from the key view.
 */
export function frameCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * SS;
  canvas.height = ROWS * SS;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(canvas.width / REEL_W, 0, 0, canvas.height / REEL_H, 0, 0);
  return { canvas, ctx };
}

/** Average the canvas into cells, in linear light. */
export function canvasToGrid(canvas: HTMLCanvasElement): Grid {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas unavailable');
  const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return pixelsToGrid(data, width);
}

export function pixelsToGrid(data: Uint8ClampedArray, width: number): Grid {
  const rgb = new Float32Array(COLS * ROWS * 3);
  const light = new Float32Array(COLS * ROWS);
  const inv = 1 / (SS * SS);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let y = 0; y < SS; y++) {
        let o = ((r * SS + y) * width + c * SS) * 4;
        for (let x = 0; x < SS; x++, o += 4) {
          sr += SRGB_TO_LINEAR[data[o]];
          sg += SRGB_TO_LINEAR[data[o + 1]];
          sb += SRGB_TO_LINEAR[data[o + 2]];
        }
      }
      const i = r * COLS + c;
      rgb[i * 3] = sr * inv;
      rgb[i * 3 + 1] = sg * inv;
      rgb[i * 3 + 2] = sb * inv;
      light[i] = linearToSrgb(0.2126 * sr * inv + 0.7152 * sg * inv + 0.0722 * sb * inv);
    }
  }
  return { cols: COLS, rows: ROWS, rgb, light };
}
