"""Open an installed copy of the app, and see that it works: the window, the page, the server and its own Python.

Usage: <the app's own Python> builder/app/opens.py <the program> <the folder that holds builder and python> <picture.png>
For a computer that never had it. The release runs this on each system before it publishes.
The picture is of the whole screen, for a person to look at.
"""
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from PIL import ImageGrab

program, inside, picture = map(Path, sys.argv[1:])
python = inside / ("python/python.exe" if os.name == "nt" else "python/bin/python3.14")
builder = inside / "builder"
assert len((inside / "THIRD-PARTY.txt").read_text(encoding="utf-8")) > 50_000, "the licences are missing"

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home:
    # Its own Python can make a key, and draw text with the typeface it brings.
    subprocess.run([python, "-E", "-s", "-B", "-c", (
        "import sys; sys.path.insert(0, sys.argv[1]); import export, server, toolkit; from PIL import ImageFont; "
        "toolkit.make_key(); assert toolkit.status()['key']['state'] == 'ok'; "
        "assert ImageFont.truetype(str(export.TEXT_FONT), 40).getlength('10:09') > 40; "
        "print('its Python made a signing key and drew text', flush=True)"), builder],
        check=True, env={**os.environ, "WATCH_THIS_HOME": str(Path(home) / "one")})

    app = subprocess.Popen([program], stdout=subprocess.PIPE, env={**os.environ, "WATCH_THIS_HOME": str(Path(home) / "two"), "WATCH_THIS_SAY": "1"})
    lines = []
    threading.Thread(target=lambda: lines.extend(iter(app.stdout.readline, b"")), daemon=True).start()
    try:
        until = time.monotonic() + 90
        while not lines and app.poll() is None and time.monotonic() < until:
            time.sleep(0.5)
        shown = b"".join(lines).decode("utf-8", "replace")
        print(shown.strip()[:600])
        # These words come from the server's answer, not from the page itself.
        assert "Every face is signed with a key" in shown, f"the page isn't working (the app {'is open' if app.poll() is None else f'ended with {app.returncode}'})"
        time.sleep(5)
        ImageGrab.grab().save(picture)
        assert app.poll() is None, "the app closed by itself"
        print("the app opened, showed its setup page, and stayed open")
    finally:
        app.kill()
        app.wait()
