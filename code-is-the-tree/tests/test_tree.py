"""Tests for The Code Is the Tree. They run the programs in real pseudo-terminals.

    python3 -m unittest discover -s code-is-the-tree/tests -v
"""
import os, re, shutil, signal, subprocess, sys, tempfile, threading, time, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
TREE, READABLE, QUINE = HERE / "tree.py", HERE / "tree_readable.py", HERE / "tree_quine.py"
CHECK = HERE / "tools" / "check_shape.py"
COLS, ROWS = 100, 46
HAS_PTY = sys.platform != "win32"
if HAS_PTY:
    import fcntl, pty, struct, termios

LIGHTS = {"255;0;0", "255;204;0", "0;102;255", "255;255;255"}  # red, gold, blue, white
SGR = re.compile(r"\x1b\[([0-9;?]*)([A-Za-z])|(.)", re.S)


class Term:
    """A program running in a pseudo-terminal of a fixed size, with its output collected."""

    def __init__(self, *args, cols=COLS, rows=ROWS, env=None, cwd=None):
        master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        e = {k: v for k, v in os.environ.items() if k not in ("NO_COLOR", "COLORTERM", "COLUMNS", "LINES")}
        e.update(env or {})
        self.proc = subprocess.Popen([sys.executable, *map(str, args)], stdin=slave, stdout=slave, stderr=slave,
                                     env=e, cwd=cwd, start_new_session=True)
        os.close(slave)
        self.master, self.out = master, bytearray()
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()

    def _read(self):
        while True:
            try:
                data = os.read(self.master, 1 << 16)
            except OSError:
                break
            if not data:
                break
            self.out += data

    def stop(self, sig=signal.SIGINT):
        self.proc.send_signal(sig)
        rc = self.proc.wait(10)
        self.reader.join(5)
        os.close(self.master)
        return rc, bytes(self.out)


def frames(raw):
    """Every complete frame as rows of (char, colour) cells; colour is the last SGR parameters."""
    chunks = raw.decode("utf-8", "replace").split("\x1b[H")[1:-1]
    out = []
    for chunk in chunks:
        rows, colour = [], ""
        for line in chunk.replace("\r", "").split("\n"):
            cells = []
            for m in SGR.finditer(line):
                params, cmd, ch = m.groups()
                if cmd == "m":
                    colour = params.split(";", 2)[-1] if params.startswith("38;2;") else params
                elif ch is not None:
                    cells.append((ch, colour))
            rows.append(cells)
        out.append(rows)
    return out


def tree_spans(path):
    lines = Path(path).read_text().splitlines()
    spans = []
    for r, line in enumerate(lines):
        cols = [c for c in range(1 if r == 0 else 0, len(line)) if line[c] != " "]
        spans.append((cols[0], cols[-1] + 1))
    return lines, spans


class Shape(unittest.TestCase):
    def test_tree_matches_the_mask(self):
        p = subprocess.run([sys.executable, CHECK, TREE], capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stdout)
        self.assertIn("0 deviations: PASS", p.stdout)

    def test_a_comment_in_the_body_fails(self):
        lines = TREE.read_text().split("\n")
        lines.insert(21, " " * 18 + "#" * 43)  # still valid Python: a comment line inside brackets
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / "tree.py"
            bad.write_text("\n".join(lines))
            compile(bad.read_text(), str(bad), "exec")
            p = subprocess.run([sys.executable, CHECK, bad], capture_output=True, text=True)
        self.assertEqual(p.returncode, 1)
        self.assertIn("comment in the body", p.stdout)


