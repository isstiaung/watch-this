import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { EVENTS, everyFace, initial, inLayout, refusal, shown, sortFaces, source, toSave, update, upgrade, usable, WAKE_FRAMES, watchOf } from "../web/state.js";

const { catalog } = JSON.parse(readFileSync(process.env.BUILDER_FACTS, "utf8"));
const start = () => initial(catalog, null);
const PICTURE = { data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEklEQVR4nGP8X8EAB0wIJgMDACR1AXu6uigZAAAAAElFTkSuQmCC", wide: 4, high: 2, size: 120, x: 140, y: 140, dim: false };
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
  const keys = (o) => Object.keys(o), metrics = keys(catalog.metrics), reacts = metrics.filter((m) => catalog.metrics[m].rule), kept = [];
  let s = start();
  for (let i = 0; i < 20000; i++) {
    const parts = ["Time", "Date", ...(s.design.picture ? ["Picture"] : []), ...keys(s.design.slots), "Nowhere"].filter((n) => n !== "Nowhere" || s.tool.mode === "arrange");
    const type = any(EVENTS), places = keys(s.design.slots), index = random(7);
    const detail = {
      "design.open": { design: any(Object.values(catalog.presets)) }, "design.rename": { name: any(["A", "Bb", "Night 2"]) },
      "layout.set": { layout: any(keys(catalog.layouts)) }, "slot.set": { name: any(places), metric: any(metrics) },
      "colour.set": { key: any(keys(catalog.colours)), colour: any(["FF0000", "00AA55"]) }, "effect.set": { key: any(keys(catalog.effects)), on: !!random(2) },
      "wake.set": { wake: any(keys(catalog.wakes)) }, "watch.set": { watch: any(catalog.watches).id }, "clock.set": { clock: any(["12", "24"]) },
      "values.set": { values: any(["typical", "longest", "missing"]) }, "palette.toggle": s.design.rules[index]?.colour && random(2) ? { rule: index } : { key: any(keys(catalog.colours)) },
      "digits.set": { digits: any(keys(catalog.digits)) }, "extra.set": any([{ key: "zone", value: any(["Asia/Kolkata", "Nowhere"]) }, { key: "until", value: any(["", "2027-02-29", "2028-02-29"]) }]),
      "rule.change": { index, change: any([{ when: any(["hour", ...reacts]) }, { is: any(["above", "below", "goal"]) }, { than: any([random(300) - 50, NaN, 3.5]) }, { to: random(30) }, { then: any([...keys(catalog.then), "explode"]) }, { colour: any(["FF0000", "00AA55"]) }]) },
      "rule.remove": { index }, "rule.show": { index }, "picture.set": { picture: PICTURE }, "picture.change": { change: any([{ size: random(400) }, { dim: !!random(2) }]) },
      "tool.set": { mode: any(["data", "arrange"]) }, "part.select": { name: any(["Date", ...places, ...(s.design.picture ? ["Picture"] : [])]) }, "drag.start": { name: any(parts) },
      "drag.move": { at: [random(400) - 60, random(400) - 60] }, "part.nudge": { dx: random(21) - 10, dy: random(21) - 10 },
      "part.reset": { name: any(["Date", "Picture", ...places]) }, "screen.set": { mode: any(["raised", "resting", "low"]) },
      "job.start": { action: any(["export", "simulate", "store", "share"]) }, "job.done": { file: "a.prg" }, "job.fail": { message: "no" },
      "saved.add": { design: s.design }, "saved.keep": { design: s.design }, "saved.sync": { saved: s.saved, hidden: {} }, "save.fail": { message: "no" }, "agent.came": { name: "Claude" }, "agent.did": { what: "changed the face", back: { type: "undo" } }, "ai.choose": { app: any(["claude", "chatgpt", "terminal"]) }, "design.change": { design: any(Object.values(catalog.presets)) }, "saved.remove": { name: any(["A", "Bb", "Night 2"]) },
    }[type];
    s = run(s, { type, ...detail });
    assert.ok(usable(catalog, s.design), `${type} left an unusable design`);
    assert.deepEqual(usable(catalog, s.design), s.design);
    if (s.screen.mode === "reacting") assert.ok(s.design.rules[s.screen.rule]);
    if (s.palette && "rule" in s.palette) assert.ok(s.design.rules[s.palette.rule].colour);
    assert.ok(["raised", "resting", "low", "reacting"].includes(s.screen.mode) || (s.screen.mode === "waking" && s.screen.left >= 1 && s.screen.left <= WAKE_FRAMES));
    if (s.tool.mode === "data") assert.deepEqual(s.tool, { mode: "data" });
    else if (s.tool.selected) assert.ok(s.tool.selected in s.design.slots || ["Time", "Date"].includes(s.tool.selected) || (s.tool.selected === "Picture" && s.design.picture));
    for (const [n, at] of Object.entries(shown(s).moves)) assert.ok(at.every((v) => Number.isInteger(v) && v >= 0 && v <= 280), n);
    assert.ok(s.past.length <= 100);
    if (i % 100 === 0) kept.push(s.design);
  }
  writeFileSync(process.env.BUILDER_DESIGNS, JSON.stringify(kept)); // check.py gives these to the exporter
});

