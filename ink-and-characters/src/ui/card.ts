import readingsData from '../data/readings.json';
import { PART_LABEL } from './describe';

interface Reading {
  pinyin: string;
  jyutping: string;
  meaning: string;
}

const readings = readingsData.readings as Record<string, Reading>;

export interface CardInfo {
  char: string;
  part: string;
}

export function readingOf(char: string): Reading | undefined {
  return readings[char];
}

/** One sentence for the status region, so a tap or Enter is heard as well as seen. */
export function announcement({ char, part }: CardInfo): string {
  const r = readings[char];
  if (!r) return char;
  return `${char}, ${r.meaning}. Mandarin ${r.pinyin}, Cantonese ${r.jyutping}. ${PART_LABEL[part] ?? ''}`.trim();
}

/** The floating card that names a glyph: the character, its meaning, both readings, and where it is. */
export class Card {
  private el: HTMLElement;
  private glyph: HTMLElement;
  private meaning: HTMLElement;
  private pinyin: HTMLElement;
  private jyutping: HTMLElement;
  private where: HTMLElement;
  private shown: CardInfo | null = null;

  constructor(el: HTMLElement) {
    this.el = el;
    this.glyph = el.querySelector('[data-card=glyph]')!;
    this.meaning = el.querySelector('[data-card=meaning]')!;
    this.pinyin = el.querySelector('[data-card=pinyin]')!;
    this.jyutping = el.querySelector('[data-card=jyutping]')!;
    this.where = el.querySelector('[data-card=where]')!;
  }

  get info(): CardInfo | null {
    return this.shown;
  }

  /**
   * Show the card for a glyph beside its box on screen (centre and half-size in CSS pixels),
   * so it never covers the character it names: to the right, else left, below, above.
   */
  show(info: CardInfo, at: { x: number; y: number; r: number }, bounds: DOMRect): void {
    const r = readings[info.char];
    if (!r) return this.hide();
    if (!this.shown || this.shown.char !== info.char || this.shown.part !== info.part) {
      this.glyph.textContent = info.char;
      this.meaning.textContent = r.meaning;
      this.pinyin.textContent = r.pinyin;
      this.jyutping.textContent = r.jyutping;
      this.where.textContent = PART_LABEL[info.part] ?? '';
    }
    this.shown = info;
    this.el.hidden = false;
    const w = this.el.offsetWidth;
    const h = this.el.offsetHeight;
    // 16 px clears a mouse arrow whose hotspot is on the glyph's edge.
    const gap = 16;
    const m = 8;
    const clampX = (l: number) => Math.max(bounds.left + m, Math.min(l, bounds.right - w - m));
    const clampY = (t: number) => Math.max(bounds.top + m, Math.min(t, bounds.bottom - h - m));
    const fits = ([l, t]: [number, number]) =>
      l >= bounds.left + m && l + w <= bounds.right - m && t >= bounds.top + m && t + h <= bounds.bottom - m;
    const beside = clampY(at.y - h / 2);
    const across = clampX(at.x - w / 2);
    const below: [number, number] = [across, at.y + at.r + gap];
    const spots: [number, number][] = [
      [at.x + at.r + gap, beside],
      [at.x - at.r - gap - w, beside],
      below,
      [across, at.y - at.r - gap - h],
    ];
    const [left, top] = spots.find(fits) ?? [below[0], clampY(below[1])];
    this.el.style.translate = `${Math.round(left)}px ${Math.round(top)}px`;
  }

  hide(): void {
    this.shown = null;
    this.el.hidden = true;
  }
}
