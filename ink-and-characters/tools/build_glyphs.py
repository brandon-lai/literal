#!/usr/bin/env python3
"""Build the glyph textures for Ink and Characters.

Outputs (all committed, so the app never needs the source font at runtime):
  src/assets/glyphs/msdf.png    one 192x192 MSDF cell per glyph, stacked vertically (RGB)
  src/assets/glyphs/cover.png   the same cells as exact-area coverage (R), a bleed halo (G)
                            and a wide wet halo used while ink lands (B)
  src/data/glyphs.json      cell geometry, glyph order and per-glyph ink metrics, and
                            after the font's own glyphs, the emboldened cells (BOLD)
  src/assets/fonts/wenkai-tc-subset.woff2   UI subset for the tooltip and labels
                            (--ui-only rebuilds just this, after the interface's text changes)

Both textures use the same mapping from font units to texels, so the MSDF used up
close and the mipmapped coverage used far away agree on where the ink is and on
how much of it there is. That shared mean is what keeps tone steady through a zoom.

Needs: msdfgen on PATH, and Python with fonttools, brotli, freetype-py, numpy, scipy, pillow.
Font:  LXGW WenKai TC v1.530 (OFL-1.1). Fetch with
       gh release download v1.530 -R lxgw/LxgwWenkaiTC -p 'LXGWWenKaiTC-Medium.ttf' -p 'LXGWWenKaiTC-Regular.ttf'
"""
from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import freetype
import freetype.raw
import numpy as np
from fontTools import subset
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parent.parent
FONT_SHA256 = {
    "LXGWWenKaiTC-Medium.ttf": "649efd8516f42d36eacc05480d5dbd2713fb28fbd2bbee8ea76fc40875045c49",
    "LXGWWenKaiTC-Regular.ttf": "6662480a3f95b4a90c80b189c679617a48adce3a505118a6af63ce5a482b83fa",
}

CELL = 192          # texels per cell side
UNITS = 1200        # font units across a cell (em is 1000)
SCALE = CELL / UNITS  # 0.16 texels per unit, so the em is 160 texels
X0 = -100           # font-unit x at the cell's left edge
Y0 = -220           # font-unit y at the cell's bottom edge (ideographic em box is -120..880)
PX_RANGE = 8        # MSDF distance range in texels
HALO_SIGMA = 6.0    # texels; bleed halo
WET_SIGMA = 14.0    # texels; wide halo for ink landing

# Characters that also get an emboldened cell, and by how many font units the outline
# grows (FreeType's FT_Outline_Embolden, the synthetic bold browsers use). The patch of
# 山 the reel's zoom lands on is set in these: separated so each can be read, regular
# 山 carry about half the ink of the overlapping strokes around them, and the patch
# showed as a pale disc at full view. At 60 units 山 covers 0.33 of its em, not 0.19, and
# still reads as a brush-written 山 with open counters.
BOLD = {"山": 60}

PINYIN = "āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüÜĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙ"
UI_PUNCT = "‘’“”–—…·×→←↑↓＋－，。、：；「」『』（）〈〉《》\u3000"
# The interface also prints Chinese outside the painting (the inscription's citation in
# the About sheet), so the subset takes every CJK character found in these files too.
UI_SOURCES = ["index.html", "src/ui/*.ts", "src/data/dictionary.json"]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def ui_cjk() -> str:
    found: set[str] = set()
    for pattern in UI_SOURCES:
        for path in ROOT.glob(pattern):
            found.update(ch for ch in path.read_text() if ord(ch) >= 0x2E80)
    return "".join(sorted(found))


def build_ui_subset(ui_font: Path, chars: list[str]) -> bool:
    fonts_dir = ROOT / "src/assets/fonts"
    fonts_dir.mkdir(parents=True, exist_ok=True)
    text = "".join(chars) + "".join(chr(i) for i in range(0x20, 0x7F)) + PINYIN + UI_PUNCT + ui_cjk()
    opts = subset.Options()
    opts.flavor = "woff2"
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.name_languages = ["*"]
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    ui = TTFont(ui_font)
    sub.populate(text=text)
    sub.subset(ui)
    ui.flavor = "woff2"
    ui.save(fonts_dir / "wenkai-tc-subset.woff2")
    ui_cmap = TTFont(fonts_dir / "wenkai-tc-subset.woff2").getBestCmap()
    lost = sorted({ch for ch in text if ord(ch) not in ui_cmap and ch != " "})
    if lost:
        print("UI subset is missing:", "".join(lost), file=sys.stderr)
    print(f"UI subset: {len(ui_cmap)} code points")
    return not lost


def glyph_chars(dictionary: dict) -> list[str]:
    chars: list[str] = []
    for el in dictionary["elements"]:
        for c in [el["primary"], *el["variants"]]:
            if c not in chars:
                chars.append(c)
    for line in dictionary["inscription"]["lines"]:
        for c in line:
            if c not in chars:
                chars.append(c)
    return chars


