# Watch This

A local web page that designs Garmin watch faces and compiles them to `.prg` files.

```
tools/.venv/bin/python builder/server.py         # run it (http://localhost:8280)
tools/.venv/bin/python builder/check.py          # run after every change, about 15 s
tools/.venv/bin/python builder/check.py --all    # also compile for all 117 watches, about 2 min
tools/.venv/bin/python builder/export.py --list  # presets and watches; without --list, compiles one
builder/app/build.sh                             # build the Mac app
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
| `web/geometry.js` | Where things sit, overlaps, snapping. No DOM. |
| `web/preview.js` | Draws a face on a canvas, the way the engine does. |
| `web/app.js` | Turns state into the page. |
| `web/setup.*` | The setup screen, at `/setup`. It opens by itself while something is missing. |
| `web/api.js` | Sends requests that change or run something. |
| `app/` | The Mac app and the logo. |
| `NAME` | The product's name. Change it here, then run `app/build.sh`. |

## State machines

The page changes state only through `update(catalog, state, event)` in `web/state.js`.

- `tool`: `data`, or `arrange` with a selected part and perhaps a drag. A drag is not saved until it is dropped.
- `screen`: `raised`, `waking` (frames left), `resting`, `low`.
- `job`: `idle`, `building`, `done`, `failed`. One build at a time.
- History: `past`, `design`, `future`. Edits sharing a tag, like typing a name, undo together.

The watch has its own in `FaceView.mc`: `RESTING`, `WAKING`, `AWAKE`, changed only in `enter()`.

In the browser console, `builder.state`, `builder.events`, `builder.send(type, detail)` and `builder.problems()`
read and drive the page without clicking.

## Rules that are easy to break

- Positions are in 280ths of the screen. `scale()` in Python and JavaScript and `Draw.px()` in Monkey C must round the same way.
- `preview.js` and the engine draw the same thing twice. Change both, then compare with the simulator.
- Test the page in WebKit as well as Chromium. The Mac app uses WebKit, and it lays some things out differently.
- `?data=worst`, `empty`, `one` and `many` show awkward cases. They are never saved.
- Old saved designs must keep loading: extend `upgrade()` in both `catalog.py` and `state.js`.
- The server listens on this computer only. Garmin's licence does not allow hosting its compiler for others.
- Every request that changes or runs something is a POST through `web/api.js`, which adds a token other websites can't read. A GET must never do either.
- `browser_key()` keeps other accounts on the same computer out. Opening the browser shows it in the process list for a moment, so it is not proof against someone watching for it.
- Saves send only what changed (`toSave()` in `state.js`), because two windows can share one designs file.
- Run programs through `toolkit.run()` or with a list of arguments. Never use a shell.
- `developer_key.der` signs every face. Never publish it, log it or send it to the page, and never write over one.
- Designs, chosen paths and the key live in the folder `toolkit.data_dir()` names. Set `WATCH_THIS_HOME` to use another one while testing.
