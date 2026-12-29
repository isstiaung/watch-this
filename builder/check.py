"""Check the builder. Usage: tools/.venv/bin/python builder/check.py [--all]

  1. setup, on pretend computers with things missing or broken (needs a JDK, not just Java), what the exporter refuses, and AI apps
  2. the page's logic: state machines, positions, overlaps, memory (needs Node)
  3. the exporter accepts every design the page can produce
  4. every preset compiles, and one packages for Garmin's store; with --all, a face for every supported watch (3 minutes)

The costs in web/memory.js are the one thing not checked here. To measure them
again, print System.getSystemStats().usedMemory at the end of onUpdate in
FaceView.mc, export a few faces, and run them with the SDK's monkeydo.
"""
import itertools
import json
import os
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import catalog
import export
import server

HERE = Path(__file__).resolve().parent


def agreed():
    """Things the page works out for itself, as the exporter works them out."""
    looks = [{"then": then, "colour": colour} for then in catalog.THEN for colour in ("FFFFFF", "FF5500", "00AAFF", "120F80")]
    boxes = [(dict(wide=w, high=h, size=size, x=x, y=90), watch) for w, h in ((400, 300), (31, 400), (1, 1)) for size in (24, 131, 280) for x in (0, 139)
             for watch in {w["size"]: w for w in catalog.watches().values()}.values()]
    return dict(rules=[dict(colours=p["colours"], rule=r, expected=export.rule_colours(p, r)) for p in catalog.PRESETS.values() for r in looks],
                pictures=[dict(picture=p, watch=w, expected=export.picture_box({"picture": p}, w)) for p, w in boxes])


def page_logic(tmp):
    facts, designs = Path(tmp) / "facts.json", Path(tmp) / "designs.json"
    moved = [dict(p, moves={"Date": [131, 77], "Top": [99, 201]}) for p in catalog.PRESETS.values()]
    sizes = sorted({w["size"] for w in catalog.watches().values()})
    facts.write_text(json.dumps(dict(catalog=server.catalog_payload(), pixels=[
        dict(design=d, size=s, expected=catalog.layout_pixels(d, s))
        for d in [*catalog.PRESETS.values(), *moved] for s in sizes], **agreed())))
    run = subprocess.run(["node", "--test", *sorted(map(str, (HERE / "tests").glob("*.mjs")))],
                         env={**os.environ, "BUILDER_FACTS": str(facts), "BUILDER_DESIGNS": str(designs)},
                         capture_output=True, text=True)
    if run.returncode:
        sys.exit(run.stdout + run.stderr)
    print("ok  page logic:", next(l for l in run.stdout.splitlines() if "pass" in l).split()[-1], "tests")
    found = json.loads(designs.read_text())
    for design in found:
        assert export.check(design) == design, design
    print(f"ok  exporter accepts {len(found)} designs from random use")


def compiles(everything):
    presets = [*catalog.PRESETS.values()]
    some = ["fenix7x", "fr255s", "fr965", "fr245", "fenix847mm", "vivoactive4", "fr265s", "fenix6pro", "venu3s"]
    ids = [*catalog.watches()] if everything else [w for w in some if w in catalog.watches()]
    jobs = list(zip(itertools.cycle(presets), ids)) if len(ids) >= len(presets) else list(zip(presets, itertools.cycle(ids)))

    def build(job):
        try:
            export.export(*job)
        except RuntimeError as e:
            return f"{job[0]['name']} on {job[1]}: {e}"
    start = time.time()
    # Each compiler keeps several cores busy, so leave most of them free.
    with ThreadPoolExecutor(max(2, (os.cpu_count() or 4) // 3)) as pool:
        bad = [b for b in pool.map(build, jobs) if b]
    if bad:
        sys.exit("\n".join(bad))
    print(f"ok  {len(jobs)} faces compile ({time.time() - start:.0f} s)")
    assert export.store(presets[0], ids[0]).startswith(b"7z\xbc\xaf\x27\x1c"), "Garmin's store takes 7-Zip packages"
    print("ok  a face packages for Garmin's store")


if __name__ == "__main__":
    python = {name: subprocess.Popen([sys.executable, HERE / f"tests/test_{name}.py"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
              for name in ("setup", "export", "agent")}
    with tempfile.TemporaryDirectory() as folder:
        page_logic(folder)
    for name, run in python.items():
        said, _ = run.communicate()
        if run.returncode:
            sys.exit(said)
        print(f"ok  {name}:", said.split("Ran ")[1].split()[0], "tests")
    compiles("--all" in sys.argv)
