# Watch This

Design a watch face for your Garmin, then put it on your wrist.

Pick a layout, choose what each spot shows, drag things around, change the colours, and export a file your watch can run. It comes with nine faces to start from, and everything runs on your own computer.

It makes faces for 117 round Garmin watches. All of them compile, and I've looked at a good few in Garmin's simulator. The ones I've worn are Neon Chakra and Cockpit, on a fēnix 7X. If one looks wrong on your watch, please open an issue.

## Download

Get the file for your computer from [Releases](../../releases). The `.sha256` file beside each one lets you check that it arrived whole.

**Mac** with Apple silicon, macOS 14 or newer: `Watch-This-mac.dmg`

1. Open it and drag Watch This into Applications.
2. Open Watch This. macOS stops it the first time, because the app isn't registered with Apple.
3. Go to **System Settings → Privacy & Security**, scroll down to Security and click **Open Anyway**. You do this once for each version.

There's none for Intel Macs, because one of the libraries it needs no longer comes ready-made for them. Running it from the code there means building that library, `cryptography`, yourself, which needs Rust and OpenSSL.

**Windows** 10 or 11, 64-bit: `Watch-This-windows-setup.exe`

1. Run it. Windows may say it protected your PC, because the installer isn't signed by a registered publisher.
2. Click **More info**, then **Run anyway**.

## First start

The first time, a setup screen looks for what it needs and helps you get what's missing:

- **Java**, which Garmin's compiler runs on.
- **Garmin's SDK and watch files.** You download these from Garmin yourself, because their licence doesn't let me include them.
- **A signing key.** Every face is signed with one. The setup screen makes yours. Keep it, and don't share it.

I've only used this on a Mac. Before each release, a test installs the Windows app and opens it, but nobody has used it by hand yet. If something breaks, please open an issue.

## Run it from the code

You need [Python](https://www.python.org/downloads/) 3.11 or newer. The one that comes with Apple's command line tools is older. To check yours, run `python3 --version`.

On a Mac:

```
git clone https://github.com/isstiaung/watch-this
cd watch-this
python3 -m venv tools/.venv
tools/.venv/bin/pip install -r tools/requirements.txt
tools/.venv/bin/python builder/server.py
```

On Windows:

```
git clone https://github.com/isstiaung/watch-this
cd watch-this
py -m venv tools\.venv
tools\.venv\Scripts\pip install -r tools\requirements.txt
tools\.venv\Scripts\python builder\server.py
```

If Windows can't find `py`, use `python` in its place.

It opens in your browser. If it doesn't, open the address it prints.

On a Mac, `builder/app/build.sh` also makes an app that opens in its own window. It needs Xcode's command line tools, and only works on the Mac that built it.

## Put a face on your watch

Plug in the watch and copy the exported `.prg` file into its `GARMIN/APPS` folder. If you're updating a face, delete the old copy there. On a Mac you need something like [OpenMTP](https://openmtp.ganeshrvel.com/) to see the watch.

Exporting also adds the face to "Your faces", so you can open it again later.

"Sleep" is your sleep score. When your watch doesn't offer one, it's the Body Battery you gained overnight.

## Working on it

Start with [builder/AGENTS.md](builder/AGENTS.md). Run `tools/.venv/bin/python builder/check.py` after a change; it also needs Node and a JDK.

`source/`, `resources/`, `manifest.xml` and `monkey.jungle` are Neon Chakra, the hand-made face this grew out of.

Watch This is free to use, change and share under the [MIT licence](LICENSE). The typeface is [Rajdhani](tools/font-src/OFL-Rajdhani.txt) and the icons are [Phosphor](tools/font-src/LICENSE-Phosphor.txt). Watch This is not made or endorsed by Garmin.
