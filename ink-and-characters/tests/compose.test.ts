import { describe, expect, test } from 'vitest';
import dictionary from '../src/data/dictionary.json';
import atlas from '../src/data/glyphs.json';
import { charAt, pose } from '../src/landscape/anim';
import { composeScene } from '../src/landscape/compose';
import { Anim, H, Paint, W, type ElementId, type Scene } from '../src/landscape/types';
import { pick } from '../src/pick';
import { GlyphTable, packScene } from '../src/render/packed';
import { buildSequence, DURATION } from '../src/sequence';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SEED_COUNT = Number(env.INK_SEEDS ?? 24);
const SEEDS = Array.from({ length: SEED_COUNT }, (_, i) => `test-${i}`);
const scenes = new Map<string, Scene>();
const scene = (seed: string): Scene => {
  let s = scenes.get(seed);
  if (!s) scenes.set(seed, (s = composeScene(seed)));
  return s;
};

// The dictionary rows, read straight from the data file the README cites.
const ROW = new Map<string, Set<string>>();
for (const el of dictionary.elements) ROW.set(el.id, new Set([el.primary, ...el.variants]));
ROW.set('inscription', new Set(dictionary.inscription.lines.join('')));
const SHIMMER = new Set(dictionary.shimmer);

// Which dictionary element each region of the picture may draw from.
const REGION: Record<string, ElementId[]> = {
  'main-peak': ['mountain'],
  'far-range': ['mountain'],
  'foreground-rock': ['cliff'],
  bank: ['cliff'],
  'waterfall-rock': ['cliff'],
  moss: ['moss'],
  foliage: ['moss'],
  pine: ['pine'],
  grove: ['pine'],
  river: ['river'],
  waterfall: ['waterfall'],
  pool: ['waterfall'],
  mist: ['mist'],
  cloud: ['cloud'],
  moon: ['moon'],
  bird: ['bird'],
  boat: ['boat'],
  fisherman: ['fisherman'],
  pavilion: ['pavilion'],
  inscription: ['inscription'],
};

const TIMES = Array.from({ length: 41 }, (_, i) => i * 0.75);

