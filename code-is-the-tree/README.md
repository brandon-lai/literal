# The Code Is the Tree

`tree.py` is a working Python program whose source is shaped like a Christmas tree. Run it and it reads its own source and draws it in the terminal as a lit, twinkling tree in falling snow. The tree on screen is made of the code's own characters.

<p>
<img src="docs/tree-in-editor.png" width="49%" alt="tree.py open in a dark code editor: 43 lines of Python that form a Christmas tree, with a star on top, a triangle of code and a trunk of #|||||# comments.">
<img src="docs/frame-9s.png" width="49%" alt="tree.py running in a terminal: the same characters in three greens, with red, gold, blue and white lights, a red and white garland and snow falling around the tree.">
</p>

## Run it

```sh
python3 tree.py
```

You need Python 3.11 or newer and nothing else: it uses only the standard library. The terminal must be at least 80 columns by 43 rows. If it's smaller, the program says so, and draws the tree as soon as the window is big enough. Press Ctrl+C to stop; the cursor and colours come back.

It reads itself with `open(__file__)`, so it still works renamed or moved.

| Flag or variable | Effect |
| --- | --- |
| `--record` | A fixed random seed, and a 3-second intro in which the source prints line by line before the lights come on. Every run draws the same frames, so every take of a Reel matches. |
| `COLORTERM=truecolor` | 24-bit colour (`24bit` works too). Most modern terminals set it for you. Without it you get 256 colours; macOS Terminal before Tahoe has no truecolor. |
| `NO_COLOR=1` | No colour. The same happens when the output isn't a terminal. |

## How it works

[`tree_readable.py`](tree_readable.py) is the same program before it was shaped: about 60 lines of ordinary code, with comments. It draws the same frames byte for byte.

About 12 times a second, the program redraws every cell from the top-left of the alternate screen, so nothing scrolls or flickers:

- **Colour by role.** Row 0 is the star, in gold. The last three rows are the trunk, in brown. The body between them uses three greens, chosen per character.
- **Lights.** Every `o`, `@`, `*` and digit in the body is a bulb with its own colour (red, gold, blue or white), blink period and phase.
- **Garland.** A cell joins the garland when `(column − 2 × row + frame) mod 36` falls in a narrow band. The bands alternate red and white, making diagonal stripes that sweep down the tree.
- **Snow.** 172 flakes (`.`, `*`, `·`) fall at three speeds. The tree, its inner spaces and one clear cell either side of each row are drawn on top, so snow passes behind the tree and never touches the code.

### How the file holds its shape

Python ignores line breaks inside brackets. The `(` in the top-left corner (the moon) opens the first statement, and the `*` (the star) starts a starred assignment:

```python
(*(S, os, R, time, G, U),) = map(__import__, 'sys os random time signal shutil'.split())
```

The rest of the program is one parenthesised tuple of `:=` assignments, and it closes on the last row of the body. Because a line break inside a bracket can go anywhere, any row can start at any column.

To fill each row exactly, long strings are cut into adjacent pieces: `'sys os rand' 'om time signa'` is one string. Spaces go only where they read as ordinary code, such as after a comma, beside a keyword or around `:=`. The body has no comments; the trunk, `#|||||#`, is the only one.

Tools do the shaping, not hands:

| File | What it does |
| --- | --- |
| [`tools/tree_line.py`](tools/tree_line.py) | The whole program on one line. Edit this, not `tree.py`. |
| [`tools/shape.py`](tools/shape.py) | Defines the silhouette in `tools/tree.mask`: star, a body widening 2 characters a row, trunk. |
| [`tools/sculpt.py`](tools/sculpt.py) | Packs the one-liner into the mask so every row is filled exactly. |
| [`tools/check_shape.py`](tools/check_shape.py) | Compares each row's width and centring with the mask and fails on a comment in the body. Then it parses the file with `ast.parse` and compiles it with every warning treated as an error. |

```sh
python3 tools/sculpt.py tools/tree_line.py tree.py   # rebuild tree.py
python3 tools/check_shape.py                         # 0 deviations: PASS
python3 -m unittest discover -s tests                # about 5 s
```

The tests run `tree.py`, `tree_readable.py`, `tree_quine.py` and a renamed copy in pseudo-terminals and read the frames back. They check that:

