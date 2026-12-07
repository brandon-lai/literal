"""Pack a one-line Python program into the tree silhouette in tools/tree.mask.

    python3 tools/sculpt.py tools/tree_line.py tree.py

The input is the whole program on one line. It must start with "(*": the "("
opens the first statement and becomes the moon at the top left, the "*" is the
star. Because the program is one logical line inside brackets, Python accepts
every row of the tree at any indent, as long as each row break falls inside a
bracket.

Each body row is filled exactly. The packer breaks rows only inside brackets,
splits string literals into adjacent pieces ('ab' 'cd' is the same string as
'abcd'), and pads a row only where a space reads as ordinary code: after a
comma or semicolon, beside a keyword, after a lambda or dict colon, and on both
sides of ":=" (never inside arithmetic, where a space would misread
precedence). Slack is spread evenly down the tree, so no row is visibly looser
than its neighbours. The trunk is a comment.

    python3 tools/sculpt.py tools/quine_line.py tree_quine.py tools/quine.mask

A program of the form [*s]=r"""...""",;exec(...) is packed as a quine: the "["
is the moon, the "*" the star, rows 1 and 2 are "s]\" and '=r"""' (the
backslash carries the assignment over the row break), and the raw string fills
the rest of the body.
"""
import io, keyword, sys, tokenize
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import shape  # noqa: E402

WORD = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_")
BINARY = {"+", "-", "*", "/", "//", "%", "**", "<", ">", "<=", ">=", "==", "!=", "|", "&", "^", "<<", ">>", "@"}
VALUES = {"None", "True", "False"}
NO, SINGLE, PAIR_L, PAIR_R, REQUIRED = range(5)
QUINE_HEAD, QUINE_TAIL = '[*s]=r"""', '""",;exec('
sys.setrecursionlimit(20000)


def tokens(code, depth=0):
    """Tokens of a one-line program: (text, is_string, depth after, gap before).

    The gap is REQUIRED (two words touch), SINGLE (one space reads naturally),
    PAIR_L / PAIR_R (the two sides of an operator, padded together) or NO.
    """
    raw = [t for t in tokenize.generate_tokens(io.StringIO(code).readline)
           if t.type not in (tokenize.NEWLINE, tokenize.NL, tokenize.ENDMARKER, tokenize.INDENT, tokenize.DEDENT)]
    out, stack, prev = [], ["("] * depth, None
    for k, t in enumerate(raw):
        s = t.string
        ends_value = prev is not None and (
            prev.type in (tokenize.NAME, tokenize.NUMBER, tokenize.STRING) and (not keyword.iskeyword(prev.string) or prev.string in VALUES)
            or prev.string in ")]}")
        binary = t.type == tokenize.OP and s in BINARY and ends_value
        if prev is None:
            gap = NO
        elif prev.string[-1] in WORD and s[0] in WORD:
            gap = REQUIRED
        elif s in ")]}" or prev.string in "([{" or s in (",", ";", ".") or prev.string == ".":
            gap = NO
        elif prev.string in (",", ";"):
            gap = SINGLE
        elif prev.string == ":" and out[-1][4] != "[":
            gap = SINGLE
        elif s == ":=" or (s == "=" and len(stack) == 0):
            gap = PAIR_L
        elif prev.string == ":=" or (prev.string == "=" and len(stack) == 0):
            gap = PAIR_R
        elif keyword.iskeyword(prev.string) and prev.string not in VALUES and s not in ":":
            gap = SINGLE
        elif keyword.iskeyword(s) and s not in VALUES:
            gap = SINGLE
        else:
            gap = NO
        if t.type == tokenize.OP and s in "([{":
            stack.append(s)
        elif t.type == tokenize.OP and s in ")]}":
            stack.pop()
        inner = stack[-1] if stack else ""
        out.append((s, t.type == tokenize.STRING and s[0] in "'\"", len(stack), gap, inner if s != ":" else (stack[-1] if stack else ""), binary))
        prev = t
    return [(s, st, d, g) for s, st, d, g, _, _ in out]


def split_points(s):
    """Indexes in a plain '...' literal where it can be cut into 'x' 'y'."""
    body, i, cuts = s[1:-1], 0, []
    while i < len(body):
        i += 4 if body.startswith("\\x", i) else 2 if body[i] == "\\" else 1
        if i < len(body):
            cuts.append(i + 1)
    return cuts


def fits(extra, singles, pairs):
    """Can `extra` spaces go into this many single gaps and operator pairs?"""
    return extra <= singles + 2 * pairs and (singles > 0 or extra % 2 == 0)


def pack(toks, widths, cap=6):
    n = len(toks)
    left = [0] * (n + 1)
    for j in range(n - 1, -1, -1):
        left[j] = left[j + 1] + len(toks[j][0]) + (toks[j][3] == REQUIRED)
    room = [sum(widths[r:]) for r in range(len(widths) + 1)]

    def candidates(row, i, off):
        """Every exact way to fill one row: (extra spaces, pieces, next token, next offset)."""
        w, found = widths[row], []
        pieces, length, singles, pairs, j, o = [], 0, 0, 0, i, off
        while j < n:
            t, is_str, depth, gap = toks[j]
            piece = t if not o else t[0] + t[o:]
            sep = 1 if pieces and gap == REQUIRED else 0
            s2 = singles + (pieces != [] and gap == SINGLE)
            p2 = pairs + (pieces != [] and gap == PAIR_R)
            if is_str and depth > 0:
                for cut in split_points(t):
                    if cut <= (o or 1):
                        continue
                    head = t[0] + t[(o or 1):cut] + t[0]
                    total = length + sep + len(head)
                    if total > w:
                        break
                    if fits(w - total, s2, p2) and w - total <= cap:
                        found.append((w - total, pieces + [(head, gap if pieces else NO)], j, cut))
            total = length + sep + len(piece)
            if total > w:
                break
            pieces = pieces + [(piece, gap if pieces else NO)]
            length, singles, pairs = total, s2, p2
            j, o = j + 1, 0
            if (depth > 0 or j == n) and w - length <= cap and fits(w - length, singles, pairs):
                found.append((w - length, pieces, j, 0))
        slack = room[row] - left[i]
        target = slack * w / room[row] if room[row] else 0
        return sorted(found, key=lambda f: abs(f[0] - target))

    @lru_cache(maxsize=None)
    def fill(row, i, off):
        if row == len(widths):
            return () if i == n else None
        if i == n or left[i] - len(toks[i][0]) > room[row]:
            return None
        for extra, pieces, j, o in candidates(row, i, off):
            rest = fill(row + 1, j, o)
            if rest is not None:
                return ((tuple(pieces), extra),) + rest
        return None

    return fill(0, 0, 0)


def render(pieces, extra):
    """Join a row's tokens, spending `extra` spaces on its natural gaps, evenly."""
    gaps = [g for _, g in pieces]
    singles = [k for k, g in enumerate(gaps) if g == SINGLE]
    pairs = [k for k, g in enumerate(gaps) if g == PAIR_R]
    def spread(ks, m):
        return [ks[int((q + 0.5) * len(ks) / m)] for q in range(m)] if m else []
    s = min(len(singles), extra)
    if (extra - s) % 2:
        s -= 1
    chosen = set(spread(singles, s))
    for k in spread(pairs, (extra - s) // 2):
        chosen |= {k, k - 1}
    out = []
    for k, (piece, gap) in enumerate(pieces):
        if gap == REQUIRED or k in chosen:
            out.append(" ")
        out.append(piece)
    return "".join(out)


def sculpt(code, mask=shape.MASK):
    rows, spec, moon = shape.read(mask)
    tail = code[code.rfind('"""'):]
    quine = code.startswith(QUINE_HEAD) and tail.startswith(QUINE_TAIL)
    assert moon and (quine or code.startswith("(*")), "the program starts with the moon and the star: '(*', or '[*s]' for a quine"
    (role0, s0, e0) = spec[0]
    assert role0 == "star" and e0 - s0 == 1, "this packer expects a one-cell star on row 0"
    body = [(s, e) for role, s, e in spec if role == "body"]
    widths = [e - s for s, e in body]
    if quine:
        # Row 1 is "s]" and a backslash, so row 2 can open the raw string; the
        # last row closes it and runs it.
        assert widths[:2] == [3, 5]
        toks = tokens(code[len(QUINE_HEAD):-len(tail)])
        layout = pack(toks, widths[2:-1] + [widths[-1] - len(tail)])
    else:
        toks = tokens(code[2:], depth=1)  # the moon's bracket is open
        layout = pack(toks, widths)
    if layout is None:
        return None, sum(widths)
    lines = [render(pieces, extra) for pieces, extra in layout]
    if quine:
        lines = ["s]\\", '=r"""', *lines[:-1], lines[-1] + tail]
    out = [code[0] + " " * (s0 - 1) + "*"]
    for (s, e), line in zip(body, lines):
        assert len(line) == e - s, (line, e - s)
        out.append(" " * s + line)
    for role, s, e in spec[len(out):]:
        assert role == "trunk"
        out.append(" " * s + "#" + "|" * (e - s - 2) + "#")
    return out, None


def main():
    src, dst = sys.argv[1], sys.argv[2]
    code = Path(src).read_text().strip()
    out, capacity = sculpt(code, *sys.argv[3:4])
    if out is None:
        size = len(code) - (0 if code.startswith(QUINE_HEAD) else 2)
        sys.exit(f"no exact packing: the body holds {capacity} chars and the code is {size}")
    Path(dst).write_text("\n".join(out) + "\n")
    print(f"wrote {dst}: {len(out)} rows from {len(code)} chars of code")


if __name__ == "__main__":
    main()
