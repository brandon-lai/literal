# Ink and Characters

A shan shui (山水, "mountain-water") ink landscape in which every line is drawn in Chinese characters for the thing it paints, over soft washes of ink and colour. The mountains are drawn in 山, 峰 and 嶺, the river of 水, 波 and 流, the pines of 松, the mist of 霧. From across the room it reads as a hanging scroll. Zoom in and every brushstroke is a word. Point at a character, or tap it, to see what it means and how to say it in Mandarin and Cantonese.

**Live:** [literalart.vercel.app/ink](https://literalart.vercel.app/ink/)

<p>
<img src="docs/painting.jpg" width="49%" alt="The whole painting, the last frame of record mode, in the blue-green palette: a tall landscape on cream paper. A dark main peak with a narrow white waterfall rises above mist, with two lower peaks to its left and pale blue-grey ranges behind. Below are low islands on open water, a pavilion on a ledge, a small boat with a fisherman, and pines on rocks in the foreground. A two-column inscription and a small red seal are at the top right. Every line is drawn in small Chinese characters over soft washes.">
<img src="docs/cover-shan.png" width="49%" alt="The frame at 13 seconds, the suggested Reel cover: several dozen bold black 山 characters in loose diagonal rows fill the frame, over paler grey 山 on a grey wash.">
</p>

## Run it

```sh
npm install
npm run dev        # http://localhost:5173/
```

You need Node 22. `npm test` runs the unit tests, and `npm run build` type-checks and builds `dist/` for the path `/ink/`. To build the whole site the way Vercel does, run `npm run build` in the repo root. It builds each web demo and assembles them with the index page and the 404 into the root `dist/`.

The page loads nothing but its own files: the font subset, the two glyph textures and a still image are all bundled. There is no CDN, font service or analytics.

| Address | What you get |
| --- | --- |
| `/ink/` | The painting on a gallery wall, to pan, zoom and read. |
| `?record=1` | Record mode. No interface; the 20-second take plays once from the start, with the fixed seed `heron`. R or Space starts the take again. |
| `?frame=reel` | A drawing buffer of exactly 1080×1920, shown at 1080/devicePixelRatio CSS pixels: 540×960 on a 2× display, so a screen recording is 1:1. Works with or without `?record=1`. |
| `?seed=…` | Any string. The same seed always paints the same picture. New painting puts its seed in the address. |
| `?t=…` | Draws that exact time and stops. In record mode, it's the time in the take. |
| `?palette=a`, `b` or `c` | The washes' pigments: `a` is ink alone (水墨), `b` light colour (淺絳) and `c` blue-green (青綠), azurite on the peaks and malachite below. `c` is the default, and the images here are in it. Brandon is still choosing between the three, so all three stay. |
| `?wash=0` | The characters alone on bare paper, with no washes. |

For frame comparisons, `window.__ink.renderAt(t)` draws time `t` and returns `1080x1920:<hash>` of the pixels; `?record=1&frame=reel&t=13` and `renderAt(13)` hash the same. The other hooks (`hash`, `cam`, `setCam`, `sequenceCam`, `pickAt`, `poseOf`, `info`) are listed in [`src/main.ts`](src/main.ts).

| To | Pointer or touch | Keyboard |
| --- | --- | --- |
| Pan | Drag, or one finger | Arrow keys; Shift for bigger steps |
| Zoom | Wheel, pinch, or double-click or double-tap to zoom 2× about that point | `+` or `=` in, `-` out |
| See the whole painting | The frame button | `0` |
| Read a character | Hover or tap it | Enter or Space reads the one at the centre |
| Close the slip | Move away | Escape |
| Pause motion, New painting, About | The buttons under the painting | Tab to the toolbar, then the arrow keys, Home and End |

The slip shows the character, its meaning, its pinyin and jyutping, and the part of the painting it belongs to. You can move the pointer onto it and it stays. A tap reads what the finger came down on, so a character can be caught in the moving falls. A new painting takes one to two seconds to compose, so New painting dims the old one and says "Painting a new landscape…" straight away. With reduced motion turned on, the painting is still: the mist stops part-way along and the water mid-shimmer, and the Play button starts it. Screen readers get a written description of each painting, and Enter reads the character at the centre aloud. Without WebGL2 or JavaScript, the page says why in plain words and shows a still of the painting.

[DESIGN.md](DESIGN.md) records the design: the gallery wall, colours, type, layout, controls and motion values.

## The sequence

`?record=1` plays this take, from PRD page 4. Every frame is a function of the seed and the time in the take, and nothing else.

<img src="docs/sequence.jpg" alt="Ten frames from the 20-second take, left to right and top to bottom. 1 s: the far ranges and the first strokes of the peak blooming in on bare paper. 2.5 s: most of the painting inked. 5 s: the full painting. 9 s: zooming toward the peak and its falls. 11 s: the shaded rock beside the falls, dense with small 山. 13 s: a field of bold black 山 fills the frame. 15 s: the falls up close, a white channel of 瀑 and 泉 between dark rock. 17 s: the boat of 舟 with the fisherman of 人 aboard, on open water. 18.5 s: pulling back over the islands. 20 s: the full painting with the seal.">

| Time | What happens |
| --- | --- |
| 0–3 s | Blank paper. The ink blooms in back to front: the far ranges first, then the peak, the water and the foreground, each layer brushed top to bottom. |
| 3–8 s | The full painting. Mist drifts sideways, the river shimmers through 水 波 流, and the falls stream. |
| 8–12.5 s | One slow, continuous zoom into the dark rock beside the falls, through the peak's texture strokes, until individual 山 fill the frame: 48 to 54 whole characters, 96 to 100% of them 山. |
| 12.5–14 s | A 1.5-second hold on the field of 山. 13 s is the suggested cover. |
| 14–17 s | Across to the top of the falls and down the streaming 瀑 to the river. |
| 17–18 s | Settles on the boat: 舟 with 人 aboard. |
| 18–19.3 s | Pulls back out to the full painting. |
| 19.35 s | The seal, 賴, stamps in with a small splash of cinnabar. It holds to 20 s. |

## How it works

[`src/landscape/compose.ts`](src/landscape/compose.ts) composes each painting from its seed, the way a hanging scroll is painted. The seed decides where the main peak stands, its profile and which way it leans, which flank the falls run down, whether the shoulders stand either side, stack up one side or give way to a low hill, and which way the river, banks, rocks and pines run, so every painting has its own layout. Each form is a closed outline at a depth, and it hides whatever lies behind it. Then comes the brushwork, nearest first. In [`brush.ts`](src/landscape/brush.ts), every outline, texture stroke, branch, roof and water line is a path with a width and an ink load. The brush sets characters along it, swelling mid-stroke, lifting at the ends and skipping where it runs dry. Outlines are heavier on the shadow side. Texture strokes (cun) follow each rock's form and vary in length, weight and character size. They break, fork and cross, run dense and near-black on the shaded flank, and stay thin on the lit side. The far ranges are painted in the boneless manner: a soft ridge fading into mist. Pines are trunks and limbs of 木 ending in clumps of needles, each a fan of 松 around a near-black knot, with paper between the clumps. Then come the pavilion on its ledge, the boat with its fisherman on open water, the moon, birds, cloud wisps and the inscription.

Every one of those lines is a run of characters from its element's row in the dictionary:

- **Placement.** [`placer.ts`](src/landscape/placer.ts) uses variable-radius Poisson-disk sampling. Each character claims a disc, and no other character's disc may overlap it. At the usual spacing the disc is a little smaller than the character, so neighbours touch without covering each other. Heavier marks claim smaller discs and overprint on purpose, the way a loaded brush lays ink over ink: a heavy texture stroke is several rows of overlapping characters, and outlines, needle clumps, moss dots, the boat and the water lines all pack closer than the usual spacing. Points come from dart throwing for scattered marks such as needles, moss and mist, or from jittered chains along brush paths for outlines and strokes. Dark ink packs tight and pale ink stays sparse, and there is no lattice anywhere. Mist and cloud move, so they keep their own discs and may drift across anything.
- **Depth.** Far forms use small, pale, slightly blurred characters. Near ones are large, dark and crisp. The blur is atmosphere, so it fades as you zoom in.
- **Orientation.** River characters turn along the flow, and the waterfall's run straight down. Moss dots are scattered at up to 30°. Everything else stands upright within ±5°.
- **Ink bleed.** The bleed is each character's own blurred shape, stronger where characters cluster, wider while the ink is still wet during the bloom, and broken up by the paper's fibres.
- **The field of 山.** Where the zoom lands, in the shaded rock beside the falls, the flank's texture becomes a field of 山 for the camera to hold on. These 山 are drawn from an emboldened cell (see below). They lie along the texture strokes, over a thinned layer of the flank's own strokes, the way ink is built up in layers (積墨). The field mustn't show at full view, so it is matched to the flank place by place. Before changing anything, [`compose.ts`](src/landscape/compose.ts) measures how much ink each small cell of the flank holds. It then sets a bold 山 only where the ink still owed there is at least half of what one 山 lays down, and carries the rest to its neighbours. The camera picks the spot whose held frame will be evenly inked and mid-dark, so it holds on black 山 over paler ground. No bold 山 sits directly on another, where the pair would read as 出.
- **Washes.** Soft washes lie under the characters: ink in the shadows, mineral colour on the rock, earth at the feet of the forms, and a cool tone for distance, water and needles. They glaze over the paper the way thin watercolour does, and they never carry a line or an edge. With the washes off (`?wash=0`), the characters alone still draw the whole painting. The washes, the paper texture, the seal's square border and the seal's splash are the only marks that are not characters.

[`src/render/`](src/render/) draws the characters, 108,000 to 138,000 of them depending on the seed, as one instanced draw in WebGL2, over the paper and the washes. Motion runs in the vertex shader, as a pure function of each character and the time. [`anim.ts`](src/landscape/anim.ts) mirrors it line for line, for hover and for the tests.

A worker composes the scene and hands it over as packed typed arrays, which move between threads without being copied ([`packed.ts`](src/render/packed.ts)). Copying 100,000-odd objects across instead held the page for about 100 ms, a stall in the bloom. Hover reads characters straight from the arrays. Before the first painting arrives, the renderer draws every pass once into a single pixel ([`renderer.ts`](src/render/renderer.ts), `warm`), so no shader pipeline is built mid-take.

### Sharp up close, steady from far away

A character is one to a few pixels across at full view and hundreds of pixels across at 256×, the maximum zoom. Those are two different problems, so each character carries two textures, built by [`tools/build_glyphs.py`](tools/build_glyphs.py):

- **Up close:** a multi-channel signed distance field (MSDF) in 192-pixel cells, with a 160-pixel em and an 8-pixel range. That is enough for dense characters such as 霧, 瀑 and 嶺 to keep clean corners and open counters at 256×. The 山 that the zoom lands on also has an emboldened cell, made with FreeType's synthetic bold (`FT_Outline_Embolden`, 60 font units, the method browsers use). It lets a few dozen of them carry the dark flank on their own.
- **Far away:** a mipmapped texture of each character's exact ink coverage. The coverage is filtered over the pixel's real footprint, so a character shrinking to a few pixels keeps the same amount of ink. The smallest mip level is uploaded from each character's exact mean, because some GPU drivers take a centre texel there instead of an average.

Both textures map font units to texels the same way, so they agree on the ink's area and the handover between them can't be seen. The `tone` gate check measures this at the centre of every part of the painting. It steps the camera from full view to 256× in quarter-octave steps and reads the ink in squares 25%, 5%, 1% and 0.2% of the painting's width, at 1080×1920 and in a 390-pixel phone window. Each square holds its ink within 8% overall and 4% per step, judged against at least 0.05 ink so that nearly bare paper isn't judged on noise. The worst square drifts 6.6% overall and 3.9% in one step.

The waterfall is the one deliberate exception. Its 瀑 and 泉 deepen as they grow on screen, so the falls stay bright at full view and the characters still read once the camera is close. The check measures the rest of the painting with that deepening off, then the falls alone: their 1% square goes from 0.030 to 0.043 ink, and its largest single step is 9.5%.

### The dictionary

[`src/data/dictionary.json`](src/data/dictionary.json) holds the PRD's table. A character may only be drawn inside its own element.

| Element | Characters | Tone | Orientation |
| --- | --- | --- | --- |
| Mountains | 山 峰 嶺 | Light grey far away; on the main peak, thin on the lit side and near-black on the shaded flanks | Upright |
| Near cliffs and rocks | 岩 石 崖 | Dark, high contrast | Upright, slight jitter |
| River | 水 波 流 江 | Light to mid grey; shimmers through 水 波 流 | Along the flow |
| Waterfall | 瀑 泉 | Pale at full view, deepening up close so the characters read; streaming down a bare channel | Vertical |
| Mist | 霧 煙 | Very faint | Upright, drifting |
| Clouds | 雲 氣 | Faint | Upright, drifting |
| Pines | 松 木 林 | Darkest | Upright |
| Foliage dots and moss | 葉 苔 | Dark | Small, scattered |
| Pavilion | 亭 屋 | Dark | Upright |
| Boat | 舟 | Dark | Upright |
| Fisherman | 人 漁 | Dark | Upright |
| Moon | 月 | Pale | Upright |
| Birds | 鳥 | Dark, tiny | Upright |
| Seal | 賴 | Cinnabar | Upright, in a square border |

**The main peak is 山.** The PRD's table gives 山 to distant mountains and 岩 to near cliffs, but its sequence zooms into the main peak until 山 fills the frame. So the mountain row (山, with 峰 and 嶺) covers both the far ranges and the main peak, which is in darker ink. The cliff row (岩, 石 and 崖) is for the foreground rocks, the pavilion's ledge and the dark rock beside the waterfall. The camera lands in the shaded rock beside the falls, where the frame holds a field of crisp 山. On the 27 seeds measured, every character wholly in that frame is a 山 from the main peak, and 44 to 55 of them are bold.

**Characters and readings.** All characters are traditional. Every reading comes from the Unicode Han Database (Unihan) 18.0, `Unihan_Readings.txt`. [`tools/readings.py`](tools/readings.py) writes [`src/data/readings.json`](src/data/readings.json) and refuses any reading that Unihan doesn't attest: the Mandarin must appear in `kMandarin`, `kHanyuPinyin`, `kXHC1983` or `kSMSZD2003Readings`, and the Cantonese in `kCantonese` or `kSMSZD2003Readings`. Each reading was then checked against the sense the painting uses. For example, 處 is chù ("place"), not chǔ, and 看 is jyutping hon3, the reading `kSMSZD2003Readings` gives.

**Inscription.** The two columns at the top right are Wang Wei's 行到水窮處，坐看雲起時: "I walk to where the water ends, and sit to watch the clouds rise." They come from 《終南別業》 (My Retreat at Mount Zhongnan), 全唐詩 volume 126, checked against [zh.wikisource](https://zh.wikisource.org/wiki/終南別業) (revision 1982349). The poem is in the public domain. The columns read right to left, with the seal beneath them.

**Font.** [LXGW WenKai TC](https://github.com/lxgw/LxgwWenkaiTC) v1.530, a kaishu font under the SIL Open Font License 1.1 with no Reserved Font Name, so a subset may keep its name. Its cmap has every character used here, including the seal and the inscription. Each one was rendered and checked to be the traditional form. The textures are built from it, and the interface uses a 219-character WOFF2 subset. The textures, the emboldened 山 among them, are derived from the font and ship under the same licence. The licence ships as [`licenses/OFL-LXGW-WenKai-TC.txt`](licenses/OFL-LXGW-WenKai-TC.txt) and is served at `/ink/OFL.txt`. The PRD's other two candidates fall short: Ma Shan Zheng and Zhi Mang Xing both lack 嶺, 霧, 煙, 雲, 氣, 葉, 漁, 鳥, 賴, 窮, 處 and 時.

**Other sources.** The landforms, trees, banks and water lines follow the shapes and drawing methods of Lingdong Huang's [shan-shui-inf](https://github.com/LingDong-/shan-shui-inf), whose geometry is ported in [`shapes.ts`](src/landscape/shapes.ts) and [`trees.ts`](src/landscape/trees.ts). It is MIT, © 2018 Lingdong Huang; the notice ships as [`licenses/shan-shui-inf-LICENSE.txt`](licenses/shan-shui-inf-LICENSE.txt) and is served at `/ink/SHAN-SHUI-INF.txt`. Its noise, ported from p5.js (LGPL), is not used: [`vnoise.ts`](src/landscape/vnoise.ts) is written for this piece. The toolbar icons are from [Lucide](https://lucide.dev) (ISC, [`licenses/LUCIDE-ISC.txt`](licenses/LUCIDE-ISC.txt)). The GPU hash is PCG, from Jarzynski and Olano's "Hash Functions for GPU Rendering" (JCGT 2020).

## Up close

<p>
<img src="docs/max-zoom.jpg" width="49%" alt="Twelve close-ups, each zoomed until its character is about half the tile, with 山 at the maximum of 256×: bold black 山 on the shaded flank, 嶺 among 山, 岩 with 山 and 峰 beside the falls, 瀑 and 泉 on the falls, 泉 lower down, 波 and 流 on the river, faint 霧 over a green wash, faint 雲, 松 among 木, two 亭 of the pavilion, 舟 on the hull with the fisherman's 人 above, and the red 賴 seal in its border under the inscription. Every character has clean corners and open counters.">
<img src="docs/slip.jpg" width="49%" alt="The painting zoomed in on the pavilion. The 亭 under the pointer is tinted red, and a paper slip beside it reads: 亭, pavilion, Mandarin tíng, Cantonese ting4, Pavilion. The pavilion's roof is drawn in 亭 and its posts in 屋 and 亭, on a ledge of 岩 and 石 over a pale green wash.">
</p>

<img src="docs/page.jpg" alt="The page on a laptop: the painting hangs on a dark wall. Beside it, a wall label reads Ink and Characters, ink and mineral colour on paper, 116,760 characters, then: every line in this landscape is drawn in Chinese characters for what it shows, 山 for the peaks, 水 for the river, 松 for the pines, and only the soft washes beneath them are plain colour. A row of tool buttons sits under the painting.">

## Tests

```sh
npm test                                   # unit tests, about two minutes
node tools/gate.mjs all <base-url> <out>   # the launch gate, in Chrome on the real GPU
```

The unit tests ([`tests/`](tests/)) compose 24 seeds and check that:

- every character matches its region and its element's dictionary row, at 41 times through the take;
- only river characters shimmer, and only through 水 波 流;
- the camera lands on a field of at least 40 whole characters, at least 90% of them 山 and all from the main peak, with no 山 directly above another, where the pair would read as 出;
- characters stand upright within 5°, except the river and the scattered moss;
- the waterfall streams in pale ink and stays in its channel;
- the record camera never shows anything beyond the painting;
- the scene is a pure function of the seed, the bloom lands back to front, and the inscription is Wang Wei's couplet in two columns read right to left.

**No visible grid.** [`tests/grid.test.ts`](tests/grid.test.ts) scans the structure factor S(k) of character positions over every wave vector from half to twice the spacing frequency, in square windows across the painting. A grid shows up as Bragg peaks, in at least two directions, whose height grows with the number of points; scattered points stay near 1. A brush stroke is a row of characters and is coherent across its own direction, so each window is scored by its strongest peak at least 30° from its strongest one. The painting scores a median of 0.033 to 0.036 per point (worst 0.16). As controls, the same characters snapped to a text grid score 0.99, a square lattice with 15% jitter scores 0.36, with 20% jitter 0.17, and a hexagonal lattice with 20% jitter 0.10. The test fails a median above 0.07 or any window above 0.25. A window too dense to scan whole is judged on a smaller square at its centre of mass, where the characters keep their density.

[`tools/gate.mjs`](tools/gate.mjs) drives Chrome over the DevTools Protocol with real input events and the real GPU (ANGLE on Metal, never SwiftShader). Its checks:

| Check | What it proves |
| --- | --- |
| `hashes` | Record-mode pixel hashes at 13 times are identical across two separate browser launches (the second renders the times in reverse), and a cold `?t=9` load matches. |
| `fps` | Frame intervals over the whole 20-second take with a 1080×1920 buffer on a 2× screen: median, p95, worst and dropped frames. |
| `stall` | Three fresh browser launches, each timing every frame of `?record=1&frame=reel` at 1080×1920 from 800 ms after the page is opened, through the scene's arrival and the bloom, to the end of the take. No frame may take over 20 ms. It lists any other headless browser using the GPU at the same time. |
| `reel` | `?frame=reel&record=1` at pixel ratios 1, 2 and 3: the buffer is 1080×1920 every time, and a screen capture at 2× is 1080×1920. |
| `frames` | 1080×1920 captures at the PRD's beats. |
| `zoom` | A capture at 256× in every part of the picture, and of the 山 where the zoom lands, 嶺, 瀑, 霧, 松 and the seal, each at the darkest, least crowded spot of its kind. |
| `tone` | Squares of four sizes hold their ink from full view to 256× in every part: within 8% overall and 4% per quarter-octave step. The falls, which deepen on purpose, are measured apart. |
| `grid` | The same spot at 1×, 4× and 16×. |
| `seeds` | The full view on a 390-pixel phone, then three paintings made by tapping New painting. `SEEDS=a,b,c,d` paints those seeds instead. |
| `input` | Drag, wheel, double-click, hover, the slip, Escape, the keyboard, the toolbar, About, pause, New painting with Back and Forward (and Back pressed while one is still being painted), and on a touch phone tap, pinch, double-tap and one-finger pan. |
| `slips` | Every character that can be seen at full view, on two seeds (`SLIP_SEEDS=a,b` for others). A real mouse moves onto one of its marks: the slip must open with that character's meaning, pinyin and jyutping, and stay while the pointer rests. Then the same on a 390-pixel touch phone with a real tap held for 120 ms, from bare paper each time. A character hidden behind other marks everywhere would be listed rather than tried; none is. A falling, drifting or shimmering mark can move or change between being found and being touched, so it gets up to five tries, and a neighbour of the same character may answer. |
| `layout` | At 320 pixels wide, at 400% zoom (320×256), on a landscape phone (844×390), on a tablet and a desktop, and with 20, 24 and 32 px default text: About never scrolls sideways or cuts a line off, the dictionary scrolls in its own box and by keyboard, the label is whole and clear of the painting, and the painting gives up room only as far as the label needs at the page's full width. |
| `network` | Every request stays on the page's own origin. |
| `docs` | Not a check, and not part of `all`: the captures behind the images in this README (the page, the slip and the twelve close-ups). |

The images in this README, the OG card, the still shown without WebGL and the index page's thumbnail are made from those captures: run `GPU=1 PALETTE=c node tools/gate.mjs frames,docs <base-url> <out>`, then `python3 tools/docs_images.py <out>` (it needs Pillow and the WenKai TC font file).

Results on the redrawn painting in the blue-green palette, checked on the live site. The full gate passed on the deploy of `f51090e`, 133 of 133. After the fixes for a stall at the start of the take and for missing slips, the checks they touch (`stall`, `fps`, `slips`, `hashes`, `input` and `network`) passed again on the deploy of `b1d6c43`, 72 of 72, and the unit tests pass, 199 of 199.

| PRD criterion | Result |
| --- | --- |
| Reads as an ink painting, not text, on a phone | Four fresh reviewers were each shown one full view at 390 pixels wide, the default seed and three made with New painting, and asked only "What is this?". All four answered first that it was a Chinese ink-wash landscape, and none said it was text. One began: "It's a Chinese ink-wash landscape painting, the style called *shan shui* ("mountains and water"), with soft blue-green tints." Each also named the waterfall, the pavilion, the pines and the figure in the boat. |
| Every glyph crisp at maximum zoom and in its row | 23 parts captured at 256×, all crisp. The row test passes on 24 seeds. |
| No visible grid | The structure-factor test above, and captures at 1×, 4× and 16×. |
| Record mode identical on every run | 13 times match across two launches, and a cold `?t=9` load matches. |
| 60 fps at 1080×1920 during the zoom | The whole 20-second take with a 1080×1920 buffer on a 2× screen, on the real GPU: 1,202 frames, median 16.7 ms, p95 16.7 ms, worst 16.8 ms, and no dropped frames. In record mode, three fresh launches timed every frame from 0.8 s after the page opened to the end of the take, 1,261 in each, and none took over 20 ms (worst 16.8 ms). Timed on a 20 W adapter at 61% battery, with Low Power Mode off. |

On hover with a real mouse, and on a phone with a 120 ms tap, every character that can be seen at full view (36 on each of two seeds) opens its slip.

## Tested

| Where | Browser | Result |
| --- | --- | --- |
| macOS 26.3, Apple M3 Pro | Chrome 159, real GPU (ANGLE on Metal) | The full gate passes on the live site, `fps` included. |
| Same Mac | Safari's engine, WebKit 27.2 (Playwright), desktop and an emulated 390×844 phone | Paints all 116,760 characters, zooms to the field of 山, hover and tap name the character, no console errors, own origin only. Record hashes repeat, and match Chrome's. |
| Same Mac | Firefox 159 (Playwright) | Paints all 116,760 characters, zooms to the field of 山, hover names the character, no console errors, own origin only. Record hashes repeat across loads. |
| iPhone and Android hardware | Safari, Chrome | Not tested |

Each browser's record hashes are stable, but Firefox's differ from Chrome's and Safari's, because it renders through a different graphics stack. Compare frames within one browser.

At a pixel ratio of 2 and zoomed in, headless Chrome on macOS can hang while capturing the full viewport, and the page stops responding to the DevTools Protocol. A real window is unaffected, and so are captures at a pixel ratio of 1 or of a smaller region. The gate avoids it, and the screenshots above were taken in two halves and joined.

## Filming the Reel

From the PRD's playbook:

- **Capture.** A clean screen recording of record mode at 60 fps. Open `/ink/?record=1&frame=reel` on a 2× display. The canvas shows at 540×960 CSS pixels, which is exactly 1080×1920 device pixels, so record that region at 1:1. Press R or Space to start the take again.
- **Caption.** "A shan shui painting made only of Chinese characters", with guqin or quiet ambient audio that is cleared for use. It works any time, and is strongest around Lunar New Year.
- **Pacing.** Motion in the first second, a build, the reveal about two-thirds through, and an ending that loops. The bloom starts at once, a field of 山 fills the frame at 13 s (about two-thirds through), and the take ends on the whole painting with the seal stamped, ready to loop back to blank paper.
- **Export.** 1080×1920, 15 to 30 seconds. Use the field of 山 at 13 s ([`docs/cover-shan.png`](docs/cover-shan.png), or `?record=1&frame=reel&t=13`) as the cover. Hashtags: #creativecoding #generativeart #codeart #creativetech.
- **Code on screen.** The playbook asks to keep the editor or terminal visible where possible. For this piece, a second take could open on [`src/data/dictionary.json`](src/data/dictionary.json) before cutting to the painting.

## The PRD's open questions

| Question | Answer |
| --- | --- |
| Traditional or simplified characters? | Traditional. |
| What goes on the seal? | 賴, Brandon's surname, in cinnabar in a square border. |
| Pinyin, jyutping or both? | Both, with the meaning. |
| Where to host the web demos? | One standalone domain: [literalart.vercel.app](https://literalart.vercel.app/), with this demo at `/ink` and ASCII Abyss to follow at `/abyss`. |
| Which Instagram account posts these? | Still open. |

## Where this differs from the PRD

- **Washes.** The PRD's shared rules say every mark is a character, with no wash or gradient underneath doing the work. Brandon relaxed that for this painting: soft washes may lie under the characters, as long as the characters still carry the drawing. They do: `?wash=0` shows the characters alone, and the painting still reads.
- **The waterfall.** The PRD asks for near-white characters on dark rock. Every character here is ink on paper, so a white one would not show. The falls are pale 瀑 and 泉 streaming down a channel of bare paper, against the dark rock beside them.
- **The falls deepen up close.** The PRD asks for no change in overall tone along the zoom. The falls are the one exception: their characters darken as the camera closes in, so 瀑 and 泉 read as words up close while the falls stay bright at full view. Their 1% square goes from 0.030 to 0.043 ink, and its largest step is 9.5%. Everywhere else stays within 4% per step.
- **The main peak** is made of the mountain row, not the near-cliff row, as described under [The dictionary](#the-dictionary).
- **Forms, not raster layers.** PRD step 1 suggests a mask, an ink-density map and a stroke-direction field per layer, with noise-based ridgelines. Here each form is a shape whose outline, texture strokes and wash are placed along brush paths directly. That gives the same three things, where the ink goes, how dark it is and which way it runs, with more control over silhouettes and empty paper.
- **The seal** sits at the top right, under the inscription, where a painter's seal follows the inscription. The PRD only says "in a corner".
- **Moss dots** lean up to 30°, as the dictionary's "small, scattered" allows, the way a painter's dots fall. Everything else upright stays within ±5°.
- **Out of scope:** the v2 infinite handscroll, sound, accounts and sharing.