def msdf_cell(font: Path, char: str, tmp: Path) -> np.ndarray:
    out = tmp / f"{ord(char):x}.png"
    cmd = [
        "msdfgen", "msdf",
        "-font", str(font), f"0x{ord(char):X}",
        "-noemnormalize",
        "-dimensions", str(CELL), str(CELL),
        "-pxrange", str(PX_RANGE),
        "-scale", f"{SCALE}",
        "-translate", f"{-X0}", f"{-Y0}",
        "-coloringstrategy", "inktrap",
        "-o", str(out),
    ]
    subprocess.run(cmd, check=True, capture_output=True)
    img = np.asarray(Image.open(out).convert("RGB"), dtype=np.uint8)
    assert img.shape == (CELL, CELL, 3), img.shape
    return img


def coverage_cell(face: freetype.Face, char: str) -> np.ndarray:
    """Exact-area coverage from FreeType's analytic rasterizer, same mapping as msdfgen."""
    face.set_char_size(int(round(1000 * SCALE * 64)))  # 160 px em at 72 dpi, units_per_em 1000
    dx = int(round(-X0 * SCALE * 64))
    dy = int(round(-Y0 * SCALE * 64))
    face.set_transform(freetype.Matrix(0x10000, 0, 0, 0x10000), freetype.Vector(dx, dy))
    face.load_char(char, freetype.FT_LOAD_NO_HINTING | freetype.FT_LOAD_NO_BITMAP | freetype.FT_LOAD_RENDER)
    g = face.glyph
    bm = g.bitmap
    src = np.array(bm.buffer, dtype=np.uint8).reshape(bm.rows, bm.pitch)[:, : bm.width]
    cell = np.zeros((CELL, CELL), dtype=np.float64)
    r0 = CELL - g.bitmap_top
    c0 = g.bitmap_left
    assert r0 >= 0 and c0 >= 0 and r0 + bm.rows <= CELL and c0 + bm.width <= CELL, (char, r0, c0)
    cell[r0 : r0 + bm.rows, c0 : c0 + bm.width] = src / 255.0
    return cell