test("reactions: a new reading brings its own numbers, and undo stops the show", () => {
  let s = run(start(), "rule.add");
  assert.deepEqual(s.design.rules.at(-1), { when: "steps", is: "goal", then: "number", colour: "00FF00" });
  assert.deepEqual(s.screen, { mode: "reacting", rule: 2 });
  s = run(s, { type: "rule.change", index: 2, change: { when: "hour" } });
  assert.deepEqual(s.design.rules[2], { when: "hour", is: "between", than: 22, to: 6, then: "face", colour: "00FF00" });
  s = run(s, { type: "rule.change", index: 2, change: { when: "stress" } });
  assert.equal(s.design.rules[2].than, 75, "not the 22 of ten at night");
  s = run(s, { type: "rule.change", index: 2, change: { than: 8 } }, { type: "rule.change", index: 2, change: { than: 80 } });
  assert.equal(run(s, "undo").design.rules[2].than, 75, "typing a number undoes in one step");
  s = run(s, { type: "palette.toggle", rule: 2 }, { type: "rule.change", index: 2, change: { then: "dim" } });
  assert.equal(s.palette, null, "dimming has no colour to choose");
  assert.deepEqual(run(s, "undo", "undo", "undo", "undo", "undo").screen, { mode: "raised" });
  assert.equal(run(start(), ...Array(9).fill("rule.add")).design.rules.length, catalog.max_rules);
});

test("a picture can be moved, put back and undone like any part", () => {
  const s = run(start(), { type: "picture.set", picture: PICTURE }, { type: "tool.set", mode: "arrange" }, { type: "drag.start", name: "Picture" }, { type: "drag.move", at: [90, 60] });
  assert.deepEqual([shown(s).picture.x, s.design.picture.x], [90, 140]);
  const dropped = run(s, "drag.end");
  assert.deepEqual([dropped.design.picture.y, dropped.design.moves], [60, {}]);
  assert.equal(run(dropped, "parts.reset").design.picture.y, 140);
  assert.equal(run(dropped, "undo", "undo").tool.selected, null, "nothing is selected once it's gone");
  assert.equal(run(start(), { type: "picture.set", picture: { ...PICTURE, data: "https://example.com/a.png" } }).design.picture, null);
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
  assert.deepEqual(sortFaces(catalog, file).hidden, { Newer: file.Newer });
  const known = everyFace(s);
  assert.deepEqual([toSave(s, known).set, toSave(s, known).remove], [{}, []]);
  // A face saved under its name takes the name; the newer one is kept beside it.
  const mine = { ...catalog.presets.pulse, name: "Newer" }, after = toSave(run(s, { type: "saved.add", design: mine }), known);
  assert.deepEqual(after.set, { Newer: mine, "Newer 2": file.Newer });
  assert.deepEqual(after.remove, []);
});

test("an open design from a newer version is kept as a face", () => {
  const open = { ...catalog.presets.field, name: "Field Notes", layout: "hexagon" };
  const s = initial(catalog, { design: open, saved: { "Field Notes": catalog.presets.pulse } });
  assert.equal(s.design.name, "Neon Chakra");
  assert.deepEqual(toSave(s, { "Field Notes": catalog.presets.pulse }).set, { "Field Notes 2": open });
  assert.deepEqual(Object.keys(initial(catalog, { design: open, saved: { Same: open } }).hidden), ["Same"]);
});

