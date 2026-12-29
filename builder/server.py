"""The watch face builder: a local web page plus what it asks for.

Usage: tools/.venv/bin/python builder/server.py [--port 8280] [--no-open]
The Mac app runs this for you; it adds --app, which picks a free port and stops
the server when the app goes away.

It only listens on this computer. Garmin's licence does not allow the SDK to be
hosted on a server, so do not expose this to a network.
"""
import argparse
import errno
import functools
import hashlib
import io
import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import catalog
import export
import toolkit
from app.make_logo import icon

WEB = Path(__file__).resolve().parent / "web"
COOKIE = "watch-this"
PAGES = {"/": WEB / "index.html", "/setup": WEB / "setup.html"}
POLICY = ("default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
          "frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
FILES = {
    **{f"/{name}.css": (WEB / f"{name}.css", "text/css; charset=utf-8") for name in ("style", "setup")},
    **{f"/{name}.js": (WEB / f"{name}.js", "text/javascript; charset=utf-8")
       for name in ("app", "state", "geometry", "preview", "memory", "fixtures", "api", "setup")},
    "/logo.svg": (WEB / "logo.svg", "image/svg+xml"),
    "/fonts/text.ttf": (export.TEXT_FONT, "font/ttf"),
    "/fonts/semibold.ttf": (export.FONT_SRC / "Rajdhani-SemiBold.ttf", "font/ttf"),
    "/fonts/icons.ttf": (export.ICON_FONT, "font/ttf"),
}
# What the product is called, everywhere it is shown. Nothing else depends on it.
NAME = (Path(__file__).resolve().parent / "NAME").read_text(encoding="utf-8").strip()
MAX_DESIGN = 20_000
MAX_STATE = 2_000_000
# Which code is running, so a copy started before an update can be told apart.
VERSION = hashlib.sha256(b"".join(
    p.read_bytes() for p in sorted(Path(__file__).parent.rglob("*")) if p.suffix in (".py", ".js", ".mc"))).hexdigest()[:12]


# Pages carry this, and anything that changes or runs something must send it back.
# Other websites can reach this port, but they can't read our pages to learn it.
TOKEN = secrets.token_urlsafe(24)


def state_file():
    """Where designs are kept: one JSON file, safe to read, copy or edit by hand."""
    return toolkit.data_dir() / "faces.json"


build_slots = threading.Semaphore(2)


def read_state():
    """The saved designs, and whether the file is there but can't be used."""
    state = toolkit.read_json(state_file())
    fine = state is not None and isinstance(state.get("saved", {}), dict)
    return (state if fine else None), not fine and state_file().exists()


def save_state(change):
    """Apply one window's changes to the designs file, leaving faces it didn't touch alone."""
    file = state_file()
    with toolkit.only_one():
        now, damaged = read_state()
        if damaged:
            # It can't be read, so the page began without it. Keep it: someone may be able to repair it.
            file.replace(file.with_name(f"faces-damaged-{time.strftime('%Y%m%d-%H%M%S')}.json"))
        now = now or {}
        faces = {**now.get("saved", {}), **change["set"]}
        for name in change["remove"]:
            faces.pop(name, None)
        toolkit.save_json(file, {**now, "watch": change.get("watch"), "clock": change.get("clock"),
                                 "design": change["design"], "saved": faces})


@functools.lru_cache(maxsize=None)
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
    """Everything the design page needs. Positions stay in 280ths; geometry.js scales them."""
    watches = sorted(catalog.watches().values(), key=lambda w: w["name"].casefold())
    return dict(
        metrics={k: dict(label=m["label"], sample=m["sample"], widest=m["widest"], wide=catalog.is_wide(k), note=m.get("note"),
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
        start = {"mac": ["/usr/bin/open", "-a", sdk / "ConnectIQ.app"], "windows": [sdk / "simulator.exe"]}
        subprocess.Popen(start.get(toolkit.SYSTEM, [sdk / "simulator"]), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.time() + 20
        while not self.is_up():
            if time.time() > deadline:
                raise RuntimeError("Garmin's simulator did not start.")
            time.sleep(0.5)

    def show(self, prg, watch):
        sdk = toolkit.need("sdk") / "bin"
        with self.lock:
            folder = toolkit.data_dir()
            folder.mkdir(parents=True, exist_ok=True)
            path = folder / "preview.prg"
            path.write_bytes(prg)
            if not self.is_up():
                self.start(sdk)
            if self.face and self.face.poll() is None:
                self.face.terminate()
            shell = sdk / ("shell.exe" if toolkit.SYSTEM == "windows" else "shell")
            self.face = subprocess.Popen(
                [str(a) for a in (*toolkit.java_args("com.garmin.monkeybrains.monkeydodeux.MonkeyDoDeux"),
                                  "-f", path, "-d", watch, "-s", shell)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW if toolkit.SYSTEM == "windows" else 0)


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
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def is_local(self):
        """Refuse requests another website might make to this port."""
        port = self.server.server_address[1]
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        # Browsers say when another site asked. Following a link here is fine; loading our files from there is not.
        elsewhere = self.headers.get("Sec-Fetch-Site") == "cross-site" and self.headers.get("Sec-Fetch-Mode") != "navigate"
        return self.headers.get("Host") in allowed and not elsewhere and (
            origin is None or origin.removeprefix("http://") in allowed)

    def is_known(self):
        """Whether this browser has been given our key."""
        # Everything on localhost shares cookies, whatever its port. Python's own reader stops at the first odd one.
        cookies = (c.strip().partition("=") for c in self.headers.get("Cookie", "").split(";"))
        key = toolkit.browser_key().encode()
        return any(name == COOKIE and secrets.compare_digest(value.encode(), key) for name, _, value in cookies)

    def do_GET(self):
        """Pages and facts. Nothing here changes or starts anything."""
        if not self.is_local():
            return self.reply(403, {"error": "Not allowed."})
        path, _, query = self.path.partition("?")
        if path == "/api/about":
            return self.reply(200, {"app": "watch-face-builder", "version": VERSION})
        given = urllib.parse.parse_qs(query).get("key", [""])[0]
        if path == "/" and secrets.compare_digest(given.encode(), toolkit.browser_key().encode()):
            return self.reply(302, b"", headers=[("Location", "/"), (
                "Set-Cookie", f"{COOKIE}={given}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000")])
        if not self.is_known():
            return self.reply(403, f"Open {NAME} from its app, or with the full address shown in your terminal.".encode(),
                              "text/plain; charset=utf-8")
        if path == "/" and not toolkit.ready():
            return self.reply(302, b"", headers=[("Location", "/setup")])
        if path in PAGES:
            page = PAGES[path].read_text(encoding="utf-8").replace("{{name}}", NAME).replace("{{token}}", TOKEN)
            return self.reply(200, page.encode(), "text/html; charset=utf-8",
                              [("Content-Security-Policy", POLICY), ("Referrer-Policy", "no-referrer")])
        if path == "/api/state":
            state, damaged = read_state()
            return self.reply(200, {"damaged": str(state_file().parent)} if damaged else state)
        if path == "/api/setup":
            return self.reply(200, setup_view())
        if path == "/icon.png":
            return self.reply(200, picture(), "image/png")
        if path == "/api/catalog":
            return self.reply(200, catalog_payload())
        if path in FILES:
            file, kind = FILES[path]
            return self.reply(200, file.read_bytes(), kind)
        self.reply(404, {"error": "Not found."})

    def do_POST(self):
        if not self.is_local() or not self.is_known() or self.headers.get("Content-Type") != "application/json":
            return self.reply(403, {"error": "Not allowed."})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 <= length <= (MAX_STATE if self.path == "/api/state" else MAX_DESIGN):
                return self.reply(413, {"error": "That design is too large."})
            # Read before refusing, or the connection is cut before the answer arrives.
            text = self.rfile.read(length)
            if not secrets.compare_digest(self.headers.get("X-Token", "").encode(), TOKEN.encode()):
                return self.reply(403, {"error": f"{NAME} was restarted\nReload this page, then try again."})
            body = json.loads(text, parse_constant=_no_such_number)
            if not isinstance(body, dict):
                raise ValueError
        except (ValueError, RecursionError):
            return self.reply(400, {"error": "The request was not understood."})
        try:
            if self.path.startswith("/api/setup"):
                return self.change_setup(body)
            if self.path == "/api/state":
                if not (isinstance(body.get("design"), dict) and isinstance(body.get("set"), dict)
                        and isinstance(body.get("remove"), list) and all(isinstance(n, str) for n in body["remove"])):
                    return self.reply(400, {"error": "The request was not understood."})
                try:
                    save_state(body)
                except OSError as e:
                    return self.reply(500, {"error": f"{toolkit.data_dir()} can't be written to: {e.strerror}."})
                return self.reply(200, {"ok": True})
            if self.path not in ("/api/export", "/api/simulate"):
                return self.reply(404, {"error": "Not found."})
            design, watch = body.get("design"), str(body.get("watch"))
            with build_slots:
                prg = export.export(design, watch)
                if self.path == "/api/simulate":
                    simulator.show(prg, watch)
                    return self.reply(200, {"ok": True})
            name = export.file_name(export.check(design))
            self.reply(200, prg, "application/octet-stream", [("Content-Disposition", f'attachment; filename="{name}"')])
        except export.DesignError as e:
            self.reply(400, {"error": str(e)})
        except (RuntimeError, subprocess.SubprocessError, OSError) as e:
            # Perhaps Java or the SDK was moved or updated since we last looked.
            toolkit.refresh()
            broken = toolkit.trouble()
            self.reply(500, {"error": broken or str(e), "setup": bool(broken)})

    def change_setup(self, body):
        """The setup screen's actions. Each answers with how things stand afterwards."""
        try:
            if self.path == "/api/setup":
                toolkit.choose(str(body.get("item")), body.get("path"))
            elif self.path == "/api/setup/check":
                toolkit.refresh()
            elif self.path == "/api/setup/key":
                toolkit.make_key()
            elif self.path == "/api/setup/browse":
                return self.reply(200, {"path": toolkit.browse(str(body.get("item")))})
            elif self.path == "/api/setup/test":
                toolkit.refresh()
                with build_slots:
                    export.export(catalog.PRESETS["lcd_classic"], next(iter(catalog.watches()), ""))
            else:
                return self.reply(404, {"error": "Not found."})
            self.reply(200, setup_view())
        except (RuntimeError, ValueError, subprocess.SubprocessError, OSError) as e:
            self.reply(400, {"error": str(e)})


def _no_such_number(text):
    raise ValueError(f"{text} is not JSON")


@functools.lru_cache(maxsize=1)
def picture():
    out = io.BytesIO()
    icon(128).save(out, "PNG")
    return out.getvalue()


def setup_view():
    return dict(items=toolkit.status(), ready=toolkit.ready(), computer=toolkit.computer())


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


class Server(ThreadingHTTPServer):
    # On Windows this setting would let another program share the port.
    allow_reuse_address = toolkit.SYSTEM != "windows"


class Server6(Server):
    address_family = socket.AF_INET6


def listen(port):
    """Take a port on both of localhost's addresses, so nothing else can answer for us."""
    server = Server(("127.0.0.1", port), Handler)
    try:
        twin = Server6(("::1", server.server_address[1]), Handler)
    except OSError as e:
        if not taken(e):
            return server  # no IPv6 here, so localhost can only mean 127.0.0.1
        server.server_close()
        if port:
            raise
        return listen(port)  # any free port will do: try the next
    threading.Thread(target=twin.serve_forever, daemon=True).start()
    return server


def taken(error):
    return error.errno == errno.EADDRINUSE or (toolkit.SYSTEM == "windows" and error.errno == errno.EACCES)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8280)
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--app", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.app:
        args.port, args.no_open = 0, True
    try:
        url, key = f"http://localhost:{args.port}", f"/?key={toolkit.browser_key()}"
    except OSError as e:
        sys.exit(f"{NAME} keeps your designs in {toolkit.data_dir()}, and it can't write there: {e.strerror}.")
    try:
        server = listen(args.port)
    except OSError as e:
        if not taken(e):
            raise
        found = neighbour(url)
        if found == "other":
            sys.exit(f"Another program is using port {args.port}. Try: --port {args.port + 1}")
        if found == "older":
            sys.exit("An older copy is still running. Stop it (Ctrl+C in its terminal), then run this again.")
        print(f"{NAME} is already running:", url + key)
        if not args.no_open:
            webbrowser.open(url + key)
        sys.exit()
    url = f"http://localhost:{server.server_address[1]}{key}"
    toolkit.status()  # look for everything before the first page asks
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
