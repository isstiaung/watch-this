"""Setup on computers with things missing or broken. Needs Java with javac, but nothing from Garmin.

A stand-in for Garmin's compiler answers --version, so this also runs on Windows in GitHub Actions.
"""
import base64
import http.client
import json
import os
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import catalog  # noqa: E402
import server  # noqa: E402
import toolkit  # noqa: E402

COMPILER = """package com.garmin.monkeybrains;
public class Monkeybrains { public static void main(String[] a) { System.out.println("Connect IQ Compiler version: 9.9.9"); } }"""
WATCH = dict(partNumbers=[dict(connectIQVersion="5.0.0")], appTypes=[dict(type="watchFace", memoryLimit=98304)],
             bitsPerPixel=8, deviceFamily="round-280x280", displayName="Test Watch™", displayType="mip",
             resolution=dict(width=280, height=280), launcherIcon=dict(width=40))
SHARED = None
REAL_JAVA_PLACES = toolkit.java_places


def setUpModule():
    """Build the stand-in SDK once, in a folder whose name has spaces and accents."""
    global SHARED
    SHARED = tempfile.TemporaryDirectory()
    root = Path(SHARED.name)
    (root / "Main.java").write_text(COMPILER.replace("public class", "class"))
    jar = root / "Ünïcode sdk/connectiq-sdk-test/bin/monkeybrains.jar"
    jar.parent.mkdir(parents=True)
    subprocess.run(["javac", "-d", str(root / "classes"), str(root / "Main.java")], check=True, capture_output=True)
    shutil.make_archive(str(root / "made"), "zip", root / "classes")
    (root / "made.zip").rename(jar)


def tearDownModule():
    SHARED.cleanup()


