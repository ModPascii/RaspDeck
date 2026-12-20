#!/usr/bin/env python3
"""Generates the RaspDeck logo family (SVG) from code.

The mark is a raspberry whose drupelets are deck keys: a 3-3-2-1 key layout
with rounded outer corners and a green calyx on top. One key is "pressed".

Usage:  python tools/build_logo.py [--font path/to/InterDisplay-ExtraBold.otf]
Writes: assets/logo/*.svg  (PNG/ICO export: tools/export_logo.py)
"""
from __future__ import annotations

import argparse
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "logo"

BERRY_TOP = "#FF4D8D"
BERRY_BOTTOM = "#D3165E"
BERRY_EDGE = "#8F0D41"
KEY_LIT_TOP = "#FFD3E3"
KEY_LIT_BOTTOM = "#FF8DB6"
LEAF_A = "#4BE38F"
LEAF_B = "#16A85A"
TILE_TOP = "#232535"
TILE_BOTTOM = "#11121A"
INK_LIGHT = "#FFFFFF"
INK_DARK = "#161722"
ACCENT = "#FF3D7F"


def rrect(x, y, w, h, tl, tr, br, bl):
    """Rounded rectangle path with an individual radius per corner."""
    return (
        f"M{x + tl:.2f},{y:.2f}"
        f"H{x + w - tr:.2f}"
        f"A{tr},{tr} 0 0 1 {x + w:.2f},{y + tr:.2f}"
        f"V{y + h - br:.2f}"
        f"A{br},{br} 0 0 1 {x + w - br:.2f},{y + h:.2f}"
        f"H{x + bl:.2f}"
        f"A{bl},{bl} 0 0 1 {x:.2f},{y + h - bl:.2f}"
        f"V{y + tl:.2f}"
        f"A{tl},{tl} 0 0 1 {x + tl:.2f},{y:.2f}Z"
    )


K = 74      # key size
STEP = 86   # key pitch
R = 15      # normal corner radius
RB = 34     # outer (silhouette) corner radius
CX = 256


def keys():
    """Yields (path, lit) for every key of the berry, in a 512 box."""
    rows = [
        # (y, [ (center_x, (tl, tr, br, bl)) ... ])
        (126, [(CX - STEP, (RB, R, R, R)), (CX, (R, R, R, R)), (CX + STEP, (R, RB, R, R))]),
        (212, [(CX - STEP, (R, R, R, RB)), (CX, (R, R, R, R)), (CX + STEP, (R, R, RB, R))]),
        (298, [(CX - STEP / 2, (R, R, R, RB)), (CX + STEP / 2, (R, R, RB, R))]),
        (384, [(CX, (R, R, RB + 4, RB + 4))]),
    ]
    for ri, (y, row) in enumerate(rows):
        for ci, (cx, radii) in enumerate(row):
            lit = ri == 1 and ci == 2
            yield rrect(cx - K / 2, y, K, K, *radii), lit


def calyx():
    """Green leaves + stem sitting on top of the berry."""
    left = ("M250,140 C218,148 176,140 150,112 C140,101 134,88 132,74 "
            "C152,78 196,86 222,104 C236,114 246,126 250,140 Z")
    right = ("M262,140 C294,150 338,142 366,112 C376,101 382,86 384,70 "
             "C362,76 318,84 292,102 C278,112 266,126 262,140 Z")
    mid = ("M256,146 C244,128 240,104 248,78 C252,66 256,60 258,56 "
           "C262,62 268,72 270,86 C274,108 268,130 256,146 Z")
    vein_l = "M244,132 C220,118 186,102 150,86"
    vein_r = "M268,132 C292,118 328,100 366,84"
    return left, right, mid, vein_l, vein_r


def defs(prefix: str) -> str:
    return f"""
  <defs>
    <linearGradient id="{prefix}key" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{BERRY_TOP}"/>
      <stop offset="1" stop-color="{BERRY_BOTTOM}"/>
    </linearGradient>
    <linearGradient id="{prefix}lit" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{KEY_LIT_TOP}"/>
      <stop offset="1" stop-color="{KEY_LIT_BOTTOM}"/>
    </linearGradient>
    <linearGradient id="{prefix}leaf" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="{LEAF_A}"/>
      <stop offset="1" stop-color="{LEAF_B}"/>
    </linearGradient>
    <radialGradient id="{prefix}glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#FFB3CF" stop-opacity="0.85"/>
      <stop offset="1" stop-color="#FF3D7F" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="{prefix}gloss" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.28"/>
      <stop offset="0.42" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="{prefix}tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{TILE_TOP}"/>
      <stop offset="1" stop-color="{TILE_BOTTOM}"/>
    </linearGradient>
  </defs>"""


