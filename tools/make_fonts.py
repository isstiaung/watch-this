"""Rasterise a TrueType font into the BMFont files Connect IQ loads as custom fonts.

Usage: make_fonts.py <ttf> <output-dir>
Only capitals, digits and a little punctuation are needed, so each font's
line box is fitted to the capital height; that makes vertical centring exact.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789%+-:./ "
# name -> height of the capitals in pixels
CAP_HEIGHTS = {"label": 12, "value": 16, "date": 18}
PAD = 2  # blank rows above and below the capitals


def build(ttf: Path, out: Path, name: str, cap_height: int) -> None:
    # Smallest point size whose capitals reach the requested height.
    size = cap_height
    while True:
        font = ImageFont.truetype(str(ttf), size)
        cap_top, cap_bottom = font.getbbox("H")[1], font.getbbox("H")[3]
        if cap_bottom - cap_top >= cap_height:
            break
        size += 1
    line_height = cap_bottom - cap_top + 2 * PAD

    glyphs = []
    x = 1
    for ch in CHARS:
        left, top, right, bottom = font.getbbox(ch)
        width = max(right - left, 0)
        glyphs.append((ch, x, left, width, round(font.getlength(ch))))
        x += width + 2
    sheet_w = x
    sheet = Image.new("L", (sheet_w, line_height), 0)
    draw = ImageDraw.Draw(sheet)
    for ch, gx, left, width, _ in glyphs:
        if width:
            draw.text((gx - left, PAD - cap_top), ch, font=font, fill=255)

    # Coverage goes into both the colour and alpha channels so the glyphs read
    # correctly whichever one the resource compiler samples.
    rgba = Image.merge("RGBA", (sheet, sheet, sheet, sheet))
    rgba.save(out / f"{name}.png")

    lines = [
        f'info face="{ttf.stem}" size={size} bold=1 italic=0 charset="" unicode=1 stretchH=100 '
        f"smooth=1 aa=1 padding=0,0,0,0 spacing=1,1 outline=0",
        f"common lineHeight={line_height} base={line_height - PAD} scaleW={sheet_w} "
        f"scaleH={line_height} pages=1 packed=0",
        f'page id=0 file="{name}.png"',
        f"chars count={len(glyphs)}",
    ]
    for ch, gx, left, width, advance in glyphs:
        lines.append(
            f"char id={ord(ch)} x={gx} y=0 width={width} height={line_height} "
            f"xoffset={left} yoffset=0 xadvance={advance} page=0 chnl=15"
        )
    (out / f"{name}.fnt").write_text("\n".join(lines) + "\n")
    print(name, size, "line height", line_height, "sheet", sheet_w)


if __name__ == "__main__":
    ttf, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    for name, cap_height in CAP_HEIGHTS.items():
        build(ttf, out, name, cap_height)
