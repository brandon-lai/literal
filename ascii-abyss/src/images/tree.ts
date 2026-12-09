import type { Grid } from '../cloud';
import { rng } from '../rng';
import { canvasToGrid, frameCanvas } from './frame';

/*
 * A Christmas tree in key-frame coordinates (1080 × 1920): five tiers of fir lit from the
 * left, a gold star, baubles, a string of warm lights and two presents. Like the dial,
 * every shape sits on a black outline so it stays separate at 160 × 220 cells.
 */
const CX = 540;
const TAU = Math.PI * 2;

interface Tier {
  top: number;
  bottom: number;
  half: number;
}

const TIERS: Tier[] = [
  { top: 300, bottom: 600, half: 150 },
  { top: 470, bottom: 820, half: 230 },
  { top: 660, bottom: 1060, half: 310 },
  { top: 880, bottom: 1320, half: 390 },
  { top: 1120, bottom: 1580, half: 460 },
];

function tierPath(ctx: CanvasRenderingContext2D, t: Tier, grow: number): void {
  ctx.beginPath();
  ctx.moveTo(CX, t.top - grow * 1.6);
  ctx.quadraticCurveTo(CX + t.half * 0.42, t.top + (t.bottom - t.top) * 0.55, CX + t.half + grow, t.bottom + grow * 0.5);
  // A scalloped hem, like the tips of branches.
  const scallops = 5;
  for (let i = scallops; i > 0; i--) {
    const x0 = CX + t.half * ((2 * i) / scallops - 1);
    const x1 = CX + t.half * ((2 * (i - 1)) / scallops - 1);
    ctx.quadraticCurveTo((x0 + x1) / 2, t.bottom - 46 + grow, x1 + (i === 1 ? -grow : 0), t.bottom + grow * 0.5);
  }
  ctx.quadraticCurveTo(CX - t.half * 0.42, t.top + (t.bottom - t.top) * 0.55, CX, t.top - grow * 1.6);
  ctx.closePath();
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

function bauble(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r + 8, 0, TAU);
  ctx.fillStyle = '#000';
  ctx.fill();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.25, color);
  g.addColorStop(1, color);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = g;
  ctx.fill();
}

function present(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, box: string, ribbon: string): void {
  ctx.fillStyle = '#000';
  ctx.fillRect(x - 8, y - 8, w + 16, h + 16);
  ctx.fillStyle = box;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = ribbon;
  ctx.fillRect(x + w / 2 - 12, y, 24, h);
  ctx.fillRect(x, y + h * 0.38, w, 22);
  ctx.beginPath();
  ctx.ellipse(x + w / 2 - 30, y - 18, 30, 18, -0.4, 0, TAU);
  ctx.ellipse(x + w / 2 + 30, y - 18, 30, 18, 0.4, 0, TAU);
  ctx.lineWidth = 12;
  ctx.strokeStyle = ribbon;
  ctx.stroke();
}

export function drawTree(): Grid {
  const { canvas, ctx } = frameCanvas();
  const random = rng(1225);

  // Trunk.
  ctx.fillStyle = '#000';
  ctx.fillRect(CX - 70, 1540, 140, 200);
  ctx.fillStyle = '#6b4325';
  ctx.fillRect(CX - 58, 1550, 116, 180);

  // Tiers from the bottom up, so each upper tier overlaps the one below it.
  for (let i = TIERS.length - 1; i >= 0; i--) {
    const t = TIERS[i];
    tierPath(ctx, t, 10);
    ctx.fillStyle = '#000';
    ctx.fill();
    tierPath(ctx, t, 0);
    const g = ctx.createLinearGradient(CX - t.half, 0, CX + t.half, 0);
    g.addColorStop(0, '#4fb36a');
    g.addColorStop(0.45, '#2a8a47');
    g.addColorStop(1, '#14552c');
    ctx.fillStyle = g;
    ctx.fill();
    // Needles: short strokes in lighter and darker greens give the tier some texture.
    ctx.save();
    tierPath(ctx, t, 0);
    ctx.clip();
    for (let n = 0; n < 220; n++) {
      const x = CX + (random() * 2 - 1) * t.half;
      const y = t.top + random() * (t.bottom - t.top);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (x < CX ? -26 : 26), y + 22);
      ctx.lineWidth = 7;
      ctx.strokeStyle = random() < 0.5 ? 'rgba(130,215,140,0.55)' : 'rgba(6,40,20,0.6)';
      ctx.stroke();
    }
    // The shadow the tier above casts on this one.
    const shade = ctx.createLinearGradient(0, t.top, 0, t.top + 120);
    shade.addColorStop(0, 'rgba(0,0,0,0.5)');
    shade.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = shade;
    ctx.fillRect(CX - t.half, t.top, t.half * 2, 120);
    ctx.restore();
  }

  // A string of warm lights swagged across each tier, kept inside the branches.
  for (let i = 1; i < TIERS.length; i++) {
    const t = TIERS[i];
    const y0 = t.top + (t.bottom - t.top) * 0.62;
    for (let k = 0; k <= 12; k++) {
      const u = k / 12;
      const yy = y0 + Math.sin(u * Math.PI) * 60 - (u - 0.5) * 70;
      // The tier's half-width at this height, less a margin.
      const w = t.half * Math.min(1, Math.max(0, (yy - t.top) / (t.bottom - t.top))) * 0.8;
      const x = CX - w + 2 * w * u;
      const y = yy;
      ctx.beginPath();
      ctx.arc(x, y, 13, 0, TAU);
      ctx.fillStyle = '#000';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, TAU);
      ctx.fillStyle = '#fff1c9';
      ctx.fill();
    }
  }

  // Baubles.
  const colors = ['#ff5a4e', '#ffd25e', '#7cc0ff', '#ff5a4e', '#ffd25e'];
  const spots: [number, number][] = [
    [-70, 560], [60, 700], [-150, 760], [150, 930], [-40, 900], [-250, 1010],
    [260, 1180], [40, 1120], [-170, 1210], [-330, 1450], [130, 1400], [340, 1470], [-60, 1500],
  ];
  spots.forEach(([dx, y], i) => bauble(ctx, CX + dx, y, 30, colors[i % colors.length]));

  // The star.
  star(ctx, CX, 250, 96);
  ctx.lineWidth = 22;
  ctx.strokeStyle = '#000';
  ctx.stroke();
  const gold = ctx.createRadialGradient(CX - 20, 230, 10, CX, 250, 96);
  gold.addColorStop(0, '#fffbe8');
  gold.addColorStop(0.5, '#ffd86b');
  gold.addColorStop(1, '#e9a632');
  ctx.fillStyle = gold;
  ctx.fill();

  present(ctx, CX - 330, 1640, 190, 150, '#b8322c', '#f3c24f');
  present(ctx, CX + 150, 1670, 170, 120, '#2f5fae', '#e8ecf1');

  return canvasToGrid(canvas);
}
