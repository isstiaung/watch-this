"""The watch face builder: a local web page plus what it asks for.

Usage: tools/.venv/bin/python builder/server.py [--port 8280] [--no-open]
The Mac app runs this for you; it adds --app, which picks a free port and stops
the server when the app goes away.

It only listens on this computer. Garmin's licence does not allow the SDK to be
hosted on a server, so do not expose this to a network.
"""
import argparse
import errno
import hashlib
import io
import json
import os
import socket
import subprocess
import tempfile
import sys
import threading
import time
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import catalog
import export
from app.make_logo import icon

WEB = Path(__file__).resolve().parent / "web"
FILES = {
    "/": (WEB / "index.html", "text/html; charset=utf-8"),
    "/style.css": (WEB / "style.css", "text/css; charset=utf-8"),
    **{f"/{name}.js": (WEB / f"{name}.js", "text/javascript; charset=utf-8")
       for name in ("app", "state", "geometry", "preview", "memory", "fixtures")},
    "/logo.svg": (WEB / "logo.svg", "image/svg+xml"),
    "/fonts/text.ttf": (export.TEXT_FONT, "font/ttf"),
    "/fonts/semibold.ttf": (export.FONT_SRC / "Rajdhani-SemiBold.ttf", "font/ttf"),
    "/fonts/icons.ttf": (export.ICON_FONT, "font/ttf"),
}
# What the product is called, everywhere it is shown. Nothing else depends on it.
NAME = (Path(__file__).resolve().parent / "NAME").read_text().strip()
MAX_DESIGN = 20_000
MAX_STATE = 2_000_000
# Which code is running, so a copy started before an update can be told apart.
VERSION = hashlib.sha256(b"".join(
    p.read_bytes() for p in sorted(Path(__file__).parent.rglob("*")) if p.suffix in (".py", ".js", ".mc"))).hexdigest()[:12]


def state_file():
    """Where designs are kept: one JSON file, safe to read, copy or edit by hand."""
    folder = os.environ.get("BUILDER_HOME") or Path.home() / "Library/Application Support/WatchFaceBuilder"
    return Path(folder) / "faces.json"


def read_state():
    try:
        return json.loads(state_file().read_text())
    except (OSError, ValueError):
        return None


def write_state(state):
    path = state_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    # Written beside the old file and swapped in, so a crash cannot leave half a file.
    draft = path.with_suffix(f".{threading.get_ident()}.tmp")
    draft.write_text(json.dumps(state, indent=1, ensure_ascii=False))
    draft.replace(path)


build_slots = threading.Semaphore(2)


def font_facts(size):
    """What the page needs to draw and measure text exactly as this screen size does."""
    fonts = {n: export.text_font(catalog.scale(cap, size)) for n, cap in catalog.FONT_CAPS.items()}

    def width(text, font):
        return sum(round(fonts[font].getlength(ch)) for ch in text)
    return dict(
        fonts={n: dict(cap=catalog.scale(cap, size), px=fonts[n].size) for n, cap in catalog.FONT_CAPS.items()},
        widths={k: width(m["widest"], "value") for k, m in catalog.METRICS.items()},
        day=max(width(d, "date") for d in ("SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT")),
        month=max(width(m, "date") for m in ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG",
                                             "SEP", "OCT", "NOV", "DEC")))


def catalog_payload():
    """Everything the page needs. Positions stay in 280ths; geometry.js scales them."""
    watches = sorted(catalog.watches().values(), key=lambda w: w["name"].casefold())
    return dict(
        metrics={k: dict(label=m["label"], sample=m["sample"], widest=m["widest"], wide=catalog.is_wide(k),
                         icon=chr(m["icon"]) if m["icon"] else "") for k, m in catalog.METRICS.items()},
        layouts=catalog.LAYOUTS, kinds=catalog.KINDS, wakes=catalog.WAKES, presets=catalog.PRESETS,
        colours=catalog.COLOURS, effects=catalog.EFFECTS, effect_styles=catalog.EFFECT_STYLES,
        fixed=catalog.FIXED_COLOURS,
        sizes={size: font_facts(size) for size in sorted({w["size"] for w in watches})}, watches=watches)


