import dictionary from '../data/dictionary.json';
import type { ElementId } from '../landscape/types';

export const PART_LABEL: Record<string, string> = {
  'main-peak': 'Main peak',
  'far-range': 'Distant mountains',
  'foreground-rock': 'Foreground rocks',
  bank: 'Riverbank rocks',
  'waterfall-rock': 'Rock beside the falls',
  pine: 'Pines',
  grove: 'Grove on the bank',
  foliage: 'Foliage',
  moss: 'Moss',
  river: 'River',
  waterfall: 'Waterfall',
  pool: 'Pool below the falls',
  mist: 'Mist',
  cloud: 'Clouds',
  moon: 'Moon',
  bird: 'Birds',
  boat: 'Boat',
  fisherman: 'Fisherman',
  pavilion: 'Pavilion',
  inscription: 'Inscription, a couplet by Wang Wei',
  seal: 'Seal, the surname 賴',
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const zh = (s: string) => `<span lang="zh-Hant">${esc(s)}</span>`;

function row(id: ElementId): string {
  const e = dictionary.elements.find((x) => x.id === id);
  if (!e) return '';
  const all = [e.primary, ...e.variants].map(zh);
  return all.length === 1 ? all[0] : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
}

/** Groups digits in threes. Not `toLocaleString`: its first call starts ICU, about 5 ms, just as a painting arrives. */
export const grouped = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * The painting in words, for the canvas's text alternative. It is written once at boot, and its count of
 * characters (the seal's included) sits in a `[data-count]` span, so a new painting only changes that number.
 */
export function describeHtml(count: string): string {
  const ins = dictionary.inscription;
  return [
    `A tall ink landscape in the shan shui tradition. Every line in it is drawn in small Chinese characters, <span data-count>${esc(count)}</span> of them, over soft washes.`,
    `A main peak of ${row('mountain')} rises in the upper middle, darker than the paler ranges of the same characters behind it.`,
    `A waterfall of ${row('waterfall')} drops from the peak into a river of ${row('river')} that winds toward the foreground,`,
    `past rocks of ${row('cliff')} where pines of ${row('pine')} cling, dotted with moss of ${row('moss')}.`,
    `A pavilion, ${row('pavilion')}, stands on a ledge, and a boat, ${row('boat')}, carries a fisherman, ${row('fisherman')}.`,
    `Bands of mist, ${row('mist')}, and clouds, ${row('cloud')}, drift between the layers under a moon, ${row('moon')}, with a few birds, ${row('bird')}.`,
    `In the top right a column reads ${zh(ins.lines.join(' '))}, from ${esc(ins.author)}: “${esc(ins.translation)}”`,
    `A red seal, ${zh('賴')}, is stamped beside it.`,
  ].join(' ');
}
