"""Rasterise a few Phosphor (fill) icons into a BMFont file for Connect IQ.

Usage: make_icons.py <Phosphor-Fill.ttf> <output-dir>
Each icon is addressed in the watch face by a plain letter.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

# letter used in the watch face -> Phosphor codepoint
ICONS = {
    "H": 0xE2A8,  # heart
    "B": 0xE0C0,  # battery-full
    "F": 0xEA88,  # footprints
    "M": 0xE330,  # moon
    "L": 0xE2DE,  # lightning (body battery)
    "S": 0xE74E,  # brain (stress)
    "U": 0xE472,  # sun (solar)
}
SIZE = 16  # icon box in pixels


def main(ttf: Path, out: Path) -> None:
    font = ImageFont.truetype(str(ttf), SIZE)
    sheet = Image.new("L", (len(ICONS) * (SIZE + 2) + 1, SIZE), 0)
    draw = ImageDraw.Draw(sheet)
    lines = []
    x = 1
    for letter, code in ICONS.items():
        left, top, right, bottom = font.getbbox(chr(code))
        # Centre the drawn shape in its square box.
        dx = (SIZE - (right - left)) // 2 - left
        dy = (SIZE - (bottom - top)) // 2 - top
        draw.text((x + dx, dy), chr(code), font=font, fill=255)
        lines.append(
            f"char id={ord(letter)} x={x} y=0 width={SIZE} height={SIZE} "
            f"xoffset=0 yoffset=0 xadvance={SIZE} page=0 chnl=15"
        )
        x += SIZE + 2
    Image.merge("RGBA", (sheet, sheet, sheet, sheet)).save(out / "icons.png")
    header = [
        f'info face="Phosphor-Fill" size={SIZE} bold=0 italic=0 charset="" unicode=1 '
        f"stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=1,1 outline=0",
        f"common lineHeight={SIZE} base={SIZE} scaleW={sheet.width} scaleH={SIZE} pages=1 packed=0",
        'page id=0 file="icons.png"',
        f"chars count={len(ICONS)}",
    ]
    (out / "icons.fnt").write_text("\n".join(header + lines) + "\n")
    print("icons", len(ICONS), "sheet", sheet.size)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
