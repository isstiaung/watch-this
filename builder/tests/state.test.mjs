import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { EVENTS, initial, inLayout, openable, refusal, replaces, shown, source, toSave, update, upgrade, usable, WAKE_FRAMES, watchOf } from "../web/state.js";

const { catalog } = JSON.parse(readFileSync(process.env.BUILDER_FACTS, "utf8"));
const start = () => initial(catalog, null);
const run = (s, ...events) => events.reduce((now, e) => update(catalog, now, typeof e === "string" ? { type: e } : e), s);

test("a wake-up plays every frame, then rests on raised", () => {
  let s = run(start(), "wake.play");
  assert.deepEqual(s.screen, { mode: "waking", left: WAKE_FRAMES });
  for (let i = 0; i < WAKE_FRAMES; i++) s = run(s, "wake.tick");
  assert.deepEqual(s.screen, { mode: "raised" });
  assert.equal(run(s, "wake.tick"), s, "a late tick does nothing");
  assert.equal(run(start(), { type: "wake.set", wake: "none" }, "wake.play").screen.mode, "raised");
});

test("only one build runs at a time, and a result needs a build", () => {
  const building = run(start(), { type: "job.start", action: "export" });
  assert.equal(run(building, { type: "job.start", action: "simulate" }), building);
  assert.equal(run(building, "job.dismiss"), building);
  assert.equal(run(start(), { type: "job.done", file: "x" }).job.phase, "idle");
  assert.deepEqual(run(building, { type: "job.done", file: "x.prg" }).job, { phase: "done", action: "export", file: "x.prg" });
});

test("a drag shows live, lands once, and can be cancelled", () => {
  const s = run(start(), { type: "tool.set", mode: "arrange" }, { type: "drag.start", name: "Top" }, { type: "drag.move", at: [100, 90] });
  assert.deepEqual(shown(s).moves.Top, [100, 90]);
  assert.deepEqual(s.design.moves, {}, "nothing is saved mid-drag");
  const dropped = run(s, "drag.end");
  assert.deepEqual(dropped.design.moves.Top, [100, 90]);
  assert.equal(dropped.past.length, 1);
  assert.deepEqual(run(dropped, "undo").design.moves, {});
  assert.deepEqual(run(s, "drag.cancel").design, start().design);
  assert.equal(run(start(), { type: "drag.start", name: "Top" }).tool.mode, "data", "no dragging while choosing data");
  const clicked = run(start(), { type: "tool.set", mode: "arrange" }, { type: "drag.start", name: "Top" }, "drag.end");
  assert.equal(clicked.past.length, 0, "a click without movement is not an edit");
});

test("hands cannot be dragged off the centre", () => {
  const s = run(start(), { type: "layout.set", layout: "analog" }, { type: "tool.set", mode: "arrange" }, { type: "drag.start", name: "Time" });
  assert.equal(s.tool.drag, null);
});

test("typing a name undoes in one step; separate edits undo separately", () => {
  const s = run(start(), { type: "design.rename", name: "A" }, { type: "design.rename", name: "Ab" }, { type: "wake.set", wake: "sweep" });
  assert.equal(s.past.length, 2);
  assert.equal(run(s, "undo").design.name, "Ab");
  assert.equal(run(s, "undo", "undo").design.name, "Neon Chakra");
  assert.deepEqual(run(s, "undo", "undo", "redo", "redo").design, s.design);
});

test("the open preset is recognised, lost on edit, and found again on undo", () => {
  assert.deepEqual(source(catalog, start()), { kind: "preset", key: "neon_chakra" });
  const s = run(start(), { type: "effect.set", key: "echo", on: false });
  assert.equal(source(catalog, s), null);
  assert.equal(source(catalog, run(s, "undo")).key, "neon_chakra");
});

test("trying a small layout loses no data on the way back", () => {
  const s = run(start(), ...["big", "stacked", "analog", "wheel"].map((layout) => ({ type: "layout.set", layout })));
  assert.deepEqual(s.design, start().design);
  const moved = run(start(), { type: "tool.set", mode: "arrange" }, { type: "part.select", name: "Top" }, { type: "part.nudge", dx: 3, dy: 3 });
  assert.deepEqual(run(moved, { type: "layout.set", layout: "big" }, { type: "layout.set", layout: "wheel" }).design, moved.design);
});

