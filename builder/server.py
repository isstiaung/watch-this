"""The watch face builder: a local web page plus what it asks for.

Usage: tools/.venv/bin/python builder/server.py [--no-open]
It takes a random free port. --port chooses one, but only use that on a computer
you share with nobody: another account could leave a page waiting there for us.
The Mac app runs this for you; it adds --app, which picks a free port and stops
the server when the app goes away.

It only listens on this computer. Garmin's licence does not allow the SDK to be
hosted on a server, so do not expose this to a network.
"""
import argparse
import errno
import shlex
import functools
import hashlib
import hmac
import http.client
import io
import json
import math
import os
import secrets
import select
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import agent
import catalog
import export
import toolkit
from app.make_logo import icon

WEB = Path(__file__).resolve().parent / "web"
PAGES = {"/": WEB / "index.html", "/setup": WEB / "setup.html"}
POLICY = ("default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
          "frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
FILES = {
    **{f"/{name}.css": (WEB / f"{name}.css", "text/css; charset=utf-8") for name in ("style", "setup")},
    **{f"/{name}.js": (WEB / f"{name}.js", "text/javascript; charset=utf-8")
       for name in ("app", "agent", "state", "geometry", "rules", "preview", "memory", "saving", "pictures", "fixtures", "api", "setup", "setup-state")},
    "/logo.svg": (WEB / "logo.svg", "image/svg+xml"),
    "/fonts/text.ttf": (export.TEXT_FONT, "font/ttf"),
    "/fonts/semibold.ttf": (export.FONT_SRC / "Rajdhani-SemiBold.ttf", "font/ttf"),
    "/fonts/icons.ttf": (export.ICON_FONT, "font/ttf"),
}
# What the product is called, everywhere it is shown. Nothing else depends on it.
NAME = (Path(__file__).resolve().parent / "NAME").read_text(encoding="utf-8").strip()
STRANGER = f"Open {NAME} from its app, or with the full address shown in your terminal."
MAX_DESIGN = 20_000 + catalog.MAX_PICTURE * 4 // 3
MAX_STATE = 50_000_000
MAX_ANSWER = 4_000_000  # the page's answer to an AI app, with a picture of the face
# Which code is running, so a copy started before an update can be told apart.
VERSION = hashlib.sha256(b"".join(
    p.read_bytes() for p in sorted(Path(__file__).parent.rglob("*")) if p.suffix in (".py", ".js", ".mc"))).hexdigest()[:12]


# Whoever sends this can run programs as us, so only the person who started us may have it. It is new each time, and
# travels in the part of our address after the #, which browsers keep to themselves.
KEY = secrets.token_urlsafe(24)
# What AI apps get instead, through a file only this person can read. It opens one door: /api/agent/call.
AGENT_KEY = secrets.token_urlsafe(24)
desk = agent.Desk()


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
    """Apply one window's changes to the designs file, leaving faces it didn't touch alone.

    Returns the file's id. A window that knew another id was looking at a file that is gone, and sends all it has."""
    file = state_file()
    with toolkit.only_one():
        now, damaged = read_state()
        if damaged:
            toolkit.set_aside(file)  # someone may be able to repair it
        now = {"id": secrets.token_hex(8), **(now or {})}
        faces = {**now.get("saved", {}), **change["set"]}
        for name in change["remove"]:
            faces.pop(name, None)
        toolkit.save_json(file, {**now, "watch": change.get("watch"), "clock": change.get("clock"),
                                 "design": change["design"], "saved": faces})
        return now["id"]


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
                         icon=chr(m["icon"]) if m["icon"] else "", **{f: m[f] for f in ("group", "rule", "goal", "units") if f in m})
                 for k, m in catalog.METRICS.items()},
        cloud=chr(catalog.SKIES["c"]), digits=catalog.DIGITS, then=catalog.THEN, max_rules=catalog.MAX_RULES, zones={z: catalog.ahead(z, time.time()) for z in catalog.zones()},
        max_picture=catalog.MAX_PICTURE, max_side=catalog.MAX_SIDE,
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
        return is_open(self.PORT)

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
        try:
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:
            self.close_connection = True  # the page was closed while it waited

    def is_local(self):
        """Refuse requests another website might make to this port."""
        port = self.server.server_address[1]
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        # Browsers say when another site asked. Following a link here is fine; loading our files from there is not.
        elsewhere = self.headers.get("Sec-Fetch-Site") == "cross-site" and self.headers.get("Sec-Fetch-Mode") != "navigate"
        return self.headers.get("Host") in allowed and not elsewhere and (
            origin is None or origin.removeprefix("http://") in allowed)

    def has_key(self, name="X-Key", key=KEY):
        return secrets.compare_digest(self.headers.get(name, "").encode(), key.encode())

    def do_GET(self):
        """Pages and facts. Nothing here changes or starts anything."""
        if not self.is_local():
            return self.reply(403, {"error": "Not allowed."})
        path, _, query = self.path.partition("?")
        if path == "/api/about":
            question = urllib.parse.parse_qs(query).get("prove", [""])[0]
            return self.reply(200, {"proof": proof(question), "agent": proof(question, AGENT_KEY)})
        # The pages are the same for everyone, as this code is public. What they show isn't.
        if path.startswith("/api/") and not self.has_key():
            return self.reply(403, {"error": STRANGER})
        if path == "/" and not toolkit.ready():
            return self.reply(302, b"", headers=[("Location", "/setup")])
        if path in PAGES:
            page = PAGES[path].read_text(encoding="utf-8").replace("{{name}}", NAME)
            return self.reply(200, page.encode(), "text/html; charset=utf-8",
                              [("Content-Security-Policy", POLICY), ("Referrer-Policy", "no-referrer")])
        if path == "/api/state":
            state, damaged = read_state()
            return self.reply(200, {"damaged": str(state_file().parent)} if damaged else state)
        if path == "/api/setup":
            return self.reply(200, setup_view())
        if path == "/api/agent/claude":
            return self.reply(200, claude_file(), "application/octet-stream")
        if path == "/api/agent/connect":
            return self.reply(200, connecting())
        if path == "/icon.png":
            return self.reply(200, page_icon(), "image/png")
        if path == "/api/catalog":
            return self.reply(200, catalog_payload())
        if path in FILES:
            file, kind = FILES[path]
            return self.reply(200, file.read_bytes(), kind)
        self.reply(404, {"error": "Not found."})

    def do_POST(self):
        if not self.is_local() or self.headers.get("Content-Type") != "application/json":
            return self.reply(403, {"error": "Not allowed."})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 <= length <= {"/api/state": MAX_STATE, "/api/agent/answer": MAX_ANSWER}.get(self.path, MAX_DESIGN):
                return self.reply(413, {"error": "That design is too large."})
            # Read before refusing, or the connection is cut before the answer arrives.
            text = self.rfile.read(length)
            if not (self.has_key("X-Agent-Key", AGENT_KEY) if self.path == "/api/agent/call" else self.has_key()):
                return self.reply(403, {"error": STRANGER})
            body = json.loads(text, parse_constant=_number, parse_float=_number)
            if not isinstance(body, dict):
                raise ValueError
        except (ValueError, RecursionError):
            return self.reply(400, {"error": "The request was not understood."})
        try:
            if self.path.startswith("/api/setup"):
                return self.change_setup(body)
            if self.path.startswith("/api/agent/"):
                return self.pass_on(body)
            if self.path == "/api/state":
                if not (isinstance(body.get("design"), dict) and isinstance(body.get("set"), dict)
                        and isinstance(body.get("remove"), list) and all(isinstance(n, str) for n in body["remove"])):
                    return self.reply(400, {"error": "The request was not understood."})
                try:
                    return self.reply(200, {"id": save_state(body)})
                except OSError as e:
                    return self.reply(500, {"error": f"{toolkit.data_dir()} can't be written to: {e.strerror}."})
            if self.path == "/api/check":  # a face from someone else, before the page opens it
                return self.reply(200, export.check(body.get("design")))
            if self.path == "/api/picture":  # the picture as this watch will show it, for the preview
                watch = catalog.watches().get(str(body.get("watch")))
                picture = export.check_picture(body.get("picture") if isinstance(body.get("picture"), dict) else {})
                if not watch:
                    raise export.DesignError("Unknown watch.")
                out = io.BytesIO()
                export.picture_for({"picture": picture}, watch).save(out, "PNG")
                return self.reply(200, out.getvalue(), "image/png")
            if self.path not in ("/api/export", "/api/simulate", "/api/store"):
                return self.reply(404, {"error": "Not found."})
            design, watch = body.get("design"), str(body.get("watch"))
            with build_slots:
                if self.path == "/api/store":
                    return self.send_file(export.store(design, watch), design, "iq")
                prg = export.export(design, watch)
                if self.path == "/api/simulate":
                    simulator.show(prg, watch)
                    return self.reply(200, {"ok": True})
            self.send_file(prg, design, "prg")
        except export.DesignError as e:
            self.reply(400, {"error": str(e)})
        except (RuntimeError, subprocess.SubprocessError, OSError) as e:
            # Perhaps Java or the SDK was moved or updated since we last looked.
            toolkit.refresh()
            broken = toolkit.trouble()
            self.reply(500, {"error": broken or str(e), "setup": bool(broken)})

    def send_file(self, data, design, kind):
        name = export.file_name(export.check(design), kind)
        self.reply(200, data, "application/octet-stream", [("Content-Disposition", f'attachment; filename="{name}"')])

    def pass_on(self, body):
        """Between AI apps and the page: see agent.py."""
        page = str(body.get("page"))
        if self.path == "/api/agent/call":
            tool = body.get("tool")
            if not isinstance(tool, str) or tool not in agent.NAMES:
                return self.reply(400, {"error": "Unknown tool."})
            try:
                return self.reply(200, desk.ask(tool, body.get("args"), str(body.get("who"))[:60]))
            except agent.Nobody as e:
                return self.reply(503, {"error": str(e)})
        if self.path == "/api/agent/take":
            desk.take(page)
            tell_agents(self.server.server_address[1])  # AI apps go to the copy whose window was used last
            return self.reply(200, {})
        if self.path == "/api/agent/wait":
            if desk.page == page:
                tell_agents(self.server.server_address[1], only_if_free=True)
            return self.reply(200, desk.wait(page, self.on_the_line))
        if self.path == "/api/agent/leave":
            desk.leave(page)
            return self.reply(200, {})
        answer = body.get("answer")
        if self.path != "/api/agent/answer" or not isinstance(answer, dict) or not isinstance(answer.get("text"), str):
            return self.reply(400, {"error": "The request was not understood."})
        desk.answer(str(body.get("id")), answer)
        self.reply(200, {})

    def on_the_line(self):
        """Whether the page is still waiting for our answer."""
        try:
            return not select.select([self.connection], [], [], 0)[0] or bool(self.connection.recv(1, socket.MSG_PEEK))
        except (OSError, ValueError):
            return False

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


