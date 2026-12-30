# Watch This

Design a watch face for your Garmin, then put it on your wrist.

https://github.com/user-attachments/assets/045b1042-7b51-4178-80d3-2dc1066bd588

Pick a layout, choose what each spot shows, drag things around, change the colours, and export a file your watch can run. It comes with eleven faces to start from, and everything runs on your own computer.

- **Show what you need:** heart rate, steps, sleep, Body Battery, weather, sunrise, a second time zone, a countdown and more, as far as your watch can measure it.
- **Make it react:** turn the frame red when stress is high, the steps green at your goal, or the whole face dim after ten at night.
- **Make it yours:** four digit styles, any colour your watch can show, and your own picture or logo behind it all.
- **With or without AI:** design it all by hand, privately, on your own computer. Or connect Claude, ChatGPT or another AI app and describe what you want.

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

**With a cable:** press Export, plug in the watch and copy the `.prg` file into its `GARMIN/APPS` folder. If you're updating a face, delete the old copy there. On a Mac you need something like [OpenMTP](https://openmtp.ganeshrvel.com/) to see the watch.

**Without one:** open the menu beside Export and choose **Install without a cable**. That makes a file for Garmin's store. [Upload it](https://apps.garmin.com/developer/upload) with the account your watch uses, tick **Beta App** so that only you can see it, then install it from its page on your phone.

**To share a face,** choose **Share this face** in the same menu. Your friend opens the file with **Open a shared face** and can change it.

Exporting also adds the face to "Your faces", so you can open it again later.

"Sleep" is your sleep score. When your watch doesn't offer one, it's the Body Battery you gained overnight.

## Design it with AI

This is optional. Everything works without it, and then nothing you design leaves your computer unless you share it or upload it to Garmin. If you connect an AI app, it can see the face you have open, including your own picture, and the names of your saved faces, which it can open and save over. What it sees usually goes to the company behind that app.

Press **Use AI**. For the Claude app it gives you a small file to open. For ChatGPT, Claude Code, Codex, Gemini CLI and others, it shows what to paste. Then ask for what you want: "Use the Watch This tools to make me a calm green face for running." It never needs to control your screen, so if your AI app asks for that, say no.

The AI app changes the face you have open, so you see each change as it happens and can undo it. It uses the account you already have, and Watch This never sees your password or an API key. It can look at the open face, change it, save it and open another. It can't export, and it can't reach your watch or its data.

It has to be an app on the same computer. A chat in the browser or on a phone can't reach Watch This.

I've used it with the Claude and ChatGPT apps on a Mac. The steps for the others come from their own instructions, and I haven't tried them. If one doesn't match what you see, please [open an issue](../../issues/new).

## Working on it

Start with [builder/AGENTS.md](builder/AGENTS.md). Run `tools/.venv/bin/python builder/check.py` after a change; it also needs Node and a JDK.

`source/`, `resources/`, `manifest.xml` and `monkey.jungle` are Neon Chakra, the hand-made face this grew out of.

Watch This is free to use, change and share under the [MIT licence](LICENSE). The typeface is [Rajdhani](tools/font-src/OFL-Rajdhani.txt) and the icons are [Phosphor](tools/font-src/LICENSE-Phosphor.txt). Watch This is not made or endorsed by Garmin.