class Simulator:
    """Garmin's simulator. It is either down, or up with at most one face we loaded."""
    PORT = 1234

    def __init__(self):
        self.lock = threading.Lock()
        self.face = None  # the monkeydo process holding our face, while it runs

    def is_up(self):
        with socket.socket() as s:
            s.settimeout(0.3)
            return s.connect_ex(("127.0.0.1", self.PORT)) == 0

    def start(self, sdk):
        subprocess.Popen([sdk / "connectiq"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.time() + 20
        while not self.is_up():
            if time.time() > deadline:
                raise RuntimeError("Garmin's simulator did not start.")
            time.sleep(0.5)

    def show(self, prg, watch):
        path = Path(tempfile.gettempdir()) / "watch-face-builder-preview.prg"
        sdk = catalog.sdk_dir() / "bin"
        with self.lock:
            path.write_bytes(prg)
            if not self.is_up():
                self.start(sdk)
            if self.face and self.face.poll() is None:
                self.face.terminate()
            self.face = subprocess.Popen([sdk / "monkeydo", path, watch],
                                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


simulator = Simulator()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body, kind="application/json", headers=()):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def is_local(self):
        """Refuse requests another website might make to this port."""
        port = self.server.server_address[1]
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in allowed and (
            origin is None or origin.removeprefix("http://") in allowed)

    def do_GET(self):
        if not self.is_local():
            return self.reply(403, {"error": "Not allowed."})
        path = self.path.split("?")[0]
        if path == "/api/about":
            return self.reply(200, {"app": "watch-face-builder", "version": VERSION})
        if path == "/api/state":
            return self.reply(200, read_state())
        if path == "/icon.png":
            return self.reply(200, self.server.icon, "image/png")
        if path == "/api/catalog":
            return self.reply(200, self.server.catalog)
        if path in FILES:
            file, kind = FILES[path]
            body = file.read_bytes()
            if path == "/":
                body = body.replace(b"{{name}}", NAME.encode())
            return self.reply(200, body, kind)
        self.reply(404, {"error": "Not found."})

    def do_POST(self):
        if not self.is_local() or self.headers.get("Content-Type") != "application/json":
            return self.reply(403, {"error": "Not allowed."})
        length = int(self.headers.get("Content-Length") or 0)
        if length > (MAX_STATE if self.path == "/api/state" else MAX_DESIGN):
            return self.reply(413, {"error": "That design is too large."})
        try:
            body = json.loads(self.rfile.read(length))
            if self.path == "/api/state":
                if not isinstance(body, dict) or "design" not in body:
                    raise ValueError
                write_state(body)
                return self.reply(200, {"ok": True})
            design, watch = body["design"], str(body["watch"])
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {"error": "The request was not understood."})
        try:
            with build_slots:
                if self.path == "/api/export":
                    prg = export.export(design, watch)
                    name = export.file_name(export.check(design))
                    return self.reply(200, prg, "application/octet-stream",
                                      [("Content-Disposition", f'attachment; filename="{name}"')])
                if self.path == "/api/simulate":
                    simulator.show(export.export(design, watch), watch)
                    return self.reply(200, {"ok": True})
            self.reply(404, {"error": "Not found."})
        except export.DesignError as e:
            self.reply(400, {"error": str(e)})
        except (RuntimeError, subprocess.SubprocessError, OSError) as e:
            self.reply(500, {"error": str(e)})


def neighbour(url):
    """What is already using our port: "same", "older" (another version) or "other"."""
    def get(path):
        try:
            with urllib.request.urlopen(url + path, timeout=2) as reply:
                return reply.read(4000)
        except (OSError, ValueError):
            return b""
    try:
        about = json.loads(get("/api/about"))
    except ValueError:
        about = None
    if isinstance(about, dict) and about.get("app") == "watch-face-builder":
        return "same" if about.get("version") == VERSION else "older"
    # The first version had no /api/about. It hands out this page without filling in the name.
    return "older" if b"<title>{{name}}" in get("/") else "other"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8280)
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--app", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.app:
        args.port, args.no_open = 0, True
    url = f"http://localhost:{args.port}"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError as e:
        if e.errno != errno.EADDRINUSE:
            raise
        found = neighbour(url)
        if found == "other":
            sys.exit(f"Another program is using port {args.port}. Try: --port {args.port + 1}")
        if found == "older":
            sys.exit("An older copy is still running. Stop it (Ctrl+C in its terminal), then run this again.")
        print(f"{NAME} is already running:", url)
        if not args.no_open:
            webbrowser.open(url)
        sys.exit()
    url = f"http://localhost:{server.server_address[1]}"
    server.catalog = catalog_payload()
    picture = io.BytesIO()
    icon(128).save(picture, "PNG")
    server.icon = picture.getvalue()
    print(f"{NAME} is running:", url, flush=True)
    if args.app:
        # The app holds the other end of our input; it closes even if the app crashes.
        threading.Thread(target=lambda: (sys.stdin.read(), os._exit(0)), daemon=True).start()
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
