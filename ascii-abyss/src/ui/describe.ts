import type { Grid } from '../cloud';
import type { GlyphSet } from '../atlas';
import { drawDial } from '../images/dial';
import { drawTree } from '../images/tree';

export type PictureKey = 'dial' | 'tree';

export interface Picture {
  name: string;
  /** What the picture shows, for the text alternative and the lock announcement. */
  spoken: string;
  draw: () => Grid;
}

export const PICTURES: Record<PictureKey, Picture> = {
  dial: {
    name: 'Watch dial',
    spoken:
      'The letters form a watch dial: a midnight-blue sunburst face in a polished steel case, silver hour batons with a double one at twelve, sword hands at ten past ten, and a small seconds dial above six with an orange hand.',
    draw: drawDial,
  },
  tree: {
    name: 'Christmas tree',
    spoken:
      'The letters form a Christmas tree: five tiers of green branches hung with warm lights and coloured baubles, a gold star on top and two wrapped presents at its foot.',
    draw: drawTree,
  },
};

export const YOURS = {
  name: 'Your image',
  spoken: 'The letters form the image you chose, brighter and denser where it is light.',
};

export function spokenFor(picture: PictureKey | 'yours'): string {
  return picture === 'yours' ? YOURS.spoken : PICTURES[picture].spoken;
}

export function nameFor(picture: PictureKey | 'yours'): string {
  return picture === 'yours' ? YOURS.name : PICTURES[picture].name;
}

/** The whole scene in words, kept up to date for screen readers. */
export function describe(picture: PictureKey | 'yours', set: GlyphSet, count: number): string {
  const letters = set === 'cjk' ? 'Chinese characters' : 'letters and symbols';
  const n = Math.round(count / 1000) * 1000;
  return (
    `A black void full of about ${n.toLocaleString('en')} glowing ${letters}, scattered at different depths like dust in a beam of light. ` +
    `From almost every angle they are chaos. From one exact viewpoint they line up into a picture. ${spokenFor(picture)} ` +
    'Away from that viewpoint the picture shears into long streaks and shows its depth.'
  );
}
