#!/usr/bin/env node
// Contact sheet for reviewing captures: node tools/sheet.mjs out.png <tile-width> <cols> a.png b.png ...
// Each tile is labelled with its file name. Rendered by headless Chrome from an inline page.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { launch } from './cdp.mjs';

const [, , out, tw = '270', cols = '5', ...files] = process.argv;
const tiles = files
  .map((f) => `<figure><img src="data:image/png;base64,${readFileSync(f).toString('base64')}"><figcaption>${basename(f, '.png')}</figcaption></figure>`)
  .join('');
const html = `<!doctype html><style>body{margin:0;background:#222;display:grid;grid-template-columns:repeat(${cols},${tw}px);gap:6px;padding:6px;width:max-content;font:13px ui-monospace,monospace;color:#ddd}
figure{margin:0}img{width:${tw}px;display:block}figcaption{padding:2px 0}</style>${tiles}`;
process.env.GL = 'off';
const b = await launch({ width: 1600, height: 1000 });
try {
  await b.send('Page.navigate', { url: 'about:blank' });
  await b.eval(`document.open();document.write(${JSON.stringify(html)});document.close();`);
  await b.eval(`Promise.all([...document.images].map(i=>i.decode()))`);
  const size = await b.eval(`[document.body.scrollWidth, document.body.scrollHeight]`);
  await b.send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
  const r = await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  writeFileSync(out, Buffer.from(r.data, 'base64'));
  console.log(out, size.join('x'));
} finally {
  await b.close();
}
