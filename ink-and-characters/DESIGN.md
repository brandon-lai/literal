---
name: Ink and Characters
description: >-
  A generated shan shui landscape in which every line is drawn in Chinese characters for
  what it shows, over soft washes of ink and colour. The painting is the artifact; the interface is the scroll gallery around it: a dim
  wall, a wall label, a dictionary slip that names any mark, and a quiet rail of controls.
colors:
  primary: "#ed8c82"
  primary-on-paper: "#9c1a1b"
  primary-on-paper-hover: "#7c1213"
  seal: "#b22222"
  paper: "#f2ead8"
  ink: "#111111"
  card: "#f9f5ee"
  text: "#100f0c"
  text-muted: "#5e5a53"
  rule: "#dfd8c9"
  wall: "#1b1915"
  plate: "#2c2a25"
  plate-hover: "#403d37"
  on-wall: "#f2ead8"
  on-wall-muted: "#c3bdb0"
  disabled: "#5e5a53"
  selection: "#f7ccc6"
  scrollbar: "#9d988d"
typography:
  wall-title:
    fontFamily: LXGW WenKai TC
    fontSize: 28px
    fontWeight: 400
    lineHeight: 1.15
  sheet-title:
    fontFamily: LXGW WenKai TC
    fontSize: 32px
    fontWeight: 400
    lineHeight: 1.15
  card-glyph:
    fontFamily: LXGW WenKai TC
    fontSize: 56px
    fontWeight: 400
    lineHeight: 1
  heading:
    fontFamily: system-ui
    fontSize: 16px
    fontWeight: 700
    lineHeight: 1.35
  body:
    fontFamily: system-ui
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: system-ui
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.4
rounded:
  label: 2px
  sheet: 4px
  tip: 6px
  control: 8px
  plate: 12px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 40px
  3xl: 64px
components:
  page:
    backgroundColor: "{colors.wall}"
    textColor: "{colors.on-wall}"
  wall-label:
    textColor: "{colors.on-wall}"
    typography: "{typography.body}"
    width: 260px
  wall-label-meta:
    textColor: "{colors.on-wall-muted}"
    typography: "{typography.label}"
  toolbar:
    backgroundColor: "{colors.plate}"
    rounded: "{rounded.plate}"
    padding: 4px
  tool:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.on-wall-muted}"
    rounded: "{rounded.control}"
    size: 44px
  tool-hover:
    backgroundColor: "{colors.plate-hover}"
    textColor: "{colors.on-wall}"
  tool-disabled:
    textColor: "{colors.disabled}"
  tool-divider:
    backgroundColor: "{colors.plate-hover}"
    width: 1px
  tooltip:
    backgroundColor: "{colors.text}"
    textColor: "{colors.on-wall}"
    rounded: "{rounded.tip}"
    typography: "{typography.label}"
    padding: 4px 8px
  dictionary-slip:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.label}"
    padding: 12px 16px
  sheet:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.sheet}"
    padding: 40px
  sheet-rule:
    backgroundColor: "{colors.rule}"
    height: 1px
  button-ink:
    backgroundColor: "{colors.text}"
    textColor: "{colors.card}"
    rounded: "{rounded.control}"
    typography: "{typography.label}"
    height: 44px
    padding: 0 16px
  link:
    textColor: "{colors.primary-on-paper}"
  link-hover:
    textColor: "{colors.primary-on-paper-hover}"
  focus-on-wall:
    textColor: "{colors.primary}"
  focus-on-paper:
    textColor: "{colors.primary-on-paper}"
  painting:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
  seal:
    backgroundColor: "{colors.seal}"
    textColor: "{colors.card}"
    rounded: "{rounded.label}"
  slip-meta:
    textColor: "{colors.text-muted}"
    typography: "{typography.label}"
  text-selection:
    backgroundColor: "{colors.selection}"
    textColor: "{colors.text}"
  sheet-scrollbar:
    backgroundColor: "{colors.scrollbar}"
    width: 8px
---

# Ink and Characters

## The scene

Someone who has just watched the Reel taps through on their phone, usually in the evening
with the room lights low; on a laptop they lean in to read. They came for the painting and
for one moment: the zoom that shows a mountain is the character 山. So the painting is the
brightest thing on the screen, and the interface around it is a dim, warm wall, the way a
museum shows scrolls in a gallery kept at low light. Dark around the paper, because the
paper is the light.

