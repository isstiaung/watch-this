"""Lets an AI app on this computer design with you, over the Model Context Protocol.

The AI app starts this itself: Watch This shows what to paste, under "Use AI".
It needs Watch This to be open, and can do only what agent.py lists.

It speaks the 2026-07-28 protocol, in which every request stands alone, and the
earlier ones, which begin with "initialize". One JSON message a line, on stdin and stdout.
"""
import hmac
import http.client
import json
import queue
import secrets
import socket
import sys
import threading
from pathlib import Path

import agent
import toolkit

HERE = Path(__file__).resolve().parent
NAME = (HERE / "NAME").read_text(encoding="utf-8").strip()
NEW, OLD = "2026-07-28", ["2025-11-25", "2025-06-18", "2024-11-05"]
ME = {"name": "watch-this", "title": NAME, "version": (HERE / "VERSION").read_text(encoding="utf-8").strip()}
CLOSED = f"{NAME} isn't open. Ask the person to open it, then try again."
WHO, VERSION, SELF = (f"io.modelcontextprotocol/{part}" for part in ("clientInfo", "protocolVersion", "serverInfo"))

talking = threading.Lock()
jobs = queue.SimpleQueue()  # tool calls, done one at a time in the order they came
under_way, cancelled = set(), set()  # their ids
who = "An AI app"


class Refused(Exception):
    """A request that isn't right. Holds the protocol's code, and more about it."""

    def __init__(self, code, message, data=None):
        super().__init__(message)
        self.error = {"code": code, "message": message, **({"data": data} if data else {})}


def ask(tool, args):
    """Pass a request to the copy of Watch This that is open."""
    found = toolkit.read_json(toolkit.data_dir() / "agent.json") or {}
    port, key = found.get("port"), found.get("key")
    if not isinstance(port, int) or not isinstance(key, str):
        raise agent.Nobody(CLOSED)
    try:
        # That copy may have stopped, and something else may have its port now. It gets no key until it shows it has it.
        question = secrets.token_hex(16)
        proof = _fetch(port, "GET", f"/api/about?prove={question}", timeout=3, most=2000)[1]["agent"]
        if not secrets.compare_digest(proof.encode(), hmac.new(key.encode(), question.encode(), "sha256").hexdigest().encode()):
            raise agent.Nobody(CLOSED)
        status, answer = _fetch(port, "POST", "/api/agent/call", {"tool": tool, "args": args, "who": who}, {"X-Agent-Key": key, "Content-Type": "application/json"}, 30)
    except (OSError, http.client.HTTPException, ValueError, LookupError, TypeError, AttributeError, OverflowError):
        raise agent.Nobody(CLOSED) from None
    if status != 200:
        raise agent.Nobody(str(answer.get("error")))
    return answer


def _fetch(port, method, path, body=None, headers=None, timeout=5, most=10_000_000):
    """Whoever answers gets this long in all, and may say this much: it may not be Watch This."""
    link = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    link.connect()
    end = threading.Timer(timeout, _hang_up, [link.sock])
    end.start()
    try:
        link.request(method, path, json.dumps(body) if body is not None else None, headers or {})
        response = link.getresponse()
        return response.status, json.loads(response.read(most))
    finally:
        end.cancel()
        link.close()


def _hang_up(line):
    try:
        line.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass  # it is over already


def call(params):
    tool, args = params.get("name"), params.get("arguments")
    if not isinstance(tool, str) or tool not in agent.NAMES:
        raise Refused(-32602, f"Unknown tool: {tool}")
    try:
        answer = ask(tool, args if args is not None else {})
        content = [{"type": "text", "text": answer["text"]}]
        if answer.get("image"):
            content.append({"type": "image", "data": answer["image"], "mimeType": "image/png"})
        return {"content": content, "isError": bool(answer.get("wrong"))}
    except agent.Nobody as e:
        return {"content": [{"type": "text", "text": str(e)}], "isError": True}


def handle(method, params):
    """The result of one request."""
    global who
    meta = params.get("_meta") if isinstance(params.get("_meta"), dict) else {}
    modern = meta.get(VERSION) == NEW
    if VERSION in meta and meta[VERSION] not in (NEW, *OLD):
        raise Refused(-32022, "Unsupported protocol version", {"supported": [NEW, *OLD], "requested": meta[VERSION]})
    client = params.get("clientInfo") if method == "initialize" else meta.get(WHO)
    if isinstance(client, dict):
        who = str(client.get("title") or client.get("name") or who)[:60]
    if method == "initialize":
        wanted = params.get("protocolVersion")
        return {"protocolVersion": wanted if wanted in OLD else OLD[0], "capabilities": {"tools": {}}, "serverInfo": ME, "instructions": agent.ABOUT}
    if method == "ping":
        return {}
    if method == "server/discover":
        result = {"supportedVersions": [NEW, *OLD], "capabilities": {"tools": {}}, "instructions": agent.ABOUT, "_meta": {SELF: ME}, "ttlMs": 3_600_000, "cacheScope": "public"}
    elif method == "tools/list":
        result = {"tools": agent.TOOLS, **({"ttlMs": 3_600_000, "cacheScope": "public"} if modern else {})}
    elif method == "tools/call":
        result = call(params)
    else:
        raise Refused(-32601, f"Unknown method: {method}")
    return {"resultType": "complete", **result} if modern or method == "server/discover" else result


def say(message):
    with talking:
        sys.stdout.buffer.write(json.dumps({"jsonrpc": "2.0", **message}).encode() + b"\n")
        sys.stdout.buffer.flush()


def reply(number, method, params):
    try:
        message = {"id": number, "result": handle(method, params)}
    except Refused as e:
        message = {"id": number, "error": e.error}
    except Exception as e:  # one bad request must not end the conversation
        print(f"{method}: {e!r}", file=sys.stderr)
        message = {"id": number, "error": {"code": -32603, "message": "Something went wrong in Watch This."}}
    say(message)


def work():
    while True:
        number, params = jobs.get()
        if number not in cancelled:
            reply(number, "tools/call", params)
        under_way.discard(number)
        cancelled.discard(number)


def main():
    threading.Thread(target=work, daemon=True).start()
    for line in sys.stdin.buffer:
        if not line.strip():
            continue
        try:
            message = json.loads(line)
        except (ValueError, RecursionError):
            say({"id": None, "error": {"code": -32700, "message": "That isn't JSON."}})
            continue
        method, number = (message.get("method"), message.get("id")) if isinstance(message, dict) else (None, None)
        params = message.get("params", {}) if isinstance(message, dict) else None
        if not isinstance(method, str) or not isinstance(params, dict) or not isinstance(number, (str, int, type(None))):
            say({"id": number if isinstance(number, (str, int)) else None, "error": {"code": -32600, "message": "That isn't a request."}})
        elif number is None:  # a notification, which gets no answer
            if method == "notifications/cancelled" and isinstance(params.get("requestId"), (str, int)) and params["requestId"] in under_way:
                cancelled.add(params["requestId"])
        elif method == "tools/call":  # these can take a while, and may be cancelled meanwhile
            under_way.add(number)
            jobs.put((number, params))
        else:
            reply(number, method, params)


if __name__ == "__main__":
    main()
