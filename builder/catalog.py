"""What the builder offers: metrics, layouts, wake-ups, presets and watches.

Every position is written for a 280-pixel screen and scaled to the watch by
scale(). web/geometry.js does the same for the preview; check.py compares them.
"""
import datetime
import functools
import json
import math
import re
import zoneinfo
from importlib import resources

import toolkit

MIN_API = (3, 1, 0)

# id matches the enum in engine/source/Metrics.mc. icon is a Phosphor codepoint;
# needs is a symbol the watch's firmware must define; widest is the longest
# value worth designing for, used to check that nothing collides.
METRICS = {
    "none": dict(id=0, label="Empty", icon=None, sample="", widest=""),
    "heart": dict(id=1, group="Body", label="Heart rate", icon=0xE2A8, sample="72", widest="188", rule=(30, 220, 120)),
    "steps": dict(id=2, group="Movement", label="Steps", icon=0xEA88, sample="6839", widest="28888", rule=(0, 50000, 10000), goal=10000),
    "battery": dict(id=3, group="Watch", label="Watch battery", icon=0xE0C0, sample="64", widest="100", rule=(0, 100, 20)),
    "body": dict(id=4, group="Body", label="Body Battery", icon=0xE2DE, sample="81", widest="100",
                 needs="getBodyBatteryHistory", rule=(0, 100, 25)),
    "stress": dict(id=5, group="Body", label="Stress", icon=0xE74E, sample="28", widest="100",
                   needs="getStressHistory", rule=(0, 100, 75)),
    "sleep": dict(id=6, group="Body", label="Sleep", icon=0xE330, sample="78", widest="100", needs="getBodyBatteryHistory", rule=(0, 100, 60),
                  note="Your sleep score. When the watch doesn't offer one, the Body Battery you gained overnight."),
    "vo2": dict(id=7, group="Body", label="VO2 max", icon=None, sample="47", widest="88",
                needs="vo2maxRunning"),
    "solar": dict(id=8, group="Outside", label="Solar intensity", icon=0xE472, sample="35", widest="100",
                  needs="solar", rule=(0, 100, 50)),
    "calories": dict(id=9, group="Movement", label="Calories", icon=0xE242, sample="1840", widest="8888", rule=(0, 9999, 2500)),
    "floors": dict(id=10, group="Movement", label="Floors climbed", icon=0xECBE, sample="9", widest="188",
                   needs="floorsClimbed", rule=(0, 200, 10), goal=10),
    "notifications": dict(id=11, group="Watch", label="Notifications", icon=0xE0CE, sample="3", widest="88", rule=(0, 99, 0)),
    "altitude": dict(id=12, group="Outside", label="Altitude", icon=0xE7AE, sample="920", widest="18888"),
    "distance": dict(id=13, group="Movement", label="Distance (km)", icon=0xE318, sample="5.2", widest="88.8"),
    "active": dict(id=14, group="Movement", label="Weekly minutes", icon=0xE492, sample="145",
                   widest="1888", needs="activeMinutesWeek", rule=(0, 2000, 150), goal=150),
    "temperature": dict(id=15, group="Outside", label="Temperature", icon=0xE5C6, sample="24", widest="108",
                        needs="getCurrentConditions", rule=(-40, 130, 30), units="In \N{DEGREE SIGN}C or \N{DEGREE SIGN}F, whichever the watch is set to."),
    "weather": dict(id=16, group="Outside", label="Weather", icon=0xE540, sample="24", widest="108", needs="getCurrentConditions",
                    note="The temperature, with an icon for the sky: sun, cloud, rain, snow, storm, fog or wind."),
    "rain": dict(id=17, group="Outside", label="Chance of rain", icon=0xE684, sample="40", widest="100",
                 needs="precipitationChance", rule=(0, 100, 50)),
    "high": dict(id=18, group="Outside", label="Today's high", icon=0xE5CA, sample="29", widest="108", needs="highTemperature"),
    "low": dict(id=19, group="Outside", label="Today's low", icon=0xE5C8, sample="18", widest="108", needs="lowTemperature"),
    "wind": dict(id=20, group="Outside", label="Wind", icon=0xE5D2, sample="12", widest="188", needs="windSpeed", rule=(0, 200, 30), units="In kilometres or miles an hour, whichever the watch is set to.",
                 note="Kilometres or miles an hour, whichever your watch is set to."),
    "sunrise": dict(id=21, group="Outside", label="Sunrise", icon=0xE5B6, sample="06:42", widest="08:48", needs="COMPLICATION_TYPE_SUNRISE"),
    "sunset": dict(id=22, group="Outside", label="Sunset", icon=0xE58E, sample="17:58", widest="08:48", needs="COMPLICATION_TYPE_SUNSET"),
    "zone": dict(id=23, group="Time", label="World time", icon=0xE288, sample="18:30", widest="08:48",
                 note="Choose the place under Time and dates."),
    "countdown": dict(id=24, group="Time", label="Countdown", icon=0xE2B2, sample="42", widest="888", wide=True, rule=(0, 999, 7),
                      note="Choose the date under Time and dates."),
}
# The icon for each of Garmin's weather conditions, 0 to 53, as letters: see SKIES. Anything newer counts as cloud.
SKY = "abcdehfeggddfdddeeeecebaddddfggdfgeghgggaffeedeeeeeebc"
SKIES = {"a": 0xE472, "b": 0xE540, "c": 0xE1AA, "d": 0xE1B4, "e": 0xE1B8, "f": 0xE1B2, "g": 0xE53C, "h": 0xE5D2, "n": 0xE58E}
# Which metrics each kind of place can show, besides "none".
KINDS = {
    "value": [m for m in METRICS if m != "none"],
    "wheel": ["steps", "battery", "body", "stress", "sleep", "floors", "active"],
    "gauge": ["battery", "body", "stress", "sleep", "solar", "floors"],
    "graph": ["heart", "body", "stress"],
}