def bold_font(font: Path, char: str, strength: int, tmp: Path) -> Path:
    """A one-glyph copy of the font whose `char` is emboldened by `strength` font units.

    The outline grows by half the strength on every side; FreeType grows it up and to the
    right, so it is moved back to keep the glyph centred where the regular one is.
    """
    base = TTFont(font)
    opts = subset.Options()
    opts.notdef_outline = True
    opts.drop_tables += ["meta"]
    sub = subset.Subsetter(opts)
    sub.populate(text=char)
    sub.subset(base)
    plain = tmp / "plain.ttf"
    base.save(plain)
    face = freetype.Face(str(plain))
    face.load_char(char, freetype.FT_LOAD_NO_SCALE | freetype.FT_LOAD_NO_HINTING)
    outline = face.glyph.outline
    ref = ctypes.byref(outline._FT_Outline)
    if freetype.raw.FT_Outline_Embolden(ref, strength) != 0:
        raise RuntimeError(f"FT_Outline_Embolden failed for {char}")
    freetype.raw.FT_Outline_Translate(ref, -(strength // 2), -(strength // 2))
    pen = TTGlyphPen(None)
    state = {"open": False}

    def move_to(a, _ctx):
        if state["open"]:
            pen.closePath()
        pen.moveTo((a.x, a.y))
        state["open"] = True

    def line_to(a, _ctx):
        pen.lineTo((a.x, a.y))

    def conic_to(a, b, _ctx):
        pen.qCurveTo((a.x, a.y), (b.x, b.y))

    def cubic_to(*_args):
        raise RuntimeError("a TrueType outline has no cubic segments")

    outline.decompose(None, move_to=move_to, line_to=line_to, conic_to=conic_to, cubic_to=cubic_to)
    if state["open"]:
        pen.closePath()
    name = base.getBestCmap()[ord(char)]
    glyph = pen.glyph()
    glyph.recalcBounds(base["glyf"])
    base["glyf"][name] = glyph
    # FreeType places a TrueType outline by its left side bearing, so that moves too.
    base["hmtx"][name] = (base["hmtx"][name][0], glyph.xMin)
    out = tmp / f"bold-{ord(char):x}.ttf"
    base.save(out)
    return out


def msdf_inside(msdf: np.ndarray) -> np.ndarray:
    m = msdf.astype(np.float64) / 255.0
    med = np.maximum(np.minimum(m[..., 0], m[..., 1]), np.minimum(np.maximum(m[..., 0], m[..., 1]), m[..., 2]))
    return med > 0.5


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--font", default="/tmp/inkfonts/LXGWWenKaiTC-Medium.ttf")
    ap.add_argument("--ui-font", default="/tmp/inkfonts/LXGWWenKaiTC-Regular.ttf")
    ap.add_argument("--ui-only", action="store_true", help="rebuild only the UI font subset, not the atlases")
    args = ap.parse_args()
    font = Path(args.font)
    ui_font = Path(args.ui_font)
    for p in (font, ui_font):
        want = FONT_SHA256.get(p.name)
        got = sha256(p)
        if want != got:
            print(f"{p}: sha256 {got} does not match the pinned v1.530 file", file=sys.stderr)
            return 1

    dictionary = json.loads((ROOT / "src/data/dictionary.json").read_text())
    chars = glyph_chars(dictionary)
    if args.ui_only:
        return 0 if build_ui_subset(ui_font, chars) else 1

    tt = TTFont(font)
    cmap = tt.getBestCmap()
    missing = [c for c in chars if ord(c) not in cmap]
    if missing:
        print("missing from cmap:", "".join(missing), file=sys.stderr)
        return 1
    assert tt["head"].unitsPerEm == 1000

    msdf_rows, cover_rows, metrics, bold = [], [], {}, {}

    def add_cell(cell_font: Path, face: freetype.Face, c: str, tmp: Path) -> dict | None:
        msdf = msdf_cell(cell_font, c, tmp)
        cov = coverage_cell(face, c)
        # The two representations must agree on the shape.
        inside = msdf_inside(msdf)
        solid = cov > 0.5
        iou = (inside & solid).sum() / max(1, (inside | solid).sum())
        if iou < 0.97:
            print(f"{c}: MSDF and coverage disagree (IoU {iou:.3f})", file=sys.stderr)
            return None
        halo = gaussian_filter(cov, HALO_SIGMA, mode="constant")
        wet = gaussian_filter(cov, WET_SIGMA, mode="constant")
        wet = wet / max(wet.max(), 1e-6)
        halo = halo / max(halo.max(), 1e-6)
        rgb = np.stack([cov, halo, wet], axis=-1)
        msdf_rows.append(msdf)
        cover_rows.append(np.clip(np.round(rgb * 255), 0, 255).astype(np.uint8))
        ys, xs = np.nonzero(cov > 0.02)
        em = 1000 * SCALE
        return {
            "area": round(float(cov.sum()) / (em * em), 5),
            "bbox": [
                round((xs.min() - (-X0 * SCALE)) / em, 4),
                round(((CELL + Y0 * SCALE) - (ys.max() + 1)) / em + 0.0, 4),
                round((xs.max() + 1 - (-X0 * SCALE)) / em, 4),
                round(((CELL + Y0 * SCALE) - ys.min()) / em, 4),
            ],
            "iou": round(float(iou), 4),
            # The cell's exact mean as stored, for the texture's 1x1 mip level (see gl.ts).
            "mean": [round(float(v), 2) for v in cover_rows[-1].reshape(-1, 3).mean(axis=0)],
        }

    face = freetype.Face(str(font))
    with tempfile.TemporaryDirectory() as td:
        for c in chars:
            m = add_cell(font, face, c, Path(td))
            if m is None:
                return 1
            metrics[c] = m
        # The emboldened cells follow the font's own, in BOLD's order.
        for c, strength in BOLD.items():
            bf = bold_font(font, c, strength, Path(td))
            m = add_cell(bf, freetype.Face(str(bf)), c, Path(td))
            if m is None:
                return 1
            bold[c] = {**m, "strength": strength}

    out_dir = ROOT / "src/assets/glyphs"
    out_dir.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.concatenate(msdf_rows, axis=0), "RGB").save(out_dir / "msdf.png", optimize=True)
    Image.fromarray(np.concatenate(cover_rows, axis=0), "RGB").save(out_dir / "cover.png", optimize=True)

    em_top = (CELL + Y0 * SCALE) - 880 * SCALE  # texel row of the em box top (y = 880)
    info = {
        "font": "LXGW WenKai TC Medium v1.530",
        "cell": CELL,
        "em": 1000 * SCALE,
        "pxRange": PX_RANGE,
        "emBox": {"left": -X0 * SCALE / CELL, "top": em_top / CELL, "size": 1000 * SCALE / CELL},
        "chars": chars,
        "metrics": metrics,
        "bold": bold,
    }
    (ROOT / "src/data/glyphs.json").write_text(json.dumps(info, ensure_ascii=False, indent=1) + "\n")

    if not build_ui_subset(ui_font, chars):
        return 1
    print(f"{len(chars)} glyphs: {''.join(chars)}")
    for c, m in bold.items():
        print(f"bold {c}: covers {m['area']:.3f} of the em ({metrics[c]['area']:.3f} regular)")
    print("min IoU", min(m["iou"] for m in [*metrics.values(), *bold.values()]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