## The world: a scroll gallery

The mechanism in one sentence: every line of a landscape is drawn in Chinese characters,
each the word for what it shows, and you lean in to read it. Only the soft washes under the
lines, the paper and the seal's border are not characters.

The page this category always ships is a full-bleed canvas with a glassy slider panel in a
corner and a dice button. This one doesn't.

The audience's world, by material: the hanging scroll's silk mounting and wooden roller
(textile, wood); the scroll gallery at low light, with the wall label beside the work (built
space, print); the pocket dictionary entry, a big character with its readings (paper); the
seal stone and its cinnabar paste (stone); the inkstone and stick (stone); the colophons
later owners wrote on the mount (ink). The gallery carries the mechanism best, because
looking at a scroll there is exactly this: step back for the whole, step in to read the
brushwork. So:

- the page is the **wall**, a warm charcoal of the paper's own hue;
- the title block is the **wall label**, beside the scroll where a museum hangs it;
- naming a mark opens a **dictionary slip**, a card-stock label with the character large;
- the About sheet is the **catalogue entry**, printed on the same card stock;
- the controls are a small **rail** on a slightly raised plate, out of the painting's way.

The PRD pins three materials: paper `#F2EAD8`, ink from `#111`, seal red `#B22222`. They are
the painting's own and appear in the interface only where the interface is made of the
same stuff (labels are paper, the seal is cinnabar).

- **Colour posture: restrained.** All the colour is in the painting. The chrome is
  the wall and its labels; one accent, cinnabar, the seal's red, marks focus and links,
  well under 5% of any view.
- **Type: one brush face, one system face.** LXGW WenKai TC is a regular-script (kai)
  face, the hand a calligrapher writes labels in. It sets the title, the dictionary slip's
  character and every Chinese character in the interface, and it is the face the painting
  itself is drawn in, so the slip shows the exact mark you pointed at. Running text and
  labels are the system UI face: they are the gallery's printed matter and should read
  without being noticed.
- **Surfaces: printed labels on a wall.** Paper labels carry a two-layer floating shadow over
  a transparent border and almost square corners (2 px, 4 px for the sheet), because they
  are cut card. The control rail is the one raised surface on the wall, with a faint light
  ring, since shadows vanish on a dark wall.
- **Motion: the painting moves, the interface doesn't.** Mist drifts and water shimmers;
  the interface only fades. The one authored moment is the painting's own bloom from back
  to front when it loads.

**Mirror test.** A neighbouring PRD for a Chinese ink piece would land on cream, black and a
red seal too, because the brief pins them. It would also, by reflex, print the whole page on
paper with a serif heading and a red accent, the "cream paper" look. The decision that
differs: here paper is only ever the painting and the labels, and everything else is the
gallery wall. The scroll hangs; it is not the page.

## The signature

The zoom into 山. At full view the main peak is a dark mountain with texture strokes; zoom
into the shaded rock beside the falls and the strokes open into a field of 山, a few dozen
of them filling the screen, each crisp up to 256 times. Point at one and the dictionary
slip names it: mountain, shān, saan1. The favicon is the same idea at 16 px: 山
cut white into a cinnabar seal.

The field must not show at full view, or the reveal is given away. Its 山 are set bold,
along the flank's own texture strokes and over a thinned layer of them (積墨, ink built up
in layers). They are matched to the flank cell by cell, so the drawing reads the same until
the camera arrives. Characters overprint on purpose throughout the painting, as brushstrokes
do: heavy texture strokes, outlines, needle clumps and moss dots pack closer than one
character's width. The one overlap never allowed is a 山 directly above another in the held
frame, where the pair would read as 出.

## Colour

Ramps are OKLCH, built with culori and held to one hue each: `paper` at 86.9°, the hue of
the PRD's paper, and `cinnabar` at 26.8°, the hue of the PRD's seal red. The paper ramp
runs from card stock (L 97%) through the PRD paper (L 93.9%) to the wall (L 21.5%) and the
text ink (L 17%). The accent ramp has the steps a role uses: 200 for text selection, 300
for focus on the wall, 500 for the seal, 600 and 700 for focus and links on paper.
Semantic tokens point at ramp steps, and rules use only semantic tokens. The renderer's
surround colour (`src/render/palette.ts`) mirrors `--wall`.

