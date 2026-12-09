# ASCII Abyss

About fifty thousand glowing letters hang at random depths in a black void. From almost every angle they're a drifting cloud of characters. From one exact viewpoint every letter lines up, and the cloud becomes a sharp picture: an original watch dial, a Christmas tree, or any image you drop on the page. Step a few degrees aside and the picture shears into streaks, because every letter is at a different distance.

**Live:** [literalart.vercel.app/abyss](https://literalart.vercel.app/abyss/)

<p>
<img src="docs/dial.jpg" width="49%" alt="The key view at 12 seconds into the take: glowing letters on black line up into a watch dial. It has a midnight-blue sunburst face, silver batons with a double baton at 12, silver sword hands at ten past ten, a small seconds dial at 6 with an orange hand, a polished steel case with rounded lugs and a crown, and a brown leather strap fading into the dark.">
<img src="docs/off-15.jpg" width="49%" alt="The same letters seen 15 degrees to the right of the key view: a wide, ragged band of white, blue and brown specks with no shape in it, and a few larger letters drifting in the dark around it.">
</p>

## Run it

```sh
npm install
npm run dev        # http://localhost:5230/
```

You need Node 22. `npm test` runs the unit tests, and `npm run build` type-checks and builds `dist/` for the path `/abyss/`. To build the whole site the way Vercel does, run `npm run build` in the repo root. It builds each web demo and assembles them with the index page and the 404 into the root `dist/`.

The page loads nothing but its own files: the two glyph atlases, the interface font and a still image are all bundled. There is no CDN, font service or analytics. A dropped image is read in the browser and never uploaded.

| Address | What you get |
| --- | --- |
| `/abyss/` | The cloud, seen from about 25° off the key view, to turn, fly through and line up. |
| `?record=1` | Record mode. No interface; the 20-second take plays from the start and then loops, with the fixed seed `abyss`. R or Space starts the take again. |
| `?frame=reel` | A drawing buffer of exactly 1080×1920, shown at 1080/devicePixelRatio CSS pixels: 540×960 on a 2× display, so a screen recording is 1:1. In a window too small for that, it's scaled down to fit, and the buffer stays 1080×1920. Works with or without `?record=1`. |
| `?seed=…` | Any string. The same seed always builds the same cloud: the same depths, drift and strays. |
| `?t=…` | Draws that exact time and stops. In record mode, it's the time in the take. |
| `?picture=dial` or `tree` | The hidden picture. `dial` is the default. |
| `?glyphs=cjk` | The Chinese characters from [Ink and Characters](../ink-and-characters/) instead of the ASCII ramp. |

For frame comparisons, `window.__abyss.renderAt(t)` draws time `t` and returns `1080x1920:<hash>` of the pixels; `?record=1&frame=reel&t=12` and `renderAt(12)` hash the same. The other hooks (`view`, `play`, `hash`, `png`, `sourcePng`, `info`, `pose`, `takePose`, `setPicture`, `setGlyphs`, `lastRebuild`, `lastReel`) are listed in [`src/main.ts`](src/main.ts).

| To | Pointer or touch | Keyboard |
| --- | --- | --- |
| Turn around the cloud | Drag, or one finger | Arrow keys, 3° a press; with Shift, 0.5° |
| Fly in and out | Wheel or pinch | `+` or `=` in, `-` out |
| Line up the picture | Let go near the key view and it pulls you in, or press Line up | K or Enter |
| Scatter the letters again | | R |
| Change the picture | Dial, Tree, or Yours to choose a file; or drop an image anywhere on the page | Tab to the buttons |
| Pause the drift, switch to Chinese characters, About | The buttons in the toolbar | Tab to them; Escape closes About |
| Export Reel | Press Export Reel; press Stop to end early and save nothing | Tab to it |

The arrow keys and the line-up keys work while the scene has focus; it's the first Tab stop. Inside 6° of the key view, once a released drag has nearly stopped, the camera is pulled in: slowly at first, then all at once, over a quarter to half a second, and it locks exactly. Line up from farther away glides to 4° out first, then snaps. While you drag, the key view is a detent: inside 0.9° it holds exactly, so you can feel it.

With reduced motion turned on, the page opens on the picture, already lined up, with the drift paused; Play starts it, and lining up is instant. Screen readers get a written description of the hidden picture, and hear when it lines up and when the picture changes. Without WebGL2 or JavaScript, the page says why in plain words and shows a still of the dial. Nothing is drawn while the tab is hidden.

[DESIGN.md](DESIGN.md) records the design: the dark room, colours, type, the toolbar and motion values.

## The take

`?record=1` plays this take, from PRD page 7. Every frame is a function of the seed and the time in the take, and nothing else.

<img src="docs/sequence.jpg" alt="Eight frames from the 20-second take, left to right. 1 s: the cloud seen from just off the key view, a ball of white, blue and brown specks in diagonal bands. 3 s: inside the cloud, letters of every size streaming past. 7 s: deeper in, scattered @, % and # glinting in blue and white. 10.5 s: outside again, the cloud in bands, nearly lined up. 12 s: the dial, sharp. 15 s: a few degrees off, the dial sheared into wavy bands. 17 s: farther off, long horizontal streaks. 20 s: the same view as 1 s, ready to loop.">

| Time | What happens |
| --- | --- |
| 0–4 s | From 3.5° off the key view and just behind it, the camera flies forward into the cloud, and letters stream past. A few hundred stray letters drift through the void. |
| 4–10 s | A slow arc inside the cloud, then back out. Still chaos. |
| 10–11 s | Eases into the key view. The last few degrees go fast: 17° at 10 s, 4.5° at 10.55 s, 1.9° at 10.9 s and 0° at 11 s. The streaks snap into the dial. |
| 11–13 s | Holds on the dial, every letter on its cell. 12 s is the cover. |
| 13–18 s | A slow orbit off-axis, out to 8°. The dial stretches into long streaks. |
| 18–20 s | Turns back toward alignment, to the pose the take started from. Frame 20 s is frame 0 s, so the Reel loops. |

## How it works

[`src/cloud.ts`](src/cloud.ts) builds the cloud from a picture, the way PRD page 7 describes:

1. The picture is drawn (or decoded) into a 1080×1920 frame and sampled to 160×220 cells. A dropped image is fitted inside the frame on black and levelled, so its darkest and brightest cells use the whole ramp.
2. Cells darker than 8% lightness are skipped, so the void stays empty. Each lit cell gets from 1 to 48 letters, more for brighter cells, so the picture lands near 50,000. The dial has 49,995 letters on 16,742 lit cells, with 18,458 cells skipped as black.
3. Every letter of a cell sits on the ray from the key camera through that cell's centre, at a random depth between 5 and 30 units, uniform in inverse depth. The key camera is at (0, 0, 10), looking at the origin, with a 36° vertical field of view and a 9:16 frame.
4. Its size grows with its depth, so from the key camera it covers exactly one cell. The letter comes from the ramp `.-:+=*#%@` in JetBrains Mono ExtraBold, drawn from an MSDF atlas. Its colour is a share of the cell's colour, and the shares of a cell's letters add back up to the cell under additive blending.

The letters face the camera, but their size is measured against the key camera's projection, so from the key view each one lands exactly on its cell. The drift slides each letter along its own ray, toward and away from the key camera, in whole cycles per take, so its projection from the key view never changes and the take loops.

All of it is one `InstancedBufferGeometry` with the per-instance attributes the PRD lists: ray origin, ray direction, depth and drift (one vec4 of rest depth, amplitude, cycles and phase), glyph index and colour. Every motion runs in the vertex shader ([`src/render/shaders.ts`](src/render/shaders.ts)), so the CPU only sets a few uniforms each frame. Letters that pass close enough to fill the screen fade out instead of flashing.

**The depth range is set by the 15° test, not by eye.** Orbiting the origin by θ moves a letter at depth z sideways on screen, relative to one at depth z′, by about θ·10·(1/z − 1/z′). So a cell's letters spread across θ·10·(1/5 − 1/30) divided by the angle of a cell. At 15° that's about 190 cells, wider than the picture, so nothing survives. At 1° it's 13 cells, soft. At 0.1° it's about one cell, sharp. That's what makes the lock a snap.

**Light.** Bloom is soft: `postprocessing`'s bloom at 0.75 with a threshold of 0.5, so only the brightest letters glow. Exponential fog to black fades the far letters in the chaos, and lifts as the camera lines up, so the picture is even at the key view. The background is the PRD's `#000`.

**A dropped image** is decoded by the browser (`createImageBitmap`, so any format it can open), sampled, built and uploaded into the GPU buffers. A new picture slides in out of the abyss along its rays over 0.6 seconds. A file the browser can't open gets a plain message, and the last picture stays.

**Export Reel** records the canvas with MediaRecorder (VP9, then VP8, then plain WebM, at 16 Mbit/s) while it plays the 20-second take of the current picture at 1080×1920, and downloads `ascii-abyss-<picture>.webm`. The file gets its duration written in, so players can seek it. Without a WebM recorder, the button is disabled and the page says why. Hiding the tab stops the recording, and says so.

**The first frame** carries every shader compile, 83 ms on an M3 Pro. It's drawn and waited for before the take's clock starts, and before an export starts recording, so neither opens on a stall.

## Tests

```sh
npm test                                   # unit tests, under a second
node tools/gate.mjs all <base-url> <out>   # the launch gate, in Chrome on the real GPU
```

The unit tests ([`tests/cloud.test.ts`](tests/cloud.test.ts)) check that every letter projects onto its own cell from the key camera at any moment of the drift, stays between the near and far depths, and that black cells are skipped and the budget is met. They also check that a cell's colour shares add up to the cell, that the cloud is a pure function of the seed, that the take loops and holds the key from the lock to 13 s, that it moves without jumps and snaps into the lock, and that the Reel file gets a duration.

[`tools/gate.mjs`](tools/gate.mjs) drives Chrome over the DevTools Protocol with real input events and the real GPU (ANGLE on Metal, never SwiftShader). Its checks:

| Check | What it proves |
| --- | --- |
| `record` | `?record=1&frame=reel` at pixel ratios 1, 2 and 3 gives a 1080×1920 buffer with no interface. Pixel hashes repeat in one page and across two browsers, `?t=12` matches `renderAt(12)`, the dial lands in the 30k–80k budget, and the take loops: frame 20 s is frame 0 s, and the step across the seam is no bigger than an ordinary frame's. Captures at the PRD's beats. |
| `key` | On a 390-pixel phone, K lines up the dial, and Tree switches the picture and stays lined up. |
| `offaxis` | Captures at 5°, 10° and 15° left, right, up and down, with SSIM against the source picture, measured over 160×220 cells. |
| `drift` | The key view over 10 seconds of drift, and the same 10 seconds at 2° off, for comparison. |
| `drop` | Three photos dropped through real drag-and-drop events: a 1 MP JPEG, a 12 MP JPEG and a PNG with transparency, with timings and captures. A file that isn't an image gets a message, and the last picture stays. |
| `fps` | Frame intervals over the whole 20-second take with a 1080×1920 buffer on a 2× screen: median, p95, worst, frames over 20 ms and the first second. It records the power source, the battery and Low Power Mode, and lists anything else on the GPU. |
| `reel` | Export Reel at 1080×1920: a recorder that fails to start gives the page back with an error; while it records, the preview sits above the rail and every other control is out of reach; Stop saves nothing; a full export saves a WebM that is 1080×1920, lasts the take, decodes every frame, has no dropped frames in its first second and opens on the take's first frame. |
| `input` | Drag, the magnet, wheel, the keyboard, every toolbar button, About and Escape, Yours, drop, and on a touch phone a one-finger drag and a pinch. Clicks on the scene never rebuild the cloud. |
| `a11y` | The Tab order, names and focus rings; reduced motion; the page without WebGL2; nothing drawn while the tab is hidden. |
| `network` | Every request stays on the page's own origin. |
| `layout` | 390, 768 and 1440 pixels wide: nothing spills, no plate covers the dial or the tree at the key view, the About sheet fits, and an error notice is captured fully drawn. |

Results from the gate run against the live site, https://literalart.vercel.app/abyss/, on the real GPU, an Apple M3 Pro. All 107 checks pass:

| PRD criterion | Result |
| --- | --- |
| Readable from the key view at phone size | At 390 pixels wide, K lines up the dial in 1.1 s, and the dial and the tree both read clearly. Shown each 390-pixel capture with no context, a fresh reviewer named an analog wristwatch and a decorated Christmas tree, both with high confidence. |
| Unrecognizable 15° off-axis | Mean SSIM against the source picture: 0.654 at the key view, 0.35 at 5°, 0.254 at 10° and 0.206 at 15°. The highest of the four 15° views is 0.25, below 0.394, the score of the tree's key view against the dial's source. Shown that view with no context, a fresh reviewer guessed a galaxy seen edge-on, with low confidence, and saw no circle or outline in it. |
| Idle drift never breaks the image at the key view | Over 10 seconds at the key view, no pixel moves by more than one level of 255, and none at all away from the bloom. At 2° off, the same 10 seconds move pixels by 15 levels on average. |
| A dropped image rebuilds in under 1 s | 1 MP JPEG 39 ms, 12 MP JPEG 78 ms, 1600×1600 PNG with transparency 34 ms, from decoding the file to the first frame drawn. |
| 60 fps with 50k glyphs at 1080×1920 | The whole take, twice, with a 1080×1920 buffer: 1,238 and 1,236 frames, median 16.7 ms, p95 16.8 ms, worst 16.8 ms, none over 20 ms, and no hitch in the first second. On a 20 W adapter at 82% battery, with Low Power Mode off and the GPU otherwise idle. |

The exported Reel is 1080×1920 VP9, 20.0 seconds and 1,200 frames at 60 fps, about 46 MB. One gap between frames is 34 ms and the rest are under 28 ms, none in the first second, and its first frame matches `renderAt(0)`.

## Tested

| Where | Browser | Result |
| --- | --- | --- |
| macOS 26.3, Apple M3 Pro | Chrome 159, real GPU (ANGLE on Metal) | The full gate passes. |
| Same Mac | Safari's engine, WebKit 27.2 (Playwright), desktop and an emulated 390×844 phone at 3× | Builds about 50,000 letters, K lines up the dial, Tree switches and stays lined up, About closes with Escape, Export Reel is available, record hashes repeat, no console errors, own origin only. |
| Same Mac | Firefox 159 (Playwright) | The same. |
| iPhone and Android hardware | Safari, Chrome | Not tested |

Each browser's record hashes are stable, but they differ between browsers, because each renders through a different graphics stack. Compare frames within one browser.

## Filming the Reel

From the PRD's playbook:

- **Capture.** Export Reel saves the 20-second take as a 1080×1920 WebM, which is the clean recording. Or screen-record `/abyss/?record=1&frame=reel` on a 2× display, where the canvas is 540×960 CSS pixels, exactly 1080×1920 device pixels. Then film one take on a phone of someone dragging it on a laptop, into the snap.
- **Caption.** "Thousands of letters floating in the dark", with dark ambient audio, or a bass drop on the snap at 11.0 s. It works any time.
- **Pacing.** Motion from the first frame, the fly-through as the build, the lock at 11 s and the hold to 13 s, a little past half-way, and an ending that loops.
- **Export.** 1080×1920, 15 to 30 seconds, with the dial at 12 s (`?record=1&frame=reel&t=12`) as the cover. Hashtags: #creativecoding #generativeart #codeart #creativetech.

## The PRD's open questions

| Question | Answer |
| --- | --- |
| Which hidden image for the first Reel? | An original watch dial, drawn in code ([`src/images/dial.ts`](src/images/dial.ts)): a midnight sunburst face, applied batons, sword hands at 10:09, a small seconds dial at 6, a steel case with rounded lugs and a crown, and a leather strap. It has no brand, logo or wordmark, and copies no real watch. Brandon posts about watches, and a dial is bold, round and symmetrical, so it still reads at 160×220 cells. A Christmas tree ([`src/images/tree.ts`](src/images/tree.ts)) is the second preset, for December. Every shape in both is outlined in black, because in the cloud a black gap is empty void, and that's what keeps two shapes apart. |
| Where to host the web demos? | One standalone domain: [literalart.vercel.app](https://literalart.vercel.app/), with this demo at `/abyss`. |
| Which Instagram account posts these? | Still open. |

<img src="docs/tree.jpg" width="49%" alt="The tree preset at the key view: a five-tier green fir drawn in glowing letters, with a gold star, red, gold and blue baubles, strings of warm lights, a brown trunk and two presents, one red with a gold ribbon and one blue with a white ribbon.">

## Where this differs from the PRD

- **Several letters per cell.** The PRD places one glyph per pixel. The dial lights 16,742 of the 35,200 cells, so that gives about 16,700 letters, below the PRD's 30k to 80k. Each lit cell gets several letters on the same ray instead, about three on average, which meets the 50k target and turns every cell into a streak off-axis rather than a single dot.
- **Brighter off-axis.** Off-axis, a cell's letters no longer stack, so each shows only its share of the colour and the chaos looks dim. Brightness rises by up to 1.8× as the camera leaves the key view, and up to 3.2× when it's also far out. The lift starts 1.7° from the key view, so the picture itself is untouched.
- **No fog at the key view.** The PRD's fog fades the far letters into the abyss. At the key view that would dim each cell by the depths of its letters, which are random, and mottle the picture, so the fog lifts as the camera lines up.
- **Strays clear the key view.** The stray letters fade out over the last 3.4° and are gone inside a third of a degree, so the locked picture is only the picture.
- **The 4–10 s arc goes through the cloud**, not around it. From outside, an arc around the cloud is one slow blur; inside, the letters stream past in depth. The first review asked for a richer 4–10 s, and this is it.
- **The take ends 3.5° short of the key view**, where it began. The PRD asks for a return toward alignment so the Reel loops; ending on the pose the take starts from makes frame 20 s the same as frame 0 s.
- **Record mode loops.** The take plays from the start and then repeats, so a screen recording can start anywhere. R or Space starts it from 0 again.
- **Export Reel records the take**, not the live session. It plays the 20-second take of the current picture at 1080×1920, so a dropped image becomes a Reel in one press.
- **Dropped images are fitted, not cropped.** A picture that isn't 9:16 is letterboxed on black, so none of it is lost, and transparent pixels are void.
- **The interface draws at up to 2×** device pixels, so a 3× phone keeps 60 fps. Record mode and Export Reel always draw exactly 1080×1920.
- **The picture moves out from under the interface.** The PRD's frame is fixed. In the interactive scene the view is shifted, and shrunk if it has to be, so the title, the readout and the controls never sit over the picture at the key view: at 768×1024 the dial sits 31 px lower than centre. The key view stays exact, because only the camera's view window moves. Record mode, `?frame=reel` and the exported Reel use the PRD's frame unchanged.
- **Out of scope:** v2 video input, sound, accounts and sharing.

## Licences

- JetBrains Mono, © 2020 The JetBrains Mono Project Authors, under the [SIL Open Font License 1.1](public/OFL-JetBrains-Mono.txt), served at `/abyss/OFL-JetBrains-Mono.txt`. The atlas is built by [`tools/build-atlas.mjs`](tools/build-atlas.mjs).
- LXGW WenKai TC, © 2022–2026 The LXGW WenKai Project Authors, under the [SIL Open Font License 1.1](public/OFL-LXGW-WenKai-TC.txt), in the Chinese-character atlas copied from Ink and Characters' build.
- Icons from [Lucide](https://lucide.dev), [ISC](public/LUCIDE.txt).
- [three.js](https://threejs.org) (MIT) and [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), from npm. The bundle drops their licence comments, so their notices ship as [`public/THIRD-PARTY.txt`](public/THIRD-PARTY.txt), served at `/abyss/THIRD-PARTY.txt` and linked from About.