@unittest.skipUnless(HAS_PTY, "needs a POSIX pseudo-terminal")
class Runtime(unittest.TestCase):
    """Starts every program at once, lets them run for 3.7 s (44 frames), then stops them."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        moved = Path(cls.tmp.name) / "somewhere" / "xmas.py"
        moved.parent.mkdir()
        shutil.copy(TREE, moved)
        truecolor = {"COLORTERM": "truecolor"}
        cls.runs = {
            "record": Term(TREE, "--record", env=truecolor),
            "record2": Term(TREE, "--record", env=truecolor),
            "readable": Term(READABLE, "--record", env=truecolor),
            "moved": Term(moved, "--record", env=truecolor, cwd=cls.tmp.name),
            "256": Term(TREE),
            "nocolor": Term(TREE, env={"NO_COLOR": "1", "COLORTERM": "truecolor"}),
            "small": Term(TREE, cols=60, rows=20),
            "sigterm": Term(TREE, env=truecolor),
        }
        if QUINE.exists():
            cls.runs["quine"] = Term(QUINE, "--record", env=truecolor)
        time.sleep(3.7)
        cls.result = {k: t.stop(signal.SIGTERM if k == "sigterm" else signal.SIGINT) for k, t in cls.runs.items()}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_exits_cleanly_on_ctrl_c_and_sigterm(self):
        for name, (rc, out) in self.result.items():
            with self.subTest(name):
                self.assertEqual(rc, 0)
                self.assertNotIn(b"Traceback", out)
                self.assertTrue(out.endswith(b"\x1b[0m\x1b[?25h"), out[-40:])
                self.assertIn(b"\x1b[?25l", out)

    def test_record_is_identical_across_runs_and_versions(self):
        base = frames(self.result["record"][1])
        self.assertGreater(len(base), 40)
        for name in ("record2", "readable", "moved"):
            with self.subTest(name):
                self.assertEqual(frames(self.result[name][1])[:40], base[:40])

    def test_lit_frame_is_the_source_with_lights_and_snow_outside(self):
        self.check_lit_frame(TREE, "record")

    @unittest.skipUnless(QUINE.exists(), "no quine")
    def test_quine_lit_frame_is_its_source(self):
        self.check_lit_frame(QUINE, "quine")

    def check_lit_frame(self, path, run):
        lines, spans = tree_spans(path)
        W, H = max(map(len, lines)), len(lines)
        left, top = (COLS - W) // 2, (ROWS - H) // 2
        frame = frames(self.result[run][1])[40]
        lights = snow = 0
        for r, (s, e) in enumerate(spans):
            row = frame[r + top]
            for c in range(s - 1, e + 1):  # the row and one clear cell either side
                ch, colour = row[c + left]
                self.assertEqual(ch, lines[r][c] if s <= c < e else " ", (r, c))  # the exact source, no snow on or beside it
                lights += 0 < r < H - 3 and ch in "o@*0123456789" and colour in LIGHTS
            snow += sum(ch != " " for ch, _ in row[:s + left - 1])
        self.assertEqual(frame[top][left], (lines[0][0], "204;204;255"))  # the moon
        self.assertEqual(frame[top][left + spans[0][0]], ("*", "255;204;0"))  # the star, gold
        self.assertGreater(lights, 50)
        self.assertGreater(snow, 5)

    def test_intro_prints_the_source_unlit(self):
        frame = frames(self.result["record"][1])[12]
        lines, _ = tree_spans(TREE)
        top, left = (ROWS - len(lines)) // 2, (COLS - max(map(len, lines))) // 2
        shown = ["".join(ch for ch, _ in row).rstrip() for row in frame]
        self.assertEqual(shown[top + 5][left:], lines[5])
        self.assertEqual(shown[top + 30].strip(), "")  # not printed yet
        self.assertEqual({colour for row in frame for ch, colour in row if ch != " "}, {"204;204;255"})

    def test_lights_twinkle_and_snow_falls(self):
        a, b = frames(self.result["record"][1])[38:40]
        self.assertNotEqual(a, b)

    def test_colour_modes(self):
        self.assertIn(b"\x1b[38;2;", self.result["record"][1])
        self.assertIn(b"\x1b[38;5;", self.result["256"][1])
        self.assertNotIn(b"\x1b[38;2;", self.result["256"][1])
        self.assertNotIn(b"\x1b[38;", self.result["nocolor"][1])

    def test_too_small_says_so(self):
        out = self.result["small"][1].decode()
        self.assertIn("The tree needs 80x43; this terminal is 60x20.", out)


@unittest.skipUnless(QUINE.exists(), "no quine")
class Quine(unittest.TestCase):
    def test_prints_its_own_source_without_reading_it(self):
        src = QUINE.read_text()
        self.assertNotIn("open(", src)
        self.assertNotIn("__file__", src)
        p = subprocess.run([sys.executable, QUINE], capture_output=True, text=True)  # piped, so not a terminal
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stdout, src)

    def test_matches_its_mask(self):
        p = subprocess.run([sys.executable, CHECK, QUINE, "--mask", HERE / "tools" / "quine.mask"], capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stdout)
        self.assertIn("0 deviations: PASS", p.stdout)


if __name__ == "__main__":
    unittest.main()