Measured pairs (WCAG 2.x, computed from the tokens with culori and re-measured in the
browser with `contrast.mjs`): text on card stock 17.6:1, light text on the wall 14.6:1 and
on the rail 12.0:1, muted wall text 7.7:1 on the rail, muted text on card stock 6.3:1,
cinnabar focus on the wall 7.2:1 and on a hovered tool 4.5:1, cinnabar-600 links and focus
on card stock 7.5:1, and the focus band over the painting's paper 6.8:1. **Lowest text
pair: muted text on the table rule, 4.83:1.** Disabled tools drop to `--tool-disabled`,
which is deliberately below 3:1 and is paired with `aria-disabled`.

The painting's own colour is in its washes, which lie under the characters and never carry
a line or an edge. Three palettes share one drawing and switch with `?palette=`
(`src/render/palette.ts`):

- **A, ink alone (水墨):** greys of the same ink.
- **B, light colour (淺絳):** ochre `#c9a26c` and burnt sienna `#a8754a` on the rock, indigo
  `#5d7386` in the distance and the foliage.
- **C, blue-green (青綠):** malachite `#5fa08a` grading to azurite `#3d6e9e` up the peaks,
  ochre `#c49a5a` at their feet, and a cool `#4f8a86` for distance, water and needles, after
  *A Thousand Li of Rivers and Mountains*.

C ships as the default while Brandon chooses between them. Every palette shares the warm ink wash
`#3b3936`. Each pigment glazes: it multiplies over the paper and the washes under it, the
way thin watercolour does. The wall label's medium line follows the palette, for example
"Ink and mineral colour on paper" for C, and `?wash=0` shows the characters alone.

## Type

WenKai TC is self-hosted as a 219-character subset (the scene's characters, the inscription, the
seal, punctuation, ASCII and the pinyin tone letters) under the SIL Open Font License 1.1,
whose text ships at `/ink/OFL.txt`. Weights are 400 and 700, the system face's two
extremes; WenKai appears at 400 only. Body is 16 px at 1.55, labels 14 px. Headings in the
catalogue sheet are the system face at 700, one size, sentence case. No tracked capitals
anywhere. Pinyin and Jyutping are set in the system face so the tone marks and digits stay
plain.

## Layout

The painting is fitted inside margins at full view, so nothing covers it until you zoom:
32 px at the sides and 72 px top and bottom on wide screens, edge to edge with 68 px above
and below on phones, plus the device's safe-area insets. The rail sits centred in the
bottom margin. Where the wall beside the scroll is wide enough (320 px or more), the wall
label hangs to the right of it with its foot level with the scroll's bottom edge, the way
a museum hangs one, as long as it is no taller than the scroll and its longest word fits.
Otherwise it sits in the top margin, starting at the scroll's left edge, and shortens to
the title and one line, centred in the margin with at least 14 px of wall above and below
it so it reads as a label on the wall and not as part of the scroll's edge. A larger
default text size or a zoomed-in browser can make it taller than that. Then it first takes
the page's full width, where it wraps least, and only if it still doesn't fit do the top
and bottom margins grow to hold it. The painting gives up only that much room. In About,
the dictionary's headings break at a soft hyphen when its box is too narrow for them
whole, so the table fits a 320 px screen; it scrolls sideways in its own box only when it
still can't fit, and only then joins the tab order.
Under its title, About lists what else it holds, This painting · The characters · Sources,
as links that scroll the sheet to each heading and move focus there without touching the
address. That is the cue that more lies below. It doesn't depend on a scrollbar, which
macOS, iOS and Android hide until you scroll, or on where the sheet's lower edge happens to
cut the text. The foot, with its Close button, sticks to the bottom of the sheet, and its
ruled top shows only while there is more below, so the opening view and the end look
different. On a window under 420 px tall the pinned foot would cover a third of the sheet,
so there it sits at the end, after the text. Zooming in is stepping close, so the label
fades away and the rail floats over the paper on its own plate. The one thing allowed over
the painting at full view is the notice line above the rail. It says why an action did
nothing and leaves after 6 s, or says "Painting a new landscape…" for as long as a new
painting takes. The status region says the same to a screen reader.

## Controls

