#!/usr/bin/env node
// The ASCII Abyss gate: node tools/gate.mjs <check[,check…]|all> [base-url] [out-dir]
//
//   record   ?record=1&frame=reel at dpr 1, 2 and 3: an exact 1080x1920 buffer at 1080/dpr CSS px,
//            no interface, deterministic hashes, and the take captured at the PRD's beats
//   key      the key view of the dial and the tree on a 390 px phone, reached with real input
//   offaxis  5°, 10° and 15° off the key in four directions: captures and SSIM against the source
//   drift    the key view over 10 s of idle drift, frame against frame
//   drop     real drag-and-drop of a 1 MP JPEG, a 12 MP JPEG and a transparent PNG, timed
//   fps      the whole 20 s take on the real GPU at 1080x1920, after checking the GPU is quiet
//   reel     Export Reel with a real click; the file is checked with ffprobe and decoded
//   input    every control with real mouse, wheel, touch and keyboard input
//   a11y     reduced motion, no WebGL2, a hidden tab, the text alternative, the Tab order
//   network  every request stays on the page's own origin
//   layout   interface captures at 390, 768 and 1440 px, with the sheet, a notice and the drop target
//
// GPU: ANGLE on Metal (macOS), never SwiftShader, except a11y's no-WebGL run. Exits 1 on any failure.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, RENDERER, sleep } from './cdp.mjs';
import { decodePng } from './png.mjs';

const [, , CHECK = 'all', BASE = 'http://127.0.0.1:5230/', OUT = '/tmp/abyss-gate'] = process.argv;
const url = (query = '') => new URL(query, BASE).href;
const KEY = '{yaw:0,pitch:0,dist:10}';
const BEATS = [1, 3, 7, 10.5, 12, 13, 15, 17, 20];

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const round = (v, d = 3) => +v.toFixed(d);

async function gpuCheck(b, label) {
  const r = await b.eval(RENDERER);
  const soft = /swiftshader|llvmpipe|software/i.test(r);
  check(`${label}: on the real GPU`, !soft, r);
  return r;
}

async function rect(b, sel) {
  return b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
}

async function click(b, sel) {
  const r = await rect(b, sel);
  if (!r) throw new Error(`no ${sel} to click`);
  await b.mouse('mouseMoved', r.x, r.y);
  await b.mouse('mousePressed', r.x, r.y, { button: 'left', buttons: 1, clickCount: 1 });
  await b.mouse('mouseReleased', r.x, r.y, { button: 'left', buttons: 0, clickCount: 1 });
}

async function drag(b, from, to, steps = 12, ms = 16) {
  await b.mouse('mouseMoved', from[0], from[1]);
  await b.mouse('mousePressed', from[0], from[1], { button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / steps;
    const y = from[1] + ((to[1] - from[1]) * i) / steps;
    await b.mouse('mouseMoved', x, y, { button: 'left', buttons: 1 });
    await sleep(ms);
  }
  await b.mouse('mouseReleased', to[0], to[1], { button: 'left', buttons: 0, clickCount: 1 });
}

async function until(b, expr, ms = 15_000, step = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await b.eval(expr).catch(() => false)) return Date.now() - t0;
    await sleep(step);
  }
  return -1;
}

/** The frame just drawn, averaged into the 160x220 key-frame cells as luma 0..1 (read in the same task). */
const CELLS = `(() => {
  const gl = document.querySelector('#abyss').getContext('webgl2');
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const C = 160, R = 220, sum = new Float64Array(C * R), n = new Float64Array(C * R);
  for (let y = 0; y < h; y++) {
    const r = Math.floor(((h - 1 - y) * R) / h);
    for (let x = 0; x < w; x++) {
      const c = Math.floor((x * C) / w), o = (y * w + x) * 4;
      sum[r * C + c] += (0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2]) / 255;
      n[r * C + c]++;
    }
  }
  return Array.from(sum, (s, i) => s / n[i]);
})()`;

/** A PNG file averaged into the same 160x220 luma cells as CELLS. */
function pngCells(path) {
  const { width: w, height: h, channels: ch, data } = decodePng(readFileSync(path));
  const C = 160, R = 220, sum = new Float64Array(C * R), n = new Float64Array(C * R);
  for (let y = 0; y < h; y++) {
    const r = Math.floor((y * R) / h);
    for (let x = 0; x < w; x++) {
      const c = Math.floor((x * C) / w), o = (y * w + x) * ch;
      sum[r * C + c] += (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
      n[r * C + c]++;
    }
  }
  return Array.from(sum, (s, i) => s / n[i]);
}
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

/** Pixels brighter than `min` (luma 0..255) inside any of the rects (CSS px), in a screenshot at `dpr`. */
function litUnder(path, rects, dpr, min = 48) {
  const { width: w, height: h, channels: ch, data } = decodePng(readFileSync(path));
  let lit = 0;
  for (const [l, t, r, btm] of rects) {
    for (let y = Math.max(0, Math.floor(t * dpr)); y < Math.min(h, Math.ceil(btm * dpr)); y++) {
      for (let x = Math.max(0, Math.floor(l * dpr)); x < Math.min(w, Math.ceil(r * dpr)); x++) {
        const o = (y * w + x) * ch;
        if (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2] > min) lit++;
      }
    }
  }
  return lit;
}

/** The current picture's source, 160x220 luma 0..1. */
const SOURCE = `new Promise((res) => {
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = 160; c.height = 220;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, 160, 220).data, out = [];
    for (let i = 0; i < d.length; i += 4) out.push((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255);
    res(out);
  };
  img.src = __abyss.sourcePng();
})`;

/** Raw frame statistics against a reference frame kept on the page, read in the same task. */
const DIFF = (keep) => `(() => {
  const gl = document.querySelector('#abyss').getContext('webgl2');
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  if (${keep} || !window.__ref) { window.__ref = px; return null; }
  const ref = window.__ref;
  let sum = 0, max = 0, over1 = 0, over8 = 0, dark = 0, darkSum = 0, darkMax = 0, darkOver1 = 0;
  for (let i = 0; i < px.length; i += 4) {
    const d = Math.max(Math.abs(px[i] - ref[i]), Math.abs(px[i + 1] - ref[i + 1]), Math.abs(px[i + 2] - ref[i + 2]));
    sum += d; if (d > max) max = d; if (d > 1) over1++; if (d > 8) over8++;
    if (Math.max(ref[i], ref[i + 1], ref[i + 2]) <= 3) { dark++; darkSum += d; if (d > darkMax) darkMax = d; if (d > 1) darkOver1++; }
  }
  const n = w * h;
  return { mean: sum / n, max, over1: over1 / n, over8: over8 / n, darkShare: dark / n, darkMean: darkSum / Math.max(1, dark), darkMax, darkOver1: darkOver1 / Math.max(1, dark) };
})()`;

/** Mean SSIM of two 160x220 luma grids, Gaussian window 11 at sigma 1.5, the usual constants. */
function ssim(a, b, W = 160, H = 220) {
  const k = [];
  for (let i = -5; i <= 5; i++) k.push(Math.exp(-(i * i) / (2 * 1.5 * 1.5)));
  const ks = k.reduce((s, v) => s + v, 0);
  const g = k.map((v) => v / ks);
  const blur = (src) => {
    const tmp = new Float64Array(W * H);
    const out = new Float64Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let s = 0;
        for (let i = -5; i <= 5; i++) s += g[i + 5] * src[y * W + Math.min(W - 1, Math.max(0, x + i))];
        tmp[y * W + x] = s;
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let s = 0;
        for (let i = -5; i <= 5; i++) s += g[i + 5] * tmp[Math.min(H - 1, Math.max(0, y + i)) * W + x];
        out[y * W + x] = s;
      }
    }
    return out;
  };
  const mul = (p, q) => p.map((v, i) => v * q[i]);
  const ma = blur(a);
  const mb = blur(b);
  const saa = blur(mul(a, a));
  const sbb = blur(mul(b, b));
  const sab = blur(mul(a, b));
  const C1 = 0.01 ** 2;
  const C2 = 0.03 ** 2;
  let total = 0;
  for (let i = 0; i < W * H; i++) {
    const va = saa[i] - ma[i] ** 2;
    const vb = sbb[i] - mb[i] ** 2;
    const cov = sab[i] - ma[i] * mb[i];
    total += ((2 * ma[i] * mb[i] + C1) * (2 * cov + C2)) / ((ma[i] ** 2 + mb[i] ** 2 + C1) * (va + vb + C2));
  }
  return total / (W * H);
}

