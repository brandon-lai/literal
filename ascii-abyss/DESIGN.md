---
name: ASCII Abyss
description: >-
  Fifty thousand glowing letters hang at random depths in a black void. From one exact
  viewpoint they line up into a sharp picture; a few degrees away it shears into streaks.
  The cloud is the artifact. The interface is a viewing mark on the gallery floor: a small
  label, an "aligned" readout and a quiet rail of controls, all made of the same letters.
colors:
  primary: "#ff8a3d"
  on-primary: "#07090e"
  void: "#000000"
  plate: "#07090e"
  plate-solid: "#07090e"
  on-plate: "#e1e5eb"
  on-plate-muted: "#a5abb5"
  on-plate-off: "#a5abb5"
  control-hover: "#31363e"
  control-selected: "#31363e"
  on-control-selected: "#f2f3f7"
  control-disabled: "#646973"
  divider: "#31363e"
  aligned: "#ffae7f"
  record: "#ff8a3d"
  focus: "#ff8a3d"
  sheet: "#10141a"
  on-sheet: "#e1e5eb"
  on-sheet-muted: "#a5abb5"
  link: "#ffae7f"
  link-hover: "#fecbae"
  rule: "#31363e"
  button-solid: "#e1e5eb"
  on-button-solid: "#07090e"
  selection: "#e47014"
  scrollbar: "#484d57"
typography:
  title:
    fontFamily: JetBrains Mono
    fontSize: 16px
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: -0.01em
  label:
    fontFamily: JetBrains Mono
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.5
  micro:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
  sheet-title:
    fontFamily: JetBrains Mono
    fontSize: 22px
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: -0.015em
  body:
    fontFamily: system-ui
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.6
rounded:
  control: 8px
  plate: 12px
  sheet: 16px
spacing:
  2xs: 2px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
components:
  page:
    backgroundColor: "{colors.void}"
    textColor: "{colors.on-plate}"
  title-plate:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.on-plate}"
    typography: "{typography.title}"
    rounded: "{rounded.plate}"
    padding: 12px 16px
  hint:
    textColor: "{colors.on-plate-muted}"
    typography: "{typography.micro}"
  readout:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.on-plate-muted}"
    typography: "{typography.micro}"
    rounded: "{rounded.control}"
  readout-aligned:
    textColor: "{colors.aligned}"
  rail:
    backgroundColor: "{colors.plate}"
    rounded: "{rounded.plate}"
    padding: 4px
  tool:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.on-plate}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    size: 44px
  tool-hover:
    backgroundColor: "{colors.control-hover}"
    textColor: "{colors.on-plate}"
  tool-selected:
    backgroundColor: "{colors.control-selected}"
    textColor: "{colors.on-control-selected}"
  tool-disabled:
    textColor: "{colors.control-disabled}"
  glyph-off:
    textColor: "{colors.on-plate-off}"
  rail-divider:
    backgroundColor: "{colors.divider}"
    width: 1px
  record-dot:
    backgroundColor: "{colors.record}"
    size: 8px
  notice:
    backgroundColor: "{colors.plate-solid}"
    textColor: "{colors.on-plate}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: 8px 12px
  notice-error:
    backgroundColor: "{colors.plate-solid}"
    textColor: "{colors.on-plate}"
    typography: "{typography.label}"
    rounded: "{rounded.plate}"
    padding: 4px 4px 4px 12px
  sheet:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.on-sheet}"
    typography: "{typography.body}"
    rounded: "{rounded.sheet}"
    padding: 32px
  sheet-muted:
    textColor: "{colors.on-sheet-muted}"
  sheet-rule:
    backgroundColor: "{colors.rule}"
    height: 1px
  button-solid:
    backgroundColor: "{colors.button-solid}"
    textColor: "{colors.on-button-solid}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: 44px
    padding: 0 16px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
  link:
    textColor: "{colors.link}"
  link-hover:
    textColor: "{colors.link-hover}"
  focus-ring:
    textColor: "{colors.focus}"
  text-selection:
    backgroundColor: "{colors.selection}"
    textColor: "{colors.on-primary}"
  sheet-scrollbar:
    backgroundColor: "{colors.scrollbar}"
    width: 8px