def mark_group(prefix: str, transform: str = "") -> str:
    parts = [f'<g{f" transform={chr(34)}{transform}{chr(34)}" if transform else ""}>']
    # depth: a darker copy of every key, offset downwards
    for path, _lit in keys():
        parts.append(f'  <path d="{path}" fill="{BERRY_EDGE}" transform="translate(0,6)"/>')
    for path, lit in keys():
        if lit:
            parts.append(f'  <circle cx="{CX + STEP}" cy="250" r="78" fill="url(#{prefix}glow)"/>')
            parts.append(f'  <path d="{path}" fill="url(#{prefix}lit)" transform="translate(0,4)"/>')
        else:
            parts.append(f'  <path d="{path}" fill="url(#{prefix}key)"/>')
            # glossy highlight along the top edge
            parts.append(f'  <path d="{path}" fill="url(#{prefix}gloss)"/>')
    left, right, mid, vl, vr = calyx()
    parts.append(f'  <path d="{left}" fill="url(#{prefix}leaf)"/>')
    parts.append(f'  <path d="{right}" fill="url(#{prefix}leaf)"/>')
    parts.append(f'  <path d="{mid}" fill="{LEAF_B}"/>')
    parts.append(f'  <path d="{vl}" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="4" '
                 f'stroke-linecap="round" fill="none"/>')
    parts.append(f'  <path d="{vr}" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="4" '
                 f'stroke-linecap="round" fill="none"/>')
    parts.append("</g>")
    return "\n  ".join(parts)


def svg(width, height, body, title="RaspDeck"):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" '
            f'width="{width}" height="{height}" role="img" aria-label="{title}">\n'
            f"  <title>{title}</title>{body}\n</svg>\n")


def wordmark_paths(font_path: str, text_parts, size: float, x: float, baseline: float):
    """Converts text to SVG paths so the logo renders identically everywhere."""
    from fontTools.pens.svgPathPen import SVGPathPen
    from fontTools.pens.transformPen import TransformPen
    from fontTools.ttLib import TTFont

    font = TTFont(font_path)
    glyph_set = font.getGlyphSet()
    cmap = font.getBestCmap()
    upm = font["head"].unitsPerEm
    scale = size / upm
    hmtx = font["hmtx"]
    out = []
    cursor = x
    tracking = -0.02 * size
    for text, color in text_parts:
        d = []
        for ch in text:
            gname = cmap[ord(ch)]
            pen = SVGPathPen(glyph_set)
            tpen = TransformPen(pen, (scale, 0, 0, -scale, cursor, baseline))
            glyph_set[gname].draw(tpen)
            d.append(pen.getCommands())
            cursor += hmtx[gname][0] * scale + tracking
        out.append(f'<path d="{" ".join(d)}" fill="{color}"/>')
    return "\n  ".join(out), cursor - x


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--font", default="/usr/share/fonts/opentype/inter/InterDisplay-ExtraBold.otf")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)

    # 1) bare mark, transparent background
    (OUT / "raspdeck-mark.svg").write_text(
        svg(512, 512, defs("m") + "\n  " + mark_group("m")))

    # 2) app icon: dark tile + mark
    tile = f'<rect x="0" y="0" width="512" height="512" rx="112" fill="url(#ttile)"/>'
    ring = ('<rect x="6" y="6" width="500" height="500" rx="106" fill="none" '
            'stroke="#FFFFFF" stroke-opacity="0.06" stroke-width="4"/>')
    (OUT / "raspdeck-icon.svg").write_text(
        svg(512, 512, defs("t") + "\n  " + tile + "\n  " + ring + "\n  "
            + mark_group("t", "translate(256 262) scale(0.9) translate(-256 -258)")))

    # 3) horizontal lockups (dark / light backgrounds)
    for variant, ink in (("dark", INK_LIGHT), ("light", INK_DARK)):
        words, width = wordmark_paths(args.font, [("Rasp", ink), ("Deck", ACCENT)], 230, 520, 345)
        total_w = int(520 + width + 40)
        body = (defs(variant[0]) + "\n  "
                + mark_group(variant[0], "translate(20 0)") + "\n  " + words)
        (OUT / f"raspdeck-logo-{variant}.svg").write_text(svg(total_w, 512, body))

    print("wrote", ", ".join(p.name for p in sorted(OUT.glob("*.svg"))))


if __name__ == "__main__":
    main()
