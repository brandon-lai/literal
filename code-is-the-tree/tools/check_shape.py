"""Check that tree.py has the silhouette in tools/tree.mask and is valid Python.

    python3 tools/check_shape.py                       # tree.py against tools/tree.mask
    python3 tools/check_shape.py some.py --mask other.mask

For every row it prints the target span from the mask next to the actual span
of the file, and counts a deviation wherever they differ. It also checks that

  - every row is centred on the star's column;
  - row 0 starts with the moon, the "(" that opens the program (the quine's
    moon is the "[" of its first statement);
  - there are no comments in the body rows (only the star and trunk may have them);
  - no row has trailing whitespace or tabs;
  - the file parses with ast.parse and compiles with every warning an error.

It exits 1 if anything deviates.
"""
import argparse, ast, io, sys, tokenize, warnings
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import shape  # noqa: E402

HERE = Path(__file__).resolve().parent


def span(line, skip_moon):
    """First and one-past-last column of the non-space text in a row."""
    start = 1 if skip_moon else 0
    cols = [c for c in range(start, len(line)) if line[c] != " "]
    return (cols[0], cols[-1] + 1) if cols else (None, None)


def comment_rows(src, rows):
    """Rows holding a comment. Uses tokenize; if the file does not tokenize, scans
    each row for a '#' outside a string, so a broken file still gets an answer."""
    try:
        return [t.start[0] - 1 for t in tokenize.generate_tokens(io.StringIO(src).readline) if t.type == tokenize.COMMENT]
    except (tokenize.TokenError, SyntaxError):
        pass
    found = []
    for r, line in enumerate(rows):
        quote, i = None, 0
        while i < len(line):
            if quote:
                if line[i] == "\\":
                    i += 2
                    continue
                if line.startswith(quote, i):
                    i, quote = i + len(quote), None
                    continue
            elif line[i] in "'\"":
                quote = line[i:i + 3] if line[i:i + 3] in ('"""', "'''") else line[i]
                i += len(quote)
                continue
            elif line[i] == "#":
                found.append(r)
                break
            i += 1
    return found


def check(path, mask):
    src = Path(path).read_text()
    rows = src.split("\n")
    if rows[-1] == "":
        rows.pop()
    target, spec, moon = shape.read(mask)
    axis = spec[0][1]  # the star's column
    problems = []

    print(f"{'row':>3}  {'role':<5}  {'target':>13}  {'actual':>13}  width  status")
    for r in range(max(len(rows), len(spec))):
        if r >= len(spec):
            problems.append(f"row {r}: the file has more rows than the mask")
            print(f"{r:>3}  {'-':<5}  {'-':>13}  {'extra row':>13}")
            continue
        role, ts, te = spec[r]
        line = rows[r] if r < len(rows) else None
        if line is None:
            problems.append(f"row {r}: missing")
            print(f"{r:>3}  {role:<5}  {ts:>4}-{te:<4}({te - ts:>2})  {'missing':>13}")
            continue
        s, e = span(line, r == 0 and moon)
        status = []
        if (s, e) != (ts, te):
            status.append(f"width {0 if s is None else e - s} vs {te - ts}" if s is not None else "empty")
            problems.append(f"row {r}: spans {s}-{e}, the mask says {ts}-{te}")
        if s is not None and s + e - 1 != 2 * axis:
            status.append(f"centre {(s + e - 1) / 2:g} vs {axis}")
            problems.append(f"row {r}: centred on column {(s + e - 1) / 2:g}, not {axis}")
        if line != line.rstrip() or "\t" in line:
            status.append("whitespace")
            problems.append(f"row {r}: trailing whitespace or a tab")
        actual = "-" if s is None else f"{s:>4}-{e:<4}({e - s:>2})"
        print(f"{r:>3}  {role:<5}  {ts:>4}-{te:<4}({te - ts:>2})  {actual:>13}  {'' if s is None else e - s:>5}  {'; '.join(status) or 'ok'}")

    if moon and not (rows and rows[0][:1] in ("(", "[")):
        problems.append("row 0: the moon, '(' or '[', is missing from column 0")

    in_body = [r for r in comment_rows(src, rows) if r < len(spec) and spec[r][0] == "body"]
    for r in in_body:
        problems.append(f"row {r}: comment in the body")

    try:
        ast.parse(src, str(path))
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            compile(src, str(path), "exec")
        parsed = "ok"
    except (SyntaxError, Warning) as err:
        parsed = f"FAILED: {err}"
        problems.append(f"python: {err}")

    body = [r for r, (role, _, _) in enumerate(spec) if role == "body"]
    print()
    print(f"rows: {len(rows)} (star {sum(role == 'star' for role, _, _ in spec)}, "
          f"body {len(body)}, trunk {sum(role == 'trunk' for role, _, _ in spec)}), axis at column {axis}")
    print(f"comments in body rows: {len(in_body)}")
    print(f"ast.parse and compile (warnings as errors): {parsed}")
    for p in problems:
        print("  -", p)
    print(f"{len(problems)} deviations: {'PASS' if not problems else 'FAIL'}")
    return not problems


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("path", nargs="?", default=str(HERE.parent / "tree.py"))
    ap.add_argument("--mask", default=str(shape.MASK))
    a = ap.parse_args()
    sys.exit(0 if check(a.path, a.mask) else 1)


if __name__ == "__main__":
    main()