---

# ASCII Abyss

## Mode

**Experience.** The cloud is the artifact and fills the screen edge to edge; the interface
recedes into three small plates at the edges (the label, the readout, the rail) and
gets out of the way entirely in record mode.

## The scene

Someone who has just watched the Reel taps through on a phone, at night, in a dark room,
because that is when Reels get watched. Many of them follow Brandon for watches, so the
first picture they meet is a watch dial, and they will judge it the way they judge a dial
in a macro shot: is the light right, does the case read as steel, are the hands crisp. The
PRD pins the rest: "a pure black void", background `#000`, glowing characters "like dust
in a beam of light". So the page is dark because the PRD says so, not because the category
is.

## The world: an anamorphic installation, viewed from its mark

The mechanism in one sentence: tens of thousands of letters sit at random depths on the
lines of sight from one exact point, so they make a picture from there and nowhere else.

The page this category always ships is a full-bleed three.js canvas with a lil-gui slider
panel in the corner, cyan-on-black neon and a bloom that blows everything out. This one has
no slider panel, no neon and a bloom that keeps the dial's contrast.

Things from the audience's world, by material: the macro shot of a dial on black velvet,
lit from one side (photograph, fabric); the projector beam in a dark cinema with dust
turning in it (light, air); the anamorphic street painting that only works from one spot
(chalk, stone); the gallery installation of threads or rods that resolves into a face from
a mark on the floor (wire, built space); the watchmaker's bench loupe (glass, brass); the
planetarium dome (built space, light). The installation carries the mechanism best,
because walking around one is exactly this: chaos from everywhere, then you find the mark,
step on it, and the picture snaps together. So:

- the void is the **dark room** the installation hangs in, the PRD's pure `#000`;
- the readout is the **floor mark**: it reads "N° off" while you search and lights up
  "aligned" in the seconds hand's orange when you are standing on it;
- the title plate is the **wall label**, small, in the corner, never over the picture
  (see "Layout" below for how that is kept);
- the rail is the **docent's desk**: pick a picture, line up, pause, export;
- the About sheet is the **catalogue entry**.

**Colour posture: restrained, and sampled from the art.** Every colour in the interface
comes from the dial. The neutrals are one ramp, *smoke*, tinted to hue 262°, the dial's
midnight blue, so the plates sit in the same night as the picture. The only accent is
*sweep*, hue 50.5°, sampled from the orange seconds hand: it marks focus, the record dot,
links and the moment of alignment, and covers well under 5% of any view. There are no
status ramps; an error is plain text, not a colour, and it stays until you dismiss it or
put it right, while news fades after 6 s.

**Type: the letters themselves, and one reading face.** JetBrains Mono (OFL), the face the
cloud is built from, sets every label, button and the title, so the interface is made of
the same stuff as the art. The About sheet's running text is the system UI face, because it
is the only place anyone reads more than a line.

**Surfaces: dark glass plates in the dark.** Plates are smoke-950 at 78% over the void, with
a 1 px white 8% ring over a transparent border and a soft drop shadow; no visible borders
except dividers. Notices are the exception: they are the one plate that can land over the
picture, so they are solid smoke-950 (`plate-solid`) and the picture never shows through
their text. Radii are concentric: a 44 px control at 8 px inside a 4 px padded plate
at 12 px; the sheet is 16 px. Icons are Lucide (ISC) on `currentColor` at a 1.75 px stroke,
matched to the 500-weight 13 px labels beside them.

## Layout: the picture never sits under a plate

