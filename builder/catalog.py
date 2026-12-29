"""What the builder offers: metrics, layouts, wake-ups, presets and watches.

Every position is written for a 280-pixel screen and scaled to the watch by
scale(). web/geometry.js does the same for the preview; check.py compares them.
"""
import functools
import json
import re

import toolkit

MIN_API = (3, 1, 0)

# id matches the enum in engine/source/Metrics.mc. icon is a Phosphor codepoint;
# needs is a symbol the watch's firmware must define; widest is the longest
# value worth designing for, used to check that nothing collides.
METRICS = {
    "none": dict(id=0, label="Empty", icon=None, sample="", widest=""),
    "heart": dict(id=1, label="Heart rate", icon=0xE2A8, sample="72", widest="188"),
    "steps": dict(id=2, label="Steps", icon=0xEA88, sample="6839", widest="28888"),
    "battery": dict(id=3, label="Watch battery", icon=0xE0C0, sample="64", widest="100"),
    "body": dict(id=4, label="Body Battery", icon=0xE2DE, sample="81", widest="100",
                 needs="getBodyBatteryHistory"),
    "stress": dict(id=5, label="Stress", icon=0xE74E, sample="28", widest="100",
                   needs="getStressHistory"),
    "sleep": dict(id=6, label="Sleep", icon=0xE330, sample="78", widest="100", needs="getBodyBatteryHistory",
                  note="Your sleep score. When the watch doesn't offer one, the Body Battery you gained overnight."),
    "vo2": dict(id=7, label="VO2 max", icon=None, sample="47", widest="88",
                needs="vo2maxRunning"),
    "solar": dict(id=8, label="Solar intensity", icon=0xE472, sample="35", widest="100",
                  needs="solar"),
    "calories": dict(id=9, label="Calories", icon=0xE242, sample="1840", widest="8888"),
    "floors": dict(id=10, label="Floors climbed", icon=0xECBE, sample="9", widest="188",
                   needs="floorsClimbed"),
    "notifications": dict(id=11, label="Notifications", icon=0xE0CE, sample="3", widest="88"),
    "altitude": dict(id=12, label="Altitude", icon=0xE7AE, sample="920", widest="18888"),
    "distance": dict(id=13, label="Distance (km)", icon=0xE318, sample="5.2", widest="88.8"),
    "active": dict(id=14, label="Weekly minutes", icon=0xE492, sample="145",
                   widest="1888", needs="activeMinutesWeek"),
    "temperature": dict(id=15, label="Temperature", icon=0xE5C6, sample="24", widest="108",
                        needs="getCurrentConditions"),
}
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
FIXED_COLOURS = {"bg": "000000", "track": "555555", "alert": "FF0000", "warn": "FFFF00",
                 "accent_mid": "FF5500", "accent_high": "FF0000"}
EFFECTS = {
    "echo": "Glitch echo behind the time", "ghosts": "Show unlit segments",
    "blink": "Blinking colon", "ring": "Minute track", "runner": "Seconds",
    "frame": "Frame around the time", "stress_accent": "Frame colour follows stress",
}
# Effects that only mean something for some time styles; the rest work everywhere.
EFFECT_STYLES = {"ghosts": ["row", "stacked"], "blink": ["row"], "frame": ["row"]}
# What the face does when the wrist is raised, in the order of the enum in engine/source/Wake.mc.
WAKES = {
    "none": dict(label="None", hint="The time is simply there."),
    "scramble": dict(label="Scramble", hint="Digits spin, then lock in one by one."),
    "self_test": dict(label="Self-test", hint="Everything lights up, like switching on an old digital watch."),
    "flicker": dict(label="Neon flicker", hint="Stutters on like a neon sign."),
    "count": dict(label="Count up", hint="Runs from zero up to the time."),
    "sweep": dict(label="Sweep", hint="Light runs once around the dial."),
}


def _preset(label, layout, wake, colours, slots, off=()):
    keys = ["main", "value", "accent", "echo_colour", "passed", "legend", "ghost"]
    return dict(name=label, layout=layout, wake=wake, colours=dict(zip(keys, colours.split())),
                slots=dict(zip(LAYOUTS[layout]["places"], slots.split())), moves={},
                effects={e: e not in off for e in EFFECTS})


PRESETS = {
    "neon_chakra": _preset(
        "Neon Chakra", "wheel", "scramble", "FFFF00 FFFFFF 5555FF 5555FF FFAA00 AAAAAA 550000",
        "heart battery sleep body stress vo2 solar steps"),
    "field": _preset(
        "Field", "big", "none", "FFFFFF FFFFFF 00FF00 00FF00 AAAAAA AAAAAA 555555",
        "none heart steps battery", off=("echo", "ghosts", "frame", "stress_accent")),
    "meridian": _preset(
        "Meridian", "analog", "sweep", "FFFFFF FFFF00 FF0000 FF0000 AAAAAA AAAAAA 555555",
        "heart battery body steps", off=("echo", "ghosts", "stress_accent")),
    "monolith": _preset(
        "Monolith", "stacked", "count", "FFFF00 FFFFFF FF0000 FF0000 FFAA00 AAAAAA 555500",
        "heart battery body stress sleep steps", off=("echo", "ghosts", "frame", "stress_accent")),
    "pulse": _preset(
        "Pulse", "graph", "flicker", "00FF00 FFFFFF 5555FF 0000FF 00AA00 AAAAAA 005500",
        "steps heart battery body", off=("ghosts", "stress_accent")),
    "cockpit": _preset(
        "Cockpit", "gauges", "sweep", "FFFFFF FFFF00 00FF00 0000FF 00AA00 AAAAAA 555555",
        "heart battery body stress steps", off=("ghosts", "echo", "stress_accent")),
    "night_ops": _preset(
        "Night Ops", "wheel", "sweep", "FF0000 FFFFFF FF0000 550000 AA0000 AAAAAA 550000",
        "steps heart battery sleep stress temperature notifications body",
        off=("echo", "stress_accent")),
    "lcd_classic": _preset(
        "LCD Classic", "grid", "self_test", "00FF00 FFFFFF 00FF00 005500 00AA00 AAAAAA 005500",
        "heart steps calories battery body stress distance", off=("echo", "stress_accent")),
    "daybreak": _preset(
        "Daybreak", "grid", "count", "FFFFFF FFFF00 FF0000 FF0000 FFAA00 AAAAAA 555555",
        "temperature steps active heart battery floors altitude", off=("ghosts", "stress_accent")),
}


def is_wide(metric):
    """Whether a metric's longest value needs a wide place."""
    return len(METRICS[metric]["widest"]) > 3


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
    return {**design, "effects": effects, "slots": slots, "moves": design.get("moves") or {}}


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
        metrics=[k for k, m in METRICS.items() if not m.get("needs") or m["needs"] in has])
