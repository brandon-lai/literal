#!/usr/bin/env node
// The launch gate for Ink and Characters, driven over the Chrome DevTools
// Protocol on the machine's real GPU. Dependency-free: Node 22 and Chrome.
//
//   node tools/gate.mjs <check> [base-url] [out-dir]
//
//   base-url  defaults to http://localhost:5181/ (npm run dev); for the live
//             site pass https://literalart.vercel.app/ink/
//   out-dir   where captures go; defaults to /tmp/ink-gate
//
// Checks:
//   hashes   record-mode pixel hashes at 13 sequence times, from two separate
//            browser launches (the second renders the times in reverse), plus a
//            cold load of ?t=9
//   fps      rAF intervals over the whole 20 s take with a 1080x1920 buffer on a
//            2x screen: median, p95, worst, dropped frames
//   stall    the record take at 1080x1920 in three fresh launches, timed from 800 ms
//            after navigation (through the scene's arrival) to the end: no rAF
//            interval over 20 ms. Lists other headless GPU browsers running alongside
//   reel     ?frame=reel&record=1 at pixel ratios 1, 2 and 3: the drawing buffer
//            is 1080x1920 and the CSS box is 1080/dpr by 1920/dpr every time
//   frames   1080x1920 captures at the PRD's beats
//   zoom     a capture at maximum zoom in every part of the picture
//   tone     the same patch of painting holds its tone from full view to 256x, on
//            the reel's 1080x1920 buffer and in a small window at pixel ratio 1
//   grid     the same spot at three zoom levels
//   seeds    the full view on a 390 px phone, then three new paintings made by
//            tapping New painting (SEEDS=a,b,c,d paints those seeds by URL instead)
//   input    drag, wheel, double-click, hover, the keyboard, the control rail,
//            About, motion, New painting (and Back while one is composing), and on
//            a touch phone tap, pinch and one-finger pan, all sent as real input events
//   slips    every character visible at full view, on two seeds (SLIP_SEEDS=a,b): a
//            real mouse onto one of its marks shows the slip with its meaning and both
//            readings, still there after 700 ms at rest; then a tap on a 390 px phone.
//            Characters hidden behind other marks at every point are listed, not tested
//   layout   at 320 px, at 400% zoom (320x256), on a landscape phone and with 20, 24
//            and 32 px default text: the About sheet never scrolls sideways, the
//            dictionary scrolls in its own box and by keyboard, the label is whole and
//            clear of the painting, and the painting gives up room only as far as the
//            label needs at the page's full width
//   network  every request in a session; fails on anything off the origin
//   stills   1080x1920 captures for review: the record seed in each wash palette and
//            with the washes off, more seeds, a mid zoom and the 山 reveal
//            (PALETTE=b picks the palette for the rest; SEEDS=x,y the seeds)
//   all      every check above
//
// GPU: ANGLE on Metal (macOS), never SwiftShader; each run prints the renderer.
// Exits 1 if any assertion fails.

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [, , CHECK = 'all', BASE = 'http://localhost:5181/', OUT = '/tmp/ink-gate'] = process.argv;
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const GPU_FLAGS =
  process.platform === 'darwin'
    ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
    : ['--enable-gpu', '--ignore-gpu-blocklist'];
const W = 1;
const H = 16 / 9;
/** The camera's deepest zoom, MAX_ZOOM in src/camera.ts. */
const MAX_ZOOM = 256;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const url = (query = '') => new URL(query, BASE).href;

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

// ------------------------------------------------------------------ browser

async function launch({ width, height, dpr = 1, mobile = false, touch = false, reduced = false, net = null }) {
  const port = 9200 + Math.floor(Math.random() * 700);
  const profile = mkdtempSync(join(tmpdir(), 'ink-gate-'));
  const proc = spawn(
    CHROME,
    [
      '--headless=new',
      ...GPU_FLAGS,
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const exited = new Promise((r) => proc.once('exit', r));
  let target;
  for (let i = 0; i < 80 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {
      // Chrome is not listening yet.
    }
    if (!target) await sleep(250);
  }
  if (!target) {
    proc.kill();
    throw new Error(`Chrome never opened a debugging port (${CHROME})`);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) ?? []) fn(msg.params);
    }
  };
  await new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}, ms = 60_000) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      const timer = setTimeout(() => {
        pending.delete(i);
        reject(new Error(`${method} timed out after ${ms} ms`));
      }, ms);
      pending.set(i, {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      if (process.env.GATE_DEBUG) console.log(`  → ${method} ${JSON.stringify(params).slice(0, 100)}`);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const on = (method, fn) => listeners.set(method, [...(listeners.get(method) ?? []), fn]);

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
  if (touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  if (reduced) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  }
  if (net) {
    on('Network.requestWillBeSent', (p) => net.push(p.request.url));
    await send('Network.enable');
  }

  const b = {
    pid: proc.pid,
    send,
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        throw new Error(`${expression.slice(0, 80)}… threw ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      }
      return r.result.value;
    },
    async goto(href, { ready = true } = {}) {
      await send('Page.navigate', { url: href });
      if (!ready) {
        await sleep(1500);
        return;
      }
      for (let i = 0; i < 300; i++) {
        const state = await b
          .eval(`window.__ink?.ready ? 'ready' : document.documentElement.dataset.fallback ? 'fallback' : ''`)
          .catch(() => '');
        if (state === 'ready') return;
        if (state === 'fallback') throw new Error(`${href} showed the no-WebGL fallback`);
        await sleep(100);
      }
      throw new Error(`${href} never became ready`);
    },
    async shot(path, clip) {
      const r = await send('Page.captureScreenshot', {
        format: 'png',
        ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
      });
      writeFileSync(path, Buffer.from(r.data, 'base64'));
      return path;
    },
    mouse: (type, x, y, extra = {}) =>
      send('Input.dispatchMouseEvent', { type, x, y, button: 'none', pointerType: 'mouse', ...extra }),
    touch: (type, points) =>
      send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 4, radiusY: 4, force: 1 })),
      }),
    async key(name, modifiers = 0) {
      const k = KEYS[name];
      await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', modifiers, ...k });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, key: k.key, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode });
    },
    async close() {
      // Chrome can drop the socket before it answers Browser.close, so don't wait long.
      await send('Browser.close', {}, 3000).catch(() => {});
      ws.close();
      try {
        proc.kill();
      } catch {
        // Already gone.
      }
      await Promise.race([exited, sleep(5000)]);
      await reap(profile);
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch (e) {
        // Leftover temp files say nothing about the page, so they don't fail a check.
        console.warn(`warn  left ${profile} behind (${e.code ?? e.message})`);
      }
    },
  };
  return b;
}

// Chrome's helpers (the network service, the GPU process) can outlive the browser
// process and keep writing into the profile, so wait for every process that names
// this profile, and kill any still there after 5 s.
async function reap(profile) {
  for (let i = 0; i < 40; i++) {
    const pids = execFileSync('ps', ['-A', '-ww', '-o', 'pid=,args='], { encoding: 'utf8' })
      .split('\n')
      .filter((line) => line.includes(profile))
      .map((line) => Number.parseInt(line, 10));
    if (!pids.length) return;
    if (i >= 20) {
      for (const pid of pids) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // Already gone.
        }
      }
    }
    await sleep(250);
  }
}

const key = (key, code, vk, text) => ({ key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}) });
const KEYS = {
  ArrowLeft: key('ArrowLeft', 'ArrowLeft', 37),
  ArrowRight: key('ArrowRight', 'ArrowRight', 39),
  ArrowUp: key('ArrowUp', 'ArrowUp', 38),
  ArrowDown: key('ArrowDown', 'ArrowDown', 40),
  Home: key('Home', 'Home', 36),
  End: key('End', 'End', 35),
  Tab: key('Tab', 'Tab', 9),
  Enter: key('Enter', 'Enter', 13, '\r'),
  Escape: key('Escape', 'Escape', 27),
  Space: key(' ', 'Space', 32, ' '),
  '=': key('=', 'Equal', 187, '='),
  '+': key('+', 'Equal', 187, '+'),
  '-': key('-', 'Minus', 189, '-'),
  0: key('0', 'Digit0', 48, '0'),
};

const RENDERER = `(() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'no WebGL2';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
})()`;

async function gpuCheck(b, label) {
  const r = await b.eval(RENDERER);
  check(`${label}: real GPU, not SwiftShader`, !/swiftshader|llvmpipe|software/i.test(r), r);
}

/** Where the painting's corners sit, in page CSS px (v: the canvas, which `__ink` measures from). */
async function artRect(b) {
  return b.eval(`(() => {
    const v = document.querySelector('#ink').getBoundingClientRect();
    const a = __ink.toScreen(0, 0), z = __ink.toScreen(${W}, ${H});
    return { x: v.left + a.x, y: v.top + a.y, width: z.x - a.x, height: z.y - a.y, vx: v.left, vy: v.top };
  })()`);
}

/** A glyph's centre in page CSS px under the current camera. */
const screenOf = (b, wx, wy) =>
  b.eval(`(() => {
    const v = document.querySelector('#ink').getBoundingClientRect();
    const p = __ink.toScreen(${wx}, ${wy});
    return { x: v.left + p.x, y: v.top + p.y };
  })()`);

/** The world point under a page position, from the inverse of `__ink.toScreen` (it is affine). */
const worldOf = (b, px, py) =>
  b.eval(`(() => {
    const v = document.querySelector('#ink').getBoundingClientRect();
    const o = __ink.toScreen(0, 0), ex = __ink.toScreen(1, 0), ey = __ink.toScreen(0, 1);
    return { x: (${px} - v.left - o.x) / (ex.x - o.x), y: (${py} - v.top - o.y) / (ey.y - o.y) };
  })()`);

const cardState = (b) =>
  b.eval(`(() => {
    const c = document.querySelector('#card');
    const f = (k) => c.querySelector('[data-card=' + k + ']').textContent.trim();
    return { shown: !c.hidden, glyph: f('glyph'), meaning: f('meaning'), pinyin: f('pinyin'), jyutping: f('jyutping'), where: f('where') };
  })()`);

// The slip must hang clear of the glyph it names: its box against the glyph's turned box on screen.
const slipClear = async (b, index, label) => {
  const s = await b.eval(`(() => {
    const g = __ink.drawn()[${index}], p = __ink.poseOf(${index}), at = __ink.toScreen(p.x, p.y);
    const r = ((g.size * __ink.info().fit) / __ink.cam().w / 2) * (Math.abs(Math.cos(p.rot)) + Math.abs(Math.sin(p.rot)));
    const v = document.querySelector('#ink').getBoundingClientRect();
    const c = document.querySelector('#card').getBoundingClientRect();
    const l = c.left - v.left, t = c.top - v.top;
    const clear = l >= at.x + r || l + c.width <= at.x - r || t >= at.y + r || t + c.height <= at.y - r;
    return { clear, r: Math.round(r), at: [Math.round(at.x), Math.round(at.y)], card: [Math.round(l), Math.round(t), Math.round(c.width), Math.round(c.height)] };
  })()`);
  check(`${label}: the slip hangs clear of the glyph it names`, s.clear, `glyph at ${s.at} ±${s.r} px, slip at ${s.card.slice(0, 2)} size ${s.card.slice(2).join('×')}`);
};

function readingsOk(card, label) {
  const want = READINGS[card.glyph];
  check(
    `${label}: the slip shows the meaning and both readings`,
    card.shown && want && card.meaning === want.meaning && card.pinyin === want.pinyin && card.jyutping === want.jyutping,
    `${card.glyph} ${card.meaning} · ${card.pinyin} · ${card.jyutping} · ${card.where}`,
  );
}

let READINGS = {};
async function loadReadings() {
  const { readFileSync } = await import('node:fs');
  const here = new URL('../src/data/readings.json', import.meta.url);
  READINGS = JSON.parse(readFileSync(here, 'utf8')).readings;
}

// ------------------------------------------------------------------ checks

const HASH_TIMES = [0, 0.5, 1, 2.5, 5, 7.5, 9, 11, 13, 15, 17, 18.5, 20];

async function hashes() {
  const runs = [];
  for (const [n, order] of [
    [1, HASH_TIMES],
    [2, [...HASH_TIMES].reverse()],
  ]) {
    const b = await launch({ width: 1080, height: 1920 });
    try {
      await gpuCheck(b, `hashes launch ${n}`);
      await b.goto(url('?frame=reel&record=1'));
      const h = {};
      for (const t of order) h[t] = await b.eval(`__ink.renderAt(${t})`);
      await b.goto(url('?frame=reel&record=1&t=9'));
      h['cold ?t=9'] = await b.eval('__ink.hash()');
      runs.push({ pid: b.pid, h });
    } finally {
      await b.close();
    }
  }
  const [a, z] = runs;
  console.log(`\n  t      launch 1 (pid ${a.pid})              launch 2 (pid ${z.pid}, reverse order)`);
  for (const t of HASH_TIMES) console.log(`  ${String(t).padEnd(6)} ${a.h[t]}  ${z.h[t]}  ${a.h[t] === z.h[t] ? 'same' : 'DIFFERENT'}`);
  console.log(`  cold ?t=9 ${a.h['cold ?t=9']}  ${z.h['cold ?t=9']}\n`);
  check('hashes: every time matches across two launches', HASH_TIMES.every((t) => a.h[t] === z.h[t]), `${HASH_TIMES.length} times`);
  check('hashes: a cold ?t=9 load matches renderAt(9)', a.h['cold ?t=9'] === a.h[9] && z.h['cold ?t=9'] === a.h[9]);
  check('hashes: the buffer is 1080x1920', HASH_TIMES.every((t) => a.h[t].startsWith('1080x1920:')));
  check('hashes: frames differ over time (the take is moving)', new Set(HASH_TIMES.map((t) => a.h[t])).size === HASH_TIMES.length);
  writeFileSync(join(OUT, 'hashes.json'), JSON.stringify(runs, null, 2));
}

async function fps() {
  const b = await launch({ width: 540, height: 960, dpr: 2 });
  try {
    await gpuCheck(b, 'fps');
    await b.goto(url('?frame=reel&record=1'));
    const info = await b.eval('__ink.info()');
    check('fps: the drawing buffer is 1080x1920', info.buffer[0] === 1080 && info.buffer[1] === 1920, `${info.buffer.join('x')} at dpr ${info.dpr}`);
    await sleep(2000);
    await b.eval('__ink.play()');
    await sleep(21_500);
    const ts = await b.eval('Array.from(__ink.frames)');
    const iv = ts.slice(1).map((t, i) => t - ts[i]);
    const sorted = [...iv].sort((x, y) => x - y);
    const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    const budget = 1000 / 60;
    const dropped = iv.reduce((n, d) => n + Math.max(0, Math.round(d / budget) - 1), 0);
    const late = iv.filter((d) => d > budget * 1.5).length;
    const span = (ts[ts.length - 1] - ts[0]) / 1000;
    const stats = {
      frames: ts.length,
      seconds: +span.toFixed(2),
      fps: +((ts.length - 1) / span).toFixed(2),
      median: +q(0.5).toFixed(2),
      p95: +q(0.95).toFixed(2),
      p99: +q(0.99).toFixed(2),
      worst: +sorted[sorted.length - 1].toFixed(2),
      dropped,
      late,
    };
    console.log(`  ${JSON.stringify(stats)}`);
    writeFileSync(join(OUT, 'fps.json'), JSON.stringify({ renderer: await b.eval(RENDERER), info, stats, intervals: iv }, null, 2));
    check('fps: the whole 20 s take was timed', span > 19.5, `${stats.seconds} s, ${stats.frames} frames`);
    check('fps: median frame at 60 fps', stats.median < 17.5, `${stats.median} ms`);
    check('fps: p95 frame within budget', stats.p95 < 18.5, `${stats.p95} ms`);
    check('fps: no more than 1% of frames dropped', dropped <= ts.length * 0.01, `${dropped} dropped, worst ${stats.worst} ms`);
  } finally {
    await b.close();
  }
}

async function reel() {
  for (const [dpr, vw, vh] of [
    [1, 1080, 1920],
    [2, 1512, 982],
    [3, 430, 932],
  ]) {
    const b = await launch({ width: vw, height: vh, dpr, mobile: dpr === 3 });
    try {
      await b.goto(url('?frame=reel&record=1'));
      const m = await b.eval(`(() => {
        const c = document.querySelector('#ink');
        const gl = c.getContext('webgl2');
        const r = c.getBoundingClientRect();
        return { buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], attr: [c.width, c.height], css: [r.width, r.height],
          mode: document.documentElement.dataset.mode, frame: document.documentElement.dataset.frame, dpr: devicePixelRatio,
          ui: [...document.querySelectorAll('.rail, .wall-label')].filter((e) => e.offsetParent).length };
      })()`);
      const css = [1080 / dpr, 1920 / dpr];
      check(
        `reel at dpr ${dpr}: buffer 1080x1920, CSS ${css.join('x')}, record mode, no interface`,
        m.buffer[0] === 1080 && m.buffer[1] === 1920 && m.attr[0] === 1080 && m.attr[1] === 1920 &&
          Math.abs(m.css[0] - css[0]) < 0.01 && Math.abs(m.css[1] - css[1]) < 0.01 &&
          m.mode === 'record' && m.frame === 'reel' && m.ui === 0,
        `buffer ${m.buffer.join('x')}, css ${m.css.map((v) => +v.toFixed(2)).join('x')}`,
      );
      if (dpr === 2) {
        await b.eval('__ink.renderAt(9)');
        const r = await b.eval(`(() => { const r = document.querySelector('#ink').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
        const path = await b.shot(join(OUT, 'reel-dpr2.png'), r);
        const { readFileSync } = await import('node:fs');
        const png = readFileSync(path);
        const pw = png.readUInt32BE(16);
        const ph = png.readUInt32BE(20);
        check('reel at dpr 2: a screen capture of the canvas is 1080x1920 device pixels', pw === 1080 && ph === 1920, `${pw}x${ph}`);
      }
    } finally {
      await b.close();
    }
  }
}

