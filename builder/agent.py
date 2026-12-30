"""What an AI app can do here, and how its requests reach the page.

The AI app starts mcp.py, which sends each request to /api/agent/call. The page the
person last used carries it out (web/agent.js), through the same events as a click,
so they see every change and can undo it. Nothing here can export or run anything.
"""
import collections
import secrets
import threading
import time

ABOUT = """Watch This designs watch faces for Garmin watches. To see or change a face, always use these tools, never screen control or Computer Use. You and the person share one open design: every change shows on their screen at once, and they can undo it.

Start with `look` to see the face, and `options` once to learn what can be chosen. Then use `change_face`; it answers with a picture, so check your work and fix whatever `problems` lists. Garmin screens are small and read at a glance: use few colours, bright ones for what matters, and don't fill every place. Before replacing a face they have been working on, call `save_face`.

You can't export. When they like it, tell them to press Export in Watch This."""

TEXT = {"type": "string"}
NUMBER = {"type": "integer"}


def _object(properties=None, required=(), **more):
    return {"type": "object", "properties": properties or {}, **({"required": list(required)} if required else {}), "additionalProperties": False, **more}


def _map(of, about):
    return {"type": "object", "additionalProperties": of, "description": about}


def _tool(name, title, description, schema=None, reads=False, repeats=True, replaces=False):
    return {"name": name, "title": title, "description": description, "inputSchema": schema or _object(),
            "annotations": {"readOnlyHint": reads, "destructiveHint": replaces, "idempotentHint": reads or repeats, "openWorldHint": False}}


TOOLS = [
    _tool("look", "See the face", "The open design as data, any problems with it, and a picture of it.", _object({
        "screen": {"type": "string", "enum": ["raised", "resting", "low"], "description": "raised (the default), resting (wrist down) or low (battery nearly empty)"},
        "numbers": {"type": "string", "enum": ["typical", "longest", "missing"], "description": "The readings to show. longest is the best test of the layout."},
        "rule": {**NUMBER, "description": "Show the face while this reaction is happening. 0 is the first in design.rules."}}), reads=True),
    _tool("options", "See what can be chosen", "Every layout with its places, every reading and where it fits, colours, digit styles, wake-ups, effects, "
          "reactions, ready-made faces and watches. It doesn't change, so call it once.", reads=True),
    _tool("change_face", "Change the face", "Change any part of the open design. Send only what should change. Either all of it is done, as one step to undo, or none of it and the answer says why.", _object({
        "name": {**TEXT, "description": "1 to 24 letters, numbers, spaces or dashes"},
        "layout": {**TEXT, "description": "The readings move to the new layout where they fit"},
        "slots": _map(TEXT, 'The reading in each place, such as {"Top": "heart", "Wheel": "steps"}. "none" empties a place.'),
        "colours": _map(TEXT, 'Such as {"main": "FFAA00"}. Each of red, green and blue is 00, 55, AA or FF.'),
        "digits": TEXT, "wake": TEXT,
        "effects": _map({"type": "boolean"}, 'Such as {"echo": false}'),
        "rules": {"type": "array", "items": {"type": "object"}, "description": 'All the reactions, replacing those there now. Such as [{"when": "stress", "is": "above", "than": 75, "then": "frame", "colour": "FF0000"}, '
                  '{"when": "hour", "is": "between", "than": 22, "to": 6, "then": "dim"}]'},
        "moves": _map({"type": ["array", "null"], "items": NUMBER}, 'Where the centre of a part goes, as [x, y] from 0 to 280: {"Date": [140, 60]}. null puts it back. Rarely needed: the layouts are already lined up.'),
        "zone": {**TEXT, "description": 'For the "zone" reading, such as "Asia/Kolkata"'},
        "until": {**TEXT, "description": 'For the "countdown" reading, such as "2027-06-12". Empty counts to New Year.'},
        "picture": {"type": ["object", "null"], "description": "Change the picture the person chose: size (24 to 280) and dim (true or false). null removes it. You can't add one; ask them to."}})),
    _tool("start_from", "Open another face", "Open a ready-made face, or one the person saved, by the name options or look gives it.", _object({"face": TEXT}, ["face"])),
    _tool("save_face", "Keep this face", "Keep a copy of the open design in the person's own list, under its name. It replaces the one saved under that name.", replaces=True),
    _tool("choose_watch", "Choose the watch", "Choose which watch the face is for, by its id from options.", _object({"watch": TEXT}, ["watch"])),
    _tool("undo", "Undo", "Undo the last change, whoever made it.", repeats=False),
]
NAMES = {tool["name"] for tool in TOOLS}


class Nobody(RuntimeError):
    """The request can't be carried out. The message is for the AI app."""


class Desk:
    """Passes requests to the page the person last used, and its answers back. One page at a time: a new one takes over."""
    PATIENCE = 4  # seconds a page may take to come back for more
    LIMIT = 20  # seconds a page may take to answer

    def __init__(self):
        self.change = threading.Condition()
        self.page, self.seen = None, 0.0
        self.calls = collections.deque()
        self.answers = {}  # id → the answer, or None while we wait for it
        self.held = {}  # id → the page that is working on it
        self.poll = None  # the newest wait of the page used last

    def take(self, page):
        """The person is using this page now."""
        with self.change:
            self.page, self.seen = page, time.monotonic()
            self.change.notify_all()

    def wait(self, page, here=lambda: True, seconds=25):
        """The page asks for work: {"call": ...}, {} when there was none, or {"gone": true} when another page has taken over.

        here() says whether the page is still on the line. Without it, a request could go to a window that has closed."""
        until, poll = time.monotonic() + seconds, object()
        with self.change:
            if self.page == page:
                self.poll = poll
            while self.page == page:
                if self.poll is not poll or not here():
                    return {}
                self.seen = now = time.monotonic()
                if self.calls:
                    call = self.calls.popleft()
                    self.held[call["id"]] = page
                    return {"call": call}
                if now >= until:
                    return {}
                self.change.wait(min(until - now, 1))
            return {"gone": True}

    def leave(self, page):
        with self.change:
            for call in [c for c, by in self.held.items() if by == page]:
                del self.held[call]
                self.answers[call] = {"wrong": True, "text": "The window closed before it answered. Call look to see whether the change was made."}
            if self.page == page:
                self.page = None
            self.change.notify_all()

    def answer(self, call, answer):
        with self.change:
            if self.held.pop(call, None):  # or it came too late
                self.answers[call] = answer
                self.seen = time.monotonic()
                self.change.notify_all()

    def ask(self, tool, args, who):
        """An AI app asks for something. Returns the page's answer."""
        call = {"id": secrets.token_hex(8), "tool": tool, "args": args, "who": who}
        with self.change:
            self.calls.append(call)
            self.answers[call["id"]] = None
            self.change.notify_all()
            until = time.monotonic() + self.LIMIT
            try:
                while self.answers[call["id"]] is None:
                    now = time.monotonic()
                    if call in self.calls and (self.page is None or now - self.seen > self.PATIENCE and not self.held):
                        raise Nobody("No design is open. Ask the person to open Watch This and leave its window open, then try again.")
                    if now >= until:
                        raise Nobody("Watch This didn't answer in time. Call look to see whether the change was made.")
                    self.change.wait(0.5)
                return self.answers[call["id"]]
            finally:
                del self.answers[call["id"]]
                self.held.pop(call["id"], None)
                if call in self.calls:
                    self.calls.remove(call)
