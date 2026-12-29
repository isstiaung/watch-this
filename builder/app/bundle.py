"""Collect what a download holds: Python, its libraries, the builder, and everyone's licences.

Usage: python builder/app/bundle.py mac|windows <new folder>
Needs pip and git. Takes only files that are committed, so nothing private on this computer can get in.
"""
import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path, PurePosixPath

PROJECT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PROJECT / "builder"))
from app.make_logo import icon  # noqa: E402

PYTHON, BUILD = "3.14.11", "20261215"
PYTHON_AT = f"https://github.com/astral-sh/python-build-standalone/releases/download/{BUILD}/cpython-{PYTHON}%2B{BUILD}-"
TEXTS_AT = f"https://raw.githubusercontent.com/astral-sh/python-build-standalone/{BUILD}/LICENSE."
SYSTEMS = {
    "mac": dict(python="aarch64-apple-darwin", sha256="31560ea435133f1f81691492e56a84471e618ce242a835eb87e24c79c57c993c",
                platform="macosx_11_0_arm64", lib="lib/python3.14", icon="icon.icns"),
    "windows": dict(python="x86_64-pc-windows-msvc", sha256="2f672c11688b2da2978d8cdad544ae6b8260e015a913f0890b57855da0d7a69d",
                    platform="win_amd64", lib="Lib", icon="icon.ico"),
}
# The licences of what is built into this Python. It brings its own, which on Windows also covers Microsoft's runtime.
PARTS = {
    "bzip2": "1f38bbc7caacafd65169276d759c0d88c991b753b643ce35d0e45ea1971dd441",
    "expat": "122f2c27000472a201d337b9b31f7eb2b52d091b02857061a8880371612d9534",
    "libedit": "29cea33c32bbc9785142386377915612a2fa786482c46843383384aded2e09b1",
    "libffi": "deaf3a42effb551a5b140fa9afefed183a27f1341c6d1bf430d106a5e6931fc0",
    "liblzma": "9a4062de0a2c388a98cf35a35d348b62fa97c838a71c3c28ee1a2d7d0a565b02",
    "mpdecimal": "669512af7219f58be03a398766d7c9da11a3b3df9d3f05cb74c5ceca25c8da3b",
    "ncurses": "87a4c4442337b8968ef956031c406b74f9cb7149b7ba87311bdaba534816201c",
    "openssl-3": "7d5450cb2d142651b8afa315b5f238efc805dad827d91ba367d8516bc9d49e7a",
    "sqlite": "38bef3d28b24f145ea293bd3b6eb4b20396982abc8303128fb493986ea5bc719",
    "zlib": "e32ff4e00d9d94930537635291da39e7e612703334bf6fde8c7f1686fe8a45a2",
    "zlib-ng": "6c9f0d975b41afaa34d22f55bb8986ce69e5cb7ad327cb2b28820cd425edf5ee",
    "zstd": "7055266497633c9025b777c78eb7235af13922117480ed5c674677adc381c9d8",
}
# The window on Windows. A Mac has its own.
WEBVIEW = ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4443.33/microsoft.web.webview2.1.0.4443.33.nupkg",
           "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b")
WEBVIEW_FILES = ["lib/net462/Microsoft.Web.WebView2.Core.dll", "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
                 "runtimes/win-x64/native/WebView2Loader.dll"]
# Parts of Python the builder never uses: its installer, its own editor and windows, headers and tests.
# A list for each system, because Windows ignores case, and one's "lib/thread*" would be the other's "Lib/threading.py".
UNUSED = {
    "mac": ["include", "share", "lib/pkgconfig", "lib/tcl9*", "lib/tk9*", "lib/itcl*", "lib/thread*", "lib/lib*", "{lib}/config-3.14-darwin",
            *(f"{{lib}}/lib-dynload/{name}" for name in ("_test*", "_ctypes_test*", "_tkinter*", "xxlimited*"))],
    "windows": ["include", "libs", "tcl", "Scripts",
                *(f"DLLs/{name}" for name in ("_test*", "_ctypes_test*", "_tkinter*", "xxlimited*", "tcl*", "libtommath*"))],
    "both": [f"{{lib}}/{name}" for name in ("ensurepip", "idlelib", "tkinter", "turtledemo", "turtle.py", "test",
                                            "encodings/__pycache__", "site-packages/*")],
}


def fetch(url, sha256):
    """Download a file, and accept only the exact one we chose."""
    with urllib.request.urlopen(url, timeout=120) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise SystemExit(f"{url} isn't the file it was. Don't use it until you know why.")
    return data


def add_python(name, system, out):
    with tarfile.open(fileobj=io.BytesIO(fetch(f"{PYTHON_AT}{system['python']}-install_only_stripped.tar.gz", system["sha256"]))) as packed:
        packed.extractall(out, filter="data")
    python = out / "python"
    for pattern in UNUSED[name] + UNUSED["both"]:
        for path in python.glob(pattern.format(lib=system["lib"])):
            shutil.rmtree(path) if path.is_dir() and not path.is_symlink() else path.unlink()
    if (python / "bin").is_dir():
        for path in (python / "bin").iterdir():
            if path.name != "python3.14":
                path.unlink()
    subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-compile", "--no-deps",
                    "--require-hashes", "--only-binary=:all:", "--implementation=cp", "--python-version=3.14",
                    f"--platform={system['platform']}", "--target", python / system["lib"] / "site-packages",
                    "-r", PROJECT / "builder/app/libraries.txt"], check=True)