function pearson(a, b) {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

// ------------------------------------------------------------------ record mode and the take

async function record() {
  mkdirSync(join(OUT, 'frames'), { recursive: true });
  for (const [dpr, vw, vh] of [
    [1, 1080, 1920],
    [2, 1512, 982],
    [3, 430, 932],
  ]) {
    const b = await launch({ width: vw, height: vh, dpr, mobile: dpr === 3 });
    try {
      await b.goto(url('?record=1&frame=reel'));
      const m = await b.eval(`(() => {
        const c = document.querySelector('#abyss');
        const gl = c.getContext('webgl2');
        const r = c.getBoundingClientRect();
        return { buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], css: [r.width, r.height],
          mode: document.documentElement.dataset.mode, frame: document.documentElement.dataset.frame,
          ui: [...document.querySelectorAll('.ui')].filter((e) => e.offsetParent && getComputedStyle(e).visibility !== 'hidden').length };
      })()`);
      const css = [1080 / dpr, 1920 / dpr];
      const fits = Math.min(1, vw / css[0], vh / css[1]);
      const expect = css.map((v) => v * fits);
      check(
        `record at dpr ${dpr}: buffer 1080x1920, CSS ${expect.map((v) => round(v, 1)).join('x')}, no interface`,
        m.buffer[0] === 1080 && m.buffer[1] === 1920 && Math.abs(m.css[0] - expect[0]) < 0.01 && Math.abs(m.css[1] - expect[1]) < 0.01 && m.mode === 'record' && m.frame === 'reel' && m.ui === 0,
        `buffer ${m.buffer.join('x')}, css ${m.css.map((v) => round(v, 2)).join('x')}, ${m.ui} interface elements shown`,
      );
      if (dpr === 1) {
        await gpuCheck(b, 'record');
        const seed = await b.eval('__abyss.seed');
        check('record: a fixed seed', seed === 'abyss', seed);
        const hashes = [];
        for (const t of BEATS) {
          const h = await b.eval(`__abyss.renderAt(${t})`);
          hashes.push(h);
          await b.shot(join(OUT, 'frames', `t${String(t).replace('.', '_').padStart(4, '0')}.png`));
        }
        const again = await b.eval('__abyss.renderAt(12)');
        check('record: renderAt(12) twice in one page gives the same pixels', again === hashes[BEATS.indexOf(12)], again);
        writeFileSync(join(OUT, 'frames', 'hashes.json'), JSON.stringify(Object.fromEntries(BEATS.map((t, i) => [t, hashes[i]])), null, 2));
        const info = await b.eval('__abyss.info()');
        check('record: the dial lands in the 30k-80k glyph budget', info.glyphs >= 30_000 && info.glyphs <= 80_000, `${info.glyphs} glyphs, ${info.lit} lit cells, ${info.skipped} skipped as black, ${info.strays} strays`);
        const t0 = await b.eval('__abyss.renderAt(0)');
        const t20 = await b.eval('__abyss.renderAt(20)');
        check('record: the take loops (t=20 draws t=0)', t0 === t20, t20);
        // The seam in pixels: 20 s against 0 s, and the step from the take's last 60 fps frame
        // into its first against ordinary one-frame steps elsewhere in the take.
        await b.eval(`(__abyss.renderAt(0), ${DIFF(true)})`);
        const same = await b.eval(`(__abyss.renderAt(20), ${DIFF(false)})`);
        check('record: frames 20 s and 0 s differ in no pixel', same.max === 0, `max difference ${same.max}/255`);
        const step = async (t) => {
          await b.eval(`(__abyss.renderAt(${t}), ${DIFF(true)})`);
          return b.eval(`(__abyss.renderAt(${t + 1 / 60}), ${DIFF(false)})`);
        };
        const seam = await step(20 - 1 / 60);
        const ordinary = [];
        for (const t of [0.5, 2, 5, 8, 16, 18.5]) ordinary.push((await step(t)).mean);
        check(
          'record: across the seam (19.98 s into 0 s) the picture moves like any other frame',
          seam.mean <= Math.max(...ordinary),
          `seam mean ${round(seam.mean, 3)}/255; ordinary steps ${ordinary.map((v) => round(v, 3)).join(', ')}`,
        );
        const loop = [
          ['19_983s', 20 - 1 / 60],
          ['20s', 20],
          ['00s', 0],
          ['00_017s', 1 / 60],
        ];
        for (const [name, t] of loop) {
          await b.eval(`__abyss.renderAt(${t})`);
          await b.shot(join(OUT, 'frames', `loop-${name}.png`));
        }
        execFileSync('node', [new URL('./sheet.mjs', import.meta.url).pathname, join(OUT, 'frames', 'loop.png'), '270', '4', ...loop.map(([n]) => join(OUT, 'frames', `loop-${n}.png`))]);
        // The same frames from a second browser.
        const b2 = await launch({ width: vw, height: vh, dpr });
        try {
          await b2.goto(url('?record=1&frame=reel'));
          const other = [];
          for (const t of [3, 12, 17]) other.push(await b2.eval(`__abyss.renderAt(${t})`));
          const mine = [3, 12, 17].map((t) => hashes[BEATS.indexOf(t)]);
          check('record: a second browser draws the same pixels at 3, 12 and 17 s', other.every((h, i) => h === mine[i]), other.join(' '));
          const viaQuery = await (async () => {
            await b2.goto(url('?record=1&frame=reel&t=12'));
            await sleep(300);
            return b2.eval('__abyss.hash()');
          })();
          check('record: ?t=12 draws the same frame as renderAt(12)', viaQuery === hashes[BEATS.indexOf(12)], viaQuery);
        } finally {
          await b2.close();
        }
      }
    } finally {
      await b.close();
    }
  }
}

// ------------------------------------------------------------------ the key view on a phone

async function key() {
  mkdirSync(join(OUT, 'key'), { recursive: true });
  const b = await launch({ width: 390, height: 844, dpr: 3, mobile: true, touch: true });
  try {
    await gpuCheck(b, 'key');
    await b.goto(url('?seed=gate'));
    await sleep(800);
    await click(b, '#viewport');
    await b.key('k');
    const ms = await until(b, `document.documentElement.dataset.aligned === 'true'`, 8000);
    check('key: K lines the letters up on a 390 px phone', ms >= 0, `${ms} ms to the key view`);
    await sleep(400);
    await b.shot(join(OUT, 'key', 'dial-390.png'));
    await click(b, 'button[data-picture=tree]');
    await until(b, `document.documentElement.dataset.picture === 'tree'`, 5000);
    await sleep(1200);
    check('key: the tree button switches the picture and stays aligned', (await b.eval(`document.documentElement.dataset.aligned`)) === 'true');
    await b.shot(join(OUT, 'key', 'tree-390.png'));
    // The canvas alone, without the interface, for the naming test: a clipped screenshot still
    // composites the plates floating over the canvas, and they name the picture.
    await b.eval(`document.querySelectorAll('.ui').forEach((e) => (e.style.visibility = 'hidden'))`);
    await b.eval('__abyss.view({yaw:0,pitch:0,dist:10}, 12)');
    const r = await rect(b, '#abyss');
    await b.shot(join(OUT, 'key', 'tree-390-canvas.png'), { x: r.x - r.w / 2, y: r.y - r.h / 2, width: r.w, height: r.h });
    await b.eval(`__abyss.setPicture('dial')`);
    await b.eval('__abyss.view({yaw:0,pitch:0,dist:10}, 12)');
    await b.shot(join(OUT, 'key', 'dial-390-canvas.png'), { x: r.x - r.w / 2, y: r.y - r.h / 2, width: r.w, height: r.h });
    await b.eval(`document.querySelectorAll('.ui').forEach((e) => (e.style.visibility = ''))`);
    const pressed = await b.eval(`document.querySelector('button[aria-pressed=true][data-picture]')?.dataset.picture`);
    check('key: the picture buttons follow a picture set from the hook', pressed === 'dial', `pressed: ${pressed}`);
    const info = await b.eval('__abyss.info()');
    console.log(`  buffer ${info.buffer.join('x')} for ${info.css.map((v) => round(v, 1)).join('x')} CSS px at dpr ${info.dpr}`);
  } finally {
    await b.close();
  }
}

// ------------------------------------------------------------------ off-axis

async function offaxis() {
  mkdirSync(join(OUT, 'offaxis'), { recursive: true });
  const b = await launch({ width: 1080, height: 1920 });
  const rows = [];
  try {
    await gpuCheck(b, 'offaxis');
    await b.goto(url('?record=1&frame=reel'));
    const source = await b.eval(SOURCE);
    const keyCells = await b.eval(`(__abyss.view(${KEY}, 12), ${CELLS})`);
    await b.shot(join(OUT, 'offaxis', 'key.png'));
    const keySsim = ssim(keyCells, source);
    rows.push({ angle: 0, dir: 'key', ssim: round(keySsim), ssimKey: 1, r: round(pearson(keyCells, source)) });
    const dirs = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] };
    for (const a of [1, 2, 5, 10, 15]) {
      for (const [name, [sy, sp]] of Object.entries(dirs)) {
        const cells = await b.eval(`(__abyss.view({yaw:${sy * a},pitch:${sp * a},dist:10}, 12), ${CELLS})`);
        if (a >= 5) await b.shot(join(OUT, 'offaxis', `${name}-${String(a).padStart(2, '0')}.png`));
        rows.push({ angle: a, dir: name, ssim: round(ssim(cells, source)), ssimKey: round(ssim(cells, keyCells)), r: round(pearson(cells, source)) });
      }
    }
    // Chance: the tree's key view scored against the dial's source.
    await b.eval(`__abyss.setPicture('tree')`);
    const treeCells = await b.eval(`(__abyss.view(${KEY}, 12), ${CELLS})`);
    const chance = round(ssim(treeCells, source));
    await b.eval(`__abyss.setPicture('dial')`);
    writeFileSync(join(OUT, 'offaxis', 'ssim.json'), JSON.stringify({ rows, chance }, null, 2));
    const by = (a) => rows.filter((r) => r.angle === a);
    const mean = (a, k) => round(by(a).reduce((s, r) => s + r[k], 0) / by(a).length);
    for (const a of [0, 1, 2, 5, 10, 15]) {
      console.log(`  ${String(a).padStart(2)}°  SSIM vs source ${mean(a, 'ssim')}  vs key render ${mean(a, 'ssimKey')}  r ${mean(a, 'r')}   ${by(a).map((r) => `${r.dir} ${r.ssim}`).join(', ')}`);
    }
    console.log(`  chance (the tree's key view against the dial's source): SSIM ${chance}`);
    check('offaxis: the key view matches its source', keySsim > 0.5, `SSIM ${round(keySsim)}`);
    const worst15 = Math.max(...by(15).map((r) => r.ssim));
    check('offaxis: at 15° every direction is down near chance', worst15 < Math.max(0.12, chance + 0.08), `max SSIM ${worst15} at 15°; chance ${chance}`);
  } finally {
    await b.close();
  }
}