The rail is one tab stop with roving focus (arrow keys, Home and End). Six tools in three
groups: zoom out, zoom in and whole painting; pause or play motion; new painting and about.
Each is a 44 px target with a Lucide icon at a 1.75 px stroke on `currentColor`, an
`aria-label`, and a tooltip that shows the same words on hover (after 600 ms, then instantly
along the rail) and at once on keyboard focus. Zoom tools disable themselves at the limits.
Press scales to 0.96 over 150 ms under `prefers-reduced-motion: no-preference`. The pause
tool swaps its icon with better-ui's cross-fade and its name with it, so what it says is
what it does. A new painting takes one to two seconds to compose, so New painting answers at
once: the old painting dims to 55%, the notice line says "Painting a new landscape…", the
tool turns `aria-disabled` with its icon turning slowly (motion-safe only), and the status
region announces the start and then the result.

The painting is the first tab stop and the rail the second. The canvas fills the window,
so the painting's focus ring is drawn on a layer above it
(`.viewport:focus-visible::after`). That layer is inset to the painting's edges on screen,
clamped to the window, which the page publishes as `--ring-inset` whenever the camera moves.
So at full view the ring frames the painting, and zoomed in it follows the paper out to the
window's edge, reaching it only where the paper does. Its outer 2 px band
is light cinnabar, which shows against the wall, and the 2 px inside it are dark cinnabar,
which show on the paper.

The dictionary slip hangs beside the mark it names, 16 px clear of the glyph's box as
drawn (moved and turned), on the side the pointer came from, so a sweep across the painting
never runs into it: moving right, it hangs to the left; moving down, above; with no motion
yet, to the right. When that side has no room it takes the next. It never covers the
character it describes, however far you have zoomed, and it holds still while the pointer
moves within one mark. A mouse can move onto the slip and rest there to read it (WCAG
1.4.13): once the pointer has rested on a mark for 200 ms, or clicked it, and while it heads
for the slip inside the hull of the point where it left the mark and the slip's box, the
marks it crosses don't take over; turning away, or resting short of the slip for 300 ms,
lets it go. A wheel or trackpad pinch over the slip still zooms the painting. Escape closes
the slip wherever focus is, and it stays closed until the pointer reaches another mark. On
touch, a tap shows the slip and a double tap zooms in two times about that point, the
one-finger way to move as well as the buttons.

## Motion values

- Hover and colour: 150 ms `ease-out`, background and colour only.
- Press: `scale` 0.96, 150 ms `ease-out`, motion-safe only.
- Icon swap: 300 ms `cubic-bezier(0.2, 0, 0, 1)`, scale 0.25 to 1 and 4 px blur, motion-safe;
  opacity for everyone.
- Wall label away on zoom: opacity 150 ms, back 300 ms.
- Catalogue sheet: 250 ms in, 150 ms out, opacity for everyone plus a 0.96 scale when
  motion is welcome.
- New painting composing: the old painting dims to 0.55 opacity over 150 ms `ease-out` and
  comes back the same way, for everyone, since it is only a fade. The tool's icon turns once
  per 1.2 s (`--dur-spin`), motion-safe only; the greyed `aria-disabled` state, the notice
  and the status message carry it otherwise.
- The painting's camera eases over 260 ms for button and key steps, and jumps when motion is
  reduced. The painting under reduced motion is a still: mist and water stop at a chosen
  moment and the bloom is skipped.

## Known lint waivers

- sloplint gate 20 (no hallmark stamp) is hallmark bookkeeping and does not apply.
- sloplint gate 22 is waived in `tokens.css` for `--painting-ink` alone: it is the PRD's
  neutral ink, `#111111`, the one ink the renderer paints with, so the dictionary's sample
  characters match the painting. Every UI neutral is tinted to the paper hue.
- sloplint gates 26a and 26b on `index.html`: this is a Vite shell whose stylesheets are
  imported by `src/main.ts`, which sloplint does not follow. The same shell linted with
  `tokens.css` and `app.css` linked passes both; the focus, press and disabled states are
  in `app.css`.
- transitions-agent 0.11.2 scores the motion 95 of 100. It suggests its panel-reveal recipe
  for the catalogue sheet (400 ms in, 350 ms out). Dismissed: better-ui keeps UI motion at 300 ms or less and exits at 150 ms.
  Its reading of the sheet's easing as `ease` is the `--ease-out` token, which it does not
  resolve.
- The build skill's keyboard probe reports `ring:false` at the painting's tab stop, because it
  reads the focused element's own outline and shadow. The painting's ring is on its `::after`
  layer, above the canvas, and shows in every keyboard capture.
