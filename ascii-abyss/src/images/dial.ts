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

/** The sunburst's bow tie of light, strongest at the centre and fading towards the rim. */
function sunburst(ctx: CanvasRenderingContext2D): void {
  const layer = document.createElement('canvas');
  layer.width = ctx.canvas.width;
  layer.height = ctx.canvas.height;
  const l = layer.getContext('2d');
  if (!l) return;
  l.setTransform(ctx.getTransform());
  const burst = l.createConicGradient(-Math.PI / 2, CX, CY);
  const glow = 'rgba(170,206,255,0.6)';
  const none = 'rgba(160,198,255,0)';
  // Across the dial from 9 to 3, where the hands at 10:09 leave the face open.
  burst.addColorStop(0, none);
  burst.addColorStop(0.11, none);
  burst.addColorStop(0.25, glow);
  burst.addColorStop(0.39, none);
  burst.addColorStop(0.61, none);
  burst.addColorStop(0.75, glow);
  burst.addColorStop(0.89, none);
  burst.addColorStop(1, none);
  disc(l, 386, burst);
  l.globalCompositeOperation = 'destination-in';
  const fade = l.createRadialGradient(CX, CY, 40, CX, CY, 386);
  fade.addColorStop(0, '#000');
  fade.addColorStop(1, 'rgba(0,0,0,0.3)');
  disc(l, 386, fade);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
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

/**
 * A lug: it leaves the case beside the strap and ends in a rounded tip, so its outline is a
 * curve the cells can follow rather than a block. side is −1 left, 1 right; dir −1 up, 1 down.
 */
function lug(ctx: CanvasRenderingContext2D, side: number, dir: number): void {
  const p = (dx: number, dy: number): [number, number] => [CX + side * dx, CY + dir * dy];
  ctx.beginPath();
  ctx.moveTo(...p(212, 380));
  ctx.lineTo(...p(216, 496));
  ctx.bezierCurveTo(...p(216, 552), ...p(302, 556), ...p(306, 500));
  ctx.quadraticCurveTo(...p(312, 418), ...p(338, 328));
  ctx.closePath();
  ctx.lineWidth = 16;
  ctx.strokeStyle = '#000';
  ctx.stroke();
  const g = ctx.createLinearGradient(CX + side * 212, 0, CX + side * 310, 0);
  g.addColorStop(0, side < 0 ? '#eef1f5' : '#6d727a');
  g.addColorStop(0.5, side < 0 ? '#b9bfc8' : '#a3a9b2');
  g.addColorStop(1, side < 0 ? '#6d727a' : '#eef1f5');
  ctx.fillStyle = g;
  ctx.fill();
}

/** The crown at 3, on a short tube: a rounded, lit cylinder with a few soft flutes. */
function crown(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.roundRect(CX + 456, CY - 32, 44, 64, 10);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(CX + 476, CY - 66, 62, 132, 26);
  ctx.fill();
  const tube = ctx.createLinearGradient(0, CY - 24, 0, CY + 24);
  tube.addColorStop(0, '#5f646b');
  tube.addColorStop(0.45, '#d7dce3');
  tube.addColorStop(1, '#5f646b');
  ctx.fillStyle = tube;
  ctx.beginPath();
  ctx.roundRect(CX + 462, CY - 24, 30, 48, 6);
  ctx.fill();
  const body = ctx.createLinearGradient(0, CY - 58, 0, CY + 58);
  body.addColorStop(0, '#5a5f66');
  body.addColorStop(0.4, '#f2f5f8');
  body.addColorStop(0.62, '#c9ced6');
  body.addColorStop(1, '#4f545a');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.roundRect(CX + 484, CY - 58, 46, 116, 20);
  ctx.fill();
  ctx.fillStyle = 'rgba(20,24,30,0.55)';
  for (const y of [-34, -11, 12, 35]) ctx.fillRect(CX + 492, CY + y - 3, 34, 6);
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
    strap.addColorStop(0, '#7d5236');
    strap.addColorStop(0.5, '#583825');
    strap.addColorStop(0.85, '#2a1b11');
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
    keeper.addColorStop(0, '#5c3d29');
    keeper.addColorStop(0.5, '#966a47');
    keeper.addColorStop(1, '#4a3020');
    ctx.fillStyle = keeper;
    ctx.fillRect(CX - 214, ky - 26, 428, 52);
    for (const side of [-1, 1]) lug(ctx, side, dir);
  }

  // Case: polished steel, a black groove, then the dark rehaut with the minute track.
  disc(ctx, 478, '#000');
  crown(ctx);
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

  // Midnight sunburst: the brushing gathers the light towards the centre, it catches along one
  // diagonal, and the face falls off to the rim.
  disc(ctx, 386, '#2b5193');
  const centre = ctx.createRadialGradient(CX, CY, 0, CX, CY, 330);
  centre.addColorStop(0, 'rgba(140,186,255,0.62)');
  centre.addColorStop(0.5, 'rgba(140,186,255,0.26)');
  centre.addColorStop(1, 'rgba(132,178,255,0)');
  disc(ctx, 386, centre);
  sunburst(ctx);
  const rim = ctx.createRadialGradient(CX, CY, 230, CX, CY, 386);
  rim.addColorStop(0, 'rgba(0,0,0,0)');
  rim.addColorStop(1, 'rgba(0,0,0,0.34)');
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
