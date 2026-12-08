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

  /** Show the card for a glyph next to a point in CSS pixels, kept inside the bounds. */
  show(info: CardInfo, x: number, y: number, bounds: DOMRect): void {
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
    const gap = 18;
    let left = x + gap;
    let top = y + gap;
    if (left + w > bounds.right - 8) left = x - gap - w;
    if (top + h > bounds.bottom - 8) top = y - gap - h;
    left = Math.max(bounds.left + 8, Math.min(left, bounds.right - w - 8));
    top = Math.max(bounds.top + 8, Math.min(top, bounds.bottom - h - 8));
    this.el.style.translate = `${Math.round(left)}px ${Math.round(top)}px`;
  }

  hide(): void {
    this.shown = null;
    this.el.hidden = true;
  }
}