# Places data can go. Only wide places have room for more than three characters.
# align: -1 starts at x, 1 is mirrored and ends at x, 0 is centred on x.
def _value(x, y, align=0, wide=False):
    return dict(kind="value", x=x, y=y, align=align, wide=wide)


def _wheel(x, y):
    return dict(kind="wheel", x=x, y=y, inner=18, outer=26, dots=30, text=48, wide=True)


def _gauge(x, y):
    return dict(kind="gauge", x=x, y=y, r=25, wide=False)


def _graph(x, y):
    return dict(kind="graph", x=x, y=y, w=160, h=52, wide=True)


# style names a file in engine/source/time. x and y are the centre of the time.
_ROW = dict(style="row", x=140, y=118, w=204, h=68,
            digit_w=36, digit_h=56, digit_gap=8, colon_w=24, seg_half=4)
_BIG = dict(style="row", x=140, y=142, w=226, h=84,
            digit_w=42, digit_h=72, digit_gap=8, colon_w=24, seg_half=5)
_STACKED = dict(style="stacked", x=104, y=140, w=108, h=162,
                digit_w=50, digit_h=76, digit_gap=8, row_gap=10, seg_half=6)
_HANDS = dict(style="hands", x=140, y=140, hour=58, minute=92, second=100, hand_w=6)

LAYOUTS = {
    "wheel": dict(label="Goal wheel", time=_ROW, date=dict(style="row", x=140, y=63), places={
        "Top": _value(140, 35, wide=True),
        "Left 1": _value(51, 173, -1), "Left 2": _value(51, 195, -1), "Left 3": _value(51, 217, -1),
        "Right 1": _value(229, 173, 1), "Right 2": _value(229, 195, 1), "Right 3": _value(229, 217, 1),
        "Wheel": _wheel(140, 195)}),
    "grid": dict(label="Data grid", time=_ROW, date=dict(style="row", x=140, y=63), places={
        "Top": _value(140, 35, wide=True),
        "Row 1 left": _value(90, 177, wide=True), "Row 1 right": _value(190, 177, wide=True),
        "Row 2 left": _value(79, 205), "Row 2 middle": _value(140, 205), "Row 2 right": _value(201, 205),
        "Bottom": _value(140, 234, wide=True)}),
    "big": dict(label="Big time", time=_BIG, date=dict(style="row", x=140, y=72), places={
        "Top": _value(140, 42, wide=True), "Left": _value(90, 207, wide=True),
        "Right": _value(190, 207, wide=True), "Bottom": _value(140, 236, wide=True)}),
    "analog": dict(label="Analog", time=_HANDS, date=dict(style="row", x=140, y=190), places={
        "Top": _value(140, 70, wide=True), "Left dial": _gauge(84, 134), "Right dial": _gauge(196, 134),
        "Bottom": _value(140, 218, wide=True)}),
    "stacked": dict(label="Stacked", time=_STACKED, date=dict(style="short", x=144, y=42), places={
        "Side 1": _value(172, 84, -1), "Side 2": _value(172, 112, -1), "Side 3": _value(172, 140, -1),
        "Side 4": _value(172, 168, -1), "Side 5": _value(172, 196, -1),
        "Bottom": _value(140, 241, wide=True)}),
    "graph": dict(label="Graph", time=_ROW, date=dict(style="row", x=140, y=63), places={
        "Top": _value(140, 35, wide=True), "Graph": _graph(140, 184),
        "Bottom left": _value(109, 226), "Bottom right": _value(171, 226)}),
    "gauges": dict(label="Gauges", time=_ROW, date=dict(style="row", x=140, y=63), places={
        "Top": _value(140, 35, wide=True), "Left dial": _gauge(82, 190),
        "Middle dial": _gauge(140, 190), "Right dial": _gauge(198, 190),
        "Bottom": _value(140, 238, wide=True)}),
}