The interactive frame is fitted around the plates (`src/ui/fit.ts`). On every resize, every
change of picture and every change in a plate's size, the picture's lit box (the cells above
the black cut) is measured against the title, the readout and the rail. A plate that
overlaps the picture's columns pushes it away: down from the title and readout, up from the
rail. The picture shrinks only when the room between the plates is shorter than the
picture, centred in that room and never below 60%. The shift and the zoom move the camera's
view window, not the letters, so the key view stays exact. The Reel frame and record mode
have no plates and are never fitted. At 768 × 1024 the dial moves down 31 px; at 390 and
1440 it does not move. The gate checks that no pixel brighter than 48 of 255 sits under any
plate, for both pictures, at 390, 768 and 1440.

The notices hang 8 px below the lower of the title and readout, and the export note 8 px
above the rail, measured, so a title that wraps to three lines or a rail that wraps to two
rows never covers them.

## The signature

**The snap.** The last few degrees into the key view: streaks that were sliding past each
other suddenly lock into a sharp dial, the bloom settles, and the readout flips to
"aligned" in the seconds hand's orange. In the Reel the camera eases in with a Hermite
curve that covers more angle in its last tenth of a second than in the tenth before it
(17.1° at 10.0 s, 4.5° at 10.55 s, 1.1° at 10.95 s, 0° at 11 s). In the interactive scene
a camera released within 6° of the key (and near its distance) is pulled in the same way,
gently and then all at once, and while dragging the key view is a 0.9° detent you can feel.

## The pictures

Both are drawn in code at the key frame's 1080 × 1920 and must read at 160 × 220 cells, so
every shape is bold and sits on a black keyline: in the cloud a black gap is empty void, and
empty void is the only thing that keeps two shapes apart.

- **The dial** (`src/images/dial.ts`) is original: no name, logo, wordmark or numerals, and
  not modelled on any real watch. A steel case with rounded horn lugs and a fluted crown at
  3; a midnight-blue face that brightens towards the centre, with a sunburst bow tie of
  light along the 3–9 axis; applied steel batons, doubled at 12; sword hands at 10:09; a
  recessed small-seconds sub-dial at 6 whose hand is the page's one orange; a warm brown
  strap. It is the first thing a watch audience meets, so the case reads as steel (a
  gradient and a keyline, not a flat grey) and the hands are crisp from the key view.
- **The tree** (`src/images/tree.ts`): five tiers of fir lit from the left, a gold star,
  baubles, a string of warm lights and two presents.

## The take

The Reel is 20 s at 1080 × 1920 and follows PRD page 7 (`src/camera.ts`):

| time | camera | what you see |
| --- | --- | --- |
| 0–4 s | flies from 3.5° off at distance 10.5 into the cloud (distance 3) | letters stream past |
| 4–10 s | a slow arc through the cloud at distance 3–6, then out to 11.4, 17° off | chaos, with near letters large enough to show their colour |
| 10–11 s | the lock: 17.1° at 10.0 s, 4.5° at 10.55 s, 1.1° at 10.95 s, 0° at 11 s | streaks, then the snap |
| 11–13 s | holds on the key view | the dial, sharp |
| 13–18 s | a slow orbit out to 8.2° | the picture shears into streaks |
| 18–20 s | back to 3.5° off at distance 10.5 | the frame the take opens on |

The take loops: `takePose` wraps time modulo 20 s, so the frame at 20 s is the frame at 0 s
pixel for pixel, and the step across the seam is no bigger than an ordinary frame step.
The loop point sits 3.5° off rather than on the key, so the Reel never opens on the answer.

## Motion

The cloud is the motion. Drift runs in the vertex shader, only along each glyph's own ray,
so from the key view nothing moves; everywhere else the cloud breathes. Interface motion is
small and fast:

- press: `scale: 0.96` over 150 ms `ease-out`, only under `prefers-reduced-motion:
  no-preference`, never on a disabled control;
- the notice fades in over 300 ms with a 4 px settle and fades out in 150 ms; an error
  notice stays until it is dismissed;
- the drop target appears at once, because it answers a drag and must not lag behind it;
- the About sheet and its backdrop fade in over 250 ms and out in 150 ms;
- the readout flips to orange the instant the letters lock, with no transition, because
  the flip is part of the snap; nothing in the interface loops.