class Computer(unittest.TestCase):
    """A pretend computer: its own home folder, with nothing installed."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name) / "Zoë Müller"
        self.garmin, self.data = self.home / "Garmin", self.home / "Watch This"
        self.java = Path(shutil.which("java")).resolve()
        self.sdk = Path(SHARED.name) / "Ünïcode sdk/connectiq-sdk-test"
        self.javas = []
        for name, value in dict(java_places=lambda: self.javas, garmin_dir=lambda: self.garmin,
                                key_places=lambda: [p for p in [self.data / toolkit.KEY_NAME] if p.is_file()]).items():
            patch = mock.patch.object(toolkit, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        env = mock.patch.dict(os.environ, WATCH_THIS_HOME=str(self.data))
        env.start()
        self.addCleanup(env.stop)

    def install(self, java=True, sdk=True, watches=True, key=True):
        if java:
            self.javas = [self.java]
        if sdk:
            self.garmin.mkdir(parents=True, exist_ok=True)
            (self.garmin / "current-sdk.cfg").write_text(str(self.sdk) + os.sep, encoding="utf-8")
        if watches:
            self.watch("good")
        toolkit.refresh()
        if key:
            toolkit.make_key()

    def watch(self, name, text=None):
        folder = self.garmin / "Devices" / name
        folder.mkdir(parents=True)
        (folder / "compiler.json").write_text(text or json.dumps(WATCH), encoding="utf-8")
        (folder / "simulator.json").write_text("{}")

    def states(self):
        return {name: item["state"] for name, item in toolkit.refresh().items()}


class Finding(Computer):
    def test_nothing_installed(self):
        self.assertEqual(self.states(), dict(java="missing", sdk="missing", watches="missing", key="missing"))
        self.assertFalse(toolkit.ready())

    def test_everything_installed(self):
        self.install()
        self.assertEqual(self.states(), dict(java="ok", sdk="ok", watches="ok", key="ok"))
        self.assertEqual(toolkit.status()["sdk"]["detail"], "Version 9.9.9")
        self.assertEqual(toolkit.need("sdk"), self.sdk)

    def test_finds_the_java_on_this_computer(self):
        works = [toolkit.try_java(path) for path in REAL_JAVA_PLACES()[:1]]
        self.assertEqual(len(works), 1)

    def test_sdk_waits_for_java(self):
        self.install(java=False, key=False)
        self.assertEqual(self.states()["sdk"], "waiting")

    def test_one_damaged_watch_does_not_hide_the_rest(self):
        self.install(key=False)
        self.watch("damaged", "{ not json")
        self.watch("odd", json.dumps({**WATCH, "deviceFamily": None}))
        self.assertEqual(self.states()["watches"], "ok")
        self.assertIn("damaged", toolkit.status()["watches"]["detail"])
        self.assertEqual([*catalog.watches()], ["good"])

    def test_versions(self):
        for text, version in {'openjdk version "21.0.1" 2023-10-17': 21, 'java version "1.8.0_401"': 8,
                              'java version "1.7.0_80"': 7, 'openjdk version "25" 2025-09-16': 25, "hello": None}.items():
            self.assertEqual(toolkit.java_version(text), version, text)

    def test_damaged_settings_are_ignored(self):
        self.install(key=False)
        (self.data).mkdir(exist_ok=True)
        for text in ("[1, 2", "[]", '{"java": 5, "sdk": null}'):
            (self.data / "settings.json").write_text(text)
            self.assertEqual(self.states()["java"], "ok", text)


class Choosing(Computer):
    def test_people_paste_nearby_folders(self):
        self.install(key=False)
        for typed in (self.sdk, self.sdk / "bin", self.sdk.parent, f'"{self.sdk}"', f"  {self.sdk}{os.sep} "):
            self.assertEqual(toolkit.from_typed("sdk", typed), self.sdk, typed)
        for typed in (self.java, self.java.parent, self.java.parent.parent):
            self.assertEqual(toolkit.from_typed("java", typed), self.java, typed)

    def test_wrong_paths_say_why(self):
        self.install(key=False)
        note = self.home / "note.txt"
        note.write_text("hello")
        for item, typed in (("java", ""), ("java", "bin/java"), ("java", self.home / "nope"), ("java", note), ("java", self.home),
                            ("sdk", self.home), ("key", note), ("key", self.home), ("watches", self.home), ("java", "a\0b")):
            with self.assertRaises(toolkit.ToolError, msg=(item, typed)):
                toolkit.choose(item, str(typed) or " ")
        self.assertEqual(toolkit.settings(), {})

    def test_a_chosen_path_that_breaks_is_not_hidden(self):
        self.install(key=False)
        copy = self.home / "my sdk/connectiq-sdk-copy"
        shutil.copytree(self.sdk, copy)
        toolkit.choose("sdk", str(copy))
        self.assertEqual(toolkit.need("sdk"), copy)
        shutil.rmtree(copy)
        self.assertEqual(self.states()["sdk"], "broken")
        toolkit.choose("sdk", None)
        self.assertEqual(toolkit.need("sdk"), self.sdk)

    @unittest.skipIf(toolkit.SYSTEM == "windows", "uses a shell script as a stand-in for Java")
    def test_bad_javas(self):
        fake = self.home / "bin/java"
        fake.parent.mkdir(parents=True)
        for script, says in (('echo \'java version "1.7.0_80"\' >&2', "Java 7"), ("exit 1", "isn't a working"), ("echo hi", "isn't a working")):
            fake.write_text(f"#!/bin/sh\n{script}\n")
            fake.chmod(0o755)
            with self.assertRaisesRegex(toolkit.ToolError, says):
                toolkit.choose("java", str(fake))


class Key(Computer):
    def test_made_once_and_private(self):
        toolkit.refresh()
        toolkit.make_key()
        path = self.data / toolkit.KEY_NAME
        before = path.read_bytes()
        if toolkit.SYSTEM != "windows":
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        with self.assertRaises(toolkit.ToolError):
            toolkit.make_key()
        self.assertEqual(path.read_bytes(), before)

    def test_never_replaces_a_file(self):
        self.data.mkdir(parents=True)
        path = self.data / toolkit.KEY_NAME
        path.write_bytes(b"something precious")
        self.assertEqual(self.states()["key"], "broken")
        toolkit.make_key()
        self.assertEqual(toolkit.status()["key"]["state"], "ok")
        self.assertEqual([p.read_bytes() for p in self.data.glob("developer_key-damaged-*.der")], [b"something precious"])

    def test_a_chosen_key_that_broke_can_be_replaced(self):
        toolkit.refresh()
        toolkit.make_key()
        mine = self.home / "mine.der"
        (self.data / toolkit.KEY_NAME).rename(mine)
        toolkit.choose("key", str(mine))
        mine.write_bytes(b"")
        self.assertEqual(self.states()["key"], "broken")
        toolkit.make_key()
        self.assertEqual((toolkit.status()["key"]["state"], mine.read_bytes()), ("ok", b""))


class Requests(Computer):
    """What the server lets in, and what it answers."""

    def setUp(self):
        super().setUp()
        toolkit.refresh()
        self.cookie = f"{server.COOKIE}={toolkit.browser_key()}"
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)

    def ask(self, method, path, body=None, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=60)
        sent = {"Host": f"localhost:{self.port}", "Cookie": self.cookie, **{k.replace("_", "-"): v for k, v in headers.items()}}
        connection.request(method, path, json.dumps(body) if body is not None else None, {k: v for k, v in sent.items() if v})
        answer = connection.getresponse()
        text = answer.read()
        connection.close()
        return answer, text

    def post(self, path, body, **headers):
        return self.ask("POST", path, body, **{"Content_Type": "application/json", "X_Token": server.TOKEN, **headers})

    def test_opens_setup_until_ready(self):
        self.assertEqual(self.ask("GET", "/")[0].getheader("Location"), "/setup")
        self.assertEqual(self.ask("GET", "/setup")[0].status, 200)
        self.install()
        self.assertEqual(self.ask("GET", "/")[0].status, 200)

    def test_refuses_other_websites(self):
        body = dict(item="java", path=str(self.java))
        for headers in (dict(X_Token=""), dict(X_Token="guess"), dict(Host="evil.example"), dict(Host=f"evil.example:{self.port}"),
                        dict(Origin="https://evil.example"), dict(Origin="null"), dict(Content_Type="text/plain"),
                        dict(Cookie=""), dict(Cookie=f"{server.COOKIE}=guess"), dict(Sec_Fetch_Site="cross-site")):
            self.assertEqual(self.post("/api/setup", body, **headers)[0].status, 403, headers)
        self.assertEqual(self.ask("GET", "/setup", Host="evil.example")[0].status, 403)
        self.assertEqual(self.ask("GET", "/setup", Origin="https://evil.example")[0].status, 403)
        self.assertEqual(self.ask("GET", "/icon.png", Sec_Fetch_Site="cross-site", Sec_Fetch_Mode="no-cors")[0].status, 403)
        self.assertEqual(toolkit.settings(), {})

    def test_only_answers_browsers_with_the_key(self):
        for path in ("/", "/setup", "/api/state", "/api/catalog", "/api/setup", "/icon.png", "/?key=guess", "/?key="):
            self.assertEqual(self.ask("GET", path, Cookie="")[0].status, 403, path)
        self.assertEqual(self.ask("GET", "/api/about", Cookie="")[0].status, 200)
        answer, _ = self.ask("GET", f"/?key={toolkit.browser_key()}", Cookie="")
        self.assertEqual((answer.status, answer.getheader("Location")), (302, "/"))
        self.assertIn("HttpOnly", answer.getheader("Set-Cookie"))
        self.assertEqual(self.ask("GET", "/setup", Cookie=answer.getheader("Set-Cookie").split(";")[0])[0].status, 200)
        if toolkit.SYSTEM != "windows":
            self.assertEqual(stat.S_IMODE((self.data / "browser_key").stat().st_mode), 0o600)

    def test_a_missing_sdk_is_what_an_export_complains_about(self):
        self.install()
        (self.garmin / "current-sdk.cfg").unlink()
        answer, text = self.post("/api/export", dict(design=catalog.PRESETS["field"], watch="good"))
        self.assertEqual((answer.status, json.loads(text)), (500, {"error": "Garmin's SDK: not found on this computer", "setup": True}))

    @unittest.skipIf(toolkit.SYSTEM == "windows", "folders are made read-only differently there")
    def test_a_folder_it_cannot_write_to_is_named(self):
        self.data.chmod(0o500)
        self.addCleanup(self.data.chmod, 0o700)
        answer, text = self.save(A={})
        self.assertEqual(answer.status, 500)
        self.assertIn("can't be written to", json.loads(text)["error"])

    def test_other_programs_cookies_do_not_lock_anyone_out(self):
        for others in ('a={"b": 1}; ', "odd[1]=x; ", "=; ;; ", 'q="open; '):
            self.assertEqual(self.ask("GET", "/setup", Cookie=others + self.cookie)[0].status, 200, others)

    def test_a_key_cut_short_is_replaced(self):
        for text in ("", "abc"):
            (self.data / "browser_key").write_text(text)
            toolkit._browser_key.cache_clear()
            self.assertGreaterEqual(len(toolkit.browser_key()), 32)
            self.assertEqual(self.ask("GET", f"/?key={text}", Cookie="")[0].status, 403)

    def test_a_designs_file_of_the_wrong_shape_is_kept(self):
        (self.data / "faces.json").write_text('{"saved": ["Precious"]}')
        self.assertIn("damaged", json.loads(self.ask("GET", "/api/state")[1]))
        self.assertEqual(self.save(A={})[0].status, 200)
        self.assertEqual(self.saved(), {"A": {}})
        self.assertEqual(len([*self.data.glob("faces-damaged-*.json")]), 1)

    def test_looking_changes_nothing(self):
        for path in ("/api/setup/key", "/api/setup/check", "/api/setup/test", "/api/export"):
            self.assertEqual(self.ask("GET", path)[0].status, 404, path)
        self.assertEqual({p.name for p in self.data.iterdir()}, {"browser_key", "lock"})

    def test_setup_from_start_to_finish(self):
        self.install(java=False, key=False)
        answer, text = self.post("/api/setup", dict(item="java", path=str(self.java)))
        self.assertEqual((answer.status, json.loads(text)["items"]["sdk"]["state"]), (200, "ok"))
        answer, text = self.post("/api/setup/key", {})
        self.assertTrue(json.loads(text)["ready"])
        from cryptography.hazmat.primitives.serialization import load_der_private_key
        der = (self.data / toolkit.KEY_NAME).read_bytes()
        prime = load_der_private_key(der, None).private_numbers().p.to_bytes(256, "big")
        self.assertIn(prime, der)
        for secret in (prime[:24], prime[:24].hex().encode(), base64.b64encode(prime[:24])):
            self.assertNotIn(secret, text)

    def save(self, remove=(), **faces):
        return self.post("/api/state", dict(watch="fenix7x", clock="12", design={"name": "Open"}, set=faces, remove=list(remove)))

    def saved(self):
        return json.loads(self.ask("GET", "/api/state")[1])["saved"]

    def test_windows_keep_each_others_faces(self):
        self.save(A={"n": 1}, Newer={"layout": "hexagon"})
        self.save(B={"n": 2})
        self.save(remove=["A"])
        self.assertEqual(self.saved(), dict(Newer={"layout": "hexagon"}, B={"n": 2}))

    def test_two_servers_saving_at_once(self):
        code = ("import sys; sys.path.insert(0, sys.argv[1]); import server\n"
                "for i in range(40): server.save_state(dict(design={}, set={sys.argv[2] + str(i): {}}, remove=[]))")
        builder = str(Path(server.__file__).parent)
        for run in [subprocess.Popen([sys.executable, "-c", code, builder, name]) for name in "XYZ"]:
            self.assertEqual(run.wait(), 0)
        self.assertEqual(len(self.saved()), 120)

    def test_odd_text_does_not_stop_saving(self):
        self.assertEqual(self.save(Half={"name": "\ud83d"}, Zoë={})[0].status, 200)
        self.assertEqual(self.save(B={})[0].status, 200)
        self.assertEqual({*self.saved()}, {"Half", "Zoë", "B"})
        self.assertEqual([*self.data.glob("*.tmp")], [])
        for raw in (b'{"design": {"a": NaN}, "set": {}, "remove": []}', b'{"design":' + b'{"a":' * 90000):
            connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=60)
            connection.request("POST", "/api/state", raw, {"Host": f"localhost:{self.port}", "Cookie": self.cookie,
                                                          "X-Token": server.TOKEN, "Content-Type": "application/json"})
            self.assertEqual(connection.getresponse().status, 400)

    def test_nothing_else_can_answer_for_localhost(self):
        ours = server.listen(0)
        self.addCleanup(ours.server_close)
        port = ours.server_address[1]
        with self.assertRaises(OSError) as caught:
            server.listen(port)
        self.assertTrue(server.taken(caught.exception))
        with socket.socket(socket.AF_INET6) as other:
            other.bind(("::1", 0))
            other.listen()
            with self.assertRaises(OSError):
                server.listen(other.getsockname()[1])

    def test_damaged_designs_file_is_kept(self):
        (self.data / "faces.json").write_text('{"saved": {"Precious"')
        for _ in range(2):
            answer = json.loads(self.ask("GET", "/api/state")[1])
            self.assertEqual("damaged" in answer, not [*self.data.glob("faces-damaged-*.json")])
            self.assertEqual(self.save()[0].status, 200)
        kept = [*self.data.glob("faces-damaged-*.json")]
        self.assertEqual([k.read_text() for k in kept], ['{"saved": {"Precious"'])

    def test_malformed_designs_get_an_answer(self):
        self.install()
        for part in ("layout", "wake", "colours", "slots", "moves", "effects", "name"):
            for odd in (5, "x", [1], {"a": [1]}, [[]], True):
                design = {**catalog.PRESETS["neon_chakra"], part: odd}
                self.assertIn(self.post("/api/export", dict(design=design, watch="nope"))[0].status, (400, 500), (part, odd))

    def test_odd_requests(self):
        for path, body, status in (("/api/setup", dict(item="java", path=5), 400), ("/api/setup", dict(item=[], path="/"), 400),
                                   ("/api/setup", [], 400), ("/api/nope", {}, 404), ("/api/setup/nope", {}, 404),
                                   ("/api/export", dict(watch="x"), 400), ("/api/state", dict(design=1), 400), ("/api/state", dict(design={}), 400),
                                   ("/api/state", dict(design={}, set={}, remove=[1]), 400)):
            self.assertEqual(self.post(path, body)[0].status, status, (path, body))
        self.assertEqual(self.ask("GET", "/../../developer_key.der")[0].status, 404)


if __name__ == "__main__":
    unittest.main()
