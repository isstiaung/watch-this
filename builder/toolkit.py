"""Java, Garmin's SDK, the watch files and the signing key: where they are, and whether they work.

Each is looked for in its usual places. A path someone chose in the setup screen
is kept in settings.json and wins. Java and the SDK only count as working once
they have been run.
"""
import contextlib
import functools
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SYSTEM = {"darwin": "mac", "win32": "windows"}.get(sys.platform, "linux")
JAVA = "java.exe" if SYSTEM == "windows" else "java"
MIN_JAVA = 8  # what the compiler's classes are built for
KEY_NAME = "developer_key.der"
COMPILER = "com.garmin.monkeybrains.Monkeybrains"
CHOOSABLE = ("java", "sdk", "key")


class ToolError(RuntimeError):
    """Something in this file is missing or doesn't work. The message says what to do."""


# ---- where things live ----

def data_dir():
    """The one folder we write to: designs, chosen paths and the signing key."""
    if os.environ.get("WATCH_THIS_HOME"):
        return Path(os.environ["WATCH_THIS_HOME"])
    if SYSTEM == "mac":
        return Path.home() / "Library/Application Support/Watch This"
    if SYSTEM == "windows":
        return _appdata() / "Watch This"
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "watch-this"


def garmin_dir():
    """Where Garmin's SDK Manager puts everything. The compiler looks for watches here and nowhere else."""
    if SYSTEM == "mac":
        return Path.home() / "Library/Application Support/Garmin/ConnectIQ"
    if SYSTEM == "windows":
        return _appdata() / "Garmin/ConnectIQ"
    return Path.home() / ".Garmin/ConnectIQ"


def _appdata():
    return Path(os.environ.get("APPDATA") or Path.home() / "AppData/Roaming")


def read_json(path):
    """A JSON object from a file, or None if it is missing or damaged."""
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else None
    except (OSError, ValueError):
        return None


def _own_folder(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)


def set_aside(path):
    """Rename a file that can't be used, so it is out of the way but not lost."""
    name, n = f"{path.stem}-damaged-{time.strftime('%Y%m%d-%H%M%S')}", 1
    while (to := path.with_name(f"{name}{f'-{n}' if n > 1 else ''}{path.suffix}")).exists():
        n += 1
    path.rename(to)


def save(path, text):
    """Write a file that only this person can read."""
    # Written beside the old file and swapped in, so a crash cannot leave half a file.
    draft = path.with_suffix(f".{os.getpid()}-{threading.get_ident()}.tmp")
    draft.unlink(missing_ok=True)
    _create(draft, text.encode())
    draft.replace(path)


def save_json(path, value):
    save(path, json.dumps(value, indent=1))