COLOURS = {
    "main": "Time and icons", "value": "Numbers", "accent": "Frame and seconds",
    "echo_colour": "Glitch echo", "passed": "Passed minutes", "legend": "Small labels",
}
# Same on every face: these carry meaning or stay in the background.
FIXED_COLOURS = {"bg": "000000", "track": "555555", "alert": "FF0000", "warn": "FFFF00"}
EFFECTS = {
    "echo": "Glitch echo behind the time", "ghosts": "Show unlit segments",
    "blink": "Blinking colon", "ring": "Minute track", "runner": "Seconds",
    "frame": "Frame around the time",
}
# Effects that only mean something for some time styles; the rest work everywhere.
EFFECT_STYLES = {"ghosts": ["row", "stacked"], "blink": ["row"], "frame": ["row"]}
# How the time's digits are drawn. Each names a file in engine/source/digits.
DIGITS = {"bars": "Segments", "blocks": "Blocks", "dots": "Dots", "tube": "Neon tube"}

# A face can react: when something is so, a part of it changes. A rule is
#   {"when": a metric with a "rule" above, "is": "above" | "below" | "goal", "than": number, "then": ..., "colour": ...}
#   {"when": "hour", "is": "between", "than": 22, "to": 6, "then": ..., "colour": ...}
# "goal" needs no "than", and "dim" needs no "colour". Later rules win over earlier ones.
THEN = {"time": "Time and icons", "frame": "Frame and seconds", "number": "That number", "face": "Whole face", "dim": "Dim the face"}
MAX_RULES = 6
# What the second time zone and the countdown show. No date means the next New Year.
EXTRAS = {"zone": "UTC", "until": ""}
# A picture sits behind everything else. It is kept inside the design, as small as it can be.
MAX_PICTURE = 120_000  # bytes
MAX_SIDE = 400  # pixels
# What the face does when the wrist is raised, in the order of the enum in engine/source/Wake.mc.
WAKES = {
    "none": dict(label="None", hint="The time is simply there."),
    "scramble": dict(label="Scramble", hint="Digits spin, then lock in one by one."),
    "self_test": dict(label="Self-test", hint="Everything lights up, like switching on an old digital watch."),
    "flicker": dict(label="Neon flicker", hint="Stutters on like a neon sign."),
    "count": dict(label="Count up", hint="Runs from zero up to the time."),
    "sweep": dict(label="Sweep", hint="Light runs once around the dial."),
}


def stress_rules():
    """Faces from before rules had one effect that did this."""
    return [{"when": "stress", "is": "above", "than": 50, "then": "frame", "colour": "FF5500"},
            {"when": "stress", "is": "above", "than": 75, "then": "frame", "colour": "FF0000"}]


def _preset(label, layout, wake, colours, slots, off=(), digits="bars", rules=()):
    keys = ["main", "value", "accent", "echo_colour", "passed", "legend", "ghost"]
    return dict(name=label, layout=layout, wake=wake, colours=dict(zip(keys, colours.split())),
                slots=dict(zip(LAYOUTS[layout]["places"], slots.split())), moves={},
                effects={e: e not in off for e in EFFECTS}, digits=digits, rules=list(rules), extras=dict(EXTRAS), picture=None)


