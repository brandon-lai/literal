"""The plain version of tree.py: the same program before it was shaped.

tree.py reads its own source and draws it as a lit Christmas tree with falling
snow. This file does the same in ordinary Python, drawing tree.py (or a file you
pass). With --record, both programs write byte-identical frames.

    python3 tree_readable.py [--record] [file]
"""
import os, random, shutil, signal, sys, time

record = "--record" in sys.argv
random.seed(1 if record else None)  # --record: a fixed seed, so every take is the same
out = sys.stdout
args = [a for a in sys.argv[1:] if a != "--record"]
lines = open(args[0] if args else os.path.join(os.path.dirname(__file__) or ".", "tree.py")).read().splitlines()
H, W = len(lines), max(map(len, lines))  # row 0 is the star (and the moon), the last 3 rows the trunk

# Colours as RGB digits 0-5: red, gold, blue, white (the lights), three greens,
# snow, brown. Truecolor if the terminal says so, 256 colours if not, none for
# NO_COLOR or when the output is not a terminal.
def ink(rgb):
    if os.getenv("NO_COLOR") or not out.isatty():
        return ""
    if os.getenv("COLORTERM") in ("truecolor", "24bit"):
        return "\x1b[38;2;%d;%d;%dm" % tuple(51 * int(d) for d in rgb)
    return "\x1b[38;5;%dm" % (16 + int(rgb, 6))
RED, GOLD, BLUE, WHITE, SNOW, BROWN = 0, 1, 2, 3, 7, 8
INK = [ink(p) for p in "500 540 025 555 020 030 131 445 321".split()]

# Every cell of the tree, inner spaces included, plus one clear cell either side
# of each row, so snow passes behind the tree and never touches it. Ornament
# characters in the body become bulbs: (colour, blink period, phase).
tree = []
for r, line in enumerate(lines):
    code = [c for c, ch in enumerate(line) if ch != " " and (r, c) != (0, 0)]
    for c in range(code[0] - 1, code[-1] + 2) if code else []:
        ch = line[c] if 0 <= c < len(line) else " "
        bulb = (random.randrange(4), random.randint(5, 17), random.randrange(17)) if 0 < r < H - 3 and ch in "o@*0123456789" else ()
        tree.append((r, c, ch, bulb))
tree.append((0, 0, lines[0][:1], ()))     # the moon: the "(" at column 0
snow = [(random.random(), random.randrange(99), random.randint(2, 4), random.choice(".*\xb7")) for _ in range(4 * H)]

def colour(r, c, f, ch, bulb_colour=0, period=1, phase=0):
    if r < 1:
        return GOLD if c else SNOW         # the star, and the moon
    if r > H - 4:
        return BROWN                       # the trunk
    if (f + phase) % period > 1:
        return bulb_colour                 # a bulb, off for 2 frames in every period
    v = (c - 2 * r + f) % 36               # the garland: diagonal bands sweeping down
    if v % 18 < 5:
        return WHITE if v > 17 else RED
    return 4 + ord(ch) % 3                 # one of three greens, fixed per character

def frame(f, w, h, left, top, lit):
    if w <= W or h < H:
        return "\x1b[H\x1b[0mThe tree needs %dx%d; this terminal is %dx%d.\x1b[J" % (W + 1, H, w, h)
    cells = {}
    for x, y, speed, ch in snow if lit else []:
        cells[int(x * (w - 1)), (y + f // speed) % h] = INK[SNOW] + ch
    for r, c, ch, bulb in tree:            # the intro prints the rows one by one, unlit
        shown = ch > " " and (lit or r <= f * H // 30)
        cells[c + left, r + top] = INK[colour(r, c, f, ch, *bulb) if lit else SNOW] + ch if shown else " "
    return "\x1b[H" + "\n".join("".join(cells.get((x, y), " ") for x in range(w - 1)) for y in range(h))

stop = []
for sig in (signal.SIGINT, signal.SIGTERM):
    signal.signal(sig, lambda *a: stop.append(1))
os.system("")                              # turns on ANSI escapes in the Windows console
out.write("\x1b[?1049h\x1b[?25l\x1b[2J")     # alternate screen, hide the cursor, clear
start, f = time.monotonic(), 0
for w, h in iter(shutil.get_terminal_size, 0):
    if stop:
        break
    out.write(frame(f, w, h, (w - W) // 2, (h - H) // 2, not record or f > 35))
    out.flush()
    f += 1
    time.sleep(max(0, start + f / 12 - time.monotonic()))  # 12 frames a second
out.write("\x1b[?1049l\x1b[0m\x1b[?25h")    # back to the main screen, colours and cursor
