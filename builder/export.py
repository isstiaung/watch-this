"""Turn a face design into a .prg for one watch.

Usage: export.py <design.json> <watch-id> <output.prg>
       export.py --list          the layouts, metrics, wake-ups and watches as JSON
"""
import base64
import datetime
import functools
import io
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
CHARS = {"label": "AMPO2", "value": "0123456789-.:", "date": "0123456789ABCDEFGHIJLMNOPRSTUVWY"}
LEVELS = (0, 85, 170, 255)  # what each of red, green and blue can be on a screen of 64 colours
# Faces with the same name are the same app, so a new export replaces the old one.
NAMESPACE = uuid.UUID("6f1c1a52-6a55-4f0b-9b5e-2f1f0c7a9d11")


class DesignError(ValueError):
    """The design asks for something the builder does not offer."""


def check(design):
    """Return a clean copy of a design, or raise DesignError."""
    if not isinstance(design, dict):
        raise DesignError("The design is not a JSON object.")
    for part, kind in dict(layout=str, wake=str, wheel=str, digits=str, colours=dict, slots=dict, moves=dict, effects=dict,
                           extras=dict, rules=list, picture=dict).items():
        if not isinstance(design.get(part, kind()), kind) and not (part == "picture" and design[part] is None):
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
    if design["digits"] not in catalog.DIGITS:
        raise DesignError("Unknown digits.")
    if len(design["rules"]) > catalog.MAX_RULES:
        raise DesignError(f"A face can react in {catalog.MAX_RULES} ways at most.")
    return dict(name=name, layout=design["layout"], wake=design["wake"], colours=colours,
                slots=slots, moves=moves,
                effects={e: bool(design["effects"].get(e)) for e in catalog.EFFECTS}, digits=design["digits"],
                rules=[check_rule(rule) for rule in design["rules"]], extras=check_extras(design["extras"]),
                picture=check_picture(design["picture"]))


def _whole(value, low, high):
    return type(value) is int and low <= value <= high


def check_rule(rule):
    """A clean copy of one rule: see THEN in catalog.py."""
    wrong = DesignError("One of the face's reactions is not valid.")
    if not isinstance(rule, dict) or not all(isinstance(rule.get(k), str) for k in ("when", "is", "then")) or rule["then"] not in catalog.THEN:
        raise wrong
    clean = {"when": rule["when"], "is": rule["is"]}
    if rule["when"] == "hour":
        if rule["is"] != "between" or rule["then"] == "number" or not all(_whole(rule.get(k), 0, 23) for k in ("than", "to")):
            raise wrong
        clean |= {"than": rule["than"], "to": rule["to"]}
    else:
        metric = catalog.METRICS.get(rule["when"], {})
        if "rule" not in metric or rule["is"] not in ("above", "below", *(["goal"] if "goal" in metric else [])):
            raise wrong
        if rule["is"] != "goal":
            if not _whole(rule.get("than"), *metric["rule"][:2]):
                raise wrong
            clean["than"] = rule["than"]
    clean["then"] = rule["then"]
    if rule["then"] != "dim":
        colour = str(rule.get("colour", "")).upper().lstrip("#")
        if not re.fullmatch(r"[0-9A-F]{6}", colour):
            raise wrong
        clean["colour"] = colour
    return clean


def check_extras(extras):
    zone, until = extras.get("zone"), extras.get("until")
    if zone not in catalog.zones():
        raise DesignError("Unknown time zone.")
    if until != "":
        try:
            if not re.fullmatch(r"20\d\d-\d\d-\d\d", str(until)):
                raise ValueError
            datetime.date.fromisoformat(until)
        except ValueError:
            raise DesignError("The date to count down to is not valid.") from None
    return dict(zone=zone, until=until)


def check_picture(picture):
    if picture is None:
        return None
    data = picture.get("data")
    if not (isinstance(data, str) and _whole(picture.get("size"), 24, 280) and all(_whole(picture.get(k), 0, 280) for k in "xy")
            and all(_whole(picture.get(k), 1, catalog.MAX_SIDE) for k in ("wide", "high"))
            and open_picture(data).size == (picture.get("wide"), picture.get("high"))):
        raise DesignError("The picture is not valid.")
    return {k: picture[k] for k in ("data", "wide", "high", "size", "x", "y")} | {"dim": bool(picture.get("dim"))}