// ------------------------------------------------------------------ drift at the key view

async function drift() {
  mkdirSync(join(OUT, 'drift'), { recursive: true });
  const b = await launch({ width: 1080, height: 1920 });
  const rows = [];
  try {
    await gpuCheck(b, 'drift');
    await b.goto(url('?record=1&frame=reel'));
    await b.eval(`(__abyss.view(${KEY}, 11), ${DIFF(true)})`);
    await b.shot(join(OUT, 'drift', 'key-11s.png'));
    for (let k = 1; k <= 20; k++) {
      const t = 11 + k * 0.5;
      rows.push({ t, ...(await b.eval(`(__abyss.view(${KEY}, ${t}), ${DIFF(false)})`)) });
    }
    await b.shot(join(OUT, 'drift', 'key-21s.png'));
    // Off the key, the same 10 s of drift is visible: the comparison that shows the test means something.
    await b.eval(`(__abyss.view({yaw:2,pitch:0,dist:10}, 11), ${DIFF(true)})`);
    const off = await b.eval(`(__abyss.view({yaw:2,pitch:0,dist:10}, 21), ${DIFF(false)})`);
    writeFileSync(join(OUT, 'drift', 'drift.json'), JSON.stringify({ rows, off2deg: off }, null, 2));
    const worst = rows.reduce((w, r) => (r.mean > w.mean ? r : w), rows[0]);
    const fmt = (r) => `mean ${round(r.mean, 4)}/255, max ${r.max}, ${round(r.over1 * 100, 3)}% of pixels off by more than 1 level; away from the light: mean ${round(r.darkMean, 4)}, max ${r.darkMax}`;
    console.log(`  worst over 10 s (at ${worst.t} s): ${fmt(worst)}`);
    console.log(`  the same 10 s, 2° off the key: ${fmt(off)}`);
    check('drift: 10 s of drift at the key view changes almost nothing', worst.mean < 0.05 && worst.over8 < 1e-4, fmt(worst));
    check('drift: and nothing away from the light', worst.darkMax <= 2, `max ${worst.darkMax} on ${round(worst.darkShare * 100, 1)}% of the frame`);
    check('drift: while 2° off the key the same drift is plainly visible', off.mean > worst.mean * 20, `mean ${round(off.mean, 3)}`);
  } finally {
    await b.close();
  }
  // Real time: an interactive visit lined up and left alone for 10 s.
  const r = await launch({ width: 540, height: 960, dpr: 2 });
  try {
    await r.goto(url('?seed=gate'));
    await click(r, '#viewport');
    await r.key('k');
    await until(r, `document.documentElement.dataset.aligned === 'true'`, 8000);
    await sleep(1500);
    const first = await r.eval(`(${DIFF(true)}, __abyss.pose())`);
    const seen = [];
    for (let i = 0; i < 10; i++) {
      await sleep(1000);
      seen.push(await r.eval(`(() => { const d = ${DIFF(false)}; return { ...d, frames: __abyss.frames.length }; })()`));
    }
    const worst = seen.reduce((w, s) => (s && s.mean > w.mean ? s : w), seen[0]);
    check(
      'drift: lined up in real time, 10 s of idle drift',
      worst.mean < 0.05 && worst.darkMax <= 2,
      `pose ${JSON.stringify(first)}; worst mean ${round(worst.mean, 4)}, max ${worst.max}, away from the light max ${worst.darkMax}; ${seen.at(-1).frames} frame intervals recorded`,
    );
  } finally {
    await r.close();
  }
}

// ------------------------------------------------------------------ drag and drop