Under reduced motion the page opens on a calm still: lined up, drift paused, no frames
drawn until you act. Moving the view still works, but K lines up with a cut instead of a
flight, and every interface transition keeps only its opacity fade.

## Contrast

Measured with the build skill's `contrast.mjs` on the rendered page (it composites what is
actually painted under each run of text). The lowest passing pair is recorded here after
each design pass:

- lowest measured pair: `on-plate-off` #a5abb5, the "A" of the glyph toggle while 字 is
  pressed, on `control-selected` #31363e, **5.26:1** (1440 and 390 px; the interactive
  page, the About sheet open, an error notice with Chinese characters on, and the no-WebGL
  fallback all pass with 0 failing pairs). The About sheet's muted text measures 7.99:1 and
  the error notice's text 15.75:1 on its solid plate.
- the plates over the canvas cannot be measured from the DOM (the cloud under them changes
  every frame), so their worst case is computed instead: the 78% smoke-950 plate over pure
  white glyphs gives `on-plate-muted` and `on-plate-off` (#a5abb5) **4.56:1**, `on-plate`
  8.3:1 and the orange readout 5.8:1. Over the void the same muted text measures 9.09:1.
- the glyph set not in use is `on-plate-off`, not the disabled colour: the first pass
  measured the disabled smoke-500 at 3.81:1 there.

## Conventions and known checker results

- Hover styles live under `@media (hover: hover)`, so a tap never leaves a stuck hover.
- Toggles carry `aria-pressed` and show it with a fill, not colour alone: the three picture
  buttons and the glyph toggle, whose pressed state fills like a selected picture and lights
  字 over a dimmed A. Actions do not: Line up, Pause or Play drift and Export or Stop change
  their names instead.
- Line up has a visible label, because the crosshair alone did not say what it does. While
  the scene has keyboard focus the title's hint changes from "Drag to turn" to the keys:
  arrows turn, + and − fly, K lines up. These single-key shortcuts work only while the scene
  has focus (WCAG 2.1.4), so the button carries no `aria-keyshortcuts`, which would
  advertise K from anywhere; the scene's description lists the keys.
- While a Reel records, every control except Stop is `inert`, the title and readout are
  hidden, and the frame is scaled and centred in the room above the rail, so Stop never
  covers the preview; all of it comes back when the recording ends or stops, or when the
  recorder fails to start, which is said as an error.
- Errors keep their place and carry a 44 px Dismiss button, nested like the rail (4 px
  around an 8 px control in a 12 px plate). Dismiss hands focus back to the scene. A
  successful rebuild or a new export clears an error; news fades after 6 s.
- The plate fill is translucent on purpose (78% with an 8 px backdrop blur): the cloud
  glows faintly through the label and rail the way a lit room shows through a museum's
  glass label. Text on it is measured on the rendered page, over the cloud.
- No `transition: all` anywhere; every transition names its properties.
- sloplint (`--scope app`) passes with these on the record:
  - gate 7b (pure black surface) and gate 22 (zero-chroma neutral) are waived in the
    stamp at the top of `app.css`: `--void` is the PRD's `#000`, and the Reel frame and
    the fog both fade into it, so it cannot carry the smoke tint. Every other neutral is
    tinted toward 262°;
  - gates 26a and 26b on `index.html` (no focus, active or disabled styling) are a false
    positive: this is a Vite shell whose stylesheets are imported by `src/main.ts`, which
    sloplint does not follow. The same shell with both stylesheets inlined passes them.
- The motion scan (transitions-agent 0.11.2) scores 96. Its four "off-scale" notes ask the
  About sheet, and the close buttons it groups with it, for 400 ms in and 350 ms out; this
  build keeps 250 ms in and 150 ms out for the sheet and a 150 ms press for the buttons,
  because interface motion stays at or under 300 ms and exits are faster than enters. Its
  "ease" note on `.sheet[open]` is the inherited token curve, which it cannot see.
