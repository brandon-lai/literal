// A small Chrome DevTools Protocol driver for ASCII Abyss, adapted from the one in
// ink-and-characters/tools/gate.mjs (copied, not imported: each demo stands alone).
// Real GPU through ANGLE Metal unless GL=swiftshader is set; dependency-free.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const gpuFlags = (gl) =>
  gl === 'swiftshader'
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-gl=angle']
    : gl === 'off'
      ? ['--disable-gpu']
      : process.platform === 'darwin'
        ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
        : ['--enable-gpu', '--ignore-gpu-blocklist'];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ width, height, dpr = 1, mobile = false, touch = false, reduced = false, net = null, gl = process.env.GL }) {
  const profile = mkdtempSync(join(tmpdir(), 'abyss-cdp-'));
  // CDP over a pipe, not a WebSocket: Node's WebSocket negotiates permessage-deflate and
  // drops the connection on any message over about 4 MB decompressed, which a full-size
  // PNG of a busy frame exceeds. Every later call then timed out and looked like a hung GPU.
  const proc = spawn(
    CHROME,
    [
      '--headless=new',
      ...gpuFlags(gl),
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--remote-debugging-pipe',
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  const exited = new Promise((r) => proc.once('exit', r));
  const toChrome = proc.stdio[3];
  const fromChrome = proc.stdio[4];
  let id = 0;
  let closed = null;
  const pending = new Map();
  const listeners = new Map();
  const dispatch = (msg) => {
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) ?? []) fn(msg.params);
    }
  };
  let partial = [];
  fromChrome.on('data', (chunk) => {
    let from = 0;
    for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, from)) {
      partial.push(chunk.subarray(from, end));
      dispatch(JSON.parse(Buffer.concat(partial).toString('utf8')));
      partial = [];
      from = end + 1;
    }
    if (from < chunk.length) partial.push(chunk.subarray(from));
  });
  const fail = (why) => {
    closed = why;
    for (const { reject } of pending.values()) reject(new Error(`Chrome went away: ${why}`));
    pending.clear();
  };
  fromChrome.on('close', () => fail('pipe closed'));
  toChrome.on('error', (e) => fail(e.message));
  let session = null;
  // Browser-level methods go without a session; everything else goes to the page.
  const raw = (method, params = {}, ms = 60_000, sessionId = session) =>
    new Promise((resolve, reject) => {
      if (closed) return reject(new Error(`Chrome went away: ${closed}`));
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
      toChrome.write(`${JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  const send = (method, params = {}, ms = 60_000) =>
    raw(method, params, ms, /^(Browser|Target)\./.test(method) ? null : session);
  const on = (method, fn) => listeners.set(method, [...(listeners.get(method) ?? []), fn]);

  let target;
  for (let i = 0; i < 80 && !target; i++) {
    const r = await raw('Target.getTargets', {}, 5000, null).catch(() => null);
    target = r?.targetInfos.find((t) => t.type === 'page');
    if (!target) await sleep(250);
  }
  if (!target) {
    proc.kill();
    throw new Error(`Chrome never opened a page (${CHROME})`);
  }
  session = (await raw('Target.attachToTarget', { targetId: target.targetId, flatten: true }, 10_000, null)).sessionId;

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
    on,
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
          .eval(`window.__abyss?.ready ? 'ready' : document.documentElement.dataset.gl === 'none' ? 'fallback' : ''`)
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
  k: key('k', 'KeyK', 75, 'k'),
  r: key('r', 'KeyR', 82, 'r'),
};


export const RENDERER = `(() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'no WebGL2';
  const d = gl.getExtension('WEBGL_debug_renderer_info');
  return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
})()`;