def add_builder(out):
    listed = subprocess.run(["git", "ls-files", "-z", "builder", "tools/font-src", "LICENSE"], cwd=PROJECT, check=True, capture_output=True)
    for name in filter(None, listed.stdout.decode().split("\0")):
        path = PurePosixPath(name)
        if path.is_relative_to("builder/tests") or name in ("builder/check.py", "builder/AGENTS.md"):
            continue
        if path.is_relative_to("builder/app") and path.name != "make_logo.py":
            continue
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(PROJECT / name, out / name)


def rust_licences(libraries):
    """The Rust code inside cryptography, which lists its parts and their checksums but not their licences."""
    parts = json.loads(next(libraries.glob("cryptography-*.dist-info/sboms/cryptography-rust.cyclonedx.json")).read_text(encoding="utf-8"))["components"]

    def texts(part):
        name, version = part["name"], part["version"]
        with tarfile.open(fileobj=io.BytesIO(fetch(f"https://static.crates.io/crates/{name}/{name}-{version}.crate", part["hashes"][0]["content"]))) as packed:
            found = {packed.extractfile(m).read().decode("utf-8").strip() for m in packed if m.isfile()
                     and re.match(r"(licen[cs]e|copying|copyright|notice)", PurePosixPath(m.name).name, re.I)
                     and "GPL" not in PurePosixPath(m.name).name}  # self_cell offers a choice, and we take Apache
        if not found:
            raise SystemExit(f"{name} {version}, inside cryptography, brings no licence.")
        return f"{name} {version}", found

    # The rest are cryptography's own, under its own licence.
    with ThreadPoolExecutor(8) as pool:
        found = list(pool.map(texts, [p for p in parts if p.get("hashes")]))
    covers = {}  # many share the same text, so each is printed once
    for name, those in found:
        for text in those:
            covers.setdefault(text, []).append(name)
    return [f"For {', '.join(names)}:\n\n{text}" for text, names in sorted(covers.items(), key=lambda c: c[1])]


def licences(name, system, out):
    """Every text in one file, each under the name of what it covers."""
    python = out / "python"
    own = (python / ("LICENSE.txt" if name == "windows" else system["lib"] + "/LICENSE.txt")).read_text(encoding="utf-8")
    runtime = [p.name for p in sorted(python.glob("vcruntime*.dll"))]
    if runtime:
        if "Microsoft Distributable Code" not in own:
            raise SystemExit("Python's licence no longer covers Microsoft's runtime.")
        yield "Microsoft's C runtime", [f"{' and '.join(runtime)} are Microsoft's, and are passed on as part of Python for Windows.\n"
                                        "The terms are under \"Microsoft Distributable Code\" in Python's licence, which is next."]
    yield f"Python {PYTHON}, and what is built into it", [own, *(fetch(f"{TEXTS_AT}{part}.txt", sha).decode() for part, sha in PARTS.items())]
    yield "The Rust libraries inside cryptography", rust_licences(python / system["lib"] / "site-packages")
    for about in sorted((out / "python" / system["lib"] / "site-packages").glob("*.dist-info")):
        texts = [p for p in sorted(about.rglob("*")) if p.is_file() and p.name.upper().startswith(("LICEN", "COPYING", "NOTICE", "AUTHORS"))]
        if not texts:
            raise SystemExit(f"{about.name} brings no licence.")
        yield about.name.removesuffix(".dist-info").replace("-", " "), [p.read_text(encoding="utf-8") for p in texts]
    yield "Rajdhani, the typeface", [(out / "tools/font-src/OFL-Rajdhani.txt").read_text(encoding="utf-8")]
    yield "Phosphor, the icons", [(out / "tools/font-src/LICENSE-Phosphor.txt").read_text(encoding="utf-8")]


def main(name, out):
    system = SYSTEMS[name]
    out.mkdir(parents=True)
    add_python(name, system, out)
    add_builder(out)
    parts = list(licences(name, system, out))
    if name == "windows":
        with zipfile.ZipFile(io.BytesIO(fetch(*WEBVIEW))) as packed:
            for file in WEBVIEW_FILES:
                (out / PurePosixPath(file).name).write_bytes(packed.read(file))
            parts.append(("Microsoft WebView2", [packed.read(n).decode("utf-8-sig") for n in ("LICENSE.txt", "NOTICE.txt")]))
    rule = "=" * 78
    (out / "THIRD-PARTY.txt").write_text("What this download holds besides Watch This itself, and its licences.\n" + "".join(
        f"\n{rule}\n{title}\n{rule}\n\n" + "\n\n".join(t.strip() for t in texts) + "\n" for title, texts in parts), encoding="utf-8")
    image = icon()
    image.save(out / system["icon"], **({"sizes": [(n, n) for n in (16, 24, 32, 48, 64, 128, 256)]} if name == "windows" else {}))
    private = [p for p in out.rglob("*") if p.suffix.lower() in (".der", ".pem", ".key", ".prg", ".iq", ".p12")]
    if private:
        raise SystemExit(f"These must not be in a download: {private}")
    print(f"{out}: {sum(p.stat().st_size for p in out.rglob('*') if p.is_file()) / 1e6:.0f} MB")


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in SYSTEMS:
        raise SystemExit(__doc__)
    main(sys.argv[1], Path(sys.argv[2]))