PRESETS = {
    "neon_chakra": _preset(
        "Neon Chakra", "wheel", "scramble", "FFFF00 FFFFFF 5555FF 5555FF FFAA00 AAAAAA 550000",
        "heart battery sleep body stress vo2 solar steps", rules=stress_rules()),
    "field": _preset(
        "Field", "big", "none", "FFFFFF FFFFFF 00FF00 00FF00 AAAAAA AAAAAA 555555",
        "none heart steps battery", off=("echo", "ghosts", "frame")),
    "meridian": _preset(
        "Meridian", "analog", "sweep", "FFFFFF FFFF00 FF0000 FF0000 AAAAAA AAAAAA 555555",
        "heart battery body steps", off=("echo", "ghosts")),
    "monolith": _preset(
        "Monolith", "stacked", "count", "FFFF00 FFFFFF FF0000 FF0000 FFAA00 AAAAAA 555500",
        "heart battery body stress sleep steps", off=("echo", "ghosts", "frame")),
    "pulse": _preset(
        "Pulse", "graph", "flicker", "00FF00 FFFFFF 5555FF 0000FF 00AA00 AAAAAA 005500",
        "steps heart battery body", off=("ghosts",)),
    "cockpit": _preset(
        "Cockpit", "gauges", "sweep", "FFFFFF FFFF00 00FF00 0000FF 00AA00 AAAAAA 555555",
        "heart battery body stress steps", off=("ghosts", "echo")),
    "night_ops": _preset(
        "Night Ops", "wheel", "sweep", "FF0000 FFFFFF FF0000 550000 AA0000 AAAAAA 550000",
        "steps heart battery sleep stress temperature notifications body",
        off=("echo",)),
    "lcd_classic": _preset(
        "LCD Classic", "grid", "self_test", "00FF00 FFFFFF 00FF00 005500 00AA00 AAAAAA 005500",
        "heart steps calories battery body stress distance", off=("echo",)),
    "daybreak": _preset(
        "Daybreak", "grid", "count", "FFFFFF FFFF00 FF0000 FF0000 FFAA00 AAAAAA 555555",
        "temperature steps active heart battery floors altitude", off=("ghosts",)),
    "platform_one": _preset(
        "Platform One", "grid", "scramble", "FFAA00 FFFF00 AA5500 AA5500 AA5500 AAAAAA 555500",
        "steps sunrise sunset weather battery rain zone", off=("echo", "frame"), digits="dots",
        rules=[{"when": "rain", "is": "above", "than": 50, "then": "number", "colour": "00AAFF"}]),
    "neon_bazaar": _preset(
        "Neon Bazaar", "wheel", "flicker", "FF5500 FFFFFF 00FF00 005500 AA5500 AAAAAA 550000",
        "countdown weather battery body stress sleep heart steps", off=("ghosts",), digits="tube",
        rules=[{"when": "steps", "is": "goal", "then": "number", "colour": "00FF00"},
               {"when": "hour", "is": "between", "than": 22, "to": 6, "then": "dim"}]),
}


def is_wide(metric):
    """Whether a metric's longest value needs a wide place. Three digits fit a narrow one if they begin with a 1."""
    return METRICS[metric].get("wide", len(METRICS[metric]["widest"]) > 3)


def upgrade(design):
    """Bring a design saved by an earlier version up to date."""
    design = dict(design)
    effects = dict(design.get("effects") or {})
    if "wake" not in design:
        design["wake"] = "scramble" if effects.get("scramble") else "none"
    effects.pop("scramble", None)
    slots = dict(design.get("slots") or {})
    if "wheel" in design:
        slots.setdefault("Wheel", design.pop("wheel"))
    if "rules" not in design:
        design["rules"] = stress_rules() if effects.get("stress_accent") else []
    effects.pop("stress_accent", None)
    return {**design, "effects": effects, "slots": slots, "moves": design.get("moves") or {}, "digits": design.get("digits") or "bars",
            "extras": {**EXTRAS, **(design.get("extras") or {})}, "picture": design.get("picture")}


