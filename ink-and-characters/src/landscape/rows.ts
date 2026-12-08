import dictionary from '../data/dictionary.json';
import type { Rng } from './rng';
import type { ElementId } from './types';

const ROWS = new Map<ElementId, string[]>();
for (const el of dictionary.elements) ROWS.set(el.id as ElementId, [el.primary, ...el.variants]);
ROWS.set('inscription', [...new Set(dictionary.inscription.lines.join(''))]);

export const SHIMMER: readonly string[] = dictionary.shimmer;

export function rowOf(el: ElementId): readonly string[] {
  const row = ROWS.get(el);
  if (!row) throw new Error(`no dictionary row for ${el}`);
  return row;
}

/** Picks from an element's row: the primary with probability `primary`, else a variant. */
export function chooser(el: ElementId, primary: number): (rng: Rng) => string {
  const row = rowOf(el);
  return (rng) => (row.length === 1 || rng.next() < primary ? row[0] : row[1 + rng.int(row.length - 1)]);
}

/** Picks one character from weighted options. */
export function weighted(options: ReadonlyArray<readonly [string, number]>): (rng: Rng) => string {
  return (rng) => rng.weighted(options);
}