async function makeImages(dir) {
  mkdirSync(dir, { recursive: true });
  const want = { 'photo-1mp.jpg': null, 'photo-12mp.jpg': null, 'cutout.png': null, 'not-an-image.jpg': null };
  if (Object.keys(want).every((f) => existsSync(join(dir, f)))) return dir;
  // Real photographs that ship with macOS, upscaled with film grain so the JPEGs cost what a
  // phone photo does to decode, and one cut out on transparency.
  const src = (n) => {
    const out = join(dir, `source-${n.split('/').pop().toLowerCase()}.jpg`);
    execFileSync('sips', ['-s', 'format', 'jpeg', `/Library/User Pictures/${n}.heic`, '--out', out], { stdio: 'ignore' });
    return readFileSync(out).toString('base64');
  };
  const owl = src('Animals/Owl');
  const flower = src('Flowers/Sunflower');
  const parrot = src('Animals/Parrot');
  const b = await launch({ width: 800, height: 600, dpr: 1 });
  try {
    await b.goto('about:blank', { ready: false });
    const make = async (b64, w, h, type, mode) =>
      b.eval(`(async () => {
        const img = new Image(); img.src = 'data:image/jpeg;base64,${b64}'; await img.decode();
        const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h};
        const x = c.getContext('2d');
        if ('${mode}' === 'cutout') {
          x.beginPath(); x.ellipse(${w / 2}, ${h / 2}, ${w * 0.42}, ${h * 0.46}, 0, 0, Math.PI * 2); x.clip();
          x.drawImage(img, 0, 0, ${w}, ${h});
        } else {
          x.drawImage(img, 0, 0, ${w}, ${h});
          const d = x.getImageData(0, 0, ${w}, ${h});
          let s = 12345;
          for (let i = 0; i < d.data.length; i += 4) {
            s = (s * 1103515245 + 12345) >>> 0; const n = ((s >>> 16) & 31) - 16;
            d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n;
          }
          x.putImageData(d, 0, 0);
        }
        const blob = await new Promise((r) => c.toBlob(r, '${type}', 0.92));
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return btoa(bin);
      })()`);
    writeFileSync(join(dir, 'photo-1mp.jpg'), Buffer.from(await make(owl, 1155, 866, 'image/jpeg', 'grain'), 'base64'));
    writeFileSync(join(dir, 'photo-12mp.jpg'), Buffer.from(await make(flower, 4000, 3000, 'image/jpeg', 'grain'), 'base64'));
    writeFileSync(join(dir, 'cutout.png'), Buffer.from(await make(parrot, 1600, 1600, 'image/png', 'cutout'), 'base64'));
    writeFileSync(join(dir, 'not-an-image.jpg'), 'This is a text file wearing a .jpg name.\n');
  } finally {
    await b.close();
  }
  return dir;
}

async function dropFile(b, path, x, y) {
  const data = { items: [], files: [path], dragOperationsMask: 1 };
  await b.send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data });
  await b.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data });
  const shown = await b.eval(`!document.querySelector('#drop').hidden`);
  await b.send('Input.dispatchDragEvent', { type: 'drop', x, y, data });
  return shown;
}

async function drop() {
  const dir = await makeImages(join(OUT, 'drop-files'));
  mkdirSync(join(OUT, 'drop'), { recursive: true });
  const b = await launch({ width: 1440, height: 900, dpr: 2 });
  try {
    await gpuCheck(b, 'drop');
    await b.goto(url('?seed=gate'));
    await click(b, '#viewport');
    await b.key('k');
    await until(b, `document.documentElement.dataset.aligned === 'true'`, 8000);
    await sleep(600);
    for (const f of ['photo-1mp.jpg', 'photo-12mp.jpg', 'cutout.png']) {
      const path = join(dir, f);
      const dims = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', path], { encoding: 'utf8' }).match(/\d+|yes|no/g).slice(-3);
      await b.eval('__abyss.lastRebuild = null');
      const t0 = Date.now();
      const shown = await dropFile(b, path, 720, 450);
      const waited = await until(b, '__abyss.lastRebuild !== null', 10_000, 10);
      const wall = Date.now() - t0;
      const t = await b.eval('__abyss.lastRebuild');
      const picture = await b.eval('document.documentElement.dataset.picture');
      await sleep(900);
      await b.shot(join(OUT, 'drop', `${f.replace(/\.\w+$/, '')}.png`));
      const mb = (statSync(path).size / 1e6).toFixed(1);
      check(
        `drop: ${f} (${dims[0]}x${dims[1]}, ${mb} MB${dims[2] === 'yes' ? ', alpha' : ''}) rebuilds in under 1 s`,
        waited >= 0 && t && t.total < 1000 && picture === 'yours' && shown,
        t ? `decode ${round(t.decode, 1)} ms, build ${round(t.build, 1)} ms, upload and first frame ${round(t.upload, 1)} ms, total ${round(t.total, 1)} ms; ${wall} ms from the drop event over CDP; ${t.glyphs} glyphs; drop target shown: ${shown}` : 'never rebuilt',
      );
    }
    await b.eval(`document.querySelector('#notice').hidden = true`);
    await dropFile(b, join(dir, 'not-an-image.jpg'), 720, 450);
    const ms = await until(b, `!document.querySelector('#notice').hidden`, 5000);
    const text = await b.eval(`document.querySelector('#notice').textContent`);
    await b.shot(join(OUT, 'drop', 'not-an-image.png'));
    check('drop: a file that is not an image gets a plain message', ms >= 0 && /isn.t an image/.test(text), text);
    check('drop: and the last picture stays', (await b.eval('__abyss.info().picture')) === 'yours');
    // News goes after 6 s; an error stays until it is dismissed.
    await sleep(6500);
    const kept = await b.eval(`[!document.querySelector('#notice').hidden, !document.querySelector('[data-action=dismiss]').hidden]`);
    await click(b, '[data-action=dismiss]');
    await sleep(300);
    const gone = await b.eval(`[document.querySelector('#notice').hidden, document.activeElement.id]`);
    check('drop: the error stays until it is dismissed, and Dismiss hands focus back to the scene', kept[0] && kept[1] && gone[0] && gone[1] === 'viewport', JSON.stringify({ kept, gone }));
  } finally {
    await b.close();
  }
}

// ------------------------------------------------------------------ fps

function gpuQuiet() {
  const lines = execFileSync('ps', ['-A', '-ww', '-o', 'pid=,pcpu=,args='], { encoding: 'utf8' }).split('\n');
  return lines
    .filter((l) => /--type=gpu-process/.test(l) && !/abyss-cdp-/.test(l))
    .map((l) => {
      const [pid, cpu] = l.trim().split(/\s+/);
      const app = /Google Chrome/.test(l) ? 'Chrome' : /Electron|Orca/.test(l) ? 'Electron' : 'other';
      return { pid: Number(pid), cpu: Number(cpu), app };
    });
}

function power() {
  const batt = execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' });
  const lpm = execFileSync('sh', ['-c', "pmset -g | grep -i lowpowermode || echo 'lowpowermode unknown'"], { encoding: 'utf8' }).trim();
  const source = batt.match(/'([^']+)'/)?.[1] ?? 'unknown';
  const pct = batt.match(/(\d+)%/)?.[1];
  const state = batt.match(/\d+%;\s*([^;]+);/)?.[1] ?? '';
  return { source, battery: pct ? Number(pct) : null, state, lowPowerMode: lpm.replace(/\s+/g, ' ') };
}

