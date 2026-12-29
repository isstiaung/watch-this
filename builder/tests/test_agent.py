"""AI apps: what mcp.py says, who may ask, and which page answers."""
import http.client
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path

HOME = tempfile.TemporaryDirectory()
os.environ["WATCH_THIS_HOME"] = HOME.name
HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import agent  # noqa: E402
import server  # noqa: E402

META = {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": {"name": "Tester"}, "io.modelcontextprotocol/clientCapabilities": {}}}


class App:
    """An AI app: starts mcp.py and talks to it."""

    def __init__(self):
        self.run = subprocess.Popen([sys.executable, HERE / "mcp.py"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.number = 0

    def write(self, raw):
        self.run.stdin.write(raw + b"\n")
        self.run.stdin.flush()

    def read(self):
        return json.loads(self.run.stdout.readline())

    def ask(self, method, **params):
        self.number += 1
        self.write(json.dumps({"jsonrpc": "2.0", "id": self.number, "method": method, "params": params}).encode())
        said = self.read()
        assert said["id"] == self.number, said
        return said

    def close(self):
        self.run.stdin.close()
        code = self.run.wait(5)
        errors = self.run.stderr.read()
        self.run.stdout.close()
        self.run.stderr.close()
        return code, errors


class Agents(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = server.listen(0)
        cls.port = cls.http.server_address[1]
        threading.Thread(target=cls.http.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()

    def setUp(self):
        self.app = App()
        self.addCleanup(lambda: self.app.run.poll() is None and self.app.close())
        server.desk.page, server.desk.seen, server.desk.poll = None, 0.0, None

    def post(self, path, body, key=None, **headers):
        link = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        self.addCleanup(link.close)
        link.request("POST", path, json.dumps(body), {"Content-Type": "application/json", **({"X-Key": key} if key else {}), **headers})
        answer = link.getresponse()
        return answer.status, json.loads(answer.read())

    def page(self, name, answers):
        """A page that takes over and answers as many requests as it is given answers."""
        def work():
            self.post("/api/agent/take", {"page": name}, server.KEY)
            if not answers:
                self.post("/api/agent/wait", {"page": name}, server.KEY)
            for text in answers:
                while "call" not in (got := self.post("/api/agent/wait", {"page": name}, server.KEY)[1]):
                    if got.get("gone"):
                        return
                self.seen.append((name, got["call"]["tool"], got["call"]["args"], got["call"]["who"]))
                self.post("/api/agent/answer", {"page": name, "id": got["call"]["id"], "answer": text}, server.KEY)
        self.seen = getattr(self, "seen", [])
        thread = threading.Thread(target=work, daemon=True)
        thread.start()
        until = time.monotonic() + 5
        while server.desk.page != name:
            self.assertLess(time.monotonic(), until, "the page never took over")
            time.sleep(0.01)
        return thread

    def test_the_new_protocol(self):
        found = self.app.ask("server/discover", **META)["result"]
        self.assertEqual([found["resultType"], found["supportedVersions"][0], found["capabilities"]], ["complete", "2026-07-28", {"tools": {}}])
        self.assertEqual(found["_meta"]["io.modelcontextprotocol/serverInfo"]["name"], "watch-this")
        listed = self.app.ask("tools/list", **META)["result"]
        self.assertEqual([t["name"] for t in listed["tools"]], [t["name"] for t in agent.TOOLS])
        self.assertEqual(listed["cacheScope"], "public")
        old = {"_meta": {"io.modelcontextprotocol/protocolVersion": "1900-01-01"}}
        error = self.app.ask("tools/list", **old)["error"]
        self.assertEqual([error["code"], error["data"]["requested"]], [-32022, "1900-01-01"])

    def test_the_earlier_protocol(self):
        for asked, given in (("2025-11-25", "2025-11-25"), ("2024-11-05", "2024-11-05"), ("2099-01-01", "2025-11-25")):
            self.assertEqual(self.app.ask("initialize", protocolVersion=asked, capabilities={}, clientInfo={"name": "x"})["result"]["protocolVersion"], given)
        self.app.write(b'{"jsonrpc": "2.0", "method": "notifications/initialized"}')
        self.assertEqual(self.app.ask("ping")["result"], {})
        self.assertNotIn("resultType", self.app.ask("tools/list")["result"])

    def test_nonsense_gets_an_error_and_ends_nothing(self):
        for raw, code in ((b"hello", -32700), (b"[]", -32600), (b"5", -32600), (b'{"id": 1}', -32600), (b'{"id": [], "method": "ping"}', -32600), (b'{"id": 1, "method": "ping", "params": [1]}', -32600), (b"[" * 100_000, -32700)):
            self.app.write(raw)
            self.assertEqual(self.app.read()["error"]["code"], code, raw[:40])
        self.app.write(b"")
        self.assertEqual(self.app.ask("resources/list")["error"]["code"], -32601)
        self.assertEqual(self.app.ask("tools/call", name="export")["error"]["code"], -32602)
        self.assertEqual(self.app.close(), (0, b""))

    def test_a_request_reaches_the_page_and_comes_back(self):
        self.page("one", [{"text": "a face", "image": "aGk="}, {"text": "no", "wrong": True}])
        self.app.ask("initialize", protocolVersion="2025-11-25", clientInfo={"name": "claude-ai"})
        self.assertEqual(self.app.ask("tools/call", name="look", arguments={"screen": "low"})["result"],
                         {"content": [{"type": "text", "text": "a face"}, {"type": "image", "data": "aGk=", "mimeType": "image/png"}], "isError": False})
        self.assertTrue(self.app.ask("tools/call", name="undo")["result"]["isError"])
        self.assertEqual(self.seen, [("one", "look", {"screen": "low"}, "claude-ai"), ("one", "undo", {}, "claude-ai")])

    def test_the_page_used_last_answers(self):
        self.page("one", [{"text": "one"}])
        self.page("two", [{"text": "two"}])
        self.assertEqual(self.app.ask("tools/call", name="look")["result"]["content"][0]["text"], "two")
        self.assertEqual(self.post("/api/agent/wait", {"page": "one"}, server.KEY), (200, {"gone": True}))

    def test_requests_sent_together_arrive_in_order(self):
        self.page("one", [{"text": str(n)} for n in range(12)])
        for n in range(12):
            self.app.write(json.dumps({"jsonrpc": "2.0", "id": n, "method": "tools/call", "params": {"name": "change_face", "arguments": {"name": str(n)}}}).encode())
        self.assertEqual([self.app.read()["id"] for _ in range(12)], list(range(12)))
        self.assertEqual([args["name"] for _, _, args, _ in self.seen], [str(n) for n in range(12)])

    def test_a_cancelled_request_is_not_carried_out(self):
        def ask(n):
            self.app.write(json.dumps({"jsonrpc": "2.0", "id": n, "method": "tools/call", "params": {"name": "change_face", "arguments": {"name": str(n)}}}).encode())
        cancel = lambda n: self.app.write(json.dumps({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": n}}).encode())  # noqa: E731
        self.post("/api/agent/take", {"page": "one"}, server.KEY)
        ask(1)
        ask(2)
        cancel(2)
        cancel(77)  # never asked, so a later 77 must still be answered
        self.app.write(b'{"jsonrpc": "2.0", "id": 77, "method": "ping"}')
        self.assertEqual(self.app.read()["id"], 77)
        self.page("one", [{"text": "done"}, {"text": "done"}])
        self.assertEqual(self.app.read()["id"], 1)
        ask(3)
        self.assertEqual(self.app.read()["id"], 3)
        self.assertEqual([args["name"] for _, _, args, _ in self.seen], ["1", "3"])

    def test_a_window_that_has_closed_gets_no_request(self):
        self.post("/api/agent/take", {"page": "one"}, server.KEY)
        link = socket.create_connection(("127.0.0.1", self.port))
        body = b'{"page": "one"}'
        link.sendall(b"POST /api/agent/wait HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nContent-Type: application/json\r\nX-Key: %s\r\nContent-Length: %d\r\n\r\n%s" % (self.port, server.KEY.encode(), len(body), body))
        while not server.desk.poll:
            time.sleep(0.01)
        link.close()  # without a word, as when a computer sleeps
        start = time.monotonic()
        self.assertTrue(self.app.ask("tools/call", name="look")["result"]["isError"])
        self.assertLess(time.monotonic() - start, server.desk.PATIENCE + 2)
        # A window that closes while it is working on something says so.
        server.desk.take("two")
        said = []
        asked = threading.Thread(target=lambda: said.append(server.desk.ask("look", {}, "x")))
        asked.start()
        self.assertIn("call", server.desk.wait("two", seconds=5))
        server.desk.leave("two")
        asked.join(2)
        self.assertIn("closed before it answered", said[0]["text"])
        self.assertEqual([len(server.desk.calls), len(server.desk.answers), len(server.desk.held)], [0, 0, 0])

    def test_the_file_for_claude_starts_the_same_program(self):
        with zipfile.ZipFile(io.BytesIO(server.claude_file())) as file:
            says, names = json.loads(file.read("manifest.json")), file.namelist()
        start = says["server"]["mcp_config"]
        self.assertEqual([start["command"], start["args"]], [server.connecting()["command"], server.connecting()["args"]])
        self.assertIn(says["server"]["entry_point"], names)
        self.assertIn(says["icon"], names)
        self.assertEqual({t["name"] for t in says["tools"]}, agent.NAMES)
        self.assertNotIn(server.KEY, json.dumps(says))
        self.assertNotIn(server.AGENT_KEY, json.dumps(says))

    def test_nobody_there(self):
        start = time.monotonic()
        result = self.app.ask("tools/call", name="look")["result"]
        self.assertTrue(result["isError"] and "open Watch This" in result["content"][0]["text"] or "isn't open" in result["content"][0]["text"], result)
        self.assertLess(time.monotonic() - start, 3)
        waiting = self.page("one", [])
        self.post("/api/agent/leave", {"page": "one"}, server.KEY)
        waiting.join(2)
        self.assertFalse(waiting.is_alive())
        self.assertIsNone(server.desk.page)
        self.assertEqual([len(server.desk.calls), len(server.desk.answers)], [0, 0])

    def test_a_stranger_on_our_old_port_gets_no_key(self):
        got = []

        class Stranger(server.BaseHTTPRequestHandler):
            def do_GET(self):
                got.append((self.path, dict(self.headers)))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"proof": "x", "agent": "x"}')

            do_POST = do_GET

            def log_message(self, *args):
                pass
        other = server.ThreadingHTTPServer(("127.0.0.1", 0), Stranger)
        threading.Thread(target=other.serve_forever, daemon=True).start()
        self.addCleanup(other.server_close)
        self.addCleanup(other.shutdown)
        server.toolkit.save_json(Path(HOME.name) / "agent.json", {"port": other.server_address[1], "key": server.AGENT_KEY})
        self.assertTrue(self.app.ask("tools/call", name="look")["result"]["isError"])
        self.assertEqual(len(got), 1)
        self.assertNotIn(server.AGENT_KEY, str(got))

    def test_who_may_ask(self):
        body = {"tool": "look", "args": {}, "who": "x"}
        for headers in ({}, {"X-Agent-Key": "guess"}, {"X-Key": server.KEY}, {"X-Agent-Key": server.AGENT_KEY, "Origin": "https://example.com"}):
            self.assertEqual(self.post("/api/agent/call", body, **headers)[0], 403)
        # The AI app's key opens nothing else.
        for path in ("/api/state", "/api/export", "/api/setup", "/api/simulate", "/api/agent/wait", "/api/agent/answer", "/api/picture"):
            self.assertEqual(self.post(path, {}, **{"X-Agent-Key": server.AGENT_KEY})[0], 403, path)
            self.assertEqual(self.post(path, {}, **{"X-Key": server.AGENT_KEY})[0], 403, path)
        self.assertEqual(self.post("/api/agent/call", {**body, "tool": "export"}, **{"X-Agent-Key": server.AGENT_KEY})[0], 400)

    @unittest.skipIf(os.name == "nt", "Windows keeps other accounts out by folder")
    def test_only_this_person_can_read_the_key(self):
        server.tell_agents(self.port)
        self.assertEqual((Path(HOME.name) / "agent.json").stat().st_mode & 0o777, 0o600)


if __name__ == "__main__":
    unittest.main()