test("putting a moved part back drops a value that no longer fits", () => {
  const s = run(start(), { type: "tool.set", mode: "arrange" }, { type: "part.select", name: "Left 1" }, { type: "part.nudge", dx: 5, dy: 0 },
    { type: "slot.set", name: "Left 1", metric: "steps" });
  assert.equal(s.design.slots["Left 1"], "steps");
  assert.equal(run(s, { type: "part.reset", name: "Left 1" }).design.slots["Left 1"], "none");
  assert.equal(run(s, "parts.reset", "undo").design.slots["Left 1"], "steps");
});

test("faces saved by the first version still open", () => {
  const old = {
    name: "Mine", layout: "wheel", colours: catalog.presets.neon_chakra.colours, wheel: "steps",
    slots: { Top: "heart", "Left 1": "battery", "Left 2": "sleep", "Left 3": "body", "Right 1": "stress", "Right 2": "vo2", "Right 3": "solar" },
    effects: { scramble: true, echo: true, ghosts: true, blink: true, ring: true, runner: true, frame: true, stress_accent: true },
  };
  const s = initial(catalog, { preset: null, watch: "fr245", design: old, saved: { Mine: old, Broken: { layout: "nope" } } });
  assert.equal(s.watch, "fr245");
  assert.deepEqual(Object.keys(s.saved), ["Mine"]);
  assert.deepEqual({ ...s.design, name: "Neon Chakra" }, catalog.presets.neon_chakra);
  assert.deepEqual(upgrade(upgrade(old)), upgrade(old));
  assert.deepEqual(initial(catalog, JSON.parse(JSON.stringify(toSave(s, {})))).design, s.design);
});

test("unknown events are refused by name", () => {
  assert.throws(() => run(start(), "nope"), /Unknown event "nope". Known: design.open/);
});

test("no sequence of events reaches a broken state", () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const any = (list) => list[random(list.length)];
  const keys = (o) => Object.keys(o), metrics = keys(catalog.metrics), kept = [];
  let s = start();
  for (let i = 0; i < 20000; i++) {
    const parts = ["Time", "Date", ...keys(s.design.slots), "Nowhere"].filter((n) => n !== "Nowhere" || s.tool.mode === "arrange");
    const type = any(EVENTS), places = keys(s.design.slots);
    const detail = {
      "design.open": { design: any(Object.values(catalog.presets)) }, "design.rename": { name: any(["A", "Bb", "Night 2"]) },
      "layout.set": { layout: any(keys(catalog.layouts)) }, "slot.set": { name: any(places), metric: any(metrics) },
      "colour.set": { key: any(keys(catalog.colours)), colour: any(["FF0000", "00AA55"]) }, "effect.set": { key: any(keys(catalog.effects)), on: !!random(2) },
      "wake.set": { wake: any(keys(catalog.wakes)) }, "watch.set": { watch: any(catalog.watches).id }, "clock.set": { clock: any(["12", "24"]) },
      "values.set": { values: any(["typical", "longest", "missing"]) }, "palette.toggle": { key: any(keys(catalog.colours)) },
      "tool.set": { mode: any(["data", "arrange"]) }, "part.select": { name: any(["Date", ...places]) }, "drag.start": { name: any(parts) },
      "drag.move": { at: [random(400) - 60, random(400) - 60] }, "part.nudge": { dx: random(21) - 10, dy: random(21) - 10 },
      "part.reset": { name: any(["Date", ...places]) }, "screen.set": { mode: any(["raised", "resting", "low"]) },
      "job.start": { action: any(["export", "simulate"]) }, "job.done": { file: "a.prg" }, "job.fail": { message: "no" },
      "saved.add": { design: s.design }, "saved.keep": { design: s.design }, "saved.sync": { saved: s.saved }, "saved.remove": { name: any(["A", "Bb", "Night 2"]) },
    }[type];
    s = run(s, { type, ...detail });
    assert.ok(usable(catalog, s.design), `${type} left an unusable design`);
    assert.deepEqual(usable(catalog, s.design), s.design);
    assert.ok(["raised", "resting", "low"].includes(s.screen.mode) || (s.screen.mode === "waking" && s.screen.left >= 1 && s.screen.left <= WAKE_FRAMES));
    if (s.tool.mode === "data") assert.deepEqual(s.tool, { mode: "data" });
    else if (s.tool.selected) assert.ok(s.tool.selected in s.design.slots || ["Time", "Date"].includes(s.tool.selected));
    for (const [n, at] of Object.entries(shown(s).moves)) assert.ok(at.every((v) => Number.isInteger(v) && v >= 0 && v <= 280), n);
    assert.ok(s.past.length <= 100);
    if (i % 100 === 0) kept.push(s.design);
  }
  writeFileSync(process.env.BUILDER_DESIGNS, JSON.stringify(kept)); // check.py gives these to the exporter
});

