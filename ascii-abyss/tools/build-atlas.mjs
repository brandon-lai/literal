// Builds the glyph atlas: JetBrains Mono ExtraBold as a multi-channel signed distance
// field, one cell per printable ASCII character, plus the metrics the shader and the
// brightness ramp need. Run with `npm run atlas`; needs msdfgen on PATH.
//
// Every glyph is drawn into the same box in font units, so the shader can map a quad
// straight onto a cell. The box has the aspect of one image cell (160 x 220 cells in a
// 9:16 frame), so a glyph is never stretched to fit its cell.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from './png.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const FONT = join(here, 'fonts', 'JetBrainsMono-ExtraBold.ttf');

const COLS = 160;
const ROWS = 220;
/** Width over height of one image cell in a 9:16 frame. */
const CELL_ASPECT = (9 / COLS) / (16 / ROWS);
const CELL_H = 62;
const CELL_W = Math.round(CELL_H * CELL_ASPECT);
const PAD = 4;
const PITCH_W = CELL_W + 2 * PAD;
const PITCH_H = CELL_H + 2 * PAD;
const PX_RANGE = 6;
/** The box in font units (1000 per em): baseline 200 up from its foot, centred on the 600-unit advance. */
const BOX_H = 1000;
const BOX_W = (BOX_H * CELL_W) / CELL_H;
const Y0 = -200;
const X0 = 300 - BOX_W / 2;
const SCALE = CELL_H / BOX_H;

/** The ramp the PRD suggests, sorted below by how much of its cell each glyph inks. */
const RAMP = '.:-=+*#%@';
const CHARS = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i));

const tmp = mkdtempSync(join(tmpdir(), 'abyss-atlas-'));
const cells = new Map();
const overflow = [];
try {
  for (const ch of CHARS) {
    const code = `0x${ch.codePointAt(0).toString(16).toUpperCase()}`;
    const out = join(tmp, `${ch.codePointAt(0)}.png`);
    const metrics = execFileSync('msdfgen', [
      'msdf', '-font', FONT, code, '-noemnormalize',
      '-dimensions', String(PITCH_W), String(PITCH_H),
      '-pxrange', String(PX_RANGE),
      '-scale', String(SCALE),
      '-translate', String(PAD / SCALE - X0), String(PAD / SCALE - Y0),
      '-coloringstrategy', 'inktrap',
      '-printmetrics',
      '-o', out,
    ]).toString();
    const b = /bounds = (-?[\d.]+), (-?[\d.]+), (-?[\d.]+), (-?[\d.]+)/.exec(metrics);
    const [l, bt, r, t] = b ? b.slice(1).map(Number) : [0, 0, 0, 0];
    const fits = l >= X0 && r <= X0 + BOX_W && bt >= Y0 && t <= Y0 + BOX_H;
    if (!fits) overflow.push(ch);
    const png = decodePng(readFileSync(out));
    if (png.width !== PITCH_W || png.height !== PITCH_H || png.channels !== 3) throw new Error(`unexpected msdfgen output for ${ch}`);
    // Share of the cell box the glyph inks, read from the field itself.
    let inside = 0;
    for (let y = PAD; y < PAD + CELL_H; y++) {
      for (let x = PAD; x < PAD + CELL_W; x++) {
        const i = (y * PITCH_W + x) * 3;
        const [p, q, s] = [png.data[i], png.data[i + 1], png.data[i + 2]];
        const med = Math.max(Math.min(p, q), Math.min(Math.max(p, q), s));
        if (med > 127) inside++;
      }
    }
    cells.set(ch, { png, coverage: inside / (CELL_W * CELL_H), fits });
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const GRID = 10;
const W = GRID * PITCH_W;
const H = Math.ceil(CHARS.length / GRID) * PITCH_H;
const atlas = new Uint8Array(W * H * 3);
CHARS.forEach((ch, i) => {
  const { png } = cells.get(ch);
  const ox = (i % GRID) * PITCH_W;
  const oy = Math.floor(i / GRID) * PITCH_H;
  for (let y = 0; y < PITCH_H; y++) atlas.set(png.data.subarray(y * PITCH_W * 3, (y + 1) * PITCH_W * 3), ((oy + y) * W + ox) * 3);
});

const ramp = [...RAMP].sort((a, b) => cells.get(a).coverage - cells.get(b).coverage);
const strays = CHARS.filter((c) => cells.get(c).fits && !RAMP.includes(c)).join('');
const meta = {
  font: 'JetBrains Mono ExtraBold 2.304',
  size: [W, H],
  grid: GRID,
  cell: [CELL_W, CELL_H],
  pad: PAD,
  pitch: [PITCH_W, PITCH_H],
  pxRange: PX_RANGE,
  chars: CHARS.join(''),
  ramp: ramp.join(''),
  rampCoverage: ramp.map((c) => +cells.get(c).coverage.toFixed(4)),
  strays,
  overflow: overflow.join(''),
};
writeFileSync(join(root, 'src', 'assets', 'mono-msdf.png'), encodePng({ width: W, height: H, channels: 3, data: atlas }));
writeFileSync(join(root, 'src', 'data', 'mono.json'), `${JSON.stringify(meta, null, 2)}\n`);
console.log(`atlas ${W}x${H}, cell ${CELL_W}x${CELL_H}, ramp ${meta.ramp}`, meta.rampCoverage.join(' '));
console.log(`left out of the strays (they overflow the cell box): ${meta.overflow}`);
