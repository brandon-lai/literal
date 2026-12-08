---
name: literal
description: >-
  The index of the literal demos: a dark lobby that lists each piece with a picture, one
  line on what it is, and where it runs. It points at the work and gets out of the way.
colors:
  primary: "#f2ead8"
  wall: "#1b1915"
  on-wall: "#f2ead8"
  on-wall-muted: "#c3bdb0"
  rule: "#403d37"
  plate: "#2c2a25"
typography:
  title:
    fontFamily: ui-monospace
    fontSize: 56px
    fontWeight: 400
    lineHeight: 1.05
  entry-title:
    fontFamily: system-ui
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: system-ui
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.55
  meta:
    fontFamily: system-ui
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.4
rounded:
  thumb: 4px
  focus: 8px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 40px
  2xl: 64px
components:
  page:
    backgroundColor: "{colors.wall}"
    textColor: "{colors.on-wall}"
    typography: "{typography.body}"
  title:
    textColor: "{colors.on-wall}"
    typography: "{typography.title}"
  lede:
    textColor: "{colors.on-wall-muted}"
    typography: "{typography.body}"
  entry:
    textColor: "{colors.on-wall}"
    padding: 24px
  entry-title:
    textColor: "{colors.on-wall}"
    typography: "{typography.entry-title}"
  entry-meta:
    textColor: "{colors.on-wall-muted}"
    typography: "{typography.meta}"
  entry-thumb:
    backgroundColor: "{colors.plate}"
    rounded: "{rounded.thumb}"
    width: 120px
    height: 150px
  divider:
    backgroundColor: "{colors.rule}"
    height: 1px
  focus-ring:
    textColor: "{colors.primary}"
    rounded: "{rounded.focus}"
---

# literal: the index

## Scene

Someone saw one of the Reels and typed the address into a phone, or followed a link from
the repo. They want to find the piece they saw and open it. Each demo carries its own world
(a terminal, a scroll gallery, a black void), so the index stays neutral: the warm charcoal
of the Ink gallery's wall, with nothing on it but the work.

## Direction

- **World:** a lobby directory. The name, one sentence on what the set is, then a list.
  Each entry is a picture of the piece, its title, one line on what it does and where it
  runs.
- **Mirror test:** no hero, no tagline, no feature grid. A stranger should see three things:
  what this is, what is here, where each one runs.
- **Signature:** the name set in monospace, the one nod to text art; everything else is
  plain system type.
- **Colour:** restrained to the wall ramp of `ink-and-characters/DESIGN.md` (paper-100 on
  paper-900). No accent: the pictures carry the colour, so `primary` is the paper text
  colour itself, used for links and the focus ring.
- **Type:** `ui-monospace` for the name only; `system-ui` for everything else, weights 400
  and 700. Chinese characters in descriptions fall back to the system's CJK face.

## Layout

One column, at most 40rem, left aligned, with a generous top margin. Entries sit between
hairline rules; the thumbnail is 120 × 150 (88 × 110 under 480px). The whole entry is
clickable through a stretched link on its title, so screen readers hear the title alone.

## Measured pairs

| Pair | Ratio |
| --- | --- |
| on-wall on wall | 14.63 |
| on-wall-muted on wall | 9.38 |
| focus ring (on-wall) on wall | 14.63 |

## Pages

- `/` lists only what exists. A demo appears here once its gate has passed.
- `/404.html` is served for any missing path: what happened, and a link back to the list.
  It uses absolute URLs so it renders at any depth.

## Motion

None beyond a 150ms colour change on hover, under `(hover: hover)`. A pressed link dims to
`on-wall-muted` while it is held, with no movement.

## Known lint notes

- sloplint gate 20 (no hallmark stamp) is hallmark bookkeeping and does not apply.
- sloplint resolves the root-absolute `/site.css` against the filesystem root, so it reports
  gate 26a on both pages. A copy linked as `site.css` passes. The pages keep the absolute
  link because `404.html` is served at any depth.