test("data carried to another layout always fits it", () => {
  const everything = { metrics: Object.keys(catalog.metrics) };
  for (const design of Object.values(catalog.presets)) for (const layout of Object.keys(catalog.layouts)) {
    const d = inLayout(catalog, design, layout);
    for (const [n, m] of Object.entries(d.slots)) assert.equal(refusal(catalog, d, everything, n, m), null, `${layout} ${n} ${m}`);
  }
  assert.ok(watchOf(catalog, start()));
});

test("saving sends only what this window changed", () => {
  const face = (name) => ({ ...catalog.presets.field, name }), known = { A: face("A"), B: face("B") };
  const s = { ...start(), saved: known };
  assert.deepEqual([toSave(s, known).set, toSave(s, known).remove], [{}, []]);
  const after = run(s, { type: "saved.add", design: face("C") }, { type: "saved.remove", name: "A" });
  assert.deepEqual([toSave(after, known).set, toSave(after, known).remove], [{ C: face("C") }, ["A"]]);
  assert.deepEqual(toSave({ ...s, saved: { ...known, A: { ...face("A"), wake: "sweep" } } }, known).set.A.wake, "sweep");
});

test("faces from a newer version are not opened, and not removed", () => {
  const file = { Mine: catalog.presets.field, Newer: { ...catalog.presets.field, layout: "hexagon" } };
  const s = initial(catalog, { design: catalog.presets.field, saved: file });
  assert.deepEqual(Object.keys(s.saved), ["Mine"]);
  assert.deepEqual(Object.keys(openable(catalog, file)), ["Mine"]);
  assert.deepEqual(toSave(s, s.saved).remove, []);
});

test("a removed face can be put back", () => {
  const face = { ...catalog.presets.field, name: "Keep Me" }, s = run(start(), { type: "saved.add", design: face }, { type: "saved.remove", name: "Keep Me" });
  assert.deepEqual([Object.keys(s.saved), s.job.phase], [[], "removed"]);
  assert.deepEqual(run(s, { type: "saved.keep", design: s.job.design }).saved, { "Keep Me": face });
  const busy = run(start(), { type: "saved.add", design: face }, { type: "job.start", action: "export" }, { type: "saved.remove", name: "Keep Me" });
  assert.equal(busy.job.phase, "building");
});

test("nothing made by hand is dropped without a way back", () => {
  const mine = { ...catalog.presets.field, name: "Mine", wake: "sweep" };
  const edited = run(start(), { type: "design.open", design: mine });
  assert.equal(edited.job.phase, "idle", "leaving an untouched preset says nothing");
  const left = run(edited, { type: "design.open", design: catalog.presets.pulse });
  assert.deepEqual(left.job, { phase: "left", design: mine });
  assert.deepEqual(run(left, { type: "saved.keep", design: left.job.design }).saved, { Mine: mine });
  const other = { ...mine, name: "MINE", wake: "none" }, saved = run(start(), { type: "saved.add", design: mine });
  assert.deepEqual(replaces(saved, other), mine);
  const both = run(saved, { type: "saved.add", design: other }, { type: "saved.keep", design: mine });
  assert.deepEqual(Object.keys(both.saved), ["MINE", "Mine 2"]);
  assert.equal(replaces(saved, mine), null, "exporting the same thing again replaces nothing");
  const long = { ...mine, name: "x".repeat(24) }, full = run(start(), { type: "saved.add", design: long });
  assert.equal(Object.keys(run(full, { type: "saved.keep", design: { ...long, wake: "none" } }).saved)[1].length, 24);
});