- frames are identical across runs and between the two versions;
- the tree is exactly the source, with the lights on and the snow outside it;
- the intro is unlit;
- all three colour modes work;
- the too-small message appears;
- Ctrl+C and SIGTERM exit cleanly;
- the quine prints its own source when piped, and draws itself like the tree.

### Why 43 rows, not 28

The PRD aimed for about 28 rows: a short star, about 22 body rows and a 3-row trunk. But the runtime it asks for takes about 1,560 characters of code: lights, garland, snow, record mode, three colour modes, the size check and a clean exit. A 22-row body holds about 530 characters. So the body is 39 rows, 3 to 79 characters wide, which holds 1,599. The whole file still fits on one editor screen; see [Filming the Reel](#filming-the-reel).

### The quine

[`tree_quine.py`](tree_quine.py) is a tree that never reads its own file. It is 45 rows (a 41-row body), so it needs a terminal of at least 84×45. In a terminal it draws itself just like `tree.py`, with the same flags. Pipe it anywhere else and it prints its own source instead:

```sh
python3 tree_quine.py | diff - tree_quine.py   # no output: they're identical
```

The moon is `[`, the star is the `*` of `[*s]=`, and a backslash at the end of row 1 carries that assignment over the row break. The rest of the body is one raw string, `s`, closed on the last row by `""",;exec(s[0][39:])`; the slice skips the newline and 38 spaces before the first line of code. That code rebuilds the file from `s`, adding back the star, rows 1 and 2, the quotes and the trunk, then runs the same tree as `tree.py`. It is shaped by the same tools:

```sh
python3 tools/sculpt.py tools/quine_line.py tree_quine.py tools/quine.mask
python3 tools/check_shape.py tree_quine.py --mask tools/quine.mask
```

## Tested

| Where | Python | Result |
| --- | --- | --- |
| macOS 26.3, Apple silicon | 3.11, 3.12, 3.13, 3.15 | Tests pass |
| Debian 13 in Docker (`python:3.11-slim`, aarch64) | 3.11 | Tests pass |
| Windows Terminal | | Not tested |

On Windows, the code turns on ANSI escapes with `os.system("")`. It only handles signals that Windows has (SIGINT and SIGTERM), and the file is plain ASCII, so it should run. If `COLORTERM` isn't set, it uses 256 colours.

The quine came after the Docker run, so it has been tested on macOS only.

Frames from a `--record` run in a 100×46 terminal: the intro at [1 s](docs/frame-1s-intro.png), then [4 s](docs/frame-4s.png), [6 s](docs/frame-6s.png) and [9 s](docs/frame-9s.png).

## Filming the Reel

From the PRD's playbook:

- **Setup.** Film the monitor with a phone, with the editor on the left and the terminal on the right. Show the file first, then run `python3 tree.py --record`.
- **Caption.** "This Python file is a Christmas tree", with upbeat holiday trending audio. Post before mid-December.
- **Pacing.** Put motion in the first second, then a build, the reveal about two-thirds through, and an ending that loops. For example, scroll the file into view, hold on it, then run it. The source prints for 3 seconds, then the lights come on.
- **Export.** 1080×1920, 15 to 30 seconds, with a lit frame as the cover. Hashtags: #creativecoding #generativeart #codeart #creativetech.

Fitting both on one screen:

- **Editor.** All 43 lines must be visible. In VS Code on macOS, the line height is 1.5 times the font size:

  | Font size | Line height | 43 lines |
  | --- | --- | --- |
  | 12 | 18 px | 774 px |
  | 13 | 20 px | 860 px |
  | 14 | 21 px | 903 px |

  On a 14-inch MacBook Pro (982 px tall), size 12 fits with the tabs and status bar showing. Size 13 needs Zen mode. For bigger letters in the same space, tighten the lines instead: size 14 with `"editor.lineHeight": 1.3` also takes 774 px.
- **Clutter.** Turn off indent guides (`"editor.guides.indentation": false`) and squiggles (`"editor.renderValidationDecorations": "off"`). Both draw over the tree. Leave word wrap off.
- **Terminal.** 80×43 or larger, on a dark background. VS Code's own terminal, opened in the editor area beside the file, fits at size 12. It sets `COLORTERM=truecolor`, as do iTerm2, Ghostty, WezTerm and kitty.