test("a face can have any name an object already knows", () => {
  const face = { ...catalog.presets.field, name: "constructor" }, s = run(start(), { type: "saved.add", design: face });
  assert.deepEqual(toSave(s, {}).set, { constructor: face });
  assert.deepEqual(toSave(run(s, { type: "saved.remove", name: "constructor" }), { constructor: face }).remove, ["constructor"]);
});

test("nothing made by hand is dropped without a way back", () => {
  const mine = { ...catalog.presets.field, name: "Mine", wake: "sweep" }, other = { ...catalog.presets.field, name: "Other", wake: "none" };
  const names = (s) => Object.keys(s.saved), lost = (s) => s.lost.map((l) => `${l.why} ${l.design.name}`);
  const keep = (s, n = 0) => run(s, { type: "saved.keep", design: s.lost[n].design });

  const edited = run(start(), { type: "design.open", design: mine });
  assert.deepEqual(edited.lost, [], "leaving an untouched preset says nothing");
  const left = run(edited, { type: "design.open", design: catalog.presets.pulse });
  assert.deepEqual(left.lost, [{ why: "left", design: mine }]);
  assert.deepEqual([keep(left).saved, keep(left).lost], [{ Mine: mine }, []]);
  assert.deepEqual(run(left, "undo").lost, [], "undo brings it back, so it isn't lost");

  // Two removals, while exporting: both can come back.
  const both = run(start(), { type: "saved.add", design: mine }, { type: "saved.add", design: other });
  const gone = run(both, { type: "job.start", action: "export" }, { type: "saved.remove", name: "Mine" }, { type: "saved.remove", name: "Other" });
  assert.deepEqual([gone.job.phase, lost(gone)], ["building", ["removed Other", "removed Mine"]]);
  assert.deepEqual(names(keep(keep(gone))).sort(), ["Mine", "Other"]);
  assert.equal(run(gone, { type: "saved.remove", name: "constructor" }), gone);
  assert.deepEqual(run(gone, { type: "saved.sync", saved: { Mine: mine }, hidden: {} }).lost.length, 1, "another window put one back");

  // Another window may have saved the same name in other capitals.
  const twins = run(start(), { type: "saved.sync", saved: { Dusk: { ...mine, name: "Dusk" }, dusk: { ...other, name: "dusk" } }, hidden: {} });
  const one = run(twins, { type: "saved.add", design: { ...mine, name: "DUSK", wake: "none", layout: mine.layout } });
  assert.deepEqual([names(one), lost(one)], [["DUSK"], ["replaced Dusk", "replaced dusk"]]);
  assert.deepEqual(names(keep(keep(one))), ["DUSK", "Dusk 2", "dusk 3"]);
  assert.deepEqual(run(both, { type: "saved.add", design: mine }).lost, [], "exporting the same thing again replaces nothing");
  const long = { ...mine, name: "x".repeat(24) };
  assert.equal(names(keep(run(start(), { type: "saved.add", design: long }, { type: "saved.add", design: { ...long, wake: "none" } })))[1].length, 24);
});

test("saving trouble stays until saving works, and touches nothing else", () => {
  const s = run(start(), { type: "saved.add", design: catalog.presets.pulse }, { type: "saved.remove", name: catalog.presets.pulse.name }, { type: "save.fail", message: "disk full" });
  assert.equal(run(s, { type: "save.fail", message: "disk full" }), s);
  assert.deepEqual([run(s, "job.dismiss", "lost.dismiss").save.why, run(s, "save.done").save.why], ["disk full", null]);
  assert.equal(run(s, "save.done").lost.length, 1);
});

test("a window that reloads keeps its own open design", () => {
  const mine = { ...catalog.presets.field, name: "Mine" }, theirs = { ...catalog.presets.pulse, name: "Theirs" };
  assert.equal(initial(catalog, { design: theirs, saved: {} }, mine).design.name, "Mine");
  assert.equal(initial(catalog, { design: theirs, saved: {} }, { layout: "hexagon" }).design.name, "Theirs");
  assert.ok(initial(catalog, { design: { ...theirs, layout: "hexagon" }, saved: {} }, mine).hidden.Theirs, "an unreadable one is still kept");
});