async function fps() {
  let busy = [];
  for (let i = 0; i < 8; i++) {
    busy = gpuQuiet().filter((p) => p.cpu > 8);
    if (!busy.length) break;
    console.log(`  waiting for other GPU processes to go quiet: ${busy.map((p) => `${p.app} ${p.pid} at ${p.cpu}%`).join(', ')}`);
    await sleep(20_000);
  }
  const p = power();
  console.log(`  power: ${p.source}, battery ${p.battery}% (${p.state}), ${p.lowPowerMode}`);
  console.log(`  other GPU processes: ${gpuQuiet().map((g) => `${g.app} ${g.pid} ${g.cpu}%`).join(', ') || 'none'}`);
  const b = await launch({ width: 540, height: 960, dpr: 2 });
  try {
    const renderer = await gpuCheck(b, 'fps');
    // Timed from the first frame after the page loads, so a hitch in the first second shows.
    await b.goto(url('?record=1&frame=reel'));
    const info = await b.eval('__abyss.info()');
    check('fps: the drawing buffer is 1080x1920', info.buffer[0] === 1080 && info.buffer[1] === 1920, `${info.buffer.join('x')} at dpr ${info.dpr}, ${info.glyphs} glyphs + ${info.strays} strays`);
    await sleep(20_600);
    const first = await b.eval('Array.from(__abyss.frames)');
    await b.eval('__abyss.play()');
    await sleep(20_600);
    const second = await b.eval('Array.from(__abyss.frames)');
    const stats = (iv) => {
      const sorted = [...iv].sort((x, y) => x - y);
      const q = (f) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
      const span = iv.reduce((s, v) => s + v, 0) / 1000;
      let t = 0;
      const firstSecond = [];
      for (const v of iv) {
        t += v;
        if (t <= 1000) firstSecond.push(v);
      }
      return {
        frames: iv.length + 1,
        seconds: round(span, 2),
        fps: round(iv.length / span, 2),
        median: round(q(0.5), 2),
        p95: round(q(0.95), 2),
        p99: round(q(0.99), 2),
        worst: round(sorted.at(-1), 2),
        over20: iv.filter((v) => v > 20).length,
        firstSecondWorst: round(Math.max(...firstSecond), 2),
      };
    };
    const a = stats(first);
    const c = stats(second);
    console.log(`  first take from load: ${JSON.stringify(a)}`);
    console.log(`  second take (play()): ${JSON.stringify(c)}`);
    writeFileSync(join(OUT, 'fps.json'), JSON.stringify({ renderer, power: p, info, first: a, second: c, intervals: { first, second } }, null, 2));
    for (const [label, s] of [
      ['first take', a],
      ['second take', c],
    ]) {
      check(`fps ${label}: the whole 20 s was timed`, s.seconds > 19.5, `${s.seconds} s, ${s.frames} frames`);
      check(`fps ${label}: median at 60 fps`, s.median < 17.5, `${s.median} ms`);
      check(`fps ${label}: p95 within budget`, s.p95 < 18.5, `${s.p95} ms`);
      check(`fps ${label}: under 1% of frames over 20 ms`, s.over20 <= s.frames * 0.01, `${s.over20} over 20 ms, worst ${s.worst} ms`);
    }
    check('fps: no hitch in the first second', a.firstSecondWorst < 34, `worst ${a.firstSecondWorst} ms`);
  } finally {
    await b.close();
  }
}

// ------------------------------------------------------------------ Export Reel

async function reel() {
  const dir = join(OUT, 'reel');
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith('.webm')) execFileSync('rm', [join(dir, f)]);
  const b = await launch({ width: 1440, height: 900, dpr: 2 });
  try {
    await gpuCheck(b, 'reel');
    await b.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true });
    let done = null;
    b.on('Browser.downloadProgress', (p) => {
      if (p.state === 'completed') done = p;
    });
    await b.goto(url('?seed=gate'));
    const lockedJs = `[...document.querySelectorAll('.rail > *, #viewport')].filter((e) => !e.matches('[data-action=export]'))`;
    // A recorder that throws as it starts: the page must come back, with the failure said.
    await b.eval(`(() => { window.__start = MediaRecorder.prototype.start; MediaRecorder.prototype.start = function () { throw new DOMException('gate', 'NotSupportedError'); }; })()`);
    await click(b, '[data-action=export]');
    const back = await until(b, `document.documentElement.dataset.exporting === 'false'`, 5000);
    const failed = await b.eval(`({ free: ${lockedJs}.every((e) => !e.inert), label: document.querySelector('[data-action=export] [data-label]').textContent, kind: document.querySelector('#notice').dataset.kind, text: document.querySelector('#notice').textContent.trim() })`);
    await b.eval(`(() => { MediaRecorder.prototype.start = window.__start; })()`);
    check('reel: a recorder that fails to start gives the controls back and says so', back >= 0 && failed.free && failed.label === 'Export Reel' && failed.kind === 'error' && /recording failed/.test(failed.text), JSON.stringify(failed));
    // A first export, stopped after 1.5 s, for the capture of the button mid-recording. A
    // screenshot stalls the page, so it never runs during the take that is checked.
    await click(b, '[data-action=export]');
    await sleep(1500);
    const during = await b.eval(`({ label: document.querySelector('[data-action=export] [data-label]').textContent, progress: document.querySelector('[data-progress]').textContent, exporting: document.documentElement.dataset.exporting, buffer: [document.querySelector('#abyss').width, document.querySelector('#abyss').height], centred: (() => { const r = document.querySelector('#abyss').getBoundingClientRect(); const top = document.querySelector('.rail').getBoundingClientRect().top; return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 2 && Math.abs(r.top + r.height / 2 - top / 2) < 2 && r.top >= 7 && r.bottom <= top - 7; })(), locked: ${lockedJs}.every((e) => e.inert) })`);
    check('reel: the export button records at 1080x1920 and shows its progress', during.exporting === 'true' && during.buffer[0] === 1080 && during.buffer[1] === 1920 && /Stop/.test(during.label), JSON.stringify(during));
    check('reel: while it records the frame is centred above the rail and every other control is out of reach', during.centred && during.locked, JSON.stringify({ centred: during.centred, locked: during.locked }));
    await b.shot(join(dir, 'recording.png'));
    await click(b, '[data-action=export]');
    await until(b, `document.documentElement.dataset.exporting === 'false'`, 5000);
    await sleep(500);
    const stopped = await b.eval(`document.querySelector('#notice').textContent`);
    const freed = await b.eval(`${lockedJs}.every((e) => !e.inert)`);
    check('reel: Stop ends a recording, saves nothing and gives the controls back', /Nothing was saved/.test(stopped) && freed && !readdirSync(dir).some((f) => f.endsWith('.webm')), `${stopped.trim()}; controls back: ${freed}`);
    // The take that is checked: one click, then nothing touches the page but a slow poll.
    const t0 = Date.now();
    await click(b, '[data-action=export]');
    const waited = await until(b, '__abyss.lastReel !== null', 40_000, 1000);
    const wall = (Date.now() - t0) / 1000;
    await until(b, 'true', 100);
    for (let i = 0; i < 40 && !done; i++) await sleep(250);
    const meta = await b.eval('__abyss.lastReel');
    const file = readdirSync(dir).find((f) => f.endsWith('.webm'));
    check('reel: a WebM was saved', waited >= 0 && file, `${file ?? 'none'} after ${round(wall, 1)} s; ${JSON.stringify(meta)}`);
    const notice = await b.eval(`document.querySelector('#notice').textContent`);
    console.log(`  notice: ${notice}`);
    await b.shot(join(dir, 'saved.png'));
    if (file) {
      const path = join(dir, file);
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], { encoding: 'utf8' }));
      const v = probe.streams.find((s) => s.codec_type === 'video');
      const duration = Number(probe.format.duration);
      const count = Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', path], { encoding: 'utf8' }).trim());
      let decodes = true;
      try {
        execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      } catch {
        decodes = false;
      }
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '12', '-i', path, '-frames:v', '1', join(dir, 'frame-12s.png')]);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '2', '-i', path, '-frames:v', '1', join(dir, 'frame-2s.png')]);
      // The loop in the file itself: its last frame against its first.
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path, '-frames:v', '1', join(dir, 'first.png')]);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-sseof', '-0.3', '-i', path, '-update', '1', join(dir, 'last.png')]);
      execFileSync('node', [new URL('./sheet.mjs', import.meta.url).pathname, join(dir, 'loop.png'), '270', '2', join(dir, 'last.png'), join(dir, 'first.png')]);
      // The file opens on the take's first frame, not on black or a fade: its first frame
      // against renderAt(0) of the same seed, in 160x220 luma cells.
      const rb = await launch({ width: 540, height: 960, dpr: 2 });
      let ref;
      try {
        await rb.goto(url('?record=1&frame=reel&seed=gate'));
        await until(rb, `document.documentElement.dataset.ready === 'true'`, 15_000);
        ref = await rb.eval(`(__abyss.renderAt(0), ${CELLS})`);
      } finally {
        await rb.close();
      }
      const head = pngCells(join(dir, 'first.png'));
      const ratio = mean(head) / mean(ref);
      const r0 = pearson(head, ref);
      check("reel: the file opens on the take's first frame (no black, no fade-in)", ratio > 0.9 && ratio < 1.1 && r0 > 0.9, `first-frame luma ${round(mean(head) * 255, 2)} vs renderAt(0) ${round(mean(ref) * 255, 2)} (ratio ${round(ratio, 3)}); cell correlation ${round(r0, 3)}`);
      const pts = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path], { encoding: 'utf8' })
        .trim()
        .split('\n')
        .map((l) => Number(l.split(',')[0]))
        .filter(Number.isFinite)
        .sort((x, y) => x - y);
      const gaps = pts.slice(1).map((v, i) => v - pts[i]);
      // A dropped frame shows as a 33 ms step; timestamp jitter alone reaches about 26 ms.
      const dropped = gaps.filter((g) => g > 0.028).length;
      const worstGap = Math.max(...gaps);
      const opening = Math.max(...gaps.filter((_, i) => pts[i] < 1));
      check(
        'reel: smooth: at most 3 dropped frames, none in the first second',
        dropped <= 3 && worstGap < 0.04 && opening < 0.028,
        `${pts.length} frames; ${dropped} steps over 28 ms; worst ${round(worstGap * 1000, 0)} ms, worst in the first second ${round(opening * 1000, 0)} ms`,
      );
      const detail = `${v.width}x${v.height} ${v.codec_name}, ${round(duration, 2)} s in the container, ${count} frames (${round(count / duration, 1)} fps), ${(statSync(path).size / 1e6).toFixed(1)} MB`;
      check('reel: the file is 1080x1920', v.width === 1080 && v.height === 1920, detail);
      check('reel: it lasts about as long as the take', Math.abs(duration - 20) < 0.6, detail);
      check('reel: every frame decodes', decodes && count > 20 * 24, detail);
    }
    const after = await b.eval(`({ exporting: document.documentElement.dataset.exporting, label: document.querySelector('[data-action=export] [data-label]').textContent })`);
    check('reel: the page goes back to normal after', after.exporting === 'false' && after.label === 'Export Reel', JSON.stringify(after));
  } finally {
    await b.close();
  }
}

