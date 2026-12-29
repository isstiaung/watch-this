# Watch This

Design a watch face for your Garmin, then put it on your wrist.

Pick a layout, choose what each spot shows, drag things around, change the colours, and export a file your watch can run. It works with 117 round Garmin watches and comes with nine faces to start from. Everything runs on your own computer.

## What you need

Watch This doesn't include Garmin's tools, because their licence doesn't allow it. You install them yourself:

1. **Garmin's Connect IQ SDK.** Get the SDK Manager from [Garmin](https://developer.garmin.com/connect-iq/sdk/), and use it to download the latest SDK and the watches you want.
2. **Java.** I use [Temurin 21](https://adoptium.net/).
3. **Python 3** with Pillow.
4. **A signing key.** Every face is signed with one. Make your own, keep it, and don't share it.

So far this has only been used on a Mac.

## Run it

```
python3 -m venv tools/.venv
tools/.venv/bin/pip install pillow

openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -outform DER -out developer_key.der

tools/.venv/bin/python builder/server.py
```

It opens at http://localhost:8280. To make a Mac app that opens it in its own window, run `builder/app/build.sh`. That app only works on the Mac that built it.

To put a face on your watch, plug it in and copy the exported `.prg` file into its `GARMIN/APPS` folder. On a Mac you need something like [OpenMTP](https://openmtp.ganeshrvel.com/) to see the watch.

## Coming next

- Mac and Windows apps to download from here, with no Python needed
- A setup screen that finds Garmin's tools and Java, and helps you install what's missing

## Working on it

Start with [builder/AGENTS.md](builder/AGENTS.md). Run `tools/.venv/bin/python builder/check.py` after a change; it also needs Node.

`source/`, `resources/`, `manifest.xml` and `monkey.jungle` are Neon Chakra, the hand-made face this grew out of.

The typeface is [Rajdhani](tools/font-src/OFL-Rajdhani.txt) and the icons are [Phosphor](tools/font-src/LICENSE-Phosphor.txt). Watch This is not made or endorsed by Garmin.