@functools.lru_cache(maxsize=8)
def open_picture(data):
    """The picture inside a design. It may come from a stranger, so look at its kind and size before reading the rest."""
    wrong = DesignError("The picture can't be read. Use a PNG or JPEG.")
    found = re.fullmatch(r"data:image/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})", data)
    if not found or len(data) > catalog.MAX_PICTURE * 4 // 3 + 100:
        raise wrong
    try:
        image = Image.open(io.BytesIO(base64.b64decode(found[2], validate=True)), formats=[found[1].upper()])
        if not (0 < image.width <= catalog.MAX_SIDE and 0 < image.height <= catalog.MAX_SIDE):
            raise wrong
        return image.convert("RGBA")
    except DesignError:
        raise
    except Exception:  # a damaged file can fail in any way at all
        raise wrong from None


def picture_box(design, watch):
    """Where the picture goes and how big it is, in finished pixels: (left, top, width, height). Mirrors pictureBox() in geometry.js."""
    picture, px = design["picture"], lambda n: catalog.scale(n, watch["size"])
    long, sides = px(min(picture["size"], watch["picture"])), (picture["wide"], picture["high"])
    w, h = (max(1, long * side // max(sides)) for side in sides)
    return px(picture["x"]) - w // 2, px(picture["y"]) - h // 2, w, h


def picture_for(design, watch):
    """The picture as the watch will show it. The page asks for this too, so its preview is the real thing."""
    _, _, w, h = picture_box(design, watch)
    image = open_picture(design["picture"]["data"]).resize((w, h), Image.LANCZOS)
    # It always lies on the black dial, so nothing needs to stay see-through.
    flat = Image.alpha_composite(Image.new("RGBA", image.size, "black"), image).convert("RGB")
    if design["picture"]["dim"]:
        flat = flat.point(lambda v: v * 2 // 5)
    if watch["screen"] == "mip":
        colours = [v for r in LEVELS for g in LEVELS for b in LEVELS for v in (r, g, b)]
    else:
        # Garmin's compiler keeps 256. Choosing them here keeps skies smooth, the preview true, and black fully off.
        colours = [0, 0, 0, *flat.quantize(255).getpalette()[:255 * 3]]
    palette = Image.new("P", (1, 1))
    palette.putpalette(colours)
    return flat.quantize(palette=palette, dither=Image.Dither.FLOYDSTEINBERG).convert("RGB")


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
    icons = [(icon_letter(m), m["icon"]) for k, m in catalog.METRICS.items() if k in metrics and m["icon"] and k != "weather"]
    icons += catalog.SKIES.items() if "weather" in metrics else []
    icons = icons or [("A", catalog.METRICS["heart"]["icon"])]  # a font cannot be empty
    sheet = Image.new("L", (len(icons) * (size + 2) + 1, size), 0)
    draw, glyphs, x = ImageDraw.Draw(sheet), [], 1
    for letter, icon in icons:
        left, top, right, bottom = font.getbbox(chr(icon))
        at = (x + (size - right + left) // 2 - left, (size - bottom + top) // 2 - top)
        draw.text(at, chr(icon), font=font, fill=255)
        glyphs.append((letter, x, size, 0, size))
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
    # Colours that a rule changes are variables; the rest cost no memory.
    changing = {k for rule in design["rules"] for k in rule_colours(design, rule)}
    lines += [f"var {k.upper()} as Number = 0x{v};" if k in changing else f"const {k.upper()} = 0x{v};"
              for k, v in {**catalog.FIXED_COLOURS, **design["colours"]}.items()]
    until = design["extras"]["until"]
    changes = zone_changes(design["extras"]["zone"] if "zone" in design["slots"].values() else "UTC")
    lines.append(f"const ZONE_FROM = {[at for at, _ in changes]} as Array<Number>;")
    lines.append(f"const ZONE_AHEAD = {[ahead for _, ahead in changes]} as Array<Number>;")
    lines.append(f"const UNTIL = {(datetime.date.fromisoformat(until) - EPOCH).days if until else 0};")
    lines.append(f'const SKY = "{catalog.SKY}";')
    if design["picture"]:
        left, top, _, _ = picture_box(design, watch)
        lines += [f"const PICTURE_X = {left};", f"const PICTURE_Y = {top};"]
    letters = ["" if not m["icon"] else icon_letter(m) for m in catalog.METRICS.values()]
    lines.append(f"const ICONS = {json.dumps(letters)} as Array<String>;")
    return _module("Cfg", "import Toybox.Lang;", lines)


EPOCH = datetime.date(1970, 1, 1)


def zone_changes(name, years=10):
    """[(moment, seconds ahead of UTC from then on)], from today. Written into the face, as watches only know places by position."""
    ahead, day = functools.partial(catalog.ahead, name), 86400
    start = (datetime.date.today() - EPOCH).days * day - day
    found = [(start, ahead(start))]
    # The watch's numbers end in January 2038.
    for at in range(start, min(start + years * 366 * day, 2**31 - 1 - day), day):
        if ahead(at + day) != found[-1][1]:
            low, high = at, at + day
            while high - low > 1:
                middle = (low + high) // 2
                low, high = (middle, high) if ahead(middle) == found[-1][1] else (low, middle)
            found.append((high, ahead(high)))
    return found


def shade(colour, steps):
    """A colour with each of its parts replaced. Mirrors shade() in web/rules.js."""
    return "".join(steps[min(3, (int(v, 16) + 42) // 85)] for v in re.findall("..", colour))


HALF, DARK = ("00", "55", "55", "AA"), ("00", "55", "55", "55")


def rule_colours(design, rule):
    """The colours a rule changes, and what to: {name: colour}. Mirrors ruleColours() in web/rules.js."""
    if rule["then"] == "dim":
        return {k: shade(v, HALF) for k, v in design["colours"].items() if k != "ghost"}
    colour = rule["colour"]
    ghost = {"ghost": shade(colour, DARK)}
    if rule["then"] == "face":
        return {**dict.fromkeys(("main", "value", "accent"), colour), **dict.fromkeys(("echo_colour", "passed", "legend"), shade(colour, HALF)), **ghost}
    return {"time": {"main": colour, **ghost}, "frame": {"accent": colour}, "number": {}}[rule["then"]]


def rules_source(design):
    """The generated Rules module: sets the colours that rules change, each time the face is drawn."""
    def test(rule):
        number = catalog.METRICS.get(rule["when"], {}).get("id")
        if rule["when"] == "hour":
            return f"hour >= {rule['than']} {'&&' if rule['than'] < rule['to'] else '||'} hour < {rule['to']}"
        if rule["is"] == "goal":
            return f"metrics.level({number}) >= 1.0"
        return f"{rule['is']}(metrics.number({number}), {rule['than']})"
    rules = design["rules"]
    first = {k: design["colours"][k] for rule in rules for k in rule_colours(design, rule)}
    numbers = sorted({rule["when"] for rule in rules if rule["then"] == "number"})
    lines = [f"var {metric}Now as Number? = null;" for metric in numbers]
    lines.append("function apply(metrics as Metrics, hour as Number) as Void {")
    lines += [f"    Cfg.{k.upper()} = 0x{v};" for k, v in first.items()] + [f"    {metric}Now = null;" for metric in numbers]
    for rule in rules:
        changes = [f"Cfg.{k.upper()} = 0x{v};" for k, v in rule_colours(design, rule).items()]
        if rule["then"] == "number":
            changes = [f"{rule['when']}Now = 0x{rule['colour']};"]
        lines += [f"    if ({test(rule)}) {{", *(f"        {change}" for change in changes), "    }"]
    lines += ["}", "function colourOf(id as Number) as Number? {"]
    lines += [f"    if (id == {catalog.METRICS[metric]['id']}) {{ return {metric}Now; }}" for metric in numbers] + ["    return null;", "}"]
    for name, sign in (("above", ">"), ("below", "<")):
        if any(rule["is"] == name for rule in rules):
            lines += [f"function {name}(number as Number?, than as Number) as Boolean {{", f"    return number != null && number {sign} than;", "}"]
    return _module("Rules", "import Toybox.Lang;", lines)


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
    lines += ["}", "function under(dc as Dc) as Void {", *(["    Picture.draw(dc);"] if design["picture"] else []), "}"]
    return _module("Layout", "import Toybox.Graphics;\nimport Toybox.Lang;", lines)


def _module(name, imports, lines):
    body = "\n".join("    " + line for line in lines)
    return f"{imports}\n\n// Generated by builder/export.py.\nmodule {name} {{\n{body}\n}}\n"


def copy_engine(design, watch, out):
    """Copy the engine with only the time style and parts this face uses."""
    engine, layout = ROOT / "engine/source", catalog.LAYOUTS[design["layout"]]
    style = layout["time"]["style"]
    kinds = {layout["places"][p]["kind"] for p in shown(design, watch)} - {"value"}
    files = [f for f in engine.glob("*.mc") if f.stem != "Segments" or style != "hands"]
    files += [] if style == "hands" else [engine / f"digits/{design['digits']}.mc"]
    files += [engine / "parts/picture.mc"] if design["picture"] else []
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


def write_project(design, watch, out, app_id=None):
    """Write a complete Connect IQ project for one design on one watch."""
    copy_engine(design, watch, out / "source")
    (out / "source/Cfg.mc").write_text(encoding="utf-8", data=config_source(design, watch))
    (out / "source/Layout.mc").write_text(encoding="utf-8", data=layout_source(design, watch))
    (out / "source/Rules.mc").write_text(encoding="utf-8", data=rules_source(design))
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
        '<drawables><bitmap id="LauncherIcon" filename="icon.png"/>'
        + ('<bitmap id="Picture" filename="picture.png" dithering="none"/>' if design["picture"] else "") + "</drawables>\n")
    if design["picture"]:
        picture_for(design, watch).save(drawables / "picture.png")
    (out / "resources/strings.xml").write_text(encoding="utf-8", data=
        f'<strings><string id="AppName">{design["name"]}</string></strings>\n')
    (out / "monkey.jungle").write_text(encoding="utf-8", data="project.manifest = manifest.xml\n")
    app_id = app_id or uuid.uuid5(NAMESPACE, design["name"].lower())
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


def file_name(design, kind="prg"):
    """A different file for every name: two faces with one file name would replace each other on the watch."""
    return f'{design["name"].replace(" ", "_")}.{kind}'


def export(design, watch_id):
    """Compile a design for one watch and return the .prg bytes."""
    return _compile(design, watch_id, "prg", ["-d", watch_id])


def store(design, watch_id):
    """Package a design for Garmin's app store and return the .iq bytes.

    The store wants an id nobody else has used, so it comes from the name and the signing key together. The same
    person and name give the same id, which is how an update replaces the face it came from."""
    name = check(design)["name"].lower()
    return _compile(design, watch_id, "iq", ["-e"], uuid.uuid5(NAMESPACE, f"{name} {toolkit.key_mark()}"))


def _compile(design, watch_id, kind, options, app_id=None):
    design = check(design)
    watch = catalog.watches().get(watch_id)
    if not watch:
        raise DesignError("That watch is not supported.")
    compiler, key = toolkit.java_args(toolkit.COMPILER), toolkit.need("key")
    with tempfile.TemporaryDirectory(prefix="face-") as tmp:
        project = Path(tmp) / "project"
        project.mkdir()
        write_project(design, watch, project, app_id)
        made = Path(tmp) / f"face.{kind}"
        run = toolkit.run([*compiler, *options, "-f", project / "monkey.jungle",
                           "-o", made, "-y", key, "-l", "2", "-r"], timeout=120)
        if run.returncode or not made.exists():
            errors = [l.replace(str(project), "") for l in (run.stdout + run.stderr).splitlines()
                      if "ERROR" in l]
            raise RuntimeError("The Garmin compiler failed:\n" + "\n".join(errors[:5] or ["no details"]))
        return made.read_bytes()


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
