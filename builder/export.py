"""Turn a face design into a .prg for one watch.

Usage: export.py <design.json> <watch-id> <output.prg>
       export.py --list          the layouts, metrics, wake-ups and watches as JSON
"""
import json
import re
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

import catalog
import toolkit

ROOT = Path(__file__).resolve().parent
FONT_SRC = ROOT.parent / "tools/font-src"
TEXT_FONT = FONT_SRC / "Rajdhani-Bold.ttf"
ICON_FONT = FONT_SRC / "Phosphor-Fill.ttf"
# Each font carries only what it draws, since fonts count towards a face's memory.
CHARS = {"label": "AMPO2", "value": "0123456789-.", "date": "0123456789ABCDEFGHIJLMNOPRSTUVWY"}
# Faces with the same name are the same app, so a new export replaces the old one.
NAMESPACE = uuid.UUID("6f1c1a52-6a55-4f0b-9b5e-2f1f0c7a9d11")


class DesignError(ValueError):
    """The design asks for something the builder does not offer."""


def check(design):
    """Return a clean copy of a design, or raise DesignError."""
    if not isinstance(design, dict):
        raise DesignError("The design is not a JSON object.")
    for part, kind in dict(layout=str, wake=str, wheel=str, colours=dict, slots=dict, moves=dict, effects=dict).items():
        if not isinstance(design.get(part, kind()), kind):
            raise DesignError(f"The design's {part} is not valid.")
    design = catalog.upgrade(design)
    name = str(design.get("name", "")).strip()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 \-]{0,23}", name):
        raise DesignError("Name the face with 1-24 letters, numbers, spaces or dashes.")
    layout = catalog.LAYOUTS.get(design.get("layout"))
    if not layout:
        raise DesignError("Unknown layout.")
    if design["wake"] not in catalog.WAKES:
        raise DesignError("Unknown wake-up.")
    colours = {}
    for key in [*catalog.COLOURS, "ghost"]:
        value = str((design.get("colours") or {}).get(key, "")).upper().lstrip("#")
        if not re.fullmatch(r"[0-9A-F]{6}", value):
            raise DesignError(f"The colour for '{key}' is missing or not valid.")
        colours[key] = value
    moves = {}
    fixed = {"Time"} if layout["time"]["style"] == "hands" else set()
    for part in {"Time", "Date", *layout["places"]} - fixed:
        at = design["moves"].get(part)
        if at is None:
            continue
        if not (isinstance(at, (list, tuple)) and len(at) == 2
                and all(type(n) is int and 0 <= n <= 280 for n in at)):
            raise DesignError(f"The position of '{part}' is not valid.")
        moves[part] = list(at)
    slots = {}
    for part, place in layout["places"].items():
        metric = design["slots"].get(part, "none")
        if metric != "none" and metric not in [*catalog.KINDS[place["kind"]]]:
            raise DesignError(f"'{part}' cannot show that.")
        if catalog.is_wide(metric) and not place["wide"] and part not in moves:
            raise DesignError(f"{catalog.METRICS[metric]['label']} is too long for '{part}'.")
        slots[part] = metric
    return dict(name=name, layout=design["layout"], wake=design["wake"], colours=colours,
                slots=slots, moves=moves,
                effects={e: bool(design["effects"].get(e)) for e in catalog.EFFECTS})


def text_font(cap_height):
    """The text font at the smallest size whose capitals reach cap_height."""
    size = cap_height
    while True:
        font = ImageFont.truetype(str(TEXT_FONT), size)
        box = font.getbbox("H")
        if box[3] - box[1] >= cap_height:
            return font
        size += 1


def _write_bmfont(out, name, height, glyphs, sheet):
    Image.merge("RGBA", (sheet,) * 4).save(out / f"{name}.png")
    lines = [
        f'info face="{name}" size={height} bold=0 italic=0 charset="" unicode=1 stretchH=100 '
        "smooth=1 aa=1 padding=0,0,0,0 spacing=1,1 outline=0",
        f"common lineHeight={height} base={height} scaleW={sheet.width} scaleH={height} pages=1 packed=0",
        f'page id=0 file="{name}.png"', f"chars count={len(glyphs)}"]
    lines += [f"char id={ord(ch)} x={x} y=0 width={w} height={height} xoffset={left} yoffset=0 "
              f"xadvance={advance} page=0 chnl=15" for ch, x, w, left, advance in glyphs]
    (out / f"{name}.fnt").write_text(encoding="utf-8", data="\n".join(lines) + "\n")


def make_text_font(out, name, cap_height):
    font = text_font(cap_height)
    _, top, _, bottom = font.getbbox("H")
    height = bottom - top + 4  # two blank rows above and below the capitals
    boxes = [(ch, *font.getbbox(ch)[::2]) for ch in CHARS[name]]
    sheet = Image.new("L", (sum(r - l + 2 for _, l, r in boxes) + 1, height), 0)
    draw, glyphs, x = ImageDraw.Draw(sheet), [], 1
    for ch, left, right in boxes:
        draw.text((x - left, 2 - top), ch, font=font, fill=255)
        glyphs.append((ch, x, right - left, left, round(font.getlength(ch))))
        x += right - left + 2
    _write_bmfont(out, name, height, glyphs, sheet)