const BEATS = [1, 2.5, 5, 9, 11, 13, 15, 17, 18.5, 20];

async function frames() {
  mkdirSync(join(OUT, 'frames'), { recursive: true });
  const b = await launch({ width: 1080, height: 1920 });
  try {
    await b.goto(url(`?frame=reel&record=1${process.env.PALETTE ? `&palette=${process.env.PALETTE}` : ''}`));
    for (const t of BEATS) {
      await b.eval(`__ink.renderAt(${t})`);
      await b.shot(join(OUT, 'frames', `t${String(t.toFixed(1)).padStart(4, '0')}.png`));
    }
    check('frames: captured the PRD beats', true, BEATS.join(', '));
  } finally {
    await b.close();
  }
}

async function stills() {
  const dir = join(OUT, 'stills');
  mkdirSync(dir, { recursive: true });
  const pal = process.env.PALETTE ?? 'b';
  const seeds = (process.env.SEEDS ?? 'pine-wind,cold-river').split(',');
  const b = await launch({ width: 1080, height: 1920 });
  try {
    await gpuCheck(b, 'stills');
    const shots = [
      ...['a', 'b', 'c'].map((p) => [`heron-${p}`, `palette=${p}`, 20]),
      ['heron-nowash', 'wash=0', 20],
      ...seeds.map((s) => [`${s}-${pal}`, `palette=${pal}&seed=${encodeURIComponent(s)}`, 20]),
      [`heron-mid-${pal}`, `palette=${pal}`, 10.5],
      [`heron-shan-${pal}`, `palette=${pal}`, 13],
      // The zoom and the hold, for review frame by frame.
      ...[8, 9.5, 11, 12.5, 14].map((t) => [`heron-t${String(t.toFixed(1)).padStart(4, '0')}-${pal}`, `palette=${pal}`, t]),
    ];
    const only = process.env.ONLY?.split(',');
    for (const [name, query, t] of shots.filter(([n]) => !only || only.includes(n))) {
      await b.goto(url(`?frame=reel&record=1&${query}`));
      const info = await b.eval(`({ glyphs: __ink.scene().glyphs.length, hash: __ink.renderAt(${t}) })`);
      await b.shot(join(dir, `${name}.png`));
      check(`stills: ${name}`, true, `${info.glyphs} glyphs, t=${t}`);
    }
  } finally {
    await b.close();
  }
}

