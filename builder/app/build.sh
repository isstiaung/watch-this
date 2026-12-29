#!/bin/bash
# Build the Mac app next to the builder folder, named after builder/NAME. Run it again if the project moves.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
builder="$(dirname "$here")"
project="$(dirname "$builder")"
python="$project/tools/.venv/bin/python"
java="$(command -v java)" || { echo "Garmin's compiler needs Java, and it isn't installed." >&2; exit 1; }
"$python" -c "import PIL" || { echo "Missing Pillow in $project/tools/.venv" >&2; exit 1; }

name="$(cat "$builder/NAME")"
app="$project/$name.app"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/new.app/Contents/MacOS" "$work/new.app/Contents/Resources"
"$python" "$here/make_logo.py"
cp "$here/icon.icns" "$work/new.app/Contents/Resources/"
swiftc -O "$here/main.swift" -o "$work/new.app/Contents/MacOS/builder"
"$python" - "$work/new.app/Contents/Info.plist" "$builder" "$python" "$(dirname "$java")" "$name" <<'PY'
import plistlib, sys
target, builder, python, path, name = sys.argv[1:]
with open(target, "wb") as f:
    plistlib.dump(dict(
        CFBundleName=name, CFBundleIdentifier="local.watch-face-builder", CFBundleExecutable="builder",
        CFBundleIconFile="icon", CFBundlePackageType="APPL", CFBundleShortVersionString="1.0", CFBundleVersion="1",
        LSMinimumSystemVersion="14.0", NSHighResolutionCapable=True,
        NSAppTransportSecurity=dict(NSAllowsLocalNetworking=True),
        BuilderFolder=builder, BuilderPython=python, BuilderPath=path), f)
PY
codesign --force --sign - "$work/new.app" 2>/dev/null
# Replace only an app this script made.
if [ -e "$app" ]; then
  [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Contents/Info.plist" 2>/dev/null)" = local.watch-face-builder ] || { echo "$app is something else; not replacing it." >&2; exit 1; }
  rm -rf "$app"
fi
mv "$work/new.app" "$app"
echo "Built $app"
