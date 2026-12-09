#!/usr/bin/env node
// Dev captures in one browser: node tools/shoot.mjs <w> <h> <url> <out-dir> name='expr' ...
// Each expr runs (awaited) and then the page is captured to <out-dir>/<name>.png.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, RENDERER } from './cdp.mjs';

const [, , w, h, url, out, ...shots] = process.argv;
mkdirSync(out, { recursive: true });
const dpr = Number(process.env.DPR ?? 1);
const b = await launch({ width: Number(w), height: Number(h), dpr, reduced: !!process.env.REDUCED });
try {
  console.log('renderer', await b.eval(RENDERER));
  await b.goto(url);
  for (const s of shots) {
    const i = s.indexOf('=');
    const name = s.slice(0, i);
    const expr = s.slice(i + 1);
    const t0 = Date.now();
    const v = await b.eval(expr);
    await b.shot(join(out, `${name}.png`));
    console.log(name, JSON.stringify(v)?.slice(0, 300), `${Date.now() - t0} ms`);
  }
} finally {
  await b.close();
}
