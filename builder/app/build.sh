#!/bin/bash
# Build the Mac app, named after builder/NAME.
#   build.sh             for this Mac: runs the builder from this folder. Run it again if the project moves.
#   build.sh <folder>    to give away: holds everything it needs. Makes a disk image and its checksum there.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
builder="$(dirname "$here")"
project="$(dirname "$builder")"
python="${PYTHON:-$project/tools/.venv/bin/python}"
"$python" -c "import PIL" || { echo "Run: $project/tools/.venv/bin/pip install -r $project/tools/requirements.txt" >&2; exit 1; }

name="$(cat "$builder/NAME")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
new="$work/disk/$name.app"
mkdir -p "$new/Contents/MacOS"
if [ $# -gt 0 ]; then
  mkdir -p "$1"
  out="$(cd "$1" && pwd)"
  id=me.isstiaung.watch-this
  cpu=arm64  # even when this is an Intel Mac
  "$python" "$here/bundle.py" mac "$new/Contents/Resources"
else
  id=local.watch-face-builder
  cpu="$(uname -m)"
  mkdir "$new/Contents/Resources"
  "$python" "$here/make_logo.py"
  cp "$here/icon.icns" "$new/Contents/Resources/"
fi
swiftc -O -target "$cpu-apple-macos14.0" "$here/main.swift" -o "$new/Contents/MacOS/builder"
"$python" - "$new/Contents/Info.plist" "$builder" "$python" "$name" "$id" "$(cat "$builder/VERSION")" <<'PY'
import plistlib, sys
target, builder, python, name, id, version = sys.argv[1:]
info = dict(
    CFBundleName=name, CFBundleIdentifier=id, CFBundleExecutable="builder",
    CFBundleIconFile="icon", CFBundlePackageType="APPL", CFBundleShortVersionString=version, CFBundleVersion=version,
    LSMinimumSystemVersion="14.0", NSHighResolutionCapable=True,
    NSAppTransportSecurity=dict(NSAllowsLocalNetworking=True))
if id.startswith("local."):
    info |= dict(BuilderFolder=builder, BuilderPython=python)
with open(target, "wb") as f:
    plistlib.dump(info, f)
PY
codesign --force --sign - "$new" 2>/dev/null
codesign --verify --deep --strict "$new"

if [ $# -gt 0 ]; then
  image="${name// /-}-mac.dmg"
  ln -s /Applications "$work/disk/Applications"
  hdiutil create -quiet -volname "$name" -srcfolder "$work/disk" -format ULFO -ov "$out/$image"
  (cd "$out" && shasum -a 256 "$image" > "$image.sha256")
  echo "Built $out/$image"
  exit
fi
# Replace only an app this script made.
app="$project/$name.app"
if [ -e "$app" ]; then
  [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Contents/Info.plist" 2>/dev/null)" = "$id" ] || { echo "$app is something else; not replacing it." >&2; exit 1; }
  rm -rf "$app"
fi
mv "$new" "$app"
echo "Built $app"
