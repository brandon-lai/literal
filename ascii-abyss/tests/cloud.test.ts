import { describe, expect, it } from 'vitest';
import { offAngle, takePose, LOCK_AT, HOLD_UNTIL } from '../src/camera';
import { buildCloud, glyphPosition, shade, srgbToLinear, type Grid } from '../src/cloud';
import { BUDGET, BUDGET_MAX, BUDGET_MIN, COLS, FAR, KEY_DIST, NEAR, ROWS, TAKE, TAN_X, TAN_Y } from '../src/config';
import { setWebmDuration } from '../src/reel';
import { fitFrame, pictureBounds } from '../src/ui/fit';

/** A dial-like test picture: a bright ring and face on black, with a dark gap between. */
function discGrid(): Grid {
  const rgb = new Float32Array(COLS * ROWS * 3);
  const light = new Float32Array(COLS * ROWS);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      const d = Math.hypot((c - COLS / 2) / (COLS / 2), ((r - ROWS / 2) / (ROWS / 2)) * (ROWS / COLS));
      const l = d < 0.6 ? 0.35 + 0.5 * (1 - d) : d < 0.7 ? 0.02 : d < 0.85 ? 0.9 : 0;
      light[i] = l;
      const lin = srgbToLinear(l);
      rgb.set([lin * 0.6, lin * 0.8, lin], i * 3);
    }
  }
  return { cols: COLS, rows: ROWS, rgb, light };
}

const RAMP = { glyphs: [3, 1, 4, 1, 5, 9, 2, 6] };
const grid = discGrid();
const cloud = buildCloud(grid, RAMP, { seed: 7 });

/** Where glyph j lands for the key camera, in cell units (column, row from the top). */
function keyCell(j: number, t: number): [number, number] {
  const [x, y, z] = glyphPosition(cloud, j, t);
  const depth = KEY_DIST - z;
  return [((x / depth / TAN_X + 1) * COLS) / 2 - 0.5, ((1 - y / depth / TAN_Y) * ROWS) / 2 - 0.5];
}

describe('the cloud', () => {
  it('puts every glyph on its own cell from the key camera, at any moment of the drift', () => {
    let worst = 0;
    for (let j = 0; j < cloud.count; j += 7) {
      const [c0, r0] = keyCell(j, 0);
      for (const t of [0, 4.2, 12, 17.9]) {
        const [c, r] = keyCell(j, t);
        worst = Math.max(worst, Math.abs(c - Math.round(c0)), Math.abs(r - Math.round(r0)));
      }
    }
    expect(worst).toBeLessThan(1e-3);
  });

  it('keeps every glyph between the near and far depths while it drifts', () => {
    for (let j = 0; j < cloud.count; j += 11) {
      for (const t of [0, 5, 10, 15]) {
        const depth = KEY_DIST - glyphPosition(cloud, j, t)[2];
        expect(depth).toBeGreaterThanOrEqual(NEAR - 1e-6);
        expect(depth).toBeLessThanOrEqual(FAR + 1e-6);
      }
    }
  });

  it('skips black cells and lands near its budget', () => {
    const black = grid.light.filter((l) => l < 0.08).length;
    expect(cloud.skipped).toBe(black);
    for (let j = 0; j < cloud.count; j += 5) {
      const [c, r] = keyCell(j, 0).map(Math.round);
      expect(grid.light[r * COLS + c]).toBeGreaterThanOrEqual(0.08);
    }
    expect(cloud.count).toBeGreaterThanOrEqual(BUDGET_MIN);
    expect(cloud.count).toBeLessThanOrEqual(BUDGET_MAX);
    expect(Math.abs(cloud.count - BUDGET) / BUDGET).toBeLessThan(0.05);
  });

  it('shares each cell’s colour between its glyphs so they add back up to the cell', () => {
    const sums = new Map<number, number[]>();
    for (let j = 0; j < cloud.count; j++) {
      const [c, r] = keyCell(j, 0).map(Math.round);
      const i = r * COLS + c;
      const s = sums.get(i) ?? [0, 0, 0];
      for (let a = 0; a < 3; a++) s[a] += cloud.color[j * 3 + a];
      sums.set(i, s);
    }
    for (const [i, s] of sums) {
      const lin = srgbToLinear(shade(grid.light[i], RAMP.glyphs.length).level);
      // The test picture's blue channel is its brightest, so it carries the full level.
      expect(s[2]).toBeCloseTo(lin, 5);
      expect(s[0] / s[2]).toBeCloseTo(0.6, 5);
    }
  });

  it('is the same cloud for the same seed, and a different one for another', () => {
    const again = buildCloud(grid, RAMP, { seed: 7 });
    expect(again.count).toBe(cloud.count);
    expect(again.motion).toEqual(cloud.motion);
    expect(buildCloud(grid, RAMP, { seed: 8 }).motion).not.toEqual(cloud.motion);
  });
});