def _number(text):
    number = float(text)
    if not math.isfinite(number):
        raise ValueError(f"{text} can't be written as JSON")
    return number


@functools.lru_cache(maxsize=1)
def page_icon():
    out = io.BytesIO()
    icon(128).save(out, "PNG")
    return out.getvalue()


def setup_view():
    return dict(items=toolkit.status(), ready=toolkit.ready(), computer=toolkit.computer())


def proof(question, key=KEY):
    """Shows we have the key, without showing the key."""
    return hmac.new(key.encode(), question.encode(), "sha256").hexdigest()


def tell_agents(port, only_if_free=False):
    """Leave word of where we are for mcp.py. Only if free: unless another copy that is still running has done so."""
    file, now = toolkit.data_dir() / "agent.json", {"port": port, "key": AGENT_KEY}
    found = toolkit.read_json(file)
    if found == now or only_if_free and isinstance(found, dict) and is_open(found.get("port")):
        return
    with toolkit.only_one():
        toolkit.save_json(file, now)


def is_open(port):
    if not isinstance(port, int) or not 0 < port < 65536:
        return False
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def connecting():
    """What someone pastes into their AI app so that it can start mcp.py."""
    # Without -B, Python would save its cache inside the Mac app, whose signature covers every file in it.
    command, args = sys.executable, ["-B", str(Path(__file__).resolve().parent / "mcp.py")]
    # Windows: the quotes keep an & or ' in a path from ending it, and PowerShell from swallowing the two dashes.
    windows = toolkit.SYSTEM == "windows"
    line = f'"{command}" {args[0]} "{args[1]}"' if windows else shlex.join([command, *args])
    then = '"--"' if windows else "--"
    return dict(
        command=command, args=args, moved="/AppTranslocation/" in command,
        config=json.dumps({"mcpServers": {"watch-this": {"command": command, "args": args}}}, indent=2, ensure_ascii=False),
        lines=dict(claude=f"claude mcp add --scope user watch-this {then} {line}", codex=f"codex mcp add watch-this {then} {line}", gemini=f"gemini mcp add -s user watch-this {line}"))