// ------------------------------------------------------------------ every control, real input

async function input() {
  mkdirSync(join(OUT, 'input'), { recursive: true });
  const b = await launch({ width: 1440, height: 900, dpr: 2 });
  try {
    await gpuCheck(b, 'input');
    await b.goto(url('?seed=gate'));
    await sleep(800);
    // A click anywhere but a picture button leaves the cloud alone (the root element once
    // matched the picture buttons' selector, and every click rebuilt the cloud).
    await b.eval('window.__rebuilt = __abyss.lastRebuild');
    await click(b, '#viewport');
    await click(b, '[data-action=motion]');
    await click(b, '[data-action=motion]');
    await sleep(300);
    check('input: clicks on the scene and the controls never rebuild the cloud', await b.eval('__abyss.lastRebuild === window.__rebuilt'));
    const pose = () => b.eval('__abyss.pose()');
    const p0 = await pose();
    await drag(b, [700, 450], [900, 380]);
    await sleep(300);
    const p1 = await pose();
    check('input: a mouse drag turns the camera', Math.abs(p1.yaw - p0.yaw) > 5 && Math.abs(p1.pitch - p0.pitch) > 1, `${JSON.stringify(p0)} → ${JSON.stringify(p1)}`);
    await b.mouse('mouseWheel', 720, 450, { deltaX: 0, deltaY: -600 });
    await sleep(500);
    const p2 = await pose();
    check('input: scrolling flies in', p2.dist < p1.dist - 0.5, `dist ${round(p1.dist, 2)} → ${round(p2.dist, 2)}`);
    await b.mouse('mouseWheel', 720, 450, { deltaX: 0, deltaY: 600 });
    await sleep(500);
    const p3 = await pose();
    check('input: and back out', p3.dist > p2.dist + 0.5, `dist ${round(p2.dist, 2)} → ${round(p3.dist, 2)}`);
    // Keyboard, on the focused scene.
    await b.eval(`document.querySelector('#viewport').focus()`);
    for (const [k, test, label] of [
      ['ArrowRight', (a, z) => z.yaw > a.yaw + 1, 'ArrowRight turns right'],
      ['ArrowLeft', (a, z) => z.yaw < a.yaw - 1, 'ArrowLeft turns left'],
      ['ArrowUp', (a, z) => z.pitch > a.pitch + 1, 'ArrowUp tilts up'],
      ['ArrowDown', (a, z) => z.pitch < a.pitch - 1, 'ArrowDown tilts down'],
      ['=', (a, z) => z.dist < a.dist - 0.2, '+ flies in'],
      ['-', (a, z) => z.dist > a.dist + 0.2, '- flies out'],
    ]) {
      const a = await pose();
      await b.key(k);
      await sleep(600);
      const z = await pose();
      check(`input: ${label}`, test(a, z), `${JSON.stringify(a)} → ${JSON.stringify(z)}`);
    }
    await b.key('k');
    const ms = await until(b, `document.documentElement.dataset.aligned === 'true'`, 8000);
    const said = await b.eval(`document.querySelector('#status').textContent`);
    check('input: K lines the letters up and says so', ms >= 0 && /Aligned/.test(said), `${ms} ms; status "${said}"; readout "${await b.eval(`document.querySelector('[data-readout]').textContent`)}"`);
    await b.key('r');
    await sleep(1500);
    check('input: R scatters them again', (await b.eval(`document.documentElement.dataset.aligned`)) === 'false', JSON.stringify(await pose()));
    // The magnet: a drag that ends a couple of degrees off is pulled into line.
    await click(b, '[data-action=align]');
    await until(b, `document.documentElement.dataset.aligned === 'true'`, 8000);
    check('input: the Line up button lines up', (await b.eval(`document.documentElement.dataset.aligned`)) === 'true');
    await drag(b, [720, 450], [760, 450], 10, 30);
    await sleep(100);
    const nudged = await pose();
    const pulled = await until(b, `document.documentElement.dataset.aligned === 'true'`, 4000);
    check('input: a small drag off the key is pulled back into line', Math.abs(nudged.yaw) > 0.5 && pulled >= 0, `released at yaw ${round(nudged.yaw, 2)}°, aligned again after ${pulled} ms`);
    // Pictures.
    await click(b, 'button[data-picture=tree]');
    await until(b, `document.documentElement.dataset.picture === 'tree'`, 5000);
    check('input: Tree switches the picture', (await b.eval(`[document.documentElement.dataset.picture, document.querySelector('button[data-picture=tree]').getAttribute('aria-pressed')].join()`)) === 'tree,true');
    await click(b, 'button[data-picture=dial]');
    await until(b, `document.documentElement.dataset.picture === 'dial'`, 5000);
    check('input: Dial switches back', (await b.eval(`document.documentElement.dataset.picture`)) === 'dial');
    // Yours opens a file chooser; answer it with a real file.
    await b.send('Page.setInterceptFileChooserDialog', { enabled: true });
    let chooser = null;
    b.on('Page.fileChooserOpened', (p) => (chooser = p));
    await click(b, 'button[data-picture=yours]');
    for (let i = 0; i < 40 && !chooser; i++) await sleep(100);
    check('input: Yours opens a file chooser', !!chooser, chooser ? `mode ${chooser.mode}` : 'none');
    if (chooser) {
      const dir = await makeImages(join(OUT, 'drop-files'));
      await b.eval('__abyss.lastRebuild = null');
      await b.send('DOM.enable');
      await b.send('DOM.setFileInputFiles', { files: [join(dir, 'photo-1mp.jpg')], backendNodeId: chooser.backendNodeId });
      const w = await until(b, '__abyss.lastRebuild !== null', 5000);
      check('input: the chosen file becomes the picture', w >= 0 && (await b.eval('document.documentElement.dataset.picture')) === 'yours', JSON.stringify(await b.eval('__abyss.lastRebuild')));
    }
    await b.send('Page.setInterceptFileChooserDialog', { enabled: false });
    // Glyph set.
    await click(b, '[data-action=glyphs]');
    const cjk = await until(b, `document.documentElement.dataset.glyphs === 'cjk'`, 8000);
    await click(b, '[data-action=align]');
    await until(b, `document.documentElement.dataset.aligned === 'true'`, 8000);
    await sleep(500);
    await b.shot(join(OUT, 'input', 'cjk-yours.png'));
    check('input: the 字 button writes the picture in Chinese characters', cjk >= 0, `${cjk} ms; pressed ${await b.eval(`document.querySelector('[data-action=glyphs]').getAttribute('aria-pressed')`)}`);
    await click(b, 'button[data-picture=dial]');
    await until(b, `document.documentElement.dataset.picture === 'dial'`, 5000);
    await sleep(700);
    await b.shot(join(OUT, 'input', 'cjk-dial.png'));
    await click(b, '[data-action=glyphs]');
    check('input: and back to the ASCII ramp', (await until(b, `document.documentElement.dataset.glyphs === 'mono'`, 8000)) >= 0);
    // Pause and play drift.
    await click(b, '[data-action=motion]');
    await sleep(300);
    const h1 = await b.eval('__abyss.hash()');
    await sleep(1000);
    const h2 = await b.eval('__abyss.hash()');
    await b.key('r');
    await sleep(1500);
    const h3 = await b.eval('__abyss.hash()');
    await sleep(1000);
    const h4 = await b.eval('__abyss.hash()');
    check('input: Pause drift holds the scene still', h1 === h2 && h3 === h4, `${h1} ${h2}; off the key ${h3} ${h4}`);
    await click(b, '[data-action=motion]');
    await sleep(300);
    const h5 = await b.eval('__abyss.hash()');
    await sleep(500);
    const h6 = await b.eval('__abyss.hash()');
    check('input: Play drift starts it again', h5 !== h6, `${h5} ${h6}`);
    // About.
    await click(b, '[data-action=about]');
    await sleep(400);
    const open = await b.eval(`document.querySelector('#about').open`);
    await b.shot(join(OUT, 'input', 'about.png'));
    await b.key('Escape');
    await sleep(300);
    const closed = !(await b.eval(`document.querySelector('#about').open`));
    const back = await b.eval(`document.activeElement?.dataset.action ?? document.activeElement?.id`);
    check('input: About opens a dialog, Escape closes it and focus returns', open && closed && back === 'about', `open ${open}, closed ${closed}, focus on ${back}`);
    await click(b, '[data-action=about]');
    await sleep(300);
    await click(b, '.sheet-x');
    await sleep(300);
    check('input: the close button closes it too', !(await b.eval(`document.querySelector('#about').open`)));
  } finally {
    await b.close();
  }
  // Touch: drag and pinch on a phone.
  const t = await launch({ width: 390, height: 844, dpr: 3, mobile: true, touch: true });
  try {
    await t.goto(url('?seed=gate'));
    await sleep(800);
    const pose = () => t.eval('__abyss.pose()');
    const a = await pose();
    await t.touch('touchStart', [[150, 420]]);
    for (let i = 1; i <= 10; i++) {
      await t.touch('touchMove', [[150 + i * 12, 420 - i * 3]]);
      await sleep(16);
    }
    await t.touch('touchEnd', []);
    await sleep(300);
    const z = await pose();
    check('input: a one-finger drag turns the camera on a phone', Math.abs(z.yaw - a.yaw) > 5, `${JSON.stringify(a)} → ${JSON.stringify(z)}`);
    await t.touch('touchStart', [
      [195, 380],
      [195, 460],
    ]);
    for (let i = 1; i <= 10; i++) {
      await t.touch('touchMove', [
        [195, 380 - i * 10],
        [195, 460 + i * 10],
      ]);
      await sleep(16);
    }
    await t.touch('touchEnd', []);
    await sleep(400);
    const p = await pose();
    check('input: a pinch flies in', p.dist < z.dist - 0.5, `dist ${round(z.dist, 2)} → ${round(p.dist, 2)}`);
    const scroll = await t.eval('[scrollX, scrollY, document.documentElement.scrollWidth > innerWidth]');
    check('input: touch never scrolls or zooms the page', scroll[0] === 0 && scroll[1] === 0 && !scroll[2], JSON.stringify(scroll));
  } finally {
    await t.close();
  }
}