describe('the take', () => {
  it('loops: the last frame runs into the first', () => {
    const a = takePose(0);
    const b = takePose(TAKE - 1e-6);
    expect(b.yaw).toBeCloseTo(a.yaw, 3);
    expect(b.pitch).toBeCloseTo(a.pitch, 3);
    expect(b.dist).toBeCloseTo(a.dist, 3);
  });

  it('holds the key view from the lock until 13 s', () => {
    for (let t = LOCK_AT; t < HOLD_UNTIL; t += 0.25) expect(offAngle(takePose(t))).toBe(0);
  });

  it('moves without jumps, and snaps into the lock', () => {
    let worst = 0;
    for (let t = 0; t < TAKE; t += 1 / 60) {
      const a = takePose(t);
      const b = takePose(t + 1 / 60);
      worst = Math.max(worst, Math.hypot(b.yaw - a.yaw, b.pitch - a.pitch));
    }
    // 60 fps steps stay under 1.2° anywhere in the take, the lock included.
    expect(worst).toBeLessThan(1.2);
    // The snap: the last tenth of a second before the lock covers more angle than the
    // tenth before it, so the picture goes from streaks to sharp at the end of the ease.
    const late = offAngle(takePose(LOCK_AT - 0.1));
    const before = offAngle(takePose(LOCK_AT - 0.2)) - late;
    expect(late).toBeGreaterThan(before);
  });
});

describe('the Reel file', () => {
  const ebml = (id: number[], body: number[]) => [...id, 0x80 | body.length, ...body];

  it('writes a Duration into a MediaRecorder-style WebM that has none', () => {
    const header = ebml([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]);
    const info = ebml([0x15, 0x49, 0xa9, 0x66], [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]);
    const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x81, 0x00];
    const segment = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, ...info, ...cluster];
    const input = new Uint8Array([...header, ...segment]);
    const out = setWebmDuration(input, 20_000);
    expect(out).not.toBeNull();
    const bytes = out as Uint8Array<ArrayBuffer>;
    expect(bytes.length).toBe(input.length + 11);
    const at = bytes.findIndex((v, i) => v === 0x44 && bytes[i + 1] === 0x89);
    expect(at).toBeGreaterThan(0);
    // TimecodeScale is 1 ms, so the float is in milliseconds.
    expect(new DataView(bytes.buffer).getFloat64(at + 3)).toBe(20_000);
    // Info grew by the new element; the cluster after it is untouched.
    const infoAt = header.length + 12;
    expect(bytes[infoAt + 4]).toBe(0x80 | (7 + 11));
    expect([...bytes.slice(-cluster.length)]).toEqual(cluster);
  });
});

describe('the frame fit', () => {
  // A 768 × 1024 tablet: the key frame is 576 × 1024, centred.
  const W = 768;
  const H = 1024;
  /** A picture lit in rows r0..r1-1 and the middle half of the columns. */
  function lit(r0: number, r1: number): Grid {
    const light = new Float32Array(COLS * ROWS);
    for (let r = r0; r < r1; r++) light.fill(1, r * COLS + COLS / 4, r * COLS + (3 * COLS) / 4);
    return { cols: COLS, rows: ROWS, rgb: new Float32Array(COLS * ROWS * 3), light };
  }
  const title = (bottom: number) => ({ left: 16, top: 16, right: 370, bottom });

  it('leaves the frame alone when no plate covers the picture', () => {
    expect(fitFrame(W, H, pictureBounds(lit(22, 198)), [title(89)], 8)).toEqual({ shift: 0, scale: 1 });
  });

  it('moves the picture down from under a plate at the top, without shrinking it', () => {
    const f = fitFrame(W, H, pictureBounds(lit(11, 187)), [title(89)], 8);
    expect(f.scale).toBe(1);
    expect(f.shift).toBeCloseTo(89 + 8 - (11 / ROWS) * H);
  });

  it('shrinks it only when it is taller than the room between the plates', () => {
    const rail = { left: 200, top: 940, right: 560, bottom: 1000 };
    const f = fitFrame(W, H, pictureBounds(lit(0, ROWS)), [title(96), rail], 8);
    expect(f.scale).toBeCloseTo((940 - 8 - (96 + 8)) / H);
    expect(H / 2 - (H / 2) * f.scale + f.shift).toBeCloseTo(96 + 8);
  });
});