def claude_file():
    """A desktop extension: a small file that adds Watch This to the Claude app when it is opened. It only says what to start."""
    start, about = connecting(), "Opens nothing by itself. It tells Claude where Watch This is on this computer."
    manifest = {
        "manifest_version": "0.3", "name": "watch-this", "display_name": NAME, "version": (Path(__file__).resolve().parent / "VERSION").read_text(encoding="utf-8").strip(),
        "description": "Design a watch face for your Garmin by describing it. Watch This has to be open.",
        "author": {"name": "isstiaung", "url": "https://github.com/isstiaung/watch-this"}, "icon": "icon.png",
        "server": {"type": "binary", "entry_point": "about.txt", "mcp_config": {"command": start["command"], "args": start["args"], "env": {}}},
        "tools": [{"name": tool["name"], "description": tool["description"]} for tool in agent.TOOLS],
        "compatibility": {"platforms": [{"mac": "darwin", "windows": "win32"}.get(toolkit.SYSTEM, "linux")]}}
    picture, out = io.BytesIO(), io.BytesIO()
    icon(512).save(picture, "PNG")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as file:
        for name, data in (("manifest.json", json.dumps(manifest, indent=2)), ("about.txt", about + "\n"), ("icon.png", picture.getvalue())):
            file.writestr(name, data)
    return out.getvalue()