def icon_letter(metric):
    """Icons are addressed by a plain letter: A for metric 1, B for 2, ..."""
    return chr(ord("A") + metric["id"] - 1)


def make_icon_font(out, size, metrics):
    font = ImageFont.truetype(str(ICON_FONT), size)
    # A font cannot be empty, so a face with no icons still carries one.
    icons = [m for k, m in catalog.METRICS.items() if k in metrics and m["icon"]] or [catalog.METRICS["heart"]]
    sheet = Image.new("L", (len(icons) * (size + 2) + 1, size), 0)
    draw, glyphs, x = ImageDraw.Draw(sheet), [], 1
    for metric in icons:
        left, top, right, bottom = font.getbbox(chr(metric["icon"]))
        at = (x + (size - right + left) // 2 - left, (size - bottom + top) // 2 - top)
        draw.text(at, chr(metric["icon"]), font=font, fill=255)
        glyphs.append((icon_letter(metric), x, size, 0, size))
        x += size + 2
    _write_bmfont(out, "icons", size, glyphs, sheet)


def shown(design, watch):
    """The places that show something on this watch: {place: metric}. A metric
    the watch cannot supply is left out rather than shown as "--"."""
    return {p: m for p, m in design["slots"].items() if m != "none" and m in watch["metrics"]}


def config_source(design, watch):
    """The generated Cfg module: colours, effects and sizes in this watch's pixels."""
    px = catalog.layout_pixels(design, watch["size"])
    values = {"SIZE": watch["size"], "ICON": px["icon"], "WAKE": list(catalog.WAKES).index(design["wake"]),
              "DATE_X": px["date"]["x"], "DATE_Y": px["date"]["y"],
              "DATE_SHORT": px["date"]["style"] == "short",
              # The hands have their own seconds, so the ring does not repeat them.
              "RING_RUNNER": px["time"]["style"] != "hands"}
    prefixed = {"x", "y", "w", "h"}
    values |= {(f"TIME_{k}" if k in prefixed else k).upper(): v for k, v in px["time"].items() if k != "style"}
    for place in px["places"].values():
        if place["kind"] != "value":
            values |= {f"{place['kind']}_{k}".upper(): v for k, v in place.items()
                       if k not in ("kind", "x", "y", "wide")}
    values |= {k.upper(): on for k, on in design["effects"].items()}
    lines = [f"const {k} = {str(v).lower()};" for k, v in values.items()]
    lines += [f"const {k.upper()} = 0x{v};" for k, v in {**catalog.FIXED_COLOURS, **design["colours"]}.items()]
    letters = ["" if not m["icon"] else icon_letter(m) for m in catalog.METRICS.values()]
    lines.append(f"const ICONS = {json.dumps(letters)} as Array<String>;")
    return _module("Cfg", "import Toybox.Lang;", lines)


def layout_source(design, watch):
    """The generated Layout module: one call for each place that shows something."""
    px = catalog.layout_pixels(design, watch["size"])
    lines = ["function draw(dc as Dc, metrics as Metrics, flash as Boolean) as Void {"]
    for name, metric in shown(design, watch).items():
        place, number = px["places"][name], catalog.METRICS[metric]["id"]
        at = f"dc, metrics, {number}, {place['x']}, {place['y']}"
        lines.append({
            "value": f"    Draw.value({at}, {place.get('align')}, flash);",
            "graph": f"    Graph.draw({at}, flash);",
        }.get(place["kind"], f"    {place['kind'].title()}.draw({at});"))
    return _module("Layout", "import Toybox.Graphics;\nimport Toybox.Lang;", [*lines, "}"])


def _module(name, imports, lines):
    body = "\n".join("    " + line for line in lines)
    return f"{imports}\n\n// Generated by builder/export.py.\nmodule {name} {{\n{body}\n}}\n"


def copy_engine(design, watch, out):
    """Copy the engine with only the time style and parts this face uses."""
    engine, layout = ROOT / "engine/source", catalog.LAYOUTS[design["layout"]]
    style = layout["time"]["style"]
    kinds = {layout["places"][p]["kind"] for p in shown(design, watch)} - {"value"}
    files = [f for f in engine.glob("*.mc") if f.stem != "Segments" or style != "hands"]
    files += [engine / f"time/{style}.mc", *(engine / f"parts/{k}.mc" for k in kinds)]
    out.mkdir()
    for file in files:
        shutil.copy(file, out)


def launcher_icon(path, size, colour):
    big = Image.new("RGBA", (size * 4, size * 4), (0, 0, 0, 0))
    draw = ImageDraw.Draw(big)
    draw.ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=(0, 0, 0, 255))
    draw.ellipse((size * 0.6, size * 0.6, size * 3.4, size * 3.4), outline="#" + colour,
                 width=max(4, size // 3))
    big.resize((size, size), Image.LANCZOS).save(path)


def write_project(design, watch, out):
    """Write a complete Connect IQ project for one design on one watch."""
    copy_engine(design, watch, out / "source")
    (out / "source/Cfg.mc").write_text(encoding="utf-8", data=config_source(design, watch))
    (out / "source/Layout.mc").write_text(encoding="utf-8", data=layout_source(design, watch))
    fonts, drawables = out / "resources/fonts", out / "resources/drawables"
    fonts.mkdir(parents=True)
    drawables.mkdir()
    for name, cap_height in catalog.FONT_CAPS.items():
        make_text_font(fonts, name, catalog.scale(cap_height, watch["size"]))
    make_icon_font(fonts, catalog.scale(16, watch["size"]), shown(design, watch).values())
    (fonts / "fonts.xml").write_text(encoding="utf-8", data="<fonts>" + "".join(
        f'<font id="{i}" filename="{f}.fnt" antialias="true"/>' for i, f in
        (("LabelFont", "label"), ("ValueFont", "value"), ("DateFont", "date"), ("IconFont", "icons"))
    ) + "</fonts>\n")
    launcher_icon(drawables / "icon.png", watch["icon"], design["colours"]["main"])
    (drawables / "drawables.xml").write_text(encoding="utf-8", data=
        '<drawables><bitmap id="LauncherIcon" filename="icon.png"/></drawables>\n')
    (out / "resources/strings.xml").write_text(encoding="utf-8", data=
        f'<strings><string id="AppName">{design["name"]}</string></strings>\n')
    (out / "monkey.jungle").write_text(encoding="utf-8", data="project.manifest = manifest.xml\n")
    app_id = uuid.uuid5(NAMESPACE, design["name"].lower())
    (out / "manifest.xml").write_text(encoding="utf-8", data=f'''<?xml version="1.0"?>
<iq:manifest xmlns:iq="http://www.garmin.com/xml/connectiq" version="3">
  <iq:application entry="FaceApp" id="{app_id}" launcherIcon="@Drawables.LauncherIcon"
      minApiLevel="3.1.0" name="@Strings.AppName" type="watchface" version="1.0.0">
    <iq:products><iq:product id="{watch["id"]}"/></iq:products>
    <iq:permissions>
      <iq:uses-permission id="ComplicationSubscriber"/>
      <iq:uses-permission id="SensorHistory"/>
      <iq:uses-permission id="UserProfile"/>
    </iq:permissions>
    <iq:languages><iq:language>eng</iq:language></iq:languages>
    <iq:barrels/>
  </iq:application>
</iq:manifest>
''')


def file_name(design):
    """A different file for every name: two faces with one file name would replace each other on the watch."""
    return design["name"].replace(" ", "_") + ".prg"


def export(design, watch_id):
    """Compile a design for one watch and return the .prg bytes."""
    design = check(design)
    watch = catalog.watches().get(watch_id)
    if not watch:
        raise DesignError("That watch is not supported.")
    compiler, key = toolkit.java_args(toolkit.COMPILER), toolkit.need("key")
    with tempfile.TemporaryDirectory(prefix="face-") as tmp:
        project = Path(tmp) / "project"
        project.mkdir()
        write_project(design, watch, project)
        prg = Path(tmp) / "face.prg"
        run = toolkit.run([*compiler, "-f", project / "monkey.jungle", "-d", watch_id,
                           "-o", prg, "-y", key, "-l", "2", "-r"], timeout=120)
        if run.returncode or not prg.exists():
            errors = [l.replace(str(project), "") for l in (run.stdout + run.stderr).splitlines()
                      if "ERROR" in l]
            raise RuntimeError("The Garmin compiler failed:\n" + "\n".join(errors[:5] or ["no details"]))
        return prg.read_bytes()


if __name__ == "__main__":
    if sys.argv[1:] == ["--list"]:
        print(json.dumps(dict(
            layouts={k: {p: at["kind"] for p, at in v["places"].items()} for k, v in catalog.LAYOUTS.items()},
            metrics={k: m["label"] for k, m in catalog.METRICS.items()}, shows=catalog.KINDS,
            wakes=list(catalog.WAKES), effects=catalog.EFFECTS, colours=[*catalog.COLOURS, "ghost"],
            example=catalog.PRESETS["neon_chakra"],
            watches={k: w["name"] for k, w in catalog.watches().items()}), indent=1, ensure_ascii=False))
        sys.exit()
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    source, target, destination = sys.argv[1:]
    try:
        Path(destination).write_bytes(export(json.loads(Path(source).read_text(encoding="utf-8")), target))
    except (DesignError, RuntimeError) as e:
        sys.exit(str(e))
    print("Wrote", destination)