// ------------------------------------------------------------------ accessibility and fallbacks

async function a11y() {
  mkdirSync(join(OUT, 'a11y'), { recursive: true });
  // Reduced motion: a calm still at the key view.
  const r = await launch({ width: 1440, height: 900, dpr: 2, reduced: true });
  try {
    await r.goto(url('?seed=gate'));
    await sleep(1200);
    const h1 = await r.eval('__abyss.hash()');
    await sleep(1500);
    const h2 = await r.eval('__abyss.hash()');
    const st = await r.eval(`({ aligned: document.documentElement.dataset.aligned, paused: document.querySelector('[data-action=motion]').dataset.state, frames: __abyss.frames.length })`);
    await sleep(1000);
    const frames = await r.eval('__abyss.frames.length');
    await r.shot(join(OUT, 'a11y', 'reduced.png'));
    check('a11y: reduced motion opens on a still, lined-up picture', h1 === h2 && st.aligned === 'true' && st.paused === 'paused', `${h1} ${h2}; ${JSON.stringify(st)}`);
    check('a11y: and draws no frames while nothing moves', frames === st.frames, `${st.frames} → ${frames} frame intervals in 1 s`);
    await r.eval(`document.querySelector('#viewport').focus()`);
    await r.key('ArrowLeft');
    await sleep(200);
    const turned = await r.eval('__abyss.pose()');
    check('a11y: the arrow keys still turn the view under reduced motion', Math.abs(turned.yaw) > 1, JSON.stringify(turned));
    // The text alternative.
    const desc = await r.eval(`({ desc: document.querySelector('#picture-desc').textContent, label: document.querySelector('#viewport').getAttribute('aria-label'), described: document.querySelector('#viewport').getAttribute('aria-describedby') })`);
    check('a11y: the scene has a text alternative that names the picture', /watch|dial/i.test(desc.desc) && desc.described.includes('picture-desc'), desc.desc);
    // Tab order.
    const stops = [];
    await r.eval('document.activeElement.blur(); document.body.focus()');
    for (let i = 0; i < 12; i++) {
      await r.key('Tab');
      await sleep(60);
      stops.push(
        await r.eval(`(() => { const e = document.activeElement; if (!e || e === document.body) return { name: 'body' };
          const s = getComputedStyle(e); const ring = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== 'none';
          const name = e.getAttribute('aria-label') || e.textContent.trim().replace(/\\s+/g, ' ');
          return { name, ring, tag: e.tagName.toLowerCase(), w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height }; })()`),
      );
    }
    writeFileSync(join(OUT, 'a11y', 'tabs.json'), JSON.stringify(stops, null, 2));
    const firstLoop = stops.slice(0, stops.findIndex((s, i) => i > 0 && s.name === stops[0].name) >>> 0 || stops.length);
    const bad = firstLoop.filter((s) => s.name !== 'body' && (!s.ring || !s.name));
    const small = firstLoop.filter((s) => s.name !== 'body' && s.tag === 'button' && (s.w < 44 || s.h < 44));
    console.log(`  tab stops: ${firstLoop.map((s) => s.name).join(' → ')}`);
    check('a11y: every Tab stop has a name and a visible focus ring', bad.length === 0, bad.map((s) => s.name || s.tag).join(', ') || `${firstLoop.length} stops`);
    check('a11y: every button is at least 44 px', small.length === 0, small.map((s) => `${s.name} ${round(s.w)}x${round(s.h)}`).join(', ') || 'ok');
  } finally {
    await r.close();
  }
  // A hidden tab draws nothing.
  const h = await launch({ width: 1440, height: 900, dpr: 2 });
  try {
    await h.goto(url('?seed=gate'));
    await sleep(800);
    const { targetId } = await h.send('Target.createTarget', { url: 'about:blank' });
    await sleep(800);
    const hidden = await h.eval('document.visibilityState');
    const n0 = await h.eval('__abyss.frames.length');
    await sleep(2000);
    const n1 = await h.eval('__abyss.frames.length');
    check('a11y: nothing is drawn while the tab is hidden', hidden === 'hidden' && n1 === n0, `visibility ${hidden}; ${n0} → ${n1} frame intervals over 2 s`);
    await h.send('Target.closeTarget', { targetId });
    await h.send('Page.bringToFront');
    await sleep(800);
    const n2 = await h.eval('__abyss.frames.length');
    check('a11y: and drawing resumes when it comes back', n2 > n1, `${n1} → ${n2}`);
  } finally {
    await h.close();
  }
  // No WebGL2: the plain message and the still.
  const n = await launch({ width: 390, height: 844, dpr: 3, mobile: true, gl: 'off' });
  try {
    await n.send('Page.navigate', { url: url('?seed=gate') });
    await sleep(2500);
    const fb = await n.eval(`({ gl: document.documentElement.dataset.gl, shown: !document.querySelector('#fallback').hidden, why: document.querySelector('[data-why]').textContent, img: document.querySelector('#fallback img').complete && document.querySelector('#fallback img').naturalWidth })`);
    await n.shot(join(OUT, 'a11y', 'no-webgl.png'));
    check('a11y: without WebGL2 the page says so plainly and shows the still', fb.gl === 'none' && fb.shown && fb.img > 0, JSON.stringify(fb));
  } finally {
    await n.close();
  }
}

