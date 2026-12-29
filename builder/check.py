"""Check the builder. Usage: tools/.venv/bin/python builder/check.py [--all]

  1. setup, on pretend computers with things missing or broken (needs a JDK, not just Java)
  2. the page's logic: state machines, positions, overlaps, memory (needs Node)
  3. the exporter accepts every design the page can produce
  4. every preset compiles; with --all, a face for every supported watch (3 minutes)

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


def page_logic(tmp):
    facts, designs = Path(tmp) / "facts.json", Path(tmp) / "designs.json"
    moved = [dict(p, moves={"Date": [131, 77], "Top": [99, 201]}) for p in catalog.PRESETS.values()]
    sizes = sorted({w["size"] for w in catalog.watches().values()})
    facts.write_text(json.dumps(dict(catalog=server.catalog_payload(), pixels=[
        dict(design=d, size=s, expected=catalog.layout_pixels(d, s))
        for d in [*catalog.PRESETS.values(), *moved] for s in sizes])))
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


if __name__ == "__main__":
    setup = subprocess.Popen([sys.executable, HERE / "tests/test_setup.py"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    with tempfile.TemporaryDirectory() as folder:
        page_logic(folder)
    said, _ = setup.communicate()
    if setup.returncode:
        sys.exit(said)
    print("ok  setup:", said.split("Ran ")[1].split()[0], "tests")
    compiles("--all" in sys.argv)