@functools.lru_cache(maxsize=1)
def zones():
    """Every time zone, by its usual name. This is the list the time zone database keeps for menus."""
    lines = resources.files("tzdata").joinpath("zoneinfo/zone.tab").read_text(encoding="utf-8").splitlines()
    return ["UTC", *sorted(line.split("\t")[2] for line in lines if line and line[0] != "#")]


@functools.lru_cache(maxsize=None)
def zone(name):
    """A time zone from the library we ship, as a computer's own copy may be years old."""
    with resources.files("tzdata").joinpath("zoneinfo", *name.split("/")).open("rb") as file:
        return zoneinfo.ZoneInfo.from_file(file, name)


def ahead(name, at):
    """Seconds a time zone is ahead of UTC at a moment."""
    return int(datetime.datetime.fromtimestamp(at, zone(name)).utcoffset().total_seconds())


def picture_room(memory, size, pool):
    """The widest picture a watch has memory for, in 280ths of its screen. Newer watches keep pictures apart from the face."""
    if pool:
        return 280
    # One byte a pixel, after what the system keeps, the largest face we make and some to spare.
    return max(0, min(280, math.isqrt(max(0, memory - 4_288 - 40_000)) * 280 // size))


def scale(n, size):
    """Same rounding as px() in the engine and scale() in geometry.js."""
    return (n * size + 140) // 280


def layout_pixels(design, size):
    """The design's layout in finished pixels, with anything the user moved."""
    def finish(name, part):
        x, y = design["moves"].get(name, (part["x"], part["y"]))
        return {k: scale(v, size) if type(v) is int and k != "align" else v
                for k, v in {**part, "x": x, "y": y}.items()}
    layout = LAYOUTS[design["layout"]]
    return dict(icon=scale(16, size), time=finish("Time", layout["time"]),
                date=finish("Date", layout["date"]),
                places={name: finish(name, place) for name, place in layout["places"].items()})


FONT_CAPS = {"label": 10, "value": 16, "date": 18}


def watches():
    """Every downloaded watch the engine supports, by its Garmin id."""
    return read_watches(toolkit.garmin_dir() / "Devices")[0]


@functools.lru_cache(maxsize=1)
def read_watches(folder):
    """The supported watches in a folder of Garmin's device files, and the names of any it couldn't read."""
    found, damaged = {}, []
    for path in sorted(folder.glob("*/compiler.json")):
        try:
            watch = read_watch(path)
        except (OSError, ValueError, LookupError, TypeError, AttributeError, StopIteration):
            damaged.append(path.parent.name)
            continue
        if watch:
            found[watch["id"]] = watch
    return found, damaged


def read_watch(path):
    """One watch, or None if the engine can't run on it: it must be round, in colour and recent."""
    symbols = {m["needs"] for m in METRICS.values() if m.get("needs")}
    info = json.loads(path.read_text(encoding="utf-8"))
    api = max(tuple(map(int, p["connectIQVersion"].split("."))) for p in info["partNumbers"])
    if (not any(t["type"] == "watchFace" for t in info["appTypes"]) or info["bitsPerPixel"] < 8
            or not info["deviceFamily"].startswith("round-") or api < MIN_API):
        return None
    device = path.parent.name
    debug = path.parent / f"{device}.api.debug.xml"
    text = debug.read_text(encoding="utf-8", errors="ignore") if debug.exists() else ""
    has = {s for s in symbols if re.search(rf'"{s}"', text)}
    simulator = json.loads((path.parent / "simulator.json").read_text(encoding="utf-8"))
    has.discard("solar")
    if simulator.get("solarChargingSupport"):
        has.add("solar")
    return dict(
        id=device, name=re.sub("[®™]", "", info["displayName"]), size=info["resolution"]["width"],
        screen=info["displayType"], icon=info["launcherIcon"]["width"], api=api[0],
        memory=next(t["memoryLimit"] for t in info["appTypes"] if t["type"] == "watchFace"),
        picture=picture_room(next(t["memoryLimit"] for t in info["appTypes"] if t["type"] == "watchFace"),
                             info["resolution"]["width"], simulator.get("graphicsResourcePoolSize") or api[0] >= 4),
        metrics=[k for k, m in METRICS.items() if not m.get("needs") or m["needs"] in has])
