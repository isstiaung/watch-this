# Watch This

A local web page that designs Garmin watch faces and compiles them to `.prg` files.

```
tools/.venv/bin/python builder/server.py         # run it (it prints its address)
tools/.venv/bin/python builder/check.py          # run after every change, about 15 s
tools/.venv/bin/python builder/check.py --all    # also compile for all 117 watches, about 2 min
tools/.venv/bin/python builder/export.py --list  # presets and watches; without --list, compiles one
builder/app/build.sh                             # build the Mac app, for this Mac only
builder/app/build.sh <folder>                    # build the Mac download
```

## Where things are

| File | Holds |
| --- | --- |
| `catalog.py` | Everything there is to choose from: data, layouts, colours, effects, wake-ups, presets, watches. Start here to add one. |
| `export.py` | Checks a design, generates its Monkey C, compiles it. |
| `engine/source/` | The Monkey C every face shares. Only the parts a face uses are copied in. |
| `toolkit.py` | Finds and tests Java, Garmin's SDK, the watch files and the signing key. The only place that knows where they live on each system. |
| `server.py` | Serves the page and the catalog, exports, drives the simulator, keeps saved designs. |
| `web/state.js` | All page state and every change to it. No DOM. |
| `web/rules.js` | What a face's reactions do. No DOM. |
| `web/geometry.js` | Where things sit, overlaps, snapping. No DOM. |
| `web/preview.js` | Draws a face on a canvas, the way the engine does. |
| `web/app.js` | Turns state into the page. |
| `web/saving.js`, `web/pictures.js` | Keep the designs file up to date; fetch and keep pictures. No DOM. |
| `web/setup.*`, `web/setup-state.js` | The setup screen, at `/setup`, and its state. It opens by itself while something is missing. |
| `agent.py`, `mcp.py`, `web/agent.js` | AI apps: the tools and who answers, the program an AI app starts, and what the page does when asked. `claude_file()` in `server.py` makes the file that adds it to the Claude app. |
| `web/api.js` | Sends requests that change or run something. |
| `app/` | The Mac app, the Windows app and the logo. `bundle.py` collects what a download holds; `opens.py` tests one. |
| `NAME`, `VERSION` | The product's name, and the version of the downloads. |

## State machines

The page changes state only through `update(catalog, state, event)` in `web/state.js`.

The comment at the top of that file is the full list. In short:

- `tool`: `data`, or `arrange` with a selected part and perhaps a drag. A drag is not saved until it is dropped.
- `screen`: `raised`, `waking` (frames left), `resting`, `low`, `reacting` (to one rule).
- `job`: `idle`, `building`, `done`, `failed`. One build at a time.
- `save`: `saved`, `waiting`, `sending`, with `why` while it isn't working. `saving.js` does the work.
- `palette`: closed, or open for one colour of the face or of one reaction.
- `agent`: which AI app is connected, and what it last did, with the way to take that back until the next change.
- `lost` is kept apart from `job`, so no notice hides another. Anything that drops a design must go through `lose()`.
- History: `past`, `design`, `future`. Edits sharing a tag, like typing a name, undo together.

The setup screen works the same way, through `update(state, event)` in `web/setup-state.js`. Each picture is asked for, ready or failed (`web/pictures.js`), and the link to AI apps is resting, listening or retrying (`listener()` in `web/agent.js`).

The watch has its own in `FaceView.mc`: `RESTING`, `WAKING`, `AWAKE`, changed only in `enter()`.

In the browser console, `builder.state`, `builder.events`, `builder.send(type, detail)` and `builder.problems()`
read and drive the page without clicking. The setup screen has the same as `setup`. To know a change is in the file, wait for `builder.state.save.phase === "saved"`.

## Releasing

1. Check for security updates to everything a download holds: `tools/requirements.txt`, `app/libraries.txt`, and the Python and WebView2 in `app/bundle.py`. Dependabot only watches the first.
2. Raise `VERSION` and say what is new in `.github/release-notes.md`, by pull request.
3. When `check` is green on main, push the tag: `git tag v0.1.0 && git push origin v0.1.0`. GitHub builds both apps, installs and opens each one, and publishes only if both work.
4. Look inside both downloads for anything of yours: your home folder's path, your name, keys.
5. Signed out, download both files, check them against their `.sha256`, and open the Mac one from a browser download, the only way to see macOS's real warning.

## Rules that are easy to break

- Positions are in 280ths of the screen. `scale()` in Python and JavaScript and `Draw.px()` in Monkey C must round the same way.
- `preview.js` and the engine draw the same thing twice. Change both, then compare with the simulator.
- Test the page in WebKit as well as Chromium. The Mac app uses WebKit, and it lays some things out differently.
- `?data=worst`, `empty`, `one` and `many` show awkward cases. They are never saved.
- Old saved designs must keep loading: extend `upgrade()` in both `catalog.py` and `state.js`.
- The server listens on this computer only. Garmin's licence does not allow hosting its compiler for others.
- Whoever holds the server's `KEY` can run programs as the user, so other websites and other accounts on the same computer must never get it. It is new at each start. It travels after the `#` in the address and then in the `X-Key` header (`web/api.js`), never in a cookie, a page we serve or a command line.
- Everything under `/api/` needs the key, except `/api/about`. Anything that changes or runs something is a POST; a GET must never do either.
- Leave the port to chance. Another account can leave a page waiting on a port it knows we will use.
- Saves send only what changed (`toSave()` in `state.js`), because two windows can share one designs file.
- Run programs through `toolkit.run()` or with a list of arguments. Never use a shell.
- AI apps get their own key, from a file only this person can read, and it opens nothing but `/api/agent/call`. What they can do is listed in `agent.py`: never add a tool that exports, runs or reads anything outside the open design.
- Everything an AI app or a shared file sends goes through `usable()` in the page and `export.check()` before it reaches a source file.
- `developer_key.der` signs every face. Never publish it, log it or send it to the page, and never write over one.
- Designs, chosen paths and the key live in the folder `toolkit.data_dir()` names. Set `WATCH_THIS_HOME` to use another one while testing.