// ------------------------------------------------------------------ network

async function network() {
  const seen = [];
  const b = await launch({ width: 1440, height: 900, dpr: 2, net: seen });
  const origin = new URL(BASE).origin;
  try {
    await b.goto(url('?seed=gate'));
    await sleep(1500);
    await drag(b, [700, 450], [800, 420]);
    await b.mouse('mouseWheel', 720, 450, { deltaX: 0, deltaY: -480 });
    await click(b, 'button[data-picture=tree]');
    await sleep(800);
    await click(b, '[data-action=glyphs]');
    await until(b, `document.documentElement.dataset.glyphs === 'cjk'`, 8000);
    const dir = await makeImages(join(OUT, 'drop-files'));
    await dropFile(b, join(dir, 'cutout.png'), 720, 450);
    await sleep(1200);
    await click(b, '[data-action=about]');
    await sleep(600);
    await b.goto(url('?record=1&frame=reel'));
    await sleep(2000);
    await b.goto(url('no-such-page/'), { ready: false });
  } finally {
    await b.close();
  }
  const off = seen.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:'));
  writeFileSync(join(OUT, 'network.json'), JSON.stringify(seen, null, 2));
  check('network: every request stays on the page’s own origin', off.length === 0, `${seen.length} requests${off.length ? `; off-origin: ${off.join(', ')}` : ''}`);
}

// ------------------------------------------------------------------ layout

async function layout() {
  mkdirSync(join(OUT, 'layout'), { recursive: true });
  for (const [w, h, dpr, mobile] of [
    [390, 844, 3, true],
    [768, 1024, 2, true],
    [1440, 900, 2, false],
  ]) {
    const b = await launch({ width: w, height: h, dpr, mobile, touch: mobile });
    try {
      await b.goto(url('?seed=gate'));
      await sleep(1500);
      await b.shot(join(OUT, 'layout', `${w}-start.png`));
      const m = await b.eval(`(() => ({
        sideways: document.documentElement.scrollWidth > innerWidth,
        spill: [...document.querySelectorAll('.ui, .ui *')].filter((e) => e.offsetParent && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1)).map((e) => e.className || e.tagName).slice(0, 5),
        overlap: (() => { const a = document.querySelector('.title').getBoundingClientRect(), b = document.querySelector('.rail').getBoundingClientRect(); return !(a.bottom <= b.top || b.bottom <= a.top || a.right <= b.left || b.right <= a.left); })(),
      }))()`);
      check(`layout ${w}: nothing spills or overlaps`, !m.sideways && m.spill.length === 0 && !m.overlap, JSON.stringify(m));
      await click(b, '#viewport');
      await b.key('k');
      await until(b, `document.documentElement.dataset.aligned === 'true'`, 8000);
      await sleep(500);
      await b.shot(join(OUT, 'layout', `${w}-aligned.png`));
      // The wall label never hangs over the picture: with the plates hidden, nothing lit is left
      // where they were.
      for (const pic of ['dial', 'tree']) {
        await click(b, `button[data-picture=${pic}]`);
        await until(b, `document.documentElement.dataset.picture === '${pic}'`, 5000);
        await sleep(1200);
        const plates = await b.eval(`[...document.querySelectorAll('.title, .readout, .rail')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })`);
        await b.eval(`document.querySelectorAll('.ui').forEach((e) => (e.style.visibility = 'hidden'))`);
        await sleep(100);
        const bare = join(OUT, 'layout', `${w}-${pic}-bare.png`);
        await b.shot(bare);
        await b.eval(`document.querySelectorAll('.ui').forEach((e) => (e.style.visibility = ''))`);
        const lit = litUnder(bare, plates, dpr);
        check(`layout ${w}: no plate covers the ${pic} at the key view`, lit === 0, `${lit} lit px under the plates; fit ${JSON.stringify(await b.eval('__abyss.info().fit'))}`);
      }
      await click(b, '[data-action=about]');
      await sleep(500);
      await b.shot(join(OUT, 'layout', `${w}-about.png`));
      const sheet = await b.eval(`(() => { const r = document.querySelector('#about .sheet-body').getBoundingClientRect(); return { fits: r.left >= 0 && r.right <= innerWidth, scrolls: document.querySelector('#about').scrollHeight > document.querySelector('#about').clientHeight }; })()`);
      check(`layout ${w}: the About sheet fits`, sheet.fits, JSON.stringify(sheet));
      await b.key('Escape');
      await sleep(300);
      const dir = await makeImages(join(OUT, 'drop-files'));
      if (w === 1440) {
        const data = { items: [], files: [join(dir, 'cutout.png')], dragOperationsMask: 1 };
        await b.send('Input.dispatchDragEvent', { type: 'dragEnter', x: 720, y: 450, data });
        await b.send('Input.dispatchDragEvent', { type: 'dragOver', x: 720, y: 450, data });
        await sleep(300);
        await b.shot(join(OUT, 'layout', `${w}-drop-target.png`));
        await b.send('Input.dispatchDragEvent', { type: 'dragCancel', x: 720, y: 450, data });
      }
      // The error notice, from a real drop.
      await dropFile(b, join(dir, 'not-an-image.jpg'), Math.round(w / 2), 450);
      await until(b, `!document.querySelector('#notice').hidden`, 5000);
      // An idle page draws no frames here, so the notice's fade only starts with the first
      // screenshot. Take one to start it, let it finish, then take the one that counts.
      await b.shot(join(OUT, 'layout', `${w}-notice.png`));
      await sleep(500);
      await b.shot(join(OUT, 'layout', `${w}-notice.png`));
      const op = await b.eval(`getComputedStyle(document.querySelector('#notice')).opacity`);
      check(`layout ${w}: the error notice is fully drawn in its capture`, op === '1', `opacity ${op}`);
    } finally {
      await b.close();
    }
  }
}

// ------------------------------------------------------------------ run

const CHECKS = { record, key, offaxis, drift, drop, fps, reel, input, a11y, network, layout };
mkdirSync(OUT, { recursive: true });
const run = CHECK === 'all' ? Object.keys(CHECKS) : CHECK.split(',');
for (const name of run) {
  if (!CHECKS[name]) {
    console.error(`unknown check "${name}"; try one of: ${Object.keys(CHECKS).join(', ')}, all`);
    process.exit(2);
  }
  console.log(`\n── ${name} · ${BASE}`);
  try {
    await CHECKS[name]();
  } catch (err) {
    check(`${name}: ran to the end`, false, err.stack?.split('\n').slice(0, 3).join(' | ') ?? err.message);
  }
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name).join('; ')}` : ''}`);
writeFileSync(join(OUT, `results-${run.join('-')}.json`), JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