def running_file():
    """How a second start finds the first."""
    return toolkit.data_dir() / "running.json"


def address(port, key=KEY):
    return f"http://localhost:{port}/#key={key}"


def running():
    """The port and key of a copy like this one that is already running, or None."""
    now = toolkit.read_json(running_file()) or {}
    port, key = now.get("port"), now.get("key")
    if now.get("version") != VERSION or not isinstance(port, int) or not isinstance(key, str):
        return None
    # That copy may have stopped, and something else may have its port now.
    question = secrets.token_hex(16)
    try:
        link = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
        link.request("GET", f"/api/about?prove={question}")
        answer = json.loads(link.getresponse().read(1000))["proof"]
        return (port, key) if secrets.compare_digest(answer.encode(), proof(question, key).encode()) else None
    except (OSError, http.client.HTTPException, ValueError, LookupError, TypeError, AttributeError, OverflowError):
        return None


def open_browser(url):
    """Open our address without naming it: other accounts can see which programs we start, and with what."""
    page = toolkit.data_dir() / "open.html"
    toolkit.save(page, f'<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url={url}">'
                       f'<title>{NAME}</title><a href="{url}">Open {NAME}</a>\n')
    webbrowser.open(page.absolute().as_uri())


class Server(ThreadingHTTPServer):
    # On Windows this setting would let another program share the port.
    allow_reuse_address = toolkit.SYSTEM != "windows"


class Server6(Server):
    address_family = socket.AF_INET6


def listen(port):
    """Take a port on both of localhost's addresses, so nothing else can answer for us. 0 means any free one."""
    # Chosen by us and given up on after a few tries, so that holding other ports can't steer us to a certain one.
    choices = [port] if port else [49152 + secrets.randbelow(65536 - 49152) for _ in range(6)]
    for choice in choices:
        try:
            server = Server(("127.0.0.1", choice), Handler)
        except OSError as e:
            if not taken(e) or choice == choices[-1]:
                raise
            continue
        try:
            twin = Server6(("::1", choice), Handler)
        except OSError as e:
            if not taken(e):
                return server  # no IPv6 here, so localhost can only mean 127.0.0.1
            server.server_close()
            if choice == choices[-1]:
                raise
            continue
        threading.Thread(target=twin.serve_forever, daemon=True).start()
        return server


def taken(error):
    return error.errno == errno.EADDRINUSE or (toolkit.SYSTEM == "windows" and error.errno == errno.EACCES)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0, help="a fixed port, for testing; not safe on a shared computer")
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--app", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.app:
        args.port, args.no_open = 0, True
    found = None if args.app else running()
    if found and args.port in (0, found[0]):
        print(f"{NAME} is already running:", address(*found))
        if not args.no_open:
            open_browser(address(*found))
        sys.exit()
    try:
        server = listen(args.port)
    except OSError as e:
        if not taken(e):
            raise
        sys.exit(f"Another program is using port {args.port}. Leave out --port to use any free one." if args.port
                 else "Too many ports are in use on this computer. Try again.")
    port = server.server_address[1]
    try:
        with toolkit.only_one():  # find out now if we can't write there
            if not args.app:
                toolkit.save_json(running_file(), {"port": port, "key": KEY, "version": VERSION})
    except OSError as e:
        sys.exit(f"{NAME} keeps your designs in {toolkit.data_dir()}, and it can't write there: {e.strerror}.")
    toolkit.status()  # look for everything before the first page asks
    print(f"{NAME} is running:", address(port), flush=True)
    if args.app:
        # The app holds the other end of our input; it closes even if the app crashes.
        threading.Thread(target=lambda: (sys.stdin.read(), os._exit(0)), daemon=True).start()
    if not args.no_open:
        open_browser(address(port))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
