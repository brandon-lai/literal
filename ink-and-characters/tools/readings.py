#!/usr/bin/env python3
"""Write src/data/readings.json from Unihan.

Each character gets the reading for the sense the painting uses, an English gloss,
and the Unihan fields that back it. The script refuses to write a reading that
Unihan does not attest: the Mandarin must appear in kMandarin, kHanyuPinyin,
kXHC1983 or kSMSZD2003Readings, and the Cantonese in kCantonese or the Cantonese
half of kSMSZD2003Readings.

Source: Unicode Han Database (Unihan) 18.0, Unihan_Readings.txt, from
https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# char: (pinyin, jyutping, gloss). The gloss is the sense this painting uses.
CHOSEN = {
    "山": ("shān", "saan1", "mountain"),
    "峰": ("fēng", "fung1", "peak, summit"),
    "嶺": ("lǐng", "ling5", "mountain ridge"),
    "岩": ("yán", "ngaam4", "rock, crag"),
    "石": ("shí", "sek6", "stone"),
    "崖": ("yá", "ngaai4", "cliff"),
    "水": ("shuǐ", "seoi2", "water"),
    "波": ("bō", "bo1", "waves"),
    "流": ("liú", "lau4", "to flow, current"),
    "江": ("jiāng", "gong1", "river"),
    "瀑": ("pù", "buk6", "waterfall"),
    "泉": ("quán", "cyun4", "spring, source of a stream"),
    "霧": ("wù", "mou6", "fog, mist"),
    "煙": ("yān", "jin1", "smoke, haze"),
    "雲": ("yún", "wan4", "cloud"),
    "氣": ("qì", "hei3", "air, vapour"),
    "松": ("sōng", "cung4", "pine tree"),
    "木": ("mù", "muk6", "tree, wood"),
    "林": ("lín", "lam4", "grove, forest"),
    "葉": ("yè", "jip6", "leaf"),
    "苔": ("tái", "toi4", "moss"),
    "亭": ("tíng", "ting4", "pavilion"),
    "屋": ("wū", "uk1", "house, shelter"),
    "舟": ("zhōu", "zau1", "boat"),
    "人": ("rén", "jan4", "person"),
    "漁": ("yú", "jyu4", "to fish, fisherman"),
    "月": ("yuè", "jyut6", "moon"),
    "鳥": ("niǎo", "niu5", "bird"),
    "賴": ("lài", "laai6", "the surname Lai"),
    "行": ("xíng", "hang4", "to walk"),
    "到": ("dào", "dou3", "to arrive at"),
    "窮": ("qióng", "kung4", "to come to an end"),
    "處": ("chù", "cyu3", "place"),
    "坐": ("zuò", "zo6", "to sit"),
    "看": ("kàn", "hon3", "to watch"),
    "起": ("qǐ", "hei2", "to rise"),
    "時": ("shí", "si4", "time, moment"),
}

FIELDS = ("kMandarin", "kHanyuPinyin", "kXHC1983", "kCantonese", "kSMSZD2003Readings", "kDefinition")


def load_unihan(path: Path, chars: set[str]) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {c: {} for c in chars}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.startswith("U+"):
            continue
        cp, field, value = line.split("\t", 2)
        ch = chr(int(cp[2:], 16))
        if ch in out and field in FIELDS:
            out[ch][field] = value
    return out


def mandarin_attested(rec: dict[str, str]) -> set[str]:
    got = set(rec.get("kMandarin", "").split())
    for field in ("kHanyuPinyin", "kXHC1983"):
        for m in re.finditer(r":([^\s]+)", rec.get(field, "")):
            got.update(m.group(1).split(","))
    for m in re.finditer(r"([^\s粵,]+)粵", rec.get("kSMSZD2003Readings", "")):
        got.add(m.group(1))
    return {re.sub(r"\*$", "", g) for g in got}


def cantonese_attested(rec: dict[str, str]) -> set[str]:
    got = set(rec.get("kCantonese", "").split())
    for m in re.finditer(r"粵([a-z0-9]+(?:,[a-z0-9]+)*)", rec.get("kSMSZD2003Readings", "")):
        got.update(m.group(1).split(","))
    return got


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--unihan", default="/tmp/unihan/Unihan_Readings.txt")
    args = ap.parse_args()
    dictionary = json.loads((ROOT / "src/data/dictionary.json").read_text())
    need = set()
    for el in dictionary["elements"]:
        need.update([el["primary"], *el["variants"]])
    for line in dictionary["inscription"]["lines"]:
        need.update(line)
    if need != set(CHOSEN):
        print("readings table out of step with dictionary:", sorted(need ^ set(CHOSEN)), file=sys.stderr)
        return 1
    unihan = load_unihan(Path(args.unihan), need)
    out = {}
    ok = True
    for ch, (py, jp, gloss) in CHOSEN.items():
        rec = unihan[ch]
        if py not in mandarin_attested(rec):
            print(f"{ch}: {py} not attested in Unihan ({rec.get('kMandarin')})", file=sys.stderr)
            ok = False
        if jp not in cantonese_attested(rec):
            print(f"{ch}: {jp} not attested in Unihan ({rec.get('kCantonese')})", file=sys.stderr)
            ok = False
        out[ch] = {
            "pinyin": py,
            "jyutping": jp,
            "meaning": gloss,
            "unihan": {k: rec[k] for k in FIELDS if k in rec},
        }
    if not ok:
        return 1
    payload = {
        "source": "Unicode Han Database (Unihan) 18.0, Unihan_Readings.txt",
        "readings": out,
    }
    (ROOT / "src/data/readings.json").write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n")
    print(f"wrote {len(out)} readings")
    return 0


if __name__ == "__main__":
    sys.exit(main())
