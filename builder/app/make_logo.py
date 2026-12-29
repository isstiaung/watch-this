"""Draw the mark: a dial made of eight LCD segments, one lit, around a clock's colon.

Writes web/logo.svg and app/icon.icns. Usage: tools/.venv/bin/python builder/app/make_logo.py
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
APOTHEM, HALF, GAP, LIT = 24.0, 3.7, 1.5, 1  # on a 64-unit square; LIT counts clockwise from the top


def segments():
    """Eight pointed bars, the shape of the digits' own segments, on the sides of an octagon."""
    reach = APOTHEM * math.tan(math.pi / 8) - GAP / 2
    bar = [(-reach, 0), (-reach + HALF, -HALF), (reach - HALF, -HALF), (reach, 0),
           (reach - HALF, HALF), (-reach + HALF, HALF)]
    for i in range(8):
        a = math.pi * i / 4
        yield [(32 + x * math.cos(a) - (y - APOTHEM) * math.sin(a),
                32 + x * math.sin(a) + (y - APOTHEM) * math.cos(a)) for x, y in bar]


COLON = [(32, 26.2), (32, 37.8)]
DOT = 3.0


def svg():
    shapes = []
    for i, points in enumerate(segments()):
        lit = ' class="lit"' if i == LIT else ""
        line = " ".join(f"{x:.2f} {y:.2f}" for x, y in points)
        shapes.append(f'<path{lit} d="M{line}Z"/>')
    dots = [f'<rect class="dot" x="{x - DOT:.1f}" y="{y - DOT:.1f}" width="{2 * DOT:.0f}" height="{2 * DOT:.0f}"/>' for x, y in COLON]
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' + "".join(shapes + dots) + "</svg>\n"


def icon(size=1024):
    big = size * 2
    image = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    margin = big * 0.098  # the space macOS leaves around an icon's tile
    draw.rounded_rectangle((margin, margin, big - margin, big - margin), radius=big * 0.18, fill="#15191C")
    unit = (big - 2 * margin) * 0.80 / 64
    place = lambda p: tuple(big / 2 + (n - 32) * unit for n in p)
    for i, pts in enumerate(segments()):
        draw.polygon([place(p) for p in pts], fill="#FFFF00" if i == LIT else "#4A4A12")
    for x, y in COLON:
        draw.rectangle((*place((x - DOT, y - DOT)), *place((x + DOT, y + DOT))), fill="#FFFFFF")
    return image.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    (HERE.parent / "web/logo.svg").write_text(svg())
    icon().save(HERE / "icon.icns")
