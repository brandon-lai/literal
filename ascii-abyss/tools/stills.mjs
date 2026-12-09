#!/usr/bin/env node
// Regenerates the ship images in public/ from the piece itself, so they never drift from it:
//   favicon.svg           the ramp's densest glyph, JetBrains Mono ExtraBold "@", traced with
//                         msdfgen, in the seconds hand's orange on the void
//   apple-touch-icon.png  the same mark, full bleed at 180 x 180 (iOS rounds the corners)
//   still.webp            the key view at 1080 x 1920, shown by the no-WebGL fallback
//   og.jpg                1200 x 630 (JPEG: a PNG of the noisy cloud weighs 1.6 MB): the cloud from off to one side, and the same letters
//                         from the key view, with a small label plate
// Usage: node tools/stills.mjs [base-url]   (default http://localhost:5230/; needs a real GPU
// and msdfgen on PATH)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, RENDERER } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, '..', 'public');
const base = process.argv[2] ?? 'http://localhost:5230/';

const VOID = '#07090e'; // smoke-950
const SWEEP = '#ff8a3d'; // sweep-400, the seconds hand
const KEY = '{yaw:0,pitch:0,dist:10}';
const ASIDE = '{yaw:-24,pitch:9,dist:12.5}'; // the interactive start pose

// ------------------------------------------------------------------ the mark
function glyphPath(ch) {
  const tmp = mkdtempSync(join(tmpdir(), 'abyss-mark-'));
  try {
    const svg = join(tmp, 'g.svg');
    execFileSync('msdfgen', ['msdf', '-font', join(here, 'fonts', 'JetBrainsMono-ExtraBold.ttf'), `0x${ch.codePointAt(0).toString(16)}`, '-legacyfontscaling', '-size', '8', '8', '-exportsvg', svg, '-o', join(tmp, 'g.png')], { stdio: 'pipe' });
    const s = readFileSync(svg, 'utf8');
    const [x, y, w, h] = s.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
    const [, ty] = s.match(/translate\(0 ([-\d.]+)\) scale\(1 -1\)/).map(Number);
    return { d: s.match(/ d="([^"]+)"/)[1], x, y, w, h, ty };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function mark({ size, radius, fill }) {
  const g = glyphPath('@');
  // The glyph's box fills 70% of the square's height, centred on its bounds.
  const k = (size * 0.7) / g.h;
  const tx = (size - g.w * k) / 2 - g.x * k;
  const ty = (size - g.h * k) / 2 - g.y * k;
  // The exported path is y-up: x' = k x + tx, y' = k (ty0 - y) + ty.
  const m = [k, 0, 0, -k, tx, k * g.ty + ty].map((v) => +v.toFixed(5)).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}"${radius ? ` rx="${radius}"` : ''} fill="${VOID}"/><path transform="matrix(${m})" fill="${fill}" d="${g.d.replace(/(\d)\.(\d{3})\d+/g, '$1.$2')}"/></svg>\n`;
}

const favicon = mark({ size: 32, radius: 3, fill: SWEEP });
writeFileSync(join(pub, 'favicon.svg'), favicon);
const touchSvg = mark({ size: 180, radius: 0, fill: SWEEP });

// ------------------------------------------------------------------ the renders
const dataUrl = (s) => Buffer.from(s.split(',')[1], 'base64');
const b = await launch({ width: 540, height: 960, dpr: 2 });
try {
  const renderer = await b.eval(RENDERER);
  if (/swiftshader|software/i.test(renderer)) throw new Error(`stills need a real GPU, got ${renderer}`);
  await b.goto(new URL('?record=1&frame=reel', base).href);
  const info = await b.eval('__abyss.info()');
  if (info.buffer.join('x') !== '1080x1920' || info.picture !== 'dial') throw new Error(`unexpected frame ${JSON.stringify(info)}`);

  const grab = (pose, type = 'image/png', q = 1) => b.eval(`(__abyss.view(${pose}, 12), document.querySelector('canvas').toDataURL('${type}', ${q}))`);

  const still = await grab(KEY, 'image/webp', 0.86);
  if (!still.startsWith('data:image/webp')) throw new Error('this browser cannot encode WebP');
  writeFileSync(join(pub, 'still.webp'), dataUrl(still));

  const keep = (name, pose) => b.eval(`(window.${name} = (__abyss.view(${pose}, 12), document.querySelector('canvas').toDataURL('image/png')), ${name}.length)`);
  await keep('__key', KEY);
  await keep('__aside', ASIDE);
  await b.eval(`window.__touch = ${JSON.stringify(touchSvg)}`);

  const out = await b.eval(`(async () => {
    const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const [key, aside, touch] = await Promise.all([load(__key), load(__aside), load('data:image/svg+xml,' + encodeURIComponent(__touch))]);
    await document.fonts.load('500 26px "JetBrains Mono"');
    await document.fonts.load('400 17px "JetBrains Mono"');

    const og = document.createElement('canvas');
    og.width = 1200; og.height = 630;
    const c = og.getContext('2d');
    c.fillStyle = '#000';
    c.fillRect(0, 0, 1200, 630);
    // Each half is a 600 x 630 window on the 1080 x 1920 frame, centred, at 0.556 scale.
    const sw = 1080, sh = 1080 * 630 / 600, sy = (1920 - sh) / 2;
    c.drawImage(aside, 0, sy, sw, sh, 0, 0, 600, 630);
    c.drawImage(key, 0, sy, sw, sh, 600, 0, 600, 630);
    // A hairline between the two views, smoke-800.
    c.fillStyle = '#1d2229';
    c.fillRect(599, 0, 2, 630);

    // The label plate, as in the interface: smoke-950 at 78%, 12 px radius, a faint ring.
    const title = 'ASCII Abyss', line = 'From one spot, the letters line up.';
    c.font = '500 26px "JetBrains Mono"';
    const tw = c.measureText(title).width;
    c.font = '400 17px "JetBrains Mono"';
    const lw = c.measureText(line).width;
    const x = 32, h = 92, y = 630 - 32 - h, w = Math.ceil(Math.max(tw, lw)) + 40;
    c.beginPath(); c.roundRect(x, y, w, h, 12);
    c.fillStyle = 'rgb(7 9 14 / 0.78)'; c.fill();
    c.strokeStyle = 'rgb(242 243 247 / 0.08)'; c.lineWidth = 1; c.stroke();
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#f2f3f7';
    c.font = '500 26px "JetBrains Mono"';
    c.fillText(title, x + 20, y + 40);
    c.fillStyle = '#a5abb5';
    c.font = '400 17px "JetBrains Mono"';
    c.fillText(line, x + 20, y + 70);

    const t = document.createElement('canvas');
    t.width = t.height = 180;
    t.getContext('2d').drawImage(touch, 0, 0, 180, 180);
    return { og: og.toDataURL('image/jpeg', 0.88), touch: t.toDataURL('image/png'), plate: w, fonts: document.fonts.check('500 26px "JetBrains Mono"') };
  })()`);
  if (!out.fonts || out.plate > 560) throw new Error(`label plate: ${JSON.stringify({ fonts: out.fonts, plate: out.plate })}`);
  writeFileSync(join(pub, 'og.jpg'), dataUrl(out.og));
  writeFileSync(join(pub, 'apple-touch-icon.png'), dataUrl(out.touch));
  console.log(`renderer ${renderer}\nwrote favicon.svg, apple-touch-icon.png, still.webp (${(dataUrl(still).length / 1024).toFixed(0)} KB), og.jpg (${(dataUrl(out.og).length / 1024).toFixed(0)} KB)`);
} finally {
  await b.close();
}
