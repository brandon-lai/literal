#!/usr/bin/env python3
"""Compose the README images, the OG card, the no-WebGL still and the index thumbnail.

Capture first, on a real GPU, in the palette that ships as the default:

    GPU=1 PALETTE=c node tools/gate.mjs frames,docs http://localhost:5173/ /tmp/ink-docs

then compose from that folder:

    python3 tools/docs_images.py /tmp/ink-docs [path/to/LXGWWenKaiTC-Regular.ttf]

Writes docs/{painting,sequence,max-zoom,page,slip}.jpg, docs/cover-shan.png,
public/og.png, public/still.webp and ../site/thumbs/ink.webp. Needs Pillow; the font
(LXGW WenKai TC v1.530, OFL-1.1) is only used for the OG card's title.
"""
from __future__ import annotations

import ast
import hashlib
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent


def pinned_font_hashes() -> dict[str, str]:
    """FONT_SHA256 from build_glyphs.py, read without importing its heavy dependencies."""
    tree = ast.parse((ROOT / "tools" / "build_glyphs.py").read_text())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", None) == "FONT_SHA256" for t in node.targets):
            return ast.literal_eval(node.value)
    return {}


WALL = (27, 25, 21)        # --wall, paper-900
ON_WALL = (242, 234, 216)  # --on-wall, paper-100
MUTED = (195, 189, 176)    # --on-wall-muted, paper-300
GAP = 6
SEQUENCE = ["t01.0", "t02.5", "t05.0", "t09.0", "t11.0", "t13.0", "t15.0", "t17.0", "t18.5", "t20.0"]
CLOSE = ["shan", "ling", "yan", "pu", "quan", "bo", "wu", "yun", "song", "ting", "zhou", "seal"]


def load(path: Path) -> Image.Image:
    if not path.exists():
        sys.exit(f"missing {path}: run the gate's frames and docs modes first")
    return Image.open(path).convert("RGB")


def sheet(tiles: list[Image.Image], cols: int, w: int, h: int) -> Image.Image:
    rows = (len(tiles) + cols - 1) // cols
    out = Image.new("RGB", (cols * w + (cols - 1) * GAP, rows * h + (rows - 1) * GAP), WALL)
    for i, t in enumerate(tiles):
        out.paste(t.resize((w, h), Image.LANCZOS), ((i % cols) * (w + GAP), (i // cols) * (h + GAP)))
    return out


def halves(src: Path, name: str) -> Image.Image:
    top, bottom = load(src / f"{name}-top.png"), load(src / f"{name}-bottom.png")
    both = Image.new("RGB", (top.width, top.height + bottom.height))
    both.paste(top, (0, 0))
    both.paste(bottom, (0, top.height))
    return both.resize((both.width // 2, both.height // 2), Image.LANCZOS)


def og(painting: Image.Image, shan: Image.Image, font: Path) -> Image.Image:
    card = Image.new("RGB", (1200, 630), WALL)
    card.paste(painting.resize((314, 558), Image.LANCZOS), (56, 36))
    # A landscape band from the 13 s hold: the field of 山 the reel's zoom lands on.
    band_h = round(shan.width * 400 / 726)
    top = 160
    card.paste(shan.crop((0, top, shan.width, top + band_h)).resize((726, 400), Image.LANCZOS), (418, 36))
    draw = ImageDraw.Draw(card)
    draw.text((416, 546), "Ink and Characters", font=ImageFont.truetype(str(font), 56), fill=ON_WALL, anchor="ls")
    draw.text((418, 590), "A landscape painted only with Chinese characters",
              font=ImageFont.truetype(str(font), 26), fill=MUTED, anchor="ls")
    return card


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    font = Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/inkfonts/LXGWWenKaiTC-Regular.ttf")
    if not font.exists():
        sys.exit(f"missing {font}: gh release download v1.530 -R lxgw/LxgwWenkaiTC -p 'LXGWWenKaiTC-Regular.ttf'")
    want = pinned_font_hashes().get(font.name)
    if want and hashlib.sha256(font.read_bytes()).hexdigest() != want:
        sys.exit(f"{font}: sha256 does not match the pinned v1.530 file")

    frames = {name: load(src / "frames" / f"{name}.png") for name in SEQUENCE}
    painting, shan = frames["t20.0"], frames["t13.0"]
    docs = ROOT / "docs"
    out: list[Path] = []

    def save(img: Image.Image, path: Path, **kw) -> None:
        img.save(path, **kw)
        out.append(path)

    save(painting, docs / "painting.jpg", quality=86, optimize=True, progressive=True)
    save(shan, docs / "cover-shan.png", optimize=True)
    save(sheet([frames[n] for n in SEQUENCE], 5, 270, 480), docs / "sequence.jpg", quality=86, optimize=True)
    close = [load(src / "docs" / f"close-{n}.png") for n in CLOSE]
    save(sheet(close, 4, 270, 270), docs / "max-zoom.jpg", quality=88, optimize=True)
    save(halves(src / "docs", "page"), docs / "page.jpg", quality=86, optimize=True)
    save(halves(src / "docs", "slip"), docs / "slip.jpg", quality=86, optimize=True)
    save(og(painting, shan, font), ROOT / "public" / "og.png", optimize=True)
    save(painting.resize((720, 1280), Image.LANCZOS), ROOT / "public" / "still.webp", quality=80, method=6)
    thumb = painting.crop((0, 40, 1080, 1390)).resize((320, 400), Image.LANCZOS)
    save(thumb, ROOT.parent / "site" / "thumbs" / "ink.webp", quality=82, method=6)

    zooms = json.loads((src / "docs" / "close.json").read_text())
    print("max-zoom tiles:", ", ".join(f"{z['char']} {z['zoom']}x" for z in zooms))
    for p in out:
        print(f"{p.stat().st_size:>8}  {p.relative_to(ROOT.parent)}")


if __name__ == "__main__":
    main()
