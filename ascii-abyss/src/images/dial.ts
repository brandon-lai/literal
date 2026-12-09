import type { Grid } from '../cloud';
import { canvasToGrid, frameCanvas } from './frame';

/*
 * An original three-hand dial with small seconds, drawn in key-frame coordinates (1080 × 1920).
 * No name, logo or wordmark, and not modelled on any real watch: a midnight sunburst face,
 * applied batons, sword hands at 10:09, a recessed seconds sub-dial at 6 and a steel case.
 * Every part is outlined in black, because a black gap is empty void in the cloud and that
 * is what keeps the shapes apart at 160 × 220 cells.
 */
const CX = 540;
const CY = 880;
const TAU = Math.PI * 2;

/** Angle on the dial (0 at 12, clockwise) to a point at radius r. */
function at(angle: number, r: number, cx = CX, cy = CY): [number, number] {
  return [cx + Math.sin(angle) * r, cy - Math.cos(angle) * r];
}

function steel(ctx: CanvasRenderingContext2D, rotate = 0): CanvasGradient {
  const g = ctx.createConicGradient(rotate - Math.PI / 2, CX, CY);
  const stops: [number, string][] = [
    [0, '#8d939c'],
    [0.1, '#f2f5f8'],
    [0.22, '#6d727a'],
    [0.38, '#c9ced6'],
    [0.5, '#5f646b'],
    [0.62, '#e9edf2'],
    [0.76, '#767b83'],
    [0.88, '#d7dce3'],
    [1, '#8d939c'],
  ];
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

function disc(ctx: CanvasRenderingContext2D, r: number, fill: string | CanvasGradient, cx = CX, cy = CY): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

/** A sword hand: tapered from a short tail through the pinion to a point. */
function hand(ctx: CanvasRenderingContext2D, angle: number, length: number, width: number, tail: number): void {
  const s = Math.sin(angle);
  const c = -Math.cos(angle);
  const px = -c;
  const py = s;
  const pt = (along: number, across: number): [number, number] => [CX + s * along + px * across, CY + c * along + py * across];
  const outline = (grow: number): void => {
    ctx.beginPath();
    ctx.moveTo(...pt(-tail - grow, 0));
    ctx.lineTo(...pt(-tail * 0.6, width * 0.32 + grow));
    ctx.lineTo(...pt(length * 0.34, width * 0.5 + grow));
    ctx.lineTo(...pt(length + grow * 1.6, 0));
    ctx.lineTo(...pt(length * 0.34, -width * 0.5 - grow));
    ctx.lineTo(...pt(-tail * 0.6, -width * 0.32 - grow));
    ctx.closePath();
  };
  outline(9);
  ctx.fillStyle = '#000';
  ctx.fill();
  outline(0);
  ctx.fillStyle = '#d9dee5';
  ctx.fill();
  // Lume down the middle, warm against the cold steel.
  ctx.beginPath();
  ctx.moveTo(...pt(length * 0.12, width * 0.2));
  ctx.lineTo(...pt(length * 0.34, width * 0.3));
  ctx.lineTo(...pt(length * 0.86, 0));
  ctx.lineTo(...pt(length * 0.34, -width * 0.3));
  ctx.lineTo(...pt(length * 0.12, -width * 0.2));
  ctx.closePath();
  ctx.fillStyle = '#fff7e6';
  ctx.fill();
}

function baton(ctx: CanvasRenderingContext2D, angle: number, r0: number, r1: number, width: number, offset = 0): void {
  ctx.save();
  ctx.translate(CX, CY);
  ctx.rotate(angle);
  ctx.fillStyle = '#000';
  ctx.fillRect(offset - width / 2 - 8, -r1 - 8, width + 16, r1 - r0 + 16);
  ctx.fillStyle = '#e8ecf1';
  ctx.fillRect(offset - width / 2, -r1, width, r1 - r0);
  ctx.fillStyle = '#fff8ea';
  ctx.fillRect(offset - width / 4, -r1 + 10, width / 2, r1 - r0 - 20);
  ctx.restore();
}

export function drawDial(): Grid {
  const { canvas, ctx } = frameCanvas();

  // A leather strap with saddle stitching, falling off into the dark, between short lugs.
  for (const dir of [-1, 1]) {
    const y0 = CY + dir * 380;
    const y1 = CY + dir * 800;
    const strap = ctx.createLinearGradient(0, y0, 0, y1);
    strap.addColorStop(0, '#5a3d2b');
    strap.addColorStop(0.55, '#3a271b');
    strap.addColorStop(1, '#000');
    ctx.fillStyle = strap;
    ctx.fillRect(CX - 205, Math.min(y0, y1), 410, Math.abs(y1 - y0));
    // A keeper loop across the strap, then the stitching down both edges.
    for (const side of [-1, 1]) {
      for (let y = 470; y < 760; y += 30) {
        const fade = 1 - (y - 470) / 330;
        ctx.fillStyle = `rgba(226,196,150,${(0.95 * fade).toFixed(3)})`;
        ctx.fillRect(CX + side * 172 - 4, CY + dir * y - 8, 8, 16);
      }
    }
    const ky = CY + dir * 640;
    ctx.fillStyle = '#000';
    ctx.fillRect(CX - 222, ky - 34, 444, 68);
    const keeper = ctx.createLinearGradient(0, ky - 26, 0, ky + 26);
    keeper.addColorStop(0, '#4a3223');
    keeper.addColorStop(0.5, '#7a5639');
    keeper.addColorStop(1, '#3a271b');
    ctx.fillStyle = keeper;
    ctx.fillRect(CX - 214, ky - 26, 428, 52);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(CX + side * 214, CY + dir * 372);
      ctx.lineTo(CX + side * 292, CY + dir * 318);
      ctx.lineTo(CX + side * 282, CY + dir * 520);
      ctx.lineTo(CX + side * 226, CY + dir * 528);
      ctx.closePath();
      ctx.lineWidth = 16;
      ctx.strokeStyle = '#000';
      ctx.stroke();
      const lug = ctx.createLinearGradient(CX + side * 214, 0, CX + side * 292, 0);
      lug.addColorStop(0, side < 0 ? '#eef1f5' : '#6d727a');
      lug.addColorStop(1, side < 0 ? '#6d727a' : '#eef1f5');
      ctx.fillStyle = lug;
      ctx.fill();
    }
  }

  // Crown at 3.
  ctx.fillStyle = '#000';
  ctx.fillRect(CX + 452, CY - 50, 74, 100);
  const crown = ctx.createLinearGradient(0, CY - 42, 0, CY + 42);
  crown.addColorStop(0, '#6d727a');
  crown.addColorStop(0.45, '#eef1f5');
  crown.addColorStop(1, '#5f646b');
  ctx.fillStyle = crown;
  ctx.fillRect(CX + 460, CY - 42, 60, 84);
  ctx.fillStyle = '#000';
  for (let y = -30; y <= 30; y += 15) ctx.fillRect(CX + 478, CY + y - 3, 42, 5);

  // Case: polished steel, a black groove, then the dark rehaut with the minute track.
  disc(ctx, 478, '#000');
  disc(ctx, 470, steel(ctx));
  disc(ctx, 438, '#000');
  disc(ctx, 430, '#141b2a');
  for (let m = 0; m < 60; m++) {
    const a = (m / 60) * TAU;
    const five = m % 5 === 0;
    ctx.beginPath();
    ctx.moveTo(...at(a, five ? 396 : 404));
    ctx.lineTo(...at(a, 426));
    ctx.lineWidth = five ? 9 : 5;
    ctx.strokeStyle = five ? '#e9edf2' : '#9aa3b2';
    ctx.stroke();
  }
  disc(ctx, 392, '#000');

  // Midnight sunburst: the face catches the light along one diagonal and falls off at the rim.
  disc(ctx, 386, '#25457f');
  const burst = ctx.createConicGradient(-Math.PI / 2, CX, CY);
  const glow = 'rgba(150,190,255,0.62)';
  const none = 'rgba(150,190,255,0)';
  burst.addColorStop(0, none);
  burst.addColorStop(0.125, glow);
  burst.addColorStop(0.26, none);
  burst.addColorStop(0.49, none);
  burst.addColorStop(0.625, glow);
  burst.addColorStop(0.76, none);
  burst.addColorStop(1, none);
  disc(ctx, 386, burst);
  const rim = ctx.createRadialGradient(CX, CY, 170, CX, CY, 386);
  rim.addColorStop(0, 'rgba(0,0,0,0)');
  rim.addColorStop(1, 'rgba(0,0,0,0.4)');
  disc(ctx, 386, rim);

  // Small seconds at 6: recessed, darker, with its own ring and track.
  const sx = CX;
  const sy = CY + 196;
  disc(ctx, 104, '#000', sx, sy);
  disc(ctx, 98, '#c9ced6', sx, sy);
  disc(ctx, 91, '#000', sx, sy);
  disc(ctx, 86, '#17305e', sx, sy);
  for (let r = 78; r > 10; r -= 14) {
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, TAU);
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(150,180,235,0.22)';
    ctx.stroke();
  }
  for (let q = 0; q < 12; q++) {
    const a = (q / 12) * TAU;
    ctx.beginPath();
    ctx.moveTo(...at(a, q % 3 === 0 ? 62 : 70, sx, sy));
    ctx.lineTo(...at(a, 84, sx, sy));
    ctx.lineWidth = q % 3 === 0 ? 8 : 4;
    ctx.strokeStyle = '#dfe4ea';
    ctx.stroke();
  }

  // Applied batons; 12 is doubled and 6 gives way to the sub-dial.
  for (let h = 0; h < 12; h++) {
    const a = (h / 12) * TAU;
    if (h === 6) continue;
    if (h === 0) {
      baton(ctx, a, 238, 372, 26, -22);
      baton(ctx, a, 238, 372, 26, 22);
    } else baton(ctx, a, 254, 372, h % 3 === 0 ? 34 : 28);
  }

  // Small seconds hand, the one warm accent on the dial.
  const sa = (36 / 60) * TAU;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(...at(sa + Math.PI, 22, sx, sy));
  ctx.lineTo(...at(sa, 80, sx, sy));
  ctx.lineWidth = 16;
  ctx.strokeStyle = '#000';
  ctx.stroke();
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#ff8a3d';
  ctx.stroke();
  disc(ctx, 11, '#ff8a3d', sx, sy);
  ctx.lineCap = 'butt';

  // Hands at 10:09.
  hand(ctx, ((10 + 9 / 60) / 12) * TAU, 262, 50, 52);
  hand(ctx, (9 / 60) * TAU, 382, 38, 64);
  disc(ctx, 26, '#000');
  disc(ctx, 20, '#e9edf2');
  disc(ctx, 7, '#5f646b');

  return canvasToGrid(canvas);
}