async function zoom() {
  mkdirSync(join(OUT, 'zoom'), { recursive: true });
  const b = await launch({ width: 1440, height: 900, dpr: 2, reduced: true });
  try {
    await b.goto(url('?seed=heron'));
    await sleep(800);
    // Pick each part's glyph where it is right now (drifting mist, clouds and birds included),
    // and hide the interface so only the painting is in frame.
    const parts = await b.eval(`(() => {
      for (const el of document.querySelectorAll('.rail, .wall-label')) el.style.visibility = 'hidden';
      const gs = __ink.drawn();
      const by = {};
      gs.forEach((g, i) => (by[g.part] ??= []).push(i));
      const out = {};
      for (const [part, idx] of Object.entries(by)) {
        const live = idx.map((i) => [i, __ink.poseOf(i)]).filter(([, p]) => p.alpha > 0.6);
        let cx = 0, cy = 0;
        for (const [, p] of live) { cx += p.x; cy += p.y; }
        cx /= live.length; cy /= live.length;
        let best = null, score = -Infinity;
        for (const [i, p] of live) {
          const s = gs[i].size * (0.4 + gs[i].tone) - Math.hypot(p.x - cx, p.y - cy) * 0.02;
          if (s > score) { score = s; best = [i, p]; }
        }
        if (!best) continue;
        const [i, p] = best;
        out[part] = { x: p.x, y: p.y, size: gs[i].size, char: p.char, count: idx.length };
      }
      // More that matter at the deepest zoom: the 山 the reel lands on, and the densest
      // characters, 嶺, 瀑 and 霧, plus 松, the pines' own.
      const L = __ink.scene().landmarks;
      out['main-peak (the 山 landing)'] = { x: L.hero.x, y: L.hero.y, size: L.hero.size, char: '山', count: 1 };
      // Of each, the one with the least ink crossing it, so its counters can be judged.
      const CELL = 0.004;
      const cells = new Map();
      const poses = gs.map((g, i) => __ink.poseOf(i));
      poses.forEach((p, i) => {
        if (p.alpha <= 0.6) return;
        const key = Math.floor(p.x / CELL) + ',' + Math.floor(p.y / CELL);
        cells.set(key, (cells.get(key) ?? 0) + gs[i].tone * gs[i].size);
      });
      const crowd = (p) => {
        let n = 0;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) n += cells.get((Math.floor(p.x / CELL) + dx) + ',' + (Math.floor(p.y / CELL) + dy)) ?? 0;
        return n;
      };
      for (const [part, ch, min] of [['main-peak', '嶺', 0.5], ['waterfall', '瀑', 0], ['mist', '霧', 0], ['pine', '松', 0.5]]) {
        // Among the darkest fifth of them, at least.
        const tones = gs.filter((g) => g.part === part && g.char === ch).map((g) => g.tone).sort((a, b) => a - b);
        const floor = Math.max(min, tones[Math.floor(tones.length * 0.8)] ?? 0);
        let k = -1, best = Infinity;
        gs.forEach((g, i) => {
          if (g.part !== part || g.char !== ch || g.tone < floor || poses[i].alpha <= 0.6) return;
          const c = crowd(poses[i]) / (g.size * (0.4 + g.tone));
          if (c < best) { best = c; k = i; }
        });
        if (k >= 0) out[\`\${part} (\${ch})\`] = { x: poses[k].x, y: poses[k].y, size: gs[k].size, char: ch, count: 1 };
      }
      out.seal = { x: L.seal.x, y: L.seal.y, size: L.seal.size, char: '賴', count: 1 };
      delete out['main-peak'];
      const want = [...Object.keys(by).filter((p) => p !== 'main-peak'), 'seal', 'main-peak (the 山 landing)'];
      want.push(...['main-peak (嶺)', 'waterfall (瀑)', 'mist (霧)', 'pine (松)']);
      return { out, want: [...new Set(want)] };
    })()`);
    const rect = await artRect(b);
    const pxPerWorld = (rect.width / W) * MAX_ZOOM;
    const index = [];
    for (const [part, g] of Object.entries(parts.out)) {
      await b.eval(`__ink.setCam({ x: ${g.x}, y: ${g.y}, w: ${1 / MAX_ZOOM} })`);
      await sleep(250);
      const c = await screenOf(b, g.x, g.y);
      const side = Math.min(860, Math.max(320, g.size * pxPerWorld * 1.6));
      // The camera stops at the painting's edge, so keep the crop on the canvas.
      const v = await b.eval(`(() => { const r = document.querySelector('#ink').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
      const x = Math.max(v.x, Math.min(v.x + v.w - side, c.x - side / 2));
      const y = Math.max(v.y, Math.min(v.y + v.h - side, c.y - side / 2));
      const file = `${part.replace(/[^a-z0-9\u3400-\u9fff]+/gi, '-').replace(/-+$/, '')}.png`;
      await b.shot(join(OUT, 'zoom', file), { x, y, width: side, height: side });
      index.push({ part, char: g.char, glyphs: g.count, emPx: Math.round(g.size * pxPerWorld * 2), file });
    }
    const cam = await b.eval('__ink.cam()');
    check(`zoom: the camera reaches ${MAX_ZOOM}x`, Math.abs(cam.w - 1 / MAX_ZOOM) < 1e-9, `w ${cam.w}`);
    writeFileSync(join(OUT, 'zoom', 'index.json'), JSON.stringify(index, null, 2));
    // Every part of the scene but main-peak, which the 山 landing and 嶺 stand for, plus 瀑, 霧,
    // 松 and the seal.
    const missing = parts.want.filter((p) => !index.some((i) => i.part === p));
    check(`zoom: captured every part at maximum zoom${missing.length ? `, but not ${missing.join(', ')}` : ''}`, missing.length === 0, index.map((i) => `${i.part} ${i.char} ${i.emPx}px`).join('; '));
  } finally {
    await b.close();
  }
}

// The README's pictures, on the record seed in the default palette (or ?palette=$PALETTE):
// the page as a visitor first sees it, the slip over the pavilion's 亭 under a real pointer,
// and twelve close-ups, each zoomed until its character is about half the crop across, never
// past MAX_ZOOM. tools/docs_images.py turns these and the `frames` captures into docs/ and the
// share images. At a pixel ratio of 2, headless Chrome on macOS can hang capturing a whole
// zoomed-in viewport, so the page and the slip are taken in two halves.
async function docs() {
  const dir = join(OUT, 'docs');
  mkdirSync(dir, { recursive: true });
  const pal = process.env.PALETTE ? `&palette=${process.env.PALETTE}` : '';
  const halves = async (b, name) => {
    await b.shot(join(dir, `${name}-top.png`), { x: 0, y: 0, width: 1440, height: 450 });
    await b.shot(join(dir, `${name}-bottom.png`), { x: 0, y: 450, width: 1440, height: 450 });
  };
  const b = await launch({ width: 1440, height: 900, dpr: 2 });
  try {
    await gpuCheck(b, 'docs');
    await b.goto(url(`?seed=heron${pal}`));
    await sleep(8000);
    await halves(b, 'page');
    check('docs: the page', true);

    // The pavilion's largest 亭, left of centre so the slip has room, about 40 px across.
    const t = await b.eval(`(() => {
      const gs = __ink.drawn();
      let k = -1;
      gs.forEach((g, i) => { if (g.part === 'pavilion' && g.char === '亭' && (k < 0 || g.size > gs[k].size)) k = i; });
      const g = gs[k], w = Math.max(${1 / MAX_ZOOM}, (g.size * __ink.info().fit) / 40);
      __ink.setCam({ x: g.x + w * 0.12, y: g.y, w });
      return { x: g.x, y: g.y };
    })()`);
    await sleep(400);
    const p = await screenOf(b, t.x, t.y);
    for (let i = 1; i <= 8; i++) await b.mouse('mouseMoved', p.x - 40 + i * 5, p.y - 20 + i * 2.5);
    await sleep(600);
    const card = await cardState(b);
    check('docs: the slip over 亭', card.shown && card.glyph === '亭', `${card.glyph} ${card.meaning} · ${card.pinyin} · ${card.jyutping}`);
    await halves(b, 'slip');
  } finally {
    await b.close();
  }

  // The close-ups, with time frozen so drifting mist and cloud stay where they were picked.
  const c = await launch({ width: 1440, height: 900, dpr: 2, reduced: true });
  try {
    await c.goto(url(`?seed=heron${pal}`));
    await sleep(800);
    const picks = await c.eval(`(() => {
      for (const el of document.querySelectorAll('.rail, .wall-label')) el.style.visibility = 'hidden';
      const gs = __ink.drawn(), poses = gs.map((g, i) => __ink.poseOf(i));
      const CELL = 0.004, cells = new Map();
      poses.forEach((p, i) => {
        if (p.alpha <= 0.6) return;
        const key = Math.floor(p.x / CELL) + ',' + Math.floor(p.y / CELL);
        cells.set(key, (cells.get(key) ?? 0) + gs[i].tone * gs[i].size);
      });
      const crowd = (p) => {
        let n = 0;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) n += cells.get((Math.floor(p.x / CELL) + dx) + ',' + (Math.floor(p.y / CELL) + dy)) ?? 0;
        return n;
      };
      // Of the darkest fifth of a part's characters, the one with the least ink crossing it.
      // Mist and cloud are written in the paper's colour, so they only show over a form behind
      // them; take theirs where the depth texture says something is there.
      const occ = __ink.scene().occ;
      const behind = (x, y) => {
        const u = Math.min(occ.w - 1, Math.max(0, Math.round(x * occ.w - 0.5)));
        const v = Math.min(occ.h - 1, Math.max(0, Math.round((y / ${H}) * occ.h - 0.5)));
        return occ.data[v * occ.w + u] / 255;
      };
      const best = (part, ch, min, over = 0) => {
        // The character shown now: the river's shimmer through 水 波 流 is frozen part-way.
        const tones = gs.filter((g, i) => g.part === part && poses[i].char === ch).map((g) => g.tone).sort((a, b) => a - b);
        const floor = Math.max(min, tones[Math.floor(tones.length * 0.8)] ?? 0);
        let k = -1, low = Infinity;
        gs.forEach((g, i) => {
          if (g.part !== part || poses[i].char !== ch || g.tone < floor || poses[i].alpha <= 0.6) return;
          if (over && behind(poses[i].x, poses[i].y) < over) return;
          const v = crowd(poses[i]) / (g.size * (0.4 + g.tone));
          if (v < low) { low = v; k = i; }
        });
        return k < 0 ? null : { x: poses[k].x, y: poses[k].y, size: gs[k].size, char: ch };
      };
      // The boat: the 舟 on the hull's top edge under the fisherman, framed a little high so
      // his feet show. The median of his 人 leaves out the rod and line.
      const fxs = [];
      let top = Infinity;
      gs.forEach((g, i) => {
        if (g.part === 'fisherman') fxs.push(poses[i].x);
        if (g.part === 'boat' && g.char === '舟') top = Math.min(top, poses[i].y);
      });
      const mid = (a) => a.sort((p, q) => p - q)[a.length >> 1];
      const fx = mid(fxs);
      let zhou = null, near = Infinity;
      gs.forEach((g, i) => {
        if (g.part !== 'boat' || g.char !== '舟' || poses[i].alpha <= 0.6) return;
        const d = Math.hypot(poses[i].x - fx, (poses[i].y - top) * 2);
        if (d < near) { near = d; zhou = { x: poses[i].x, y: poses[i].y - g.size * 0.15, size: g.size, char: '舟' }; }
      });
      const L = __ink.scene().landmarks;
      return [
        ['shan', { x: L.hero.x, y: L.hero.y, size: L.hero.size, char: '山' }],
        ['ling', best('main-peak', '嶺', 0.5)],
        ['yan', best('waterfall-rock', '岩', 0.5)],
        ['pu', best('waterfall', '瀑', 0)],
        ['quan', best('waterfall', '泉', 0)],
        ['bo', best('river', '波', 0)],
        ['wu', best('mist', '霧', 0, 0.05)],
        ['yun', best('cloud', '雲', 0, 0.05)],
        ['song', best('pine', '松', 0.5)],
        ['ting', best('pavilion', '亭', 0)],
        ['zhou', zhou],
        ['seal', { x: L.seal.x, y: L.seal.y, size: L.seal.size * 1.15, char: '賴' }],
      ];
    })()`);
    const S = 320;
    const index = [];
    for (const [name, g] of picks) {
      if (!g) {
        check(`docs: close-up ${name}`, false, 'nothing to pick');
        continue;
      }
      const w = await c.eval(`(() => {
        const w = Math.min(1, Math.max(${1 / MAX_ZOOM}, (${g.size} * __ink.info().fit) / ${S * 0.48}));
        __ink.setCam({ x: ${g.x}, y: ${g.y}, w });
        return __ink.cam().w;
      })()`);
      await sleep(250);
      const at = await screenOf(c, g.x, g.y);
      const v = await c.eval(`(() => { const r = document.querySelector('#ink').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
      const x = Math.max(v.x, Math.min(v.x + v.w - S, at.x - S / 2));
      const y = Math.max(v.y, Math.min(v.y + v.h - S, at.y - S / 2));
      await c.shot(join(dir, `close-${name}.png`), { x, y, width: S, height: S });
      index.push({ name, char: g.char, zoom: Math.round(1 / w) });
    }
    writeFileSync(join(dir, 'close.json'), JSON.stringify(index, null, 2));
    check('docs: twelve close-ups', index.length === 12, index.map((i) => `${i.char} ${i.zoom}x`).join(', '));
  } finally {
    await c.close();
  }
}

// Time is frozen, so only the rendering changes as the camera steps in by 2^(1/4) from 1x to
// 256x about each part's centre. At every step, read the mean ink of fixed squares of the
// painting around that centre (0.25, 0.05, 0.01 and 0.002 of its width), wherever the square is at
// least 48 px across and wholly in frame, straight from the drawing buffer, weighting the
// pixels its edges cut by how much of each lies inside. Ink is measured against the paper
// token, in the buffer's own values, where the blending happens. Drift is judged against the
// patch's own ink, or against 5% ink where it has less: on nearly bare paper 8% of that is
// under one 8-bit level, about what one paper fibre fading out of the smallest square moves
// it. The paper's terms are zero-mean, but a 0.002 square holds only a few fibres.
//
// The falls' 瀑 and 泉 deepen on purpose as they grow on screen (GLYPH_VS), so the check
// measures the painting with that turned off, then measures the falls alone with it on and
// reports how far and how smoothly they deepen.
const TONE_SQUARES = [0.25, 0.05, 0.01, 0.002];
const TONE_SPREAD = 0.08;
const TONE_STEP = 0.04;
const TONE_FLOOR = 0.05;

async function tone() {
  for (const [label, opts, query] of [
    ['reel 1080x1920', { width: 1080, height: 1920 }, '?seed=heron&frame=reel'],
    ['window 390x844 at dpr 1', { width: 390, height: 844 }, '?seed=heron'],
  ]) {
    const b = await launch(opts);
    try {
      await b.goto(url(query));
      await sleep(800);
      await gpuCheck(b, `tone ${label}`);
      const { series, falls } = await b.eval(`(() => {
        for (const el of document.querySelectorAll('.rail, .wall-label')) el.style.visibility = 'hidden';
        __ink.renderAt(6);
        const canvas = document.querySelector('#ink');
        const gl = canvas.getContext('webgl2');
        const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
        const dpr = bw / canvas.getBoundingClientRect().width;
        const px = new Uint8Array(bw * bh * 4);
        const paper = 0.2126 * 0xf2 + 0.7152 * 0xea + 0.0722 * 0xd8;
        const gs = __ink.drawn();
        const by = {};
        gs.forEach((g, i) => (by[g.part] ??= []).push(g));
        const spots = {};
        for (const [part, list] of Object.entries(by)) {
          if (list.length < 12 || part === 'seal' || part === 'inscription') continue;
          let x = 0, y = 0;
          for (const g of list) { x += g.x; y += g.y; }
          spots[part] = { x: x / list.length, y: y / list.length };
        }
        const L = __ink.scene().landmarks;
        spots['the 山 landing'] = { x: L.hero.x, y: L.hero.y };
        const measure = (spots) => {
        const out = {};
        for (const [part, c] of Object.entries(spots)) {
          const rows = ${JSON.stringify(TONE_SQUARES)}.map(() => []);
          for (let k = 0; k <= 4 * Math.log2(${MAX_ZOOM}); k++) {
            const zoom = 2 ** (k / 4);
            __ink.setCam({ x: c.x, y: c.y, w: 1 / zoom });
            __ink.hash();
            gl.readPixels(0, 0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
            ${JSON.stringify(TONE_SQUARES)}.forEach((s, j) => {
              const a = __ink.toScreen(c.x - s / 2, c.y - s / 2);
              const z = __ink.toScreen(c.x + s / 2, c.y + s / 2);
              const X0 = a.x * dpr, Y0 = a.y * dpr, X1 = z.x * dpr, Y1 = z.y * dpr;
              if (X1 - X0 < 48 || X0 < 0 || Y0 < 0 || X1 > bw || Y1 > bh) return;
              let sum = 0, area = 0;
              for (let y = Math.floor(Y0); y < Math.ceil(Y1); y++) {
                const wy = Math.min(y + 1, Y1) - Math.max(y, Y0);
                const row = (bh - 1 - y) * bw * 4;
                for (let x = Math.floor(X0); x < Math.ceil(X1); x++) {
                  const wgt = wy * (Math.min(x + 1, X1) - Math.max(x, X0));
                  const i = row + x * 4;
                  sum += wgt * (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]);
                  area += wgt;
                }
              }
              rows[j].push({ zoom, side: Math.round(X1 - X0), ink: 1 - sum / area / paper });
            });
          }
          out[part] = rows;
        }
        return out;
        };
        __ink.fallsDeepen(false);
        const series = measure(spots);
        __ink.fallsDeepen(true);
        const falls = spots.waterfall ? measure({ waterfall: spots.waterfall }).waterfall : [];
        return { series, falls };
      })()`);
      writeFileSync(join(OUT, `tone-${label.split(' ')[0]}.json`), JSON.stringify({ series, falls }, null, 2));
      let worstSpread = { v: 0 }, worstStep = { v: 0 };
      const lines = [];
      for (const [part, rows] of Object.entries(series)) {
        rows.forEach((row, j) => {
          if (row.length < 3) return;
          const inks = row.map((r) => r.ink);
          const mean = inks.reduce((a, v) => a + v, 0) / inks.length;
          const base = Math.max(mean, TONE_FLOOR);
          const spread = (Math.max(...inks) - Math.min(...inks)) / base;
          let step = 0, at = 0;
          for (let i = 1; i < inks.length; i++) {
            const d = Math.abs(inks[i] - inks[i - 1]) / base;
            if (d > step) { step = d; at = row[i].zoom; }
          }
          const where = `${part} ${TONE_SQUARES[j]} (${row[0].zoom.toFixed(2)}x-${row.at(-1).zoom.toFixed(0)}x)`;
          lines.push(`${where}: ink ${mean.toFixed(3)}, spread ${(spread * 100).toFixed(1)}%, largest step ${(step * 100).toFixed(1)}% at ${at.toFixed(2)}x`);
          if (spread > worstSpread.v) worstSpread = { v: spread, where };
          if (step > worstStep.v) worstStep = { v: step, where: `${where} at ${at.toFixed(2)}x` };
        });
      }
      const patches = lines.length;
      // The falls with their deepening on: how far their ink rises, and its largest step.
      const deep = falls.map((row, j) => {
        if (row.length < 3) return null;
        const inks = row.map((r) => r.ink);
        const lo = Math.min(...inks), hi = Math.max(...inks);
        let step = 0, at = 0;
        for (let i = 1; i < inks.length; i++) {
          const d = Math.abs(inks[i] - inks[i - 1]) / Math.max(lo, TONE_FLOOR);
          if (d > step) { step = d; at = row[i].zoom; }
        }
        return `falls ${TONE_SQUARES[j]} (${row[0].zoom.toFixed(2)}x-${row.at(-1).zoom.toFixed(0)}x): ink ${lo.toFixed(3)} to ${hi.toFixed(3)}, largest step ${(step * 100).toFixed(1)}% at ${at.toFixed(2)}x`;
      }).filter(Boolean);
      lines.push('', 'The falls deepening on purpose:', ...deep);
      writeFileSync(join(OUT, `tone-${label.split(' ')[0]}.txt`), lines.join('\n') + '\n');
      console.log(`INFO  tone ${label}: the falls deepen on purpose up close: ${deep.join('; ')}`);
      check(`tone ${label}: each patch keeps its tone from full view to ${MAX_ZOOM}x (within ${TONE_SPREAD * 100}%)`, worstSpread.v <= TONE_SPREAD, `${patches} patches; worst ${(worstSpread.v * 100).toFixed(1)}%, ${worstSpread.where}`);
      check(`tone ${label}: no step of the zoom pops (within ${TONE_STEP * 100}% per 2^(1/4))`, worstStep.v <= TONE_STEP, `worst ${(worstStep.v * 100).toFixed(1)}%, ${worstStep.where}`);
    } finally {
      await b.close();
    }
  }
}

async function grid() {
  mkdirSync(join(OUT, 'grid'), { recursive: true });
  // Full-viewport PNGs of this much detail at dpr 2 can stall headless Chrome; a 1080x1920
  // window at dpr 1 is the reel's own pixel count.
  const b = await launch({ width: 1080, height: 1920, reduced: true });
  try {
    await b.goto(url('?seed=heron'));
    await sleep(800);
    const L = await b.eval('__ink.scene().landmarks.hero');
    const spot = { x: L.x - 0.06, y: L.y + 0.12 };
    for (const z of [1, 4, 16]) {
      await b.eval(z === 1 ? '__ink.setCam({ x: 0.5, y: 8 / 9, w: 1 })' : `__ink.setCam({ x: ${spot.x}, y: ${spot.y}, w: ${1 / z} })`);
      await sleep(250);
      await b.shot(join(OUT, 'grid', `zoom-${z}x.png`));
    }
    check('grid: captured three zoom levels', true, '1x, 4x, 16x');
  } finally {
    await b.close();
  }
}

async function seeds() {
  mkdirSync(join(OUT, 'seeds'), { recursive: true });
  const b = await launch({ width: 390, height: 844, dpr: 3, mobile: true, touch: true });
  const made = [];
  // SEEDS=a,b,c,d paints those seeds by URL instead, to re-capture a set already shown.
  const fixed = process.env.SEEDS ? process.env.SEEDS.split(',') : null;
  try {
    await b.goto(url(fixed ? `?seed=${encodeURIComponent(fixed[0])}` : ''));
    for (let n = 0; n < (fixed ? fixed.length : 4); n++) {
      if (fixed && n > 0) await b.goto(url(`?seed=${encodeURIComponent(fixed[n])}`));
      else if (n > 0) {
        const before = await b.eval('__ink.seed');
        const r = await b.eval(`(() => { const r = document.querySelector('[data-action=regenerate]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await b.touch('touchStart', [[r.x, r.y]]);
        await sleep(60);
        await b.touch('touchEnd', []);
        for (let i = 0; i < 100 && (await b.eval('__ink.seed')) === before; i++) await sleep(100);
      }
      await sleep(9000);
      const seed = await b.eval('__ink.seed');
      const rect = await artRect(b);
      const file = join(OUT, 'seeds', `${String.fromCharCode(97 + n)}.png`);
      await b.shot(file, { x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      made.push({ file, seed, href: await b.eval('location.href') });
    }
    writeFileSync(join(OUT, 'seeds', 'index.json'), JSON.stringify(made, null, 2));
    if (fixed) check('seeds: painted each seed asked for', made.every((m, n) => m.seed === fixed[n]), made.map((m) => m.seed).join(', '));
    else {
      check('seeds: New painting made three different paintings', new Set(made.map((m) => m.seed)).size === 4, made.map((m) => m.seed).join(', '));
      check('seeds: the URL carries each new seed', made.slice(1).every((m) => new URL(m.href).searchParams.get('seed') === m.seed));
    }
  } finally {
    await b.close();
  }
}

async function input() {
  await loadReadings();
  // ---------------------------------------------------------------- desktop, mouse and keyboard
  const b = await launch({ width: 1440, height: 900, dpr: 2 });
  try {
    await b.goto(url('?seed=heron'));
    await sleep(8000);

    // Hover: move a real mouse onto a pine and read the slip.
    // The largest of the pines' characters, the easiest to point at.
    const pine = await b.eval(`__ink.drawn().reduce((a, g) => (g.part === 'pine' && (!a || g.size > a.size) ? g : a), null)`);
    const p = await screenOf(b, pine.x, pine.y);
    for (let i = 1; i <= 8; i++) await b.mouse('mouseMoved', p.x - 40 + i * 5, p.y - 20 + i * 2.5);
    await sleep(200);
    const ar0 = await artRect(b);
    const local = { x: p.x - ar0.vx, y: p.y - ar0.vy, vx: ar0.vx, vy: ar0.vy };
    const under = await b.eval(`__ink.pickAt(${local.x}, ${local.y}, 4)`);
    const hovered = await cardState(b);
    check('hover: the slip names the glyph under the pointer', hovered.shown && under && hovered.glyph === under.char, `${under?.char} under the pointer, slip shows ${hovered.glyph}`);
    readingsOk(hovered, 'hover');
    if (under) await slipClear(b, under.index, 'hover');

    // WCAG 1.4.13 hoverable: walk the mouse from the mark onto its slip, across the marks
    // between them, and rest there.
    const sr = await b.eval(`(() => { const r = document.querySelector('#card').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const seenOnWay = [];
    for (let i = 1; i <= 16; i++) {
      await b.mouse('mouseMoved', p.x + ((sr.x - p.x) * i) / 16, p.y + ((sr.y - p.y) * i) / 16);
      await sleep(12);
      const c = await cardState(b);
      seenOnWay.push(c.shown ? c.glyph : '·');
    }
    await sleep(700);
    const rest = await cardState(b);
    const overSlip = await b.eval(`document.elementFromPoint(${sr.x}, ${sr.y})?.closest('#card') !== null`);
    check('hover: the pointer can move onto the slip and rest there', overSlip && rest.shown && rest.glyph === under?.char && seenOnWay.every((g) => g === under?.char), `on the way ${seenOnWay.join('')}; after 700 ms on it, ${rest.shown ? rest.glyph : 'gone'}`);
    const sw0 = (await b.eval('__ink.cam()')).w;
    await b.mouse('mouseWheel', sr.x, sr.y, { deltaX: 0, deltaY: -120 });
    await sleep(200);
    const sw1 = (await b.eval('__ink.cam()')).w;
    check('hover: a wheel over the slip still zooms the painting', sw1 < sw0 * 0.95 && !(await cardState(b)).shown, `w ${sw0.toFixed(3)} → ${sw1.toFixed(3)}`);
    await b.eval(`__ink.setCam({ x: ${W / 2}, y: ${H / 2}, w: 1 })`);
    await sleep(150);

    // WCAG 1.4.13 dismissible: Escape closes it with focus anywhere, and it stays closed on that mark.
    await b.eval('document.activeElement?.blur()');
    await b.mouse('mouseMoved', p.x - 30, p.y);
    await b.mouse('mouseMoved', p.x, p.y);
    await sleep(200);
    const before = await cardState(b);
    const mark = await b.eval('__ink.info().hover');
    const atP = await b.eval(`__ink.pickAt(${p.x - local.vx}, ${p.y - local.vy}, 3)?.index ?? -1`);
    await b.key('Escape');
    await sleep(150);
    const esc = await cardState(b);
    const focusAt = await b.eval(`document.activeElement === document.body ? 'body' : document.activeElement.id`);
    // Nudge the pointer to another point on the same mark: the slip must stay closed.
    const nudge = await b.eval(`(() => {
      for (const d of [0.25, 0.5, 0.75, 1, 1.5]) for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
        if (__ink.pickAt(${p.x - local.vx} + dx, ${p.y - local.vy} + dy, 3)?.index === ${mark ?? -1}) return [dx, dy];
      }
      return null;
    })()`);
    if (nudge) await b.mouse('mouseMoved', p.x + nudge[0], p.y + nudge[1]);
    await sleep(150);
    const stays = await cardState(b);
    // Then onto a different mark: it comes back.
    const other = await b.eval(`(() => {
      for (let d = 4; d < 60; d += 2) for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
        const g = __ink.pickAt(${p.x - local.vx} + dx, ${p.y - local.vy} + dy, 3);
        if (g && g.index !== ${mark ?? -1}) return [dx, dy, g.char];
      }
      return null;
    })()`);
    if (other) await b.mouse('mouseMoved', p.x + other[0], p.y + other[1]);
    await sleep(150);
    const returned = await cardState(b);
    check(
      'Escape: closes the slip with focus on the page; it stays closed on that mark and returns on another',
      before.shown && mark === atP && !esc.shown && nudge && !stays.shown && other && returned.shown && returned.glyph === other[2],
      `${before.glyph} shown${mark === atP ? '' : ' (not the mark under the pointer)'}, focus on ${focusAt}; Escape ${esc.shown ? 'left it' : 'closed it'}; nudged ${nudge?.join(', ')} px on the same mark: ${stays.shown ? 'shown again' : 'still closed'}; moved to ${other?.[2]}: ${returned.shown ? returned.glyph : 'closed'}`,
    );
    await b.mouse('mouseMoved', p.x - 60, p.y - 40);
    await b.mouse('mouseMoved', 20, 450);
    await sleep(200);
    check('hover: the slip goes when the pointer leaves', !(await cardState(b)).shown);

    // Wheel: zoom about the cursor. Count the deltas the page receives (CDP scales them by
    // the device pixel ratio), and go past the zoom where the painting covers the window: until
    // then the clamp keeps a narrow painting centred, and after it the point must be back.
    await b.eval(`window.__wheel = []; document.querySelector('#viewport').addEventListener('wheel', (e) => __wheel.push(e.deltaY), { capture: true })`);
    // The pointer lands on whole CSS pixels, so hold the world point under that pixel.
    const hero = await b.eval('__ink.scene().landmarks.hero');
    const hs = await screenOf(b, hero.x, hero.y);
    const h0 = { x: Math.round(hs.x), y: Math.round(hs.y) };
    const grip = await worldOf(b, h0.x, h0.y);
    const ww0 = (await b.eval('__ink.cam()')).w;
    let drift = 0;
    for (let i = 0; i < 6; i++) {
      await b.mouse('mouseWheel', h0.x, h0.y, { deltaX: 0, deltaY: -240 });
      await sleep(50);
      const hi = await screenOf(b, grip.x, grip.y);
      drift = Math.max(drift, Math.hypot(hi.x - h0.x, hi.y - h0.y));
    }
    await sleep(300);
    const w1 = (await b.eval('__ink.cam()')).w;
    const h1 = await screenOf(b, grip.x, grip.y);
    const ticks = await b.eval('__wheel');
    const wantW = ww0 * Math.exp(ticks.reduce((a, d) => a + d, 0) * 0.0022);
    check('wheel: zooms in by what the page received', ticks.length === 6 && Math.abs(w1 / wantW - 1) < 1e-3 && w1 < 0.3, `${ticks.length} ticks of ${ticks[0]} px, w ${ww0} → ${w1.toFixed(4)} (expected ${wantW.toFixed(4)})`);
    check('wheel: the point under the cursor stays put', Math.hypot(h1.x - h0.x, h1.y - h0.y) < 1.5, `moved ${Math.hypot(h1.x - h0.x, h1.y - h0.y).toFixed(2)} px at the end, at most ${drift.toFixed(1)} px on the way while the painting was narrower than the window`);

    // Drag: the painting follows the pointer.
    const d0 = await screenOf(b, hero.x, hero.y);
    await b.mouse('mousePressed', 720, 450, { button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 12; i++) await b.mouse('mouseMoved', 720 + i * 10, 450 + i * 6, { button: 'left', buttons: 1 });
    await b.mouse('mouseReleased', 840, 522, { button: 'left', buttons: 0, clickCount: 1 });
    await sleep(200);
    const d1 = await screenOf(b, hero.x, hero.y);
    check('drag: the painting moves with the pointer', Math.abs(d1.x - d0.x - 120) < 1.5 && Math.abs(d1.y - d0.y - 72) < 1.5, `moved ${(d1.x - d0.x).toFixed(1)}, ${(d1.y - d0.y).toFixed(1)} px for a 120, 72 drag`);
    const dragCard = await cardState(b);
    check('drag: a drag is not a tap', !dragCard.shown);

    // Double-click zooms in twice as far, about the pointer.
    const wd0 = (await b.eval('__ink.cam()')).w;
    await b.mouse('mousePressed', 700, 400, { button: 'left', buttons: 1, clickCount: 1 });
    await b.mouse('mouseReleased', 700, 400, { button: 'left', clickCount: 1 });
    await b.mouse('mousePressed', 700, 400, { button: 'left', buttons: 1, clickCount: 2 });
    await b.mouse('mouseReleased', 700, 400, { button: 'left', clickCount: 2 });
    await sleep(900);
    const wd1 = (await b.eval('__ink.cam()')).w;
    check('double-click: zooms in 2x', Math.abs(wd0 / wd1 - 2) < 0.05, `w ${wd0.toFixed(4)} → ${wd1.toFixed(4)}`);

    // Keyboard on the painting, reached with Tab.
    await b.mouse('mouseMoved', 20, 450);
    await b.eval('document.activeElement?.blur(); window.scrollTo(0, 0)');
    let reached = false;
    const tabbed = [];
    for (let i = 0; i < 10 && !reached; i++) {
      await b.key('Tab');
      const id = await b.eval(`(() => { const a = document.activeElement; return a.id || a.dataset?.action || a.tagName; })()`);
      tabbed.push(id);
      reached = id === 'viewport';
    }
    check('keyboard: Tab reaches the painting', reached, tabbed.join(' → '));
    await b.key('0');
    await sleep(900);
    check('keyboard: 0 returns to the whole painting', Math.abs((await b.eval('__ink.cam()')).w - 1) < 1e-6);
    // The focus ring traces the paper's edges on screen, clamped to the window.
    const RING = `(() => {
      const v = document.querySelector('#viewport'), cs = getComputedStyle(v, '::after');
      const [w, h] = __ink.info().css, a = __ink.toScreen(0, 0), b = __ink.toScreen(${W}, ${H});
      const want = [a.y, w - b.x, h - b.y, a.x].map((x) => Math.max(0, x));
      const got = [cs.top, cs.right, cs.bottom, cs.left].map(parseFloat);
      return { want, got, off: Math.max(...want.map((x, i) => Math.abs(x - got[i]))), ring: cs.outlineStyle !== 'none' && v.matches(':focus-visible') };
    })()`;
    const ring0 = await b.eval(RING);
    check('keyboard: at full view the focus ring frames the painting', ring0.ring && ring0.off <= 1 && ring0.want[3] > 0, `inset ${ring0.got.map((x) => x.toFixed(1)).join(' ')} px; painting ${ring0.want.map((x) => x.toFixed(1)).join(' ')}`);
    const k0 = await b.eval('__ink.cam()');
    await b.key('=');
    await sleep(700);
    const k1 = await b.eval('__ink.cam()');
    check('keyboard: = zooms in', k1.w < k0.w * 0.8, `w ${k0.w.toFixed(3)} → ${k1.w.toFixed(3)}`);
    const ring1 = await b.eval(RING);
    check('keyboard: zoomed in, the ring follows the paper to the window’s edge and no further', ring1.ring && ring1.off <= 1, `inset ${ring1.got.map((x) => x.toFixed(1)).join(' ')} px; paper on screen ${ring1.want.map((x) => x.toFixed(1)).join(' ')}`);
    await b.key('+', 8);
    await sleep(700);
    const k2 = await b.eval('__ink.cam()');
    check('keyboard: + zooms in', k2.w < k1.w * 0.8, `w ${k1.w.toFixed(3)} → ${k2.w.toFixed(3)}`);
    // Two more, so the painting is wider than the window and can pan sideways.
    await b.key('=');
    await sleep(700);
    await b.key('=');
    await sleep(700);
    const k2b = await b.eval('__ink.cam()');
    await b.key('ArrowRight');
    await sleep(600);
    const k3 = await b.eval('__ink.cam()');
    check('keyboard: ArrowRight pans right', k3.x > k2b.x, `x ${k2b.x.toFixed(4)} → ${k3.x.toFixed(4)} at w ${k2b.w.toFixed(3)}`);
    await b.key('ArrowDown', 8);
    await sleep(600);
    const k4 = await b.eval('__ink.cam()');
    check('keyboard: Shift+ArrowDown pans further down', k4.y - k3.y > (k3.x - k2b.x) * 2, `y ${k3.y.toFixed(4)} → ${k4.y.toFixed(4)}`);
    await b.key('-');
    await sleep(700);
    const k5 = await b.eval('__ink.cam()');
    check('keyboard: - zooms out', k5.w > k4.w * 1.2, `w ${k4.w.toFixed(3)} → ${k5.w.toFixed(3)}`);
    // Enter reads the glyph at the centre of the view. Setup only: bring the peak's 山 there.
    // (Escape must have a slip to close: headless Chrome hides the page on an unhandled Escape.)
    await b.eval(`(() => { const L = __ink.scene().landmarks; __ink.setCam({ x: L.hero.x, y: L.hero.y }); })()`);
    await sleep(150);
    await b.key('Enter');
    await sleep(250);
    const read = await cardState(b);
    const said = await b.eval(`document.querySelector('#status').textContent`);
    check('keyboard: Enter reads the centre glyph aloud and on the slip', read.shown && said.includes(read.glyph) && said.includes(read.pinyin), said);
    readingsOk(read, 'keyboard');
    const centre = await b.eval(`(() => { const [w, h] = __ink.info().css; return __ink.pickAt(w / 2, h / 2, 24); })()`);
    if (centre) await slipClear(b, centre.index, 'keyboard');
    await b.key('Escape');
    await sleep(200);
    check('keyboard: Escape closes the slip', !(await cardState(b)).shown);
    // Setup only: find a view with nothing at its centre (open sky), then press Enter there.
    const empty = await b.eval(`(() => {
      const [w, h] = __ink.info().css;
      for (let y = 0.01; y < ${H}; y += 0.013) for (let x = 0.01; x < ${W}; x += 0.013) {
        __ink.setCam({ x, y, w: 0.05 });
        if (!__ink.pickAt(w / 2, h / 2, 24)) return { x, y };
      }
      return null;
    })()`);
    await sleep(150);
    await b.key('Enter');
    await sleep(200);
    const nothing = await b.eval(`[document.querySelector('#notice').hidden, document.querySelector('#notice').textContent, document.querySelector('#status').textContent, document.querySelector('#card').hidden]`);
    check('keyboard: Enter on empty paper says so on screen and aloud', empty && !nothing[0] && nothing[1].startsWith('No character') && nothing[2] === nothing[1] && nothing[3], `at ${empty ? empty.x.toFixed(2) + ', ' + empty.y.toFixed(2) : 'none found'}: “${nothing[1]}”`);
    await b.key('0');
    await sleep(900);

    // The control rail: one Tab stop, arrows between tools.
    await b.key('Tab');
    const first = await b.eval('document.activeElement.dataset.action');
    await b.key('End');
    const last = await b.eval('document.activeElement.dataset.action');
    await b.key('Home');
    const home = await b.eval('document.activeElement.dataset.action');
    await b.key('ArrowRight');
    const next = await b.eval('document.activeElement.dataset.action');
    check('rail: Tab lands on the tools, Home/End/arrows move between them', first && last === 'about' && home === 'zoom-out' && next === 'zoom-in', `${first}; End ${last}; Home ${home}; → ${next}`);
    const r0 = (await b.eval('__ink.cam()')).w;
    await b.key('Enter');
    await sleep(800);
    const r1 = (await b.eval('__ink.cam()')).w;
    check('rail: Enter on Zoom in zooms', r1 < r0 * 0.8, `w ${r0.toFixed(3)} → ${r1.toFixed(3)}`);
    await b.key('ArrowRight');
    await b.key('Space');
    await sleep(900);
    check('rail: Space on Whole painting returns to full view', Math.abs((await b.eval('__ink.cam()')).w - 1) < 1e-6);
    const disabled = await b.eval(`['zoom-out', 'reset'].map((a) => document.querySelector('[data-action=' + a + ']').getAttribute('aria-disabled'))`);
    check('rail: Zoom out and Whole painting are disabled at full view', disabled.every((d) => d === 'true'), disabled.join(', '));
    await b.key('ArrowRight');
    await b.key('Enter');
    await sleep(200);
    const motion = await b.eval(`(() => { const m = document.querySelector('[data-action=motion]'); return [m.getAttribute('aria-label'), __ink.info().paused]; })()`);
    check('rail: the motion button pauses and relabels itself', motion[0] === 'Play motion' && motion[1] === true, motion.join(', '));
    await b.key('Enter');
    await sleep(200);
    check('rail: and plays again', (await b.eval(`document.querySelector('[data-action=motion]').getAttribute('aria-label')`)) === 'Pause motion');
    await b.key('End');
    await b.key('Enter');
    await sleep(300);
    const opened = await b.eval(`[document.querySelector('#about').open, document.activeElement.closest('#about') !== null]`);
    check('about: Enter opens the sheet with focus inside it', opened[0] && opened[1]);
    await b.key('Escape');
    await sleep(300);
    const closed = await b.eval(`[document.querySelector('#about').open, document.activeElement.dataset.action]`);
    check('about: Escape closes it and focus returns to About', closed[0] === false && closed[1] === 'about', `focus on ${closed[1]}`);

    // New painting, clicked with the mouse.
    const s0 = await b.eval('[__ink.seed, __ink.glyphs]');
    const nb = await b.eval(`(() => { const r = document.querySelector('[data-action=regenerate]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await b.mouse('mouseMoved', nb.x, nb.y);
    await b.mouse('mousePressed', nb.x, nb.y, { button: 'left', buttons: 1, clickCount: 1 });
    await b.mouse('mouseReleased', nb.x, nb.y, { button: 'left', clickCount: 1 });
    for (let i = 0; i < 100 && (await b.eval('__ink.seed')) === s0[0]; i++) await sleep(100);
    await sleep(300);
    const s1 = await b.eval(`[__ink.seed, __ink.glyphs, new URL(location.href).searchParams.get('seed'), document.querySelector('[data-count]').textContent]`);
    check('regenerate: a click paints a new seed and puts it in the URL', s1[0] !== s0[0] && s1[2] === s1[0], `${s0[0]} → ${s1[0]}, ${s1[1]} glyphs, label says ${s1[3]}`);
    // The browser's own Back and Forward.
    const go = async (step) => {
      const h = await b.send('Page.getNavigationHistory');
      await b.send('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex + step].id });
    };
    await go(-1);
    for (let i = 0; i < 100 && (await b.eval('__ink.seed')) !== s0[0]; i++) await sleep(100);
    const back = await b.eval(`[__ink.seed, new URL(location.href).searchParams.get('seed'), __ink.ready]`);
    await go(1);
    for (let i = 0; i < 100 && (await b.eval('__ink.seed')) !== s1[0]; i++) await sleep(100);
    const fwd = await b.eval(`[__ink.seed, new URL(location.href).searchParams.get('seed')]`);
    check('regenerate: Back returns to the painting before, Forward to the new one', back[0] === s0[0] && back[1] === s0[0] && fwd[0] === s1[0] && fwd[1] === s1[0], `Back ${back[0]} (URL ${back[1]}), Forward ${fwd[0]} (URL ${fwd[1]})`);
    // Back pressed while another new painting is still being composed: Back wins, and
    // the painting it left stays one step Forward.
    await b.mouse('mouseMoved', nb.x, nb.y);
    await b.mouse('mousePressed', nb.x, nb.y, { button: 'left', buttons: 1, clickCount: 1 });
    await b.mouse('mouseReleased', nb.x, nb.y, { button: 'left', clickCount: 1 });
    const busy = `document.querySelector('[data-action=regenerate]').dataset.busy === 'true'`;
    let composing = false;
    for (let i = 0; i < 100 && !composing; i++) composing = await b.eval(busy);
    await go(-1);
    const backDuring = composing && (await b.eval(busy));
    for (let i = 0; i < 100; i++) {
      const [s, u, still] = await b.eval(`[__ink.seed, new URL(location.href).searchParams.get('seed'), ${busy}]`);
      if (!still && s === u) break;
      await sleep(100);
    }
    await sleep(300);
    const raced = await b.eval(`[__ink.seed, new URL(location.href).searchParams.get('seed')]`);
    const hist = await b.send('Page.getNavigationHistory');
    const ahead = new URL(hist.entries[hist.currentIndex + 1]?.url ?? 'about:blank').searchParams.get('seed');
    check('regenerate: Back while a new painting is composing wins', backDuring && raced[0] === s0[0] && raced[1] === s0[0] && ahead === s1[0], `Back pressed ${backDuring ? 'while composing' : 'too late to test'}; shows ${raced[0]} (URL ${raced[1]}), Forward is ${ahead}`);
  } finally {
    await b.close();
  }

  // ---------------------------------------------------------------- phone, touch
  const t = await launch({ width: 390, height: 844, dpr: 3, mobile: true, touch: true });
  try {
    await t.goto(url('?seed=heron'));
    await sleep(8000);
    const art = await artRect(t);
    const target = await t.eval(`(() => { const gs = __ink.drawn(); return gs.find((g) => g.part === 'pavilion') ?? gs.find((g) => g.part === 'pine'); })()`);
    const tp = await screenOf(t, target.x, target.y);
    await t.touch('touchStart', [[tp.x, tp.y]]);
    await sleep(80);
    await t.touch('touchEnd', []);
    await sleep(250);
    const tapped = await cardState(t);
    const want = await t.eval(`__ink.pickAt(${tp.x - art.vx}, ${tp.y - art.vy}, 14)`);
    check('tap: the slip names the glyph under the finger', tapped.shown && want && tapped.glyph === want.char, `${want?.char} under the finger, slip shows ${tapped.glyph}`);
    readingsOk(tapped, 'tap');

    // Pinch out about the main peak.
    const hero = await t.eval('__ink.scene().landmarks.hero');
    const c = await screenOf(t, hero.x, hero.y);
    const w0 = (await t.eval('__ink.cam()')).w;
    for (let i = 0; i <= 12; i++) {
      const r = 30 + i * 12;
      await t.touch(i === 0 ? 'touchStart' : 'touchMove', [
        [c.x - r, c.y],
        [c.x + r, c.y],
      ]);
      await sleep(16);
    }
    await t.touch('touchEnd', []);
    await sleep(300);
    const w1 = (await t.eval('__ink.cam()')).w;
    const c1 = await screenOf(t, hero.x, hero.y);
    check('pinch: two fingers apart zoom in about their midpoint', w0 / w1 > 4 && Math.hypot(c1.x - c.x, c1.y - c.y) < 3, `w ${w0.toFixed(3)} → ${w1.toFixed(3)}, peak drifted ${Math.hypot(c1.x - c.x, c1.y - c.y).toFixed(1)} px`);
    check('pinch: no slip from a pinch', !(await cardState(t)).shown || tapped.shown);

    // One finger pans.
    const p0 = await screenOf(t, hero.x, hero.y);
    for (let i = 0; i <= 10; i++) {
      await t.touch(i === 0 ? 'touchStart' : 'touchMove', [[200 - i * 8, 400 - i * 5]]);
      await sleep(16);
    }
    await t.touch('touchEnd', []);
    await sleep(200);
    const p1 = await screenOf(t, hero.x, hero.y);
    check('touch pan: the painting follows one finger', Math.abs(p1.x - p0.x + 80) < 2 && Math.abs(p1.y - p0.y + 50) < 2, `moved ${(p1.x - p0.x).toFixed(1)}, ${(p1.y - p0.y).toFixed(1)} px for -80, -50`);

    // Tap the peak's 山 while zoomed in, where the glyph is large: the slip must not cover it.
    await t.touch('touchStart', [[p1.x, p1.y]]);
    await sleep(80);
    await t.touch('touchEnd', []);
    await sleep(250);
    const peak = await t.eval(`__ink.pickAt(${p1.x - art.vx}, ${p1.y - art.vy}, 14)`);
    const zoomedTap = await cardState(t);
    check('tap zoomed: the slip names the peak', zoomedTap.shown && peak && zoomedTap.glyph === peak.char, `${peak?.char} under the finger, slip shows ${zoomedTap.glyph}`);
    if (peak) await slipClear(t, peak.index, 'tap zoomed');

    // Pinch back in: clamps at the whole painting.
    for (let i = 0; i <= 12; i++) {
      const r = 180 - i * 13;
      await t.touch(i === 0 ? 'touchStart' : 'touchMove', [
        [195 - r, 420],
        [195 + r, 420],
      ]);
      await sleep(16);
    }
    await t.touch('touchEnd', []);
    await sleep(300);
    const w2 = (await t.eval('__ink.cam()')).w;
    check('pinch: two fingers together zoom back out', w2 > w1 * 4, `w ${w1.toFixed(3)} → ${w2.toFixed(3)}`);

    // WCAG 2.5.7: one finger can zoom to a place without dragging. Double-tap the peak.
    const q0 = await screenOf(t, hero.x, hero.y);
    const qp = [Math.round(q0.x), Math.round(q0.y)];
    const qw = await worldOf(t, qp[0], qp[1]);
    for (let k = 0; k < 2; k++) {
      await t.touch('touchStart', [qp]);
      await sleep(40);
      await t.touch('touchEnd', []);
      await sleep(90);
    }
    await sleep(900);
    const w3 = (await t.eval('__ink.cam()')).w;
    const q1 = await screenOf(t, qw.x, qw.y);
    check('double tap: zooms in 2x about the finger', Math.abs(w2 / w3 - 2) < 0.05 && Math.hypot(q1.x - qp[0], q1.y - qp[1]) < 2 && !(await cardState(t)).shown, `w ${w2.toFixed(3)} → ${w3.toFixed(3)}, the point under the finger moved ${Math.hypot(q1.x - qp[0], q1.y - qp[1]).toFixed(1)} px`);
  } finally {
    await t.close();
  }
  await reelInput();
}

async function reelInput() {
  // ?frame=reel without record: the canvas is centred inside a wider window.
  const b = await launch({ width: 1440, height: 900, dpr: 2 });
  try {
    await b.goto(url('?frame=reel&seed=heron'));
    await sleep(8000);
    const art = await artRect(b);
    const pine = await b.eval(`__ink.drawn().reduce((a, g) => (g.part === 'pine' && (!a || g.size > a.size) ? g : a), null)`);
    const p = await screenOf(b, pine.x, pine.y);
    for (let i = 1; i <= 8; i++) await b.mouse('mouseMoved', p.x - 40 + i * 5, p.y - 20 + i * 2.5);
    await sleep(200);
    const under = await b.eval(`__ink.pickAt(${p.x - art.vx}, ${p.y - art.vy}, 4)`);
    const c = await cardState(b);
    check('reel: the canvas is centred in the window', art.vx > 100, `canvas at x ${art.vx.toFixed(0)} px`);
    check('reel: hover names the glyph under the pointer', c.shown && under && c.glyph === under.char, `${under?.char} under the pointer, slip shows ${c.glyph}`);
    if (under) await slipClear(b, under.index, 'reel hover');
    const inside = await b.eval(`(() => {
      const f = document.querySelector('#ink').getBoundingClientRect(), c = document.querySelector('#card').getBoundingClientRect();
      return [c.left >= f.left && c.right <= f.right && c.top >= f.top && c.bottom <= f.bottom, Math.round(c.left - f.left), Math.round(c.top - f.top)];
    })()`);
    check('reel: the slip stays inside the frame a recording keeps', inside[0], `slip at ${inside[1]}, ${inside[2]} in the frame`);
  } finally {
    await b.close();
  }
}

// ------------------------------------------------------------------ layout

// WCAG 1.4.10 and 1.4.4. At 320 px wide and with a larger default text size, the About
// sheet never scrolls sideways or cuts a line off: the dictionary scrolls in its own box,
// and joins the tab order when it does. The label above the painting is never cut off
// at the top or drawn over the painting.
async function layout() {
  const dir = join(OUT, 'layout');
  mkdirSync(dir, { recursive: true });
  const LABEL = `(() => {
    const r = document.documentElement, l = document.querySelector('.wall-label');
    const shown = [...l.children].filter((e) => e.getClientRects().length > 0);
    const top = Math.min(...shown.map((e) => e.getBoundingClientRect().top));
    const bottom = Math.max(...shown.map((e) => e.getBoundingClientRect().bottom));
    const box = l.getBoundingClientRect();
    const v = (n) => parseFloat(getComputedStyle(r).getPropertyValue(n));
    // How tall the label above the painting would be at the page's full width, the least it can need.
    let wide = bottom - top;
    if (r.dataset.label !== 'side') {
      const left = l.style.left;
      l.style.left = '16px';
      const rs = shown.map((e) => e.getBoundingClientRect());
      wide = Math.max(...rs.map((x) => x.bottom)) - Math.min(...rs.map((x) => x.top));
      l.style.left = left;
    }
    return { mode: r.dataset.label, top, bottom, wide, left: box.left, right: box.right, sw: l.scrollWidth, cw: l.clientWidth,
      artL: v('--art-l'), artR: v('--art-r'), artT: v('--art-t') };
  })()`;
  const SHEET = `(() => {
    const s = document.querySelector('#about'), body = s.querySelector('.sheet-body'), wrap = s.querySelector('.dict-wrap');
    const right = s.getBoundingClientRect().left + s.clientLeft + s.clientWidth;
    const cut = [...body.querySelectorAll('h2, h3, p, li')].filter((e) => e.getBoundingClientRect().right > right + 0.5);
    return { open: s.open, w: s.clientWidth, sw: s.scrollWidth, left: s.scrollLeft, wrapW: wrap.clientWidth, wrapSw: wrap.scrollWidth,
      tab: wrap.getAttribute('tabindex'), page: document.documentElement.scrollWidth - innerWidth, cut: cut.map((e) => e.textContent.slice(0, 20)) };
  })()`;
  const cases = [
    [320, 568, 16],
    [320, 568, 20],
    [320, 568, 32],
    [320, 256, 16],
    [390, 844, 24],
    [390, 844, 32],
    [844, 390, 24],
    [768, 1024, 32],
    [1440, 900, 32],
  ];
  for (const [w, h, px] of cases) {
    const name = `${w}×${h}, ${px} px text`;
    const b = await launch({ width: w, height: h, dpr: 1 });
    try {
      await b.send('Page.setFontSizes', { fontSizes: { standard: px } });
      await b.goto(url('?seed=heron'));
      await sleep(800);
      await b.shot(join(dir, `${w}x${h}-${px}px.png`));
      const l = await b.eval(LABEL);
      const above = l.mode !== 'side';
      // Above the painting the label keeps 14 px of wall between it and the paper (main.ts).
      const clear = above ? l.artT - l.bottom - 13.5 : l.top - l.artT + 0.5;
      check(
        `layout ${name}: the label is whole and ${above ? 'clear of' : 'no taller than'} the painting`,
        l.top >= 0 && l.bottom <= h && l.left >= 0 && l.right <= w && l.sw <= l.cw + 1 && clear >= 0,
        `${l.mode}, label ${l.left.toFixed(1)}–${l.right.toFixed(1)} × ${l.top.toFixed(1)}–${l.bottom.toFixed(1)} px, lines ${l.sw} px in ${l.cw} px; painting from ${l.artT.toFixed(1)} px`,
      );
      // The painting gives up room only as far as the label needs at the page's full width.
      const band = w < 560 ? 68 : 72;
      const full = Math.min(w - 2 * (w < 560 ? 0 : 32), (h - 2 * band) / H);
      const pw = l.artR - l.artL;
      check(
        `layout ${name}: the painting keeps its size unless the label needs the room`,
        pw >= full - 0.5 || l.artT <= l.wide + 28.5,
        `painting ${pw.toFixed(1)} px wide, ${full.toFixed(1)} px with the usual margins; ${l.mode}, label ${(l.bottom - l.top).toFixed(1)} px tall, ${l.wide.toFixed(1)} px at full width`,
      );

      const at = await b.eval(`(() => { const r = document.querySelector('[data-action=about]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await b.mouse('mouseMoved', at[0], at[1]);
      await b.mouse('mousePressed', at[0], at[1], { button: 'left', buttons: 1, clickCount: 1 });
      await b.mouse('mouseReleased', at[0], at[1], { button: 'left', clickCount: 1 });
      await sleep(700);
      const s = await b.eval(SHEET);
      check(`layout ${name}: About never scrolls sideways and cuts no line off`, s.open && s.sw <= s.w && s.left === 0 && s.page <= 0 && s.cut.length === 0, `sheet ${s.w} px, content ${s.sw} px, scrolled ${s.left} px${s.cut.length ? `; cut off: ${s.cut.join(' | ')}` : ''}`);
      // The cue that more lies below: the contents line is in view as the sheet opens, and
      // the foot's rule shows only while there is more below it.
      const FOOT = `(() => {
        const s = document.querySelector('#about'), toc = s.querySelector('.sheet-toc'), foot = s.querySelector('.sheet-foot');
        const sr = s.getBoundingClientRect(), tr = toc.getBoundingClientRect(), fr = foot.getBoundingClientRect();
        return { top: s.scrollTop, more: s.dataset.more, overflows: s.scrollHeight > s.clientHeight + 1, toc: tr.top >= sr.top - 0.5 && tr.bottom <= Math.min(fr.top, sr.bottom) + 0.5,
          rule: !/rgba\\(0, 0, 0, 0\\)|transparent/.test(getComputedStyle(foot).boxShadow) };
      })()`;
      const rest = await b.eval(FOOT);
      await b.eval(`(() => { const s = document.querySelector('#about'); s.scrollTop = s.scrollHeight; })()`);
      await sleep(400);
      const end = await b.eval(FOOT);
      await b.eval(`document.querySelector('#about').scrollTop = 0`);
      await sleep(400);
      check(
        `layout ${name}: About opens with its contents in view, and its foot is ruled only while there is more below`,
        rest.top === 0 && rest.toc && rest.more === String(rest.overflows) && rest.rule === rest.overflows && end.more === 'false' && !end.rule,
        `opening view: contents ${rest.toc ? 'in view' : 'NOT in view'}, ${rest.overflows ? 'more below' : 'all of it shown'}, more ${rest.more}, rule ${rest.rule}; at the end: more ${end.more}, rule ${end.rule}`,
      );
      // A contents link, clicked: the sheet scrolls to its heading and focus moves there, with no history entry.
      const hist0 = await b.eval('[history.length, location.href]');
      const link = await b.eval(`(() => { const r = document.querySelector('#about .sheet-toc li:last-child a').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await b.mouse('mouseMoved', link[0], link[1]);
      await b.mouse('mousePressed', link[0], link[1], { button: 'left', buttons: 1, clickCount: 1 });
      await b.mouse('mouseReleased', link[0], link[1], { button: 'left', clickCount: 1 });
      await sleep(1200);
      const went = await b.eval(`(() => {
        const s = document.querySelector('#about'), hd = s.querySelector('#about-sources'), foot = s.querySelector('.sheet-foot');
        const sr = s.getBoundingClientRect(), r = hd.getBoundingClientRect();
        return { focus: document.activeElement === hd, shown: r.top >= sr.top - 0.5 && r.bottom <= Math.min(foot.getBoundingClientRect().top, sr.bottom) + 0.5, scrolled: s.scrollTop, len: history.length, href: location.href };
      })()`);
      check(
        `layout ${name}: a contents link scrolls to its heading and moves focus there, leaving the address alone`,
        went.focus && went.shown && went.scrolled > 0 && went.len === hist0[0] && went.href === hist0[1],
        `Sources ${went.shown ? 'in view' : 'NOT in view'} after scrolling ${Math.round(went.scrolled)} px, focus ${went.focus ? 'on it' : 'elsewhere'}, history ${hist0[0]} → ${went.len}`,
      );
      await b.eval(`document.querySelector('#about').scrollTop = 0`);
      await sleep(300);
      if (s.wrapSw > s.wrapW) {
        // The dictionary is wider than the sheet: Tab reaches it and the arrow keys scroll it.
        await b.eval(`document.querySelector('#dictionary').scrollIntoView({ block: 'center' })`);
        await b.eval(`document.querySelector('#about .sheet-toc li:last-child a').focus()`);
        await b.key('Tab');
        const focused = await b.eval(`document.activeElement.id`);
        for (let i = 0; i < 4; i++) await b.key('ArrowRight');
        await sleep(300);
        const scrolled = await b.eval(`document.querySelector('#dictionary').scrollLeft`);
        await b.shot(join(dir, `${w}x${h}-${px}px-about.png`));
        check(`layout ${name}: the dictionary scrolls in its own box, by keyboard too`, s.tab === '0' && focused === 'dictionary' && scrolled > 0, `table ${s.wrapSw} px in ${s.wrapW} px; Tab from the contents line reaches ${focused || 'nothing'}; arrows scrolled it ${scrolled} px`);
      } else {
        await b.shot(join(dir, `${w}x${h}-${px}px-about.png`));
        check(`layout ${name}: a dictionary that fits stays out of the tab order`, s.tab === null, `table ${s.wrapSw} px in ${s.wrapW} px`);
      }
    } finally {
      await b.close();
    }
  }
}

async function network() {
  const seen = [];
  const b = await launch({ width: 1440, height: 900, dpr: 2, net: seen });
  const origin = new URL(BASE).origin;
  try {
    await b.goto(url('?seed=heron'));
    await sleep(4000);
    await b.mouse('mouseMoved', 720, 450);
    await b.mouse('mouseWheel', 720, 450, { deltaX: 0, deltaY: -480 });
    await sleep(500);
    await b.eval(`document.querySelector('[data-action=regenerate]').click()`);
    await sleep(2500);
    await b.eval(`document.querySelector('[data-action=about]').click()`);
    await sleep(800);
    await b.goto(url('?frame=reel&record=1'));
    await sleep(3000);
    await b.goto(url('nope-not-here/'), { ready: false });
    await b.goto(new URL('/', BASE).href, { ready: false });
    await sleep(800);
  } finally {
    await b.close();
  }
  const off = seen.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:'));
  const kinds = [...new Set(seen.map((u) => (u.startsWith('data:') ? 'data:' : new URL(u).pathname.replace(/[^/]+\.(js|css|png|webp|svg|bin|woff2|json|txt)$/, '*.$1'))))];
  writeFileSync(join(OUT, 'network.json'), JSON.stringify(seen, null, 2));
  check('network: every request stays on the page’s own origin', off.length === 0, `${seen.length} requests to ${origin}${off.length ? `; off-origin: ${off.join(', ')}` : ''}; ${kinds.join(' ')}`);
}

// ------------------------------------------------------------------ slips

/*
 * Finds, for each character in the painting, one instance a pointer would name at full
 * view: a point on it (its centre, or a little off it) where `pickAt` returns that very
 * glyph and nothing covers the canvas. River glyphs count under each of 水 波 流 while
 * they show it. A character with no such point anywhere is hidden behind other marks.
 */
const SLIP_FINDER = `(() => {
  const SHIMMER = ['水', '波', '流'];
  const OFFSETS = [[0, 0], [0.3, 0.3], [-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3]];
  const spread = (i) => Math.imul(i, 2654435761) >>> 0;
  const onCanvas = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return !!el && !el.closest('#card') && (el.id === 'ink' || el.id === 'viewport');
  };
  window.__slips = {
    chars() {
      const by = new Map();
      for (const g of __ink.drawn()) for (const c of g.anim === 3 ? SHIMMER : [g.char]) by.set(c, (by.get(c) ?? 0) + 1);
      return [...by].map(([char, instances]) => ({ char, instances }));
    },
    find(char, slop) {
      const gs = __ink.drawn();
      const v = document.querySelector('#ink').getBoundingClientRect();
      const [w, h] = __ink.info().css;
      const scale = __ink.info().fit / __ink.cam().w;
      const order = [];
      for (let i = 0; i < gs.length; i++) if (gs[i].char === char || (gs[i].anim === 3 && SHIMMER.includes(char))) order.push(i);
      order.sort((a, b) => spread(a) - spread(b));
      let tried = 0;
      for (const i of order) {
        if (tried >= 1500) break;
        const p = __ink.poseOf(i);
        if (!p || p.char !== char || p.alpha <= 0) continue;
        tried++;
        const s = __ink.toScreen(p.x, p.y);
        const r = (gs[i].size * scale) / 2;
        for (const [ox, oy] of OFFSETS) {
          const x = s.x + ox * r;
          const y = s.y + oy * r;
          if (x < 1 || y < 1 || x > w - 1 || y > h - 1 || !onCanvas(v.left + x, v.top + y)) continue;
          const k = __ink.pickAt(x, y, slop);
          if (k && k.index === i && k.char === char) {
            return { char, index: i, part: gs[i].part, anim: gs[i].anim, x: v.left + x, y: v.top + y, px: +(2 * r).toFixed(1), tried };
          }
        }
      }
      return { char, index: -1, tried, instances: order.length };
    },
    /**
     * A point that names nothing: the mount beside the paper, or bare paper. It looks for
     * room well beyond the slop first, so drifting mist doesn't reach it before the tap.
     */
    blank(slop) {
      const v = document.querySelector('#ink').getBoundingClientRect();
      const [w, h] = __ink.info().css;
      for (const room of [slop * 4, slop * 2, slop]) {
        for (let y = h * 0.5, k = 0; k < 40; k++, y = h * (0.1 + 0.8 * ((k * 0.618034) % 1))) {
          for (let x = 3; x < w - 3; x += 3) {
            if (onCanvas(v.left + x, v.top + y) && !__ink.pickAt(x, y, room)) return { x: v.left + x, y: v.top + y, room };
          }
        }
      }
      return null;
    },
  };
  return true;
})()`;

const MOVES = new Set([1, 2, 4, 5]); // drift, stream, bob, fly: the mark moves under the pointer
const LEAVES = new Set([1, 2, 5]); // drift, stream, fly: it leaves a resting pointer altogether

async function slipsOn(b, seed, mode) {
  const touch = mode === 'tap';
  const slop = touch ? 14 : 4;
  await b.goto(url(`?seed=${seed}`));
  // The bloom and the seal are done by about 6.5 s; wait them out, as a visitor would.
  await sleep(8000);
  await b.eval(SLIP_FINDER);
  const w0 = await b.eval('__ink.cam().w');
  const chars = await b.eval('__slips.chars()');
  let blank = await b.eval(`__slips.blank(${slop})`);
  const rows = [];
  for (const { char, instances } of chars) {
    let row = null;
    const misses = [];
    // A moving mark can slip out from under the point between finding it and the event.
    for (let attempt = 0; attempt < (row?.changing ? 5 : 3) && !row?.pass; attempt++) {
      if (row) misses.push({ at: row.at, closedBefore: row.closedBefore, slip: row.shown ? row.slip : null, named: row.named, after700: row.after700 });
      // Start each character from nothing: the pointer off the marks, the slip closed. The
      // open slip can cover the last blank point, so find bare paper outside it each time.
      blank = (await b.eval(`__slips.blank(${slop})`)) ?? blank;
      if (blank) {
        if (touch) {
          await b.touch('touchStart', [[blank.x, blank.y]]);
          await sleep(60);
          await b.touch('touchEnd', []);
          await sleep(400);
        } else {
          await b.mouse('mouseMoved', blank.x, blank.y);
          // Leaving towards the slip holds it for 300 ms; then it closes.
          await sleep(450);
        }
      }
      const closed = !(await cardState(b)).shown;
      const still = (await b.eval('__ink.cam().w')) === w0;
      const hit = await b.eval(`__slips.find(${JSON.stringify(char)}, ${slop})`);
      if (hit.index < 0) {
        row = { char, hidden: true, instances, tried: hit.tried };
        break;
      }
      const moving = MOVES.has(hit.anim);
      // Water shimmers through 水 波 流 in place: the point keeps its mark but not its character.
      const changing = moving || hit.anim === 3;
      if (touch) {
        // The pick happens as the finger lifts. A falling or drifting mark travels further
        // than its own width in a slow tap, so moving marks get a quick one.
        await b.touch('touchStart', [[hit.x, hit.y]]);
        if (!changing) await sleep(80);
        await b.touch('touchEnd', []);
        await sleep(250);
      } else {
        await b.mouse('mouseMoved', hit.x + 1, hit.y);
        await b.mouse('mouseMoved', hit.x, hit.y);
        await sleep(60);
      }
      const card = await cardState(b);
      const named = await b.eval('__ink.info().hover');
      // A moving mark may have handed the point to its neighbour of the same character.
      const namedChar = named >= 0 ? await b.eval(`__ink.poseOf(${named})?.char ?? null`) : null;
      const want = READINGS[char];
      let pass = closed && still && card.shown && card.glyph === char && (named === hit.index || (moving && namedChar === char)) && !!want && card.meaning === want.meaning && card.pinyin === want.pinyin && card.jyutping === want.jyutping;
      let rest = null;
      if (pass && !touch && !LEAVES.has(hit.anim)) {
        // The pointer rests on it: the slip stays.
        await sleep(700);
        rest = await cardState(b);
        pass = rest.shown && rest.glyph === char;
      }
      if (touch) await sleep(400);
      row = { char, part: hit.part, anim: hit.anim, changing, px: hit.px, at: [Math.round(hit.x), Math.round(hit.y)], closedBefore: closed, fullView: still, shown: card.shown, slip: card.glyph, named: named === hit.index ? true : namedChar, readings: `${card.meaning} · ${card.pinyin} · ${card.jyutping}`, after700: rest ? (rest.shown ? rest.glyph : 'gone') : undefined, attempt: attempt + 1, misses: misses.length ? misses : undefined, pass };
    }
    rows.push(row);
  }
  return { seed, mode, slop, blank, rows };
}

async function slips() {
  await loadReadings();
  const seeds = (process.env.SLIP_SEEDS ?? 'heron,cold-river').split(',');
  const report = [];
  for (const [mode, opts] of [
    ['hover', { width: 1440, height: 900, dpr: 2 }],
    ['tap', { width: 390, height: 844, dpr: 3, mobile: true, touch: true }],
  ]) {
    const b = await launch(opts);
    try {
      await gpuCheck(b, `slips ${mode}`);
      for (const seed of seeds) {
        const r = await slipsOn(b, seed, mode);
        report.push(r);
        const seen = r.rows.filter((x) => !x.hidden);
        const bad = seen.filter((x) => !x.pass);
        const hidden = r.rows.filter((x) => x.hidden);
        check(
          `slips: on ${seed}, every character visible at full view shows its slip on ${mode === 'tap' ? 'a tap (390 px phone)' : 'hover (a real mouse)'}`,
          r.blank && seen.length > 0 && bad.length === 0,
          `${seen.length - bad.length}/${seen.length} characters: ${seen.map((x) => x.char).join('')}` +
            (bad.length ? `; failed ${bad.map((x) => `${x.char} (slip ${x.shown ? x.slip : 'none'}${x.after700 ? `, after 700 ms ${x.after700}` : ''})`).join(', ')}` : '') +
            (hidden.length ? `; hidden behind other marks: ${hidden.map((x) => `${x.char} ×${x.instances}`).join(', ')}` : '; none hidden'),
        );
      }
    } finally {
      await b.close();
    }
  }
  writeFileSync(join(OUT, 'slips.json'), JSON.stringify(report, null, 2));
}

// ------------------------------------------------------------------ stall

/** Headless Chromes on the GPU that this run didn't start: they share the GPU with the take. */
function otherGpuBrowsers() {
  return execFileSync('ps', ['-A', '-ww', '-o', 'pid=,args='], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => /Google Chrome --headless/.test(l) && /--enable-gpu|--use-angle=metal/.test(l) && !l.includes('ink-gate-'))
    .map((l) => Number.parseInt(l, 10));
}

async function stall() {
  // The coordinator's method: a fresh browser, the record take at 1080x1920, and every
  // rAF interval from 800 ms after navigation to the end, through the scene's arrival.
  const runs = [];
  for (let n = 1; n <= 3; n++) {
    const others = new Set(otherGpuBrowsers());
    const b = await launch({ width: 1080, height: 1920 });
    try {
      await b.send('Page.navigate', { url: url('?record=1&frame=reel') });
      await sleep(800);
      const watch = setInterval(() => otherGpuBrowsers().forEach((p) => others.add(p)), 1000);
      const r = await b.eval(`new Promise((done) => {
        const over = [];
        let prev = 0, frames = 0, worst = 0;
        const T = performance.now();
        const f = (t) => {
          if (prev) {
            frames++;
            worst = Math.max(worst, t - prev);
            if (t - prev > 20) over.push([+((t - T) / 1000).toFixed(2), +(t - prev).toFixed(1)]);
          }
          prev = t;
          if (t - T < 21000) requestAnimationFrame(f);
          else done({ frames, worst: +worst.toFixed(1), over });
        };
        requestAnimationFrame(f);
      })`);
      clearInterval(watch);
      const renderer = await b.eval(RENDERER);
      runs.push({ launch: n, pid: b.pid, renderer, ...r, otherGpuBrowsers: [...others] });
      console.log(`  launch ${n}: ${r.frames} frames, worst ${r.worst} ms, over 20 ms: ${r.over.length ? JSON.stringify(r.over) : 'none'}${others.size ? `; other GPU browsers running: ${[...others].join(', ')}` : ''}`);
    } finally {
      await b.close();
    }
  }
  writeFileSync(join(OUT, 'stall.json'), JSON.stringify(runs, null, 2));
  check('stall: real GPU, not SwiftShader', runs.every((r) => !/swiftshader|llvmpipe|software/i.test(r.renderer)), runs[0].renderer);
  check('stall: the whole take was timed in every launch', runs.every((r) => r.frames > 1150), runs.map((r) => r.frames).join(', ') + ' frames');
  check(
    'stall: no frame over 20 ms from 0.8 s after navigation to the end, in three fresh launches',
    runs.every((r) => r.over.length === 0),
    runs.map((r) => `launch ${r.launch}: worst ${r.worst} ms${r.over.length ? ` (${r.over.map(([t, d]) => `${d} ms at ${t} s`).join(', ')})` : ''}`).join('; '),
  );
}

// ------------------------------------------------------------------ run

const CHECKS = { hashes, fps, stall, reel, frames, zoom, tone, grid, seeds, input, slips, layout, network, stills, docs };
mkdirSync(OUT, { recursive: true });
const run = CHECK === 'all' ? Object.keys(CHECKS).filter((k) => k !== 'docs') : CHECK.split(',');
for (const name of run) {
  if (!CHECKS[name]) {
    console.error(`unknown check "${name}"; try one of: ${Object.keys(CHECKS).join(', ')}, all`);
    process.exit(2);
  }
  console.log(`\n── ${name} · ${BASE}`);
  try {
    await CHECKS[name]();
  } catch (err) {
    check(`${name}: ran to the end`, false, err.message);
  }
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name).join('; ')}` : ''}`);
writeFileSync(join(OUT, `results-${run.join('-')}.json`), JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