describe.each(SEEDS)('seed %s', (seed) => {
  test('every glyph matches its region and its element’s dictionary row', () => {
    const s = scene(seed);
    const inAtlas = new Set(atlas.chars);
    const faults: string[] = [];
    for (const g of s.glyphs) {
      const allowed = REGION[g.part];
      if (!allowed) throw new Error(`unknown part ${g.part}`);
      if (!allowed.includes(g.element)) faults.push(`${g.part} draws from ${g.element}`);
      const row = ROW.get(g.element)!;
      for (const t of TIMES) {
        const ch = charAt(g, t);
        if (!row.has(ch)) throw new Error(`${g.part}/${g.element} shows ${ch} at ${t}s, outside ${[...row].join('')}`);
        if (!inAtlas.has(ch)) throw new Error(`${ch} is not in the atlas`);
      }
      if (!Number.isFinite(g.x + g.y + g.size + g.rot + g.tone + g.birth + g.bleed)) faults.push(`${g.part} ${g.char} has a non-finite field`);
      if (!(g.size > 0) || !(g.tone >= 0 && g.tone <= 1)) faults.push(`${g.part} ${g.char} size ${g.size} tone ${g.tone}`);
    }
    expect(faults.slice(0, 5)).toEqual([]);
    expect(ROW.get('seal')!.has('賴')).toBe(true);
  });

  test('only river glyphs shimmer, and only through 水 波 流', () => {
    const s = scene(seed);
    const shimmering = s.glyphs.filter((g) => g.anim === Anim.Shimmer);
    expect(shimmering.length).toBeGreaterThan(50);
    // Collect the faults and assert once: a hundred thousand glyphs times 41 instants is
    // too many expect() calls to make one by one.
    const seen = new Set<string>();
    const faults: string[] = [];
    for (const g of s.glyphs) {
      if (g.anim !== Anim.Shimmer) {
        for (const t of TIMES) if (charAt(g, t) !== g.char) faults.push(`${g.part} ${g.char} changes at ${t}s`);
        continue;
      }
      if (g.element !== 'river') faults.push(`${g.part}/${g.element} shimmers`);
      for (const t of TIMES) {
        const ch = charAt(g, t);
        if (!SHIMMER.has(ch)) faults.push(`river shows ${ch} at ${t}s`);
        seen.add(ch);
      }
    }
    expect(faults.slice(0, 5)).toEqual([]);
    expect([...seen].sort()).toEqual([...SHIMMER].sort());
  });

  test('the camera lands on a field of crisp 山 from the main peak', () => {
    const s = scene(seed);
    const h = s.landmarks.hero;
    const centre = s.glyphs.find((g) => g.x === h.x && g.y === h.y);
    expect(centre?.char).toBe('山');
    expect(centre?.part).toBe('main-peak');
    // The held view is h.frame wide and 16/9 as tall on the reel (see sequence.ts).
    const halfW = h.frame / 2;
    const halfH = halfW * (16 / 9);
    const whole = s.glyphs.filter(
      (g) => g.paint === Paint.Ink && Math.abs(g.x - h.x) + g.size / 2 < halfW && Math.abs(g.y - h.y) + g.size / 2 < halfH,
    );
    const shan = whole.filter((g) => g.char === '山');
    // The patch's own 山, set bold, are what the held view is for.
    const crisp = shan.filter((g) => g.bold);
    expect(crisp.length).toBeGreaterThanOrEqual(40);
    expect(shan.length / whole.length).toBeGreaterThanOrEqual(0.9);
    for (const g of whole) expect(g.part).toBe('main-peak');
    // Up close no two of them may stack into 出: one above another they keep clear.
    for (const a of crisp) {
      for (const b of crisp) {
        if (a === b || Math.abs(a.x - b.x) > 0.3 * a.size) continue;
        expect(Math.abs(a.y - b.y)).toBeGreaterThan(0.6 * Math.min(a.size, b.size));
      }
    }
    // The flank's own strokes, under them, are the paler layer they are laid over (積墨).
    const tones = crisp.map((g) => g.tone).sort((a, b) => a - b);
    const mid = tones[tones.length >> 1];
    for (const g of whole) if (!g.bold) expect(g.tone).toBeLessThan(0.85 * mid);
  });

  test('the reel camera never shows anything beyond the painting', () => {
    const seq = buildSequence(scene(seed).landmarks, 1);
    for (let t = 0; t <= DURATION; t += 0.02) {
      const c = seq.cam(t);
      expect(c.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(c.x - c.w * W / 2).toBeGreaterThanOrEqual(-1e-9);
      expect(c.x + c.w * W / 2).toBeLessThanOrEqual(W + 1e-9);
      expect(c.y - c.w * H / 2).toBeGreaterThanOrEqual(-1e-9);
      expect(c.y + c.w * H / 2).toBeLessThanOrEqual(H + 1e-9);
    }
  });

  test('the waterfall streams in pale ink down a bare channel and stays in it', () => {
    const s = scene(seed);
    const falling = s.glyphs.filter((g) => g.anim === Anim.Stream);
    expect(falling.length).toBeGreaterThan(30);
    for (const g of falling) {
      expect(g.element).toBe('waterfall');
      expect(g.paint).toBe(Paint.Ink);
      expect(g.tone).toBeLessThanOrEqual(0.4);
      for (const t of TIMES) {
        const p = pose(g, t, s.landmarks);
        expect(p.y).toBeGreaterThanOrEqual(g.p[1] - 1e-9);
        expect(p.y).toBeLessThanOrEqual(g.p[2] + 1e-9);
      }
    }
  });

  test('glyphs stand upright within 5°, except water, which follows the flow, and scattered moss', () => {
    const free = new Set(['river', 'moss']);
    const limit = (5 * Math.PI) / 180 + 1e-9;
    let checked = 0;
    for (const g of scene(seed).glyphs) {
      if (free.has(g.element)) continue;
      if (Math.abs(g.rot) > limit) throw new Error(`${g.char} (${g.part}) leans ${((g.rot * 180) / Math.PI).toFixed(1)}°`);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });

  test('the packed scene the worker sends holds every glyph, the seal last', () => {
    const s = scene(seed);
    const table = new GlyphTable(packScene(s));
    expect(table.length).toBe(s.glyphs.length + 1);
    const f = Math.fround;
    s.glyphs.forEach((g, i) => {
      const h = table.get(i)!;
      expect([h.char, h.element, h.part, h.anim, h.paint, !!h.bold]).toEqual([g.char, g.element, g.part, g.anim, g.paint, !!g.bold]);
      expect([h.x, h.y, h.size, h.rot, ...h.p, h.tone, h.blur, h.bleed, h.birth, h.depth]).toEqual(
        [g.x, g.y, g.size, g.rot, ...g.p, g.tone, g.blur, g.bleed, g.birth, g.depth].map(f),
      );
    });
    expect(table.get(s.glyphs.length)).toMatchObject({ char: '賴', element: 'seal', paint: Paint.Cinnabar });
  });

  test('hover and tap name nothing off the paper, where the shader clips the ink', () => {
    const s = scene(seed);
    const table = new GlyphTable(packScene(s));
    const slop = 14 / 390; // a finger's slop on a phone at full view, in world units
    const t = 6;
    const offPaper: number[][] = [];
    for (let i = 0; i <= 40; i++) {
      const u = i / 40;
      offPaper.push([-0.002, u * H], [W + 0.002, u * H], [u * W, -0.002], [u * W, H + 0.002]);
    }
    const named = offPaper.filter(([x, y]) => pick(table, s.landmarks, t, 1e6, 1, x, y, slop, s.occ) >= 0);
    expect(named).toEqual([]);
    // Just inside the edge, a glyph that runs off the paper is still found where it shows.
    let edgeHits = 0;
    for (const [x, y] of offPaper) {
      const ix = Math.min(Math.max(x, 0.001), W - 0.001);
      const iy = Math.min(Math.max(y, 0.001), H - 0.001);
      const i = pick(table, s.landmarks, t, 1e6, 1, ix, iy, slop, s.occ);
      if (i >= 0) {
        const g = table.get(i)!;
        const p = pose(g, t, s.landmarks, s.occ);
        const half = g.size / 2 + slop;
        expect(Math.abs(p.x - ix) <= half * 1.5 && Math.abs(p.y - iy) <= half * 1.5).toBe(true);
        edgeHits++;
      }
    }
    expect(edgeHits).toBeGreaterThan(0);
  });
});

describe('composition', () => {
  test('is a pure function of the seed', () => {
    const a = composeScene('determinism');
    const b = composeScene('determinism');
    expect(b).toEqual(a);
    const c = composeScene('determinism-2');
    expect(c.glyphs.length === a.glyphs.length && c.glyphs.every((g, i) => g.x === a.glyphs[i].x)).toBe(false);
  }, 30_000);

  test('the inscription is Wang Wei’s couplet, in two columns read right to left', () => {
    const s = scene(SEEDS[0]);
    const ins = s.glyphs.filter((g) => g.part === 'inscription').sort((a, b) => a.p[0] - b.p[0]);
    expect(ins.map((g) => g.char).join('')).toBe('行到水窮處坐看雲起時');
    const first = ins.slice(0, 5);
    const second = ins.slice(5);
    expect(Math.min(...first.map((g) => g.x))).toBeGreaterThan(Math.max(...second.map((g) => g.x)));
    for (const col of [first, second]) {
      for (let i = 1; i < col.length; i++) expect(col[i].y).toBeGreaterThan(col[i - 1].y);
    }
  });

  test('the bloom lands back to front within the opening', () => {
    const s = scene(SEEDS[0]);
    const mean = (part: string) => {
      const gs = s.glyphs.filter((g) => g.part === part);
      return gs.reduce((a, g) => a + g.birth, 0) / gs.length;
    };
    expect(mean('far-range')).toBeLessThan(mean('main-peak'));
    expect(mean('main-peak')).toBeLessThan(mean('foreground-rock'));
    for (const g of s.glyphs) {
      expect(g.birth).toBeGreaterThanOrEqual(0);
      expect(g.birth).toBeLessThanOrEqual(3);
    }
  });
});
