# Ink and Characters

A shan shui (山水, "mountain-water") ink landscape in which every line is drawn in Chinese characters for the thing it paints, over soft washes of ink and colour. The mountains are drawn in 山, 峰 and 嶺, the river of 水, 波 and 流, the pines of 松, the mist of 霧. From across the room it reads as a hanging scroll. Zoom in and every brushstroke is a word. Point at a character, or tap it, to see what it means and how to say it in Mandarin and Cantonese.

**Live:** [literalart.vercel.app/ink](https://literalart.vercel.app/ink/)

<p>
<img src="docs/painting.jpg" width="49%" alt="The whole painting, the last frame of record mode: a tall landscape on cream paper. A pale main peak rises behind mist, with fainter ranges either side. A waterfall drops from it toward a river. Dark rocks and pines stand in the foreground, a small boat sits on the water, and a two-column inscription with a small red seal is at the top right. Every mark is a small Chinese character.">
<img src="docs/cover-shan.png" width="49%" alt="The frame at 13 seconds, the suggested Reel cover: one large black 山 fills the middle of the frame, with smaller grey 山 and 嶺 around it and faint paper fibres behind.">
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

For frame comparisons, `window.__ink.renderAt(t)` draws time `t` and returns `1080x1920:<hash>` of the pixels; `?record=1&frame=reel&t=13` and `renderAt(13)` hash the same. The other hooks (`hash`, `cam`, `setCam`, `sequenceCam`, `pickAt`, `poseOf`, `info`) are listed in [`src/main.ts`](src/main.ts).

| To | Pointer or touch | Keyboard |
| --- | --- | --- |
| Pan | Drag, or one finger | Arrow keys; Shift for bigger steps |
| Zoom | Wheel, pinch, or double-click or double-tap to zoom 2× about that point | `+` or `=` in, `-` out |
| See the whole painting | The frame button | `0` |
| Read a character | Hover or tap it | Enter or Space reads the one at the centre |
| Close the slip | Move away | Escape |
| Pause motion, New painting, About | The buttons under the painting | Tab to the toolbar, then the arrow keys, Home and End |

The slip shows the character, its meaning, its pinyin and jyutping, and the part of the painting it belongs to. You can move the pointer onto it and it stays. With reduced motion turned on, the painting is still: the mist stops part-way along and the water mid-shimmer, and the Play button starts it. Screen readers get a written description of each painting, and Enter reads the character at the centre aloud. Without WebGL2 or JavaScript, the page says why in plain words and shows a still of the painting.

[DESIGN.md](DESIGN.md) records the design: the gallery wall, colours, type, layout, controls and motion values.

## The sequence

`?record=1` plays this take, from PRD page 4. Every frame is a function of the seed and the time in the take, and nothing else.

<img src="docs/sequence.jpg" alt="Ten frames from the 20-second take, left to right and top to bottom. 1 s: the far ranges blooming in. 2.5 s: most of the painting inked. 5 s: the full painting. 9 s: zooming toward the peak. 11 s: the peak's 山 characters large. 13 s: one 山 fills the frame. 15 s: the cliff of 山, 峰 and 岩 beside the falls. 17 s: 舟 with 人 above it, on water of 水, 波 and 流. 18.5 s: pulling back over the river. 20 s: the full painting with the seal.">

| Time | What happens |
| --- | --- |
| 0–3 s | Blank paper. The ink blooms in back to front: the far ranges first, then the peak, the water and the foreground, each layer brushed top to bottom. |
| 3–8 s | The full painting. Mist drifts sideways, the river shimmers through 水 波 流, and the falls stream. |
| 8–12.5 s | One slow, continuous zoom into the main peak, until a single 山 fills the frame: its character box spans 80% of the frame's width, and its ink about 58%. |
| 12.5–14 s | A 1.5-second hold on 山. 13 s is the suggested cover. |
| 14–17 s | Across to the top of the falls and down the streaming 瀑 to the river. |
| 17–18 s | Settles on the boat: 舟 with 人 aboard. |
| 18–19.3 s | Pulls back out to the full painting. |
| 19.35 s | The seal, 賴, stamps in with a small splash of cinnabar. It holds to 20 s. |

## How it works

[`src/landscape/compose.ts`](src/landscape/compose.ts) builds the painting from a seed, the way a shan shui painter would. The main peak is a stack of rounded forms, with the nearer ones lower down. Each form gets an outline brushed heavier on its shadow side and darker where it passes behind a nearer form. Texture strokes (cun) follow its surface, and there is a little wash where the light doesn't reach. Lit tops, the water and the mist stay bare paper. The far ranges are painted in the boneless manner: a soft ridge with tone hanging below it, fading into mist. Pines are trunks and branches of 木 with fans of 松. Then come the pavilion on its ledge, the boat with its fisherman, the moon, birds, cloud wisps and the inscription.

Every one of those lines is a run of characters from its element's row in the dictionary. Under them lie soft washes of ink and colour, which never carry a line or an edge on their own:

- **Placement.** [`placer.ts`](src/landscape/placer.ts) uses variable-radius Poisson-disk sampling. Each character claims a disc and no two discs overlap. Points come from dart throwing for washes, or from jittered chains along brush paths for outlines and strokes. Dark ink packs tight and pale wash stays sparse, and there is no lattice anywhere.
- **Depth.** Far forms use small, pale, slightly blurred characters. Near ones are large, dark and crisp. The blur is atmosphere, so it fades as you zoom in.
- **Orientation.** River characters turn along the flow, and the waterfall's run straight down. Everything else stands upright within ±5°, apart from moss and foliage dots, which are scattered.
- **Ink bleed.** The bleed is each character's own blurred shape, stronger where characters cluster, wider while the ink is still wet during the bloom, and broken up by the paper's fibres.
- **Exempt.** Only the washes, the paper texture, the seal's square border and the seal's splash are not characters. With the washes off (`?wash=0`) it still reads as a shan shui.

[`src/render/`](src/render/) draws all of it, about 7,200 characters, as one instanced draw in WebGL2. Motion runs in the vertex shader, as a pure function of each character and the time. [`anim.ts`](src/landscape/anim.ts) mirrors it line for line, for hover and for the tests.

### Sharp up close, steady from far away

A character is a few pixels across at full view and fills the screen at 64×, the maximum zoom. Those are two different problems, so each character carries two textures, built by [`tools/build_glyphs.py`](tools/build_glyphs.py):

- **Up close:** a multi-channel signed distance field (MSDF) in 192-pixel cells, with a 160-pixel em and an 8-pixel range. That is enough for dense characters such as 霧, 瀑 and 嶺 to keep clean corners and open counters at 64×.
- **Far away:** a mipmapped texture of each character's exact ink coverage. The coverage is filtered over the pixel's real footprint, so a character shrinking to a few pixels keeps the same amount of ink. The smallest mip level is uploaded from each character's exact mean, because some GPU drivers take a centre texel there instead of an average.

Both textures map font units to texels the same way, so they agree on the ink's area and the handover between them can't be seen. The `tone` gate check measures this: the same patch of painting holds its tone within 4% from full view to 64×, at 1080×1920 and in a 390-pixel phone window.

### The dictionary

[`src/data/dictionary.json`](src/data/dictionary.json) holds the PRD's table. A character may only be drawn inside its own element.

| Element | Characters | Tone | Orientation |
| --- | --- | --- | --- |
| Mountains | 山 峰 嶺 | Light grey far away; mid to dark on the main peak | Upright |
| Near cliffs and rocks | 岩 石 崖 | Dark, high contrast | Upright, slight jitter |
| River | 水 波 流 江 | Light to mid grey; shimmers through 水 波 流 | Along the flow |
| Waterfall | 瀑 泉 | Pale, streaming down a bare channel | Vertical |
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

**The main peak is 山.** The PRD's table gives 山 to distant mountains and 岩 to near cliffs, but its sequence zooms into the main peak until 山 fills the frame. So the mountain row (山, with 峰 and 嶺) covers both the far ranges and the main peak, which is in darker ink. The cliff row (岩, 石 and 崖) is for the foreground rocks, the pavilion's ledge and the dark rock beside the waterfall. Where the camera lands, 山 is the largest character in the frame and nothing overlaps it, on every seed tested.

**Characters and readings.** All characters are traditional. Every reading comes from the Unicode Han Database (Unihan) 18.0, `Unihan_Readings.txt`. [`tools/readings.py`](tools/readings.py) writes [`src/data/readings.json`](src/data/readings.json) and refuses any reading that Unihan doesn't attest: the Mandarin must appear in `kMandarin`, `kHanyuPinyin`, `kXHC1983` or `kSMSZD2003Readings`, and the Cantonese in `kCantonese` or `kSMSZD2003Readings`. Each reading was then checked against the sense the painting uses. For example, 處 is chù ("place"), not chǔ, and 看 is jyutping hon3, the reading `kSMSZD2003Readings` gives.

**Inscription.** The two columns at the top right are Wang Wei's 行到水窮處，坐看雲起時: "I walk to where the water ends, and sit to watch the clouds rise." They come from 《終南別業》 (My Retreat at Mount Zhongnan), 全唐詩 volume 126, checked against [zh.wikisource](https://zh.wikisource.org/wiki/終南別業) (revision 1982349). The poem is in the public domain. The columns read right to left, with the seal beneath them.

**Font.** [LXGW WenKai TC](https://github.com/lxgw/LxgwWenkaiTC) v1.530, a kaishu font under the SIL Open Font License 1.1 with no Reserved Font Name, so a subset may keep its name. Its cmap has every character used here, including the seal and the inscription. Each one was rendered and checked to be the traditional form. The textures are built from it, and the interface uses a 208-character WOFF2 subset. The licence ships as [`licenses/OFL-LXGW-WenKai-TC.txt`](licenses/OFL-LXGW-WenKai-TC.txt) and is served at `/ink/OFL.txt`. The PRD's other two candidates fall short: Ma Shan Zheng and Zhi Mang Xing both lack 嶺, 霧, 煙, 雲, 氣, 葉, 漁, 鳥, 賴, 窮, 處 and 時.

**Other sources.** The landforms, trees, banks and water lines follow the shapes and drawing methods of Lingdong Huang's [shan-shui-inf](https://github.com/LingDong-/shan-shui-inf), whose geometry is ported in [`shapes.ts`](src/landscape/shapes.ts) and [`trees.ts`](src/landscape/trees.ts). It is MIT, © 2018 Lingdong Huang; the notice ships as [`licenses/shan-shui-inf-LICENSE.txt`](licenses/shan-shui-inf-LICENSE.txt) and is served at `/ink/SHAN-SHUI-INF.txt`. Its noise, ported from p5.js (LGPL), is not used: [`vnoise.ts`](src/landscape/vnoise.ts) is written for this piece. The toolbar icons are from [Lucide](https://lucide.dev) (ISC, [`licenses/LUCIDE-ISC.txt`](licenses/LUCIDE-ISC.txt)). The GPU hash is PCG, from Jarzynski and Olano's "Hash Functions for GPU Rendering" (JCGT 2020).

## Up close

<p>
<img src="docs/max-zoom.jpg" width="49%" alt="Twelve crops at the maximum zoom of 64×: 山 on the main peak, 嶺 among 山, 岩 beside the falls, 瀑, 泉 in the pool, 波 and 流 on the river, 霧, 雲, 松, 亭 above a ledge of 岩, 舟 with 人 above it, and the red 賴 seal in its border. Every character has clean corners and open counters.">
<img src="docs/slip.jpg" width="49%" alt="The painting zoomed in on the pavilion. The 亭 under the pointer is tinted red, and a paper slip beside it reads: 亭, pavilion, Mandarin tíng, Cantonese ting4, Pavilion. Around it are rocks of 岩, 石 and 崖, pines of 松 and 木, and pale mist of 霧 and 煙.">
</p>

<img src="docs/page.jpg" alt="The page on a laptop: the painting hangs on a dark wall. Beside it, a wall label reads Ink and Characters, ink on paper, 7,212 characters, then: every mark in this landscape is a Chinese character for what it shows. A row of round tool buttons sits under the painting.">

## Tests

```sh
npm test                                   # unit tests, about 20 s
node tools/gate.mjs all <base-url> <out>   # the launch gate, in Chrome on the real GPU
```

The unit tests ([`tests/`](tests/)) compose 24 seeds and check that:

- every character matches its region and its element's dictionary row, at 41 times through the take;
- only river characters shimmer, and only through 水 波 流;
- the landing character is 山 and dominates the frame the camera lands on;
- characters stand upright within 5°, except the river and the scattered moss;
- the waterfall streams in pale ink and stays in its channel;
- the record camera never shows anything beyond the painting;
- the scene is a pure function of the seed, the bloom lands back to front, and the inscription is Wang Wei's couplet in two columns read right to left.

**No visible grid.** [`tests/grid.test.ts`](tests/grid.test.ts) scans the structure factor S(k) of character positions over every wave vector from half to twice the spacing frequency, in square windows across the painting. A grid shows up as Bragg peaks, in at least two directions, whose height grows with the number of points; scattered points stay near 1. A brush stroke is a row of characters and is coherent across its own direction, so each window is scored by its strongest peak at least 30° from its strongest one. The painting scores a median of about 0.04 per point (worst 0.18). As controls, the same characters snapped to a text grid score 0.99, a square lattice with 15% jitter scores 0.35, with 20% jitter 0.17, and a hexagonal lattice with 20% jitter 0.10. The test fails a median above 0.07 or any window above 0.25. A window too dense to scan whole is judged on a smaller square at its centre of mass, where the characters keep their density.

[`tools/gate.mjs`](tools/gate.mjs) drives Chrome over the DevTools Protocol with real input events and the real GPU (ANGLE on Metal, never SwiftShader). Its checks:

| Check | What it proves |
| --- | --- |
| `hashes` | Record-mode pixel hashes at 13 times are identical across two separate browser launches (the second renders the times in reverse), and a cold `?t=9` load matches. |
| `fps` | Frame intervals over the whole 20-second take with a 1080×1920 buffer on a 2× screen: median, p95, worst and dropped frames. |
| `reel` | `?frame=reel&record=1` at pixel ratios 1, 2 and 3: the buffer is 1080×1920 every time, and a screen capture at 2× is 1080×1920. |
| `frames` | 1080×1920 captures at the PRD's beats. |
| `zoom` | A capture at 64× in every part of the picture. |
| `tone` | The same patch holds its tone from full view to 64×: within 8% overall and 4% per step. |
| `grid` | The same spot at 1×, 4× and 16×. |
| `seeds` | The full view on a 390-pixel phone, then three paintings made by tapping New painting. `SEEDS=a,b,c,d` paints those seeds instead. |
| `input` | Drag, wheel, double-click, hover, the slip, Escape, the keyboard, the toolbar, About, pause, New painting with Back and Forward (and Back pressed while one is still being painted), and on a touch phone tap, pinch, double-tap and one-finger pan. |
| `layout` | At 320 pixels wide, at 400% zoom (320×256), on a landscape phone (844×390), on a tablet and a desktop, and with 20, 24 and 32 px default text: About never scrolls sideways or cuts a line off, the dictionary scrolls in its own box and by keyboard, the label is whole and clear of the painting, and the painting gives up room only as far as the label needs at the page's full width. |
| `network` | Every request stays on the page's own origin. |

Results on the final build. Every check except `fps` was run again on the live site, and all passed:

| PRD criterion | Result |
| --- | --- |
| Reads as an ink painting, not text, on a phone | On the live site, four fresh reviewers were each shown one full view at 390 pixels wide, the default seed and three made with New painting, and asked only "What is this?". Each answered first that it was a Chinese shan shui (mountain-and-water) landscape, and each noticed it was drawn with tiny Chinese characters. One began: "It's a tall, phone-sized Chinese ink-wash landscape painting (*shanshui*). It looks like it was drawn with thousands of tiny Chinese characters instead of brushstrokes." |
| Every glyph crisp at maximum zoom and in its row | 22 parts captured at 64×, all crisp. The row test passes on 24 seeds. |
| No visible grid | The structure-factor test above, and captures at three zoom levels. |
| Record mode identical on every run | 13 times match across two launches, and a cold `?t=9` load matches. The live site gives the same hashes as the local build. |
| 60 fps at 1080×1920 during the zoom | 1,201 frames in 20 s: median 16.7 ms, p95 16.7 ms, worst 16.8 ms, no dropped frames. Timed on battery with Low Power Mode off; an earlier build timed on mains power gave the same figures. |

## Tested

| Where | Browser | Result |
| --- | --- | --- |
| macOS 26.3, Apple M3 Pro | Chrome 158, real GPU (ANGLE on Metal) | The full gate passes. |
| Same Mac | Safari's engine, WebKit 27.2 (Playwright), desktop and an emulated 390×844 phone | Paints, zooms, hover and tap name the character, no console errors, own origin only. Record hashes repeat, and match Chrome's. |
| Same Mac | Firefox 159 (Playwright) | Paints, zooms, hover names the character, no console errors, own origin only. Record hashes repeat across loads. |
| iPhone and Android hardware | Safari, Chrome | Not tested |

Each browser's record hashes are stable, but Firefox's differ from Chrome's and Safari's, because it renders through a different graphics stack. Compare frames within one browser.

At a pixel ratio of 2 and zoomed in, headless Chrome on macOS can hang while capturing the full viewport, and the page stops responding to the DevTools Protocol. A real window is unaffected, and so are captures at a pixel ratio of 1 or of a smaller region. The gate avoids it, and the screenshots above were taken in two halves and joined.

## Filming the Reel

From the PRD's playbook:

- **Capture.** A clean screen recording of record mode at 60 fps. Open `/ink/?record=1&frame=reel` on a 2× display. The canvas shows at 540×960 CSS pixels, which is exactly 1080×1920 device pixels, so record that region at 1:1. Press R or Space to start the take again.
- **Caption.** "A shan shui painting made only of Chinese characters", with guqin or quiet ambient audio that is cleared for use. It works any time, and is strongest around Lunar New Year.
- **Pacing.** Motion in the first second, a build, the reveal about two-thirds through, and an ending that loops. The bloom starts at once, 山 fills the frame at 13 s (about two-thirds through), and the take ends on the whole painting with the seal stamped, ready to loop back to blank paper.
- **Export.** 1080×1920, 15 to 30 seconds. Use the 山 frame at 13 s ([`docs/cover-shan.png`](docs/cover-shan.png), or `?record=1&frame=reel&t=13`) as the cover. Hashtags: #creativecoding #generativeart #codeart #creativetech.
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

- **The waterfall.** The PRD asks for near-white characters on dark rock. Every mark here is ink on paper, so a white character would not show. The falls are pale 瀑 and 泉 streaming down a channel of bare paper, against the dark rock beside them.
- **The main peak** is made of the mountain row, not the near-cliff row, as described under [The dictionary](#the-dictionary).
- **Forms, not raster layers.** PRD step 1 suggests a mask, an ink-density map and a stroke-direction field per layer, with noise-based ridgelines. Here each form is a shape whose outline, texture strokes and wash are placed along brush paths directly. That gives the same three things, where the ink goes, how dark it is and which way it runs, with more control over silhouettes and empty paper.
- **The seal** sits at the top right, under the inscription, where a painter's seal follows the inscription. The PRD only says "in a corner".
- **Moss and foliage dots** lean up to 10°, as the dictionary's "small, scattered" allows. Everything else upright stays within ±5°.
- **Out of scope:** the v2 infinite handscroll, sound, accounts and sharing.