@contextlib.contextmanager
def only_one():
    """Hold this while changing a saved file: the app and a browser each run their own server."""
    _own_folder(data_dir())
    with os.fdopen(os.open(data_dir() / "lock", os.O_RDWR | os.O_CREAT, 0o600), "r+b") as file:
        if SYSTEM == "windows":
            import msvcrt
            file.seek(0)
            msvcrt.locking(file.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                file.seek(0)
                msvcrt.locking(file.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(file, fcntl.LOCK_EX)  # let go when the file closes
            yield


def _create(path, content):
    """Write a new file only this person can read. Fails if there is one already."""
    _own_folder(path.parent)
    file = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
    with os.fdopen(file, "wb") as out:
        out.write(content)


def settings():
    saved = read_json(data_dir() / "settings.json") or {}
    return {item: path for item, path in saved.items() if item in CHOOSABLE and isinstance(path, str)}


def run(args, timeout=20):
    """Run a program without a shell, a window or any input."""
    return subprocess.run([str(a) for a in args], capture_output=True, text=True, encoding="utf-8", errors="replace",
                          stdin=subprocess.DEVNULL, timeout=timeout,
                          creationflags=subprocess.CREATE_NO_WINDOW if SYSTEM == "windows" else 0)


# ---- looking in the usual places ----

def java_places():
    """Every Java worth trying, best first."""
    folders = [os.environ.get("JAVA_HOME")]
    on_path = shutil.which("java")
    if SYSTEM == "mac":
        # /usr/bin/java is a stand-in that asks people to install Java, so ask where the real one is.
        try:
            home = run(["/usr/libexec/java_home"])
            folders.append(home.stdout.strip() if home.returncode == 0 else None)
        except (OSError, subprocess.SubprocessError):
            pass
        on_path = None if on_path == "/usr/bin/java" else on_path
        globs = [("/Library/Java/JavaVirtualMachines", "*/Contents/Home"), (Path.home() / "Library/Java/JavaVirtualMachines", "*/Contents/Home"),
                 ("/opt/homebrew/opt", "openjdk*"), ("/usr/local/opt", "openjdk*")]
    elif SYSTEM == "windows":
        roots = {os.environ.get(k) for k in ("ProgramFiles", "ProgramW6432", "ProgramFiles(x86)")} - {None}
        roots |= {str(Path(os.environ["LOCALAPPDATA"]) / "Programs")} if os.environ.get("LOCALAPPDATA") else set()
        globs = [(root, f"{maker}/*") for root in sorted(roots)
                 for maker in ("Eclipse Adoptium", "Java", "Microsoft", "Zulu", "Amazon Corretto", "BellSoft")]
    else:
        globs = [("/usr/lib/jvm", "*")]
    found = [Path(f) / "bin" / JAVA for f in folders if f] + ([Path(on_path)] if on_path else [])
    for root, pattern in globs:
        found += [f / "bin" / JAVA for f in sorted(Path(root).glob(pattern), reverse=True)]
    unique = {}
    for path in found:
        if path.is_file():
            unique.setdefault(path.resolve(), path)
    return list(unique.values())


def sdk_places():
    """The SDK selected in Garmin's SDK Manager, then any others, newest first."""
    found = []
    try:
        found.append(Path((garmin_dir() / "current-sdk.cfg").read_text(encoding="utf-8", errors="replace").strip()))
    except OSError:
        pass
    found += _sdks_in(garmin_dir() / "Sdks")
    return list(dict.fromkeys(p for p in found if _is_sdk(p)))


def _is_sdk(folder):
    return folder.is_absolute() and (folder / "bin/monkeybrains.jar").is_file()


def _sdks_in(folder):
    return sorted((p for p in folder.glob("*") if _is_sdk(p)), key=lambda p: p.stat().st_mtime, reverse=True)


def key_places():
    # Beside the project is where the README used to put it.
    return [p for p in (data_dir() / KEY_NAME, Path(__file__).resolve().parents[1] / KEY_NAME) if p.is_file()]


def from_typed(item, typed):
    """The program, folder or file someone means by a path. People paste the folder above, or the one inside."""
    text = str(typed).strip().strip("\"'").strip()
    if not text or "\0" in text:
        raise ToolError("Type or paste a path first.")
    path = Path(text).expanduser()
    if not path.is_absolute():
        raise ToolError(f"Use the full path, starting from {'the drive, like C:' if SYSTEM == 'windows' else '/'}.")
    if not path.exists():
        raise ToolError("There's nothing at that path. Check the spelling.")
    if item == "java":
        for tried in (path, path / JAVA, path / "bin" / JAVA, path / "Contents/Home/bin" / JAVA):
            if tried.name.lower() == JAVA and tried.is_file():
                return tried
        raise ToolError("There's no Java in that folder.")
    if item == "sdk":
        for tried in (path, path.parent, *_sdks_in(path), *_sdks_in(path / "Sdks")):
            if _is_sdk(tried):
                return tried
        raise ToolError("That isn't Garmin's SDK. Its folder name starts with connectiq-sdk.")
    tried = path / KEY_NAME if path.is_dir() else path
    if not tried.is_file():
        raise ToolError(f"There's no {KEY_NAME} in that folder.")
    return tried


# ---- trying them out ----

def java_version(text):
    """21 from 'openjdk version "21.0.1"', and 8 from 'java version "1.8.0_401"'."""
    found = re.search(r'version "(\d+)(?:\.(\d+))?', text)
    if not found:
        return None
    first, second = int(found[1]), int(found[2] or 0)
    return second if first == 1 else first


def try_java(path):
    try:
        ran = run([path, "-version"])
    except subprocess.TimeoutExpired:
        raise ToolError("It didn't answer.") from None
    except OSError as e:
        raise ToolError(f"It wouldn't start: {e.strerror}.") from None
    version = java_version(ran.stderr + ran.stdout)
    if ran.returncode or not version:
        raise ToolError("It started, but it isn't a working Java.")
    if version < MIN_JAVA:
        raise ToolError(f"It's Java {version}. Garmin's compiler needs {MIN_JAVA} or newer.")
    return f"Version {version}"


def try_sdk(path, java):
    try:
        ran = run([java, "-cp", path / "bin/monkeybrains.jar", COMPILER, "--version"])
    except (OSError, subprocess.SubprocessError):
        raise ToolError("Garmin's compiler wouldn't start.") from None
    version = re.search(r"version:?\s*([\d.]+)", ran.stdout + ran.stderr)
    if ran.returncode or not version:
        raise ToolError("Garmin's compiler wouldn't start. Download the SDK again in the SDK Manager.")
    return f"Version {version[1]}"


def try_key(path):
    from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey
    from cryptography.hazmat.primitives.serialization import load_der_private_key
    try:
        if path.stat().st_size > 20_000:
            raise ValueError
        key = load_der_private_key(path.read_bytes(), password=None)
    except OSError as e:
        raise ToolError(f"It can't be opened: {e.strerror}.") from None
    except Exception:  # the library raises several kinds for a file that isn't a key
        raise ToolError("That file isn't a signing key.") from None
    if not isinstance(key, RSAPrivateKey) or key.key_size != 4096:
        raise ToolError("Garmin needs a 4096-bit RSA key, and this is another kind.")
    return "Ready to sign your faces"


def _look(item, places, test):
    """Test the chosen path, or everything found. The first that works is used."""
    chosen = settings().get(item)
    everything = [Path(chosen)] if chosen else []
    everything += [p for p in places() if str(p) != chosen][:8]

    def tried(path):
        try:
            return dict(path=str(path), ok=True, detail=test(path))
        except ToolError as e:
            return dict(path=str(path), ok=False, detail=str(e))
    with ThreadPoolExecutor(4) as pool:
        found = list(pool.map(tried, everything))
    # A chosen path that broke is shown as broken: quietly using another would hide it.
    use = found[0] if chosen else next((f for f in found if f["ok"]), found[0] if found else None)
    if not use:
        return dict(state="missing", path=None, detail="", chosen=False, found=[])
    return dict(state="ok" if use["ok"] else "broken", path=use["path"], detail=use["detail"], chosen=bool(chosen),
                found=[f for f in found if f["ok"] or f is use])


def _look_for_watches():
    import catalog
    folder = garmin_dir() / "Devices"
    found, damaged = catalog.read_watches(folder)
    count = len(found)
    detail = f"{count} that can run your faces" if count else ""
    if damaged:
        detail += f"{'. ' if detail else ''}Skipped {len(damaged)} with damaged files: {', '.join(damaged[:3])}"
    return dict(state="ok" if count else "broken" if damaged else "missing", path=str(folder), detail=detail, chosen=False, found=[])


_lock = threading.RLock()
_status = None


def refresh():
    """Look at everything again."""
    global _status
    import catalog
    with _lock:
        catalog.read_watches.cache_clear()
        with ThreadPoolExecutor(3) as pool:
            java, watches, key = (pool.submit(f, *a) for f, a in (
                (_look, ("java", java_places, try_java)), (_look_for_watches, ()), (_look, ("key", key_places, try_key))))
            java, watches, key = java.result(), watches.result(), key.result()
        if java["state"] == "ok":
            sdk = _look("sdk", sdk_places, lambda path: try_sdk(path, java["path"]))
        else:
            chosen = settings().get("sdk")
            path = chosen or next(iter(map(str, sdk_places())), None)
            sdk = dict(state="waiting" if path else "missing", path=path, chosen=bool(chosen), found=[],
                       detail="Found. It can be tested once Java works." if path else "")
        _status = dict(java=java, sdk=sdk, watches=watches, key=key)
        return _status


def status():
    with _lock:
        return _status or refresh()


def trouble():
    """What isn't working, in a sentence, or None."""
    return next((f"{NAMES[item]}: {found['detail'] or 'not found on this computer'}"
                 for item, found in status().items() if found["state"] != "ok"), None)


def ready():
    return all(i["state"] == "ok" for i in status().values())


NAMES = dict(java="Java", sdk="Garmin's SDK", watches="Your watches", key="Your signing key")


def need(item):
    """The path of something that works, or a ToolError saying what is wrong with it."""
    found = status()[item]
    if found["state"] != "ok":
        raise ToolError(f"{NAMES[item]}: {found['detail'] or 'not found on this computer'}")
    return Path(found["path"])


def java_args(program):
    """How Garmin's own scripts start their Java programs, on every system."""
    return [need("java"), "-Dfile.encoding=UTF-8", "-Dapple.awt.UIElement=true",
            "-cp", need("sdk") / "bin/monkeybrains.jar", program]


# ---- changing things ----

def choose(item, typed):
    """Use this path from now on, if it works. An empty path goes back to finding it."""
    if item not in CHOOSABLE:
        raise ToolError("That can't be changed.")
    with _lock:
        path = from_typed(item, typed) if typed else None
        if path:
            {"java": try_java, "sdk": lambda p: try_sdk(p, need("java")), "key": try_key}[item](path)
        with only_one():
            now = settings()
            now.pop(item, None)
            save_json(data_dir() / "settings.json", {**now, item: str(path)} if path else now)
        return refresh()


def key_mark():
    """Tells one signing key from another without giving any of it away: a fingerprint of its public half."""
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat, load_der_private_key
    public = load_der_private_key(need("key").read_bytes(), password=None).public_key()
    return hashlib.sha256(public.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)).hexdigest()


def make_key():
    """Make a signing key that only this person can read. A file that isn't a working key is moved aside, not replaced."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    with _lock:
        if status()["key"]["state"] == "ok":
            raise ToolError("You already have a signing key.")
        path = data_dir() / KEY_NAME
        der = rsa.generate_private_key(65537, 4096).private_bytes(
            serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        with only_one():
            try:
                try_key(path)  # another window may have made one while we waited
            except ToolError:
                if path.exists():
                    set_aside(path)
                # Finished under another name first, so a crash can't leave half a key.
                draft = path.with_suffix(".tmp")
                draft.unlink(missing_ok=True)
                _create(draft, der)
                draft.rename(path)
            now = settings()
            if now.pop("key", None):  # the one chosen before is what's broken
                save_json(data_dir() / "settings.json", now)
        return refresh()


_dialog = threading.Lock()


def browse(item):
    """Ask with the system's own dialog. Returns a path, or None if it was closed."""
    if item not in CHOOSABLE or SYSTEM == "linux":
        raise ToolError("Paste the path instead.")
    if not _dialog.acquire(blocking=False):
        raise ToolError("A dialog is already open. It may be behind this window.")
    try:
        title = {"java": "Choose the Java folder", "sdk": "Choose Garmin's SDK folder", "key": "Choose your signing key"}[item]
        if SYSTEM == "mac":
            ask = "choose file" if item == "key" else "choose folder"
            args = ["/usr/bin/osascript", "-e", "activate", "-e", f'POSIX path of ({ask} with prompt "{title}")']
        else:
            kind = "OpenFileDialog" if item == "key" else "FolderBrowserDialog"
            label, value = ("Title", "FileName") if item == "key" else ("Description", "SelectedPath")
            title = title.replace("'", "''")
            script = ("[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; "
                      f"$d=New-Object System.Windows.Forms.{kind}; $d.{label}='{title}'; "
                      "$o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; "
                      f"if($d.ShowDialog($o) -eq 'OK'){{$d.{value}}}")
            # In full, or Windows would first look for one in the folder we were started from.
            shell = Path(os.environ.get("SystemRoot", "C:/Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
            args = [shell, "-NoProfile", "-STA", "-Command", script]
        try:
            return run(args, timeout=600).stdout.strip() or None
        except (OSError, subprocess.SubprocessError):
            raise ToolError("The dialog didn't open. Paste the path instead.") from None
    finally:
        _dialog.release()


def computer():
    """What the setup screen's instructions depend on."""
    chip = "aarch64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
    if SYSTEM == "mac" and chip == "x64":  # an Intel Python on Apple silicon says x86_64
        try:
            chip = "aarch64" if run(["/usr/sbin/sysctl", "-n", "hw.optional.arm64"]).stdout.strip() == "1" else chip
        except (OSError, subprocess.SubprocessError):
            pass
    return dict(system=SYSTEM, chip=chip, data=str(data_dir()))
