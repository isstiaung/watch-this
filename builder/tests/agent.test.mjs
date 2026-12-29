import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { act, choices, describe, listener, revise, screenColour } from "../web/agent.js";
import { initial, update, usable } from "../web/state.js";

const { catalog } = JSON.parse(readFileSync(process.env.BUILDER_FACTS, "utf8"));
/** A page without a screen. */
function page() {
  let state = initial(catalog, null);
  const app = { catalog, state: () => state, send: (type, detail) => { state = update(catalog, state, { type, ...detail }); }, draw: async () => "png" };
  return { app, call: (tool, args = {}) => act(app, { tool, args, who: "claude-ai" }) };
}
const wrong = (change) => revise(catalog, initial(catalog, null), change).wrong;

test("a whole face in one step, and one undo takes it back", async () => {
  const { app, call } = page(), before = app.state().design;
  const said = await call("change_face", {
    name: "Monsoon", layout: "grid", digits: "dots", wake: "sweep", colours: { main: "#00aaff", value: "ffffff" }, effects: { echo: false }, zone: "Asia/Tokyo", until: "2027-06-12",
    slots: { Top: "zone", Bottom: "countdown", "Row 2 middle": "rain" }, rules: [{ when: "rain", is: "above", than: 50, then: "number", colour: "00AAFF" }],
  });
  const { design, agent, past } = app.state();
  assert.ok(!said.wrong && said.image === "png", said.text);
  assert.deepEqual([design.name, design.layout, design.colours.main, design.colours.ghost, design.slots.Bottom, design.extras], ["Monsoon", "grid", "00AAFF", "005555", "countdown", { zone: "Asia/Tokyo", until: "2027-06-12" }]);
  assert.deepEqual([past.length, agent], [1, { name: "Claude", did: { what: "changed the face", back: { type: "undo" } } }]);
  assert.deepEqual(usable(catalog, design), design);
  await call("undo");
  assert.deepEqual(app.state().design, before);
});

test("all of a change is made, or none of it, and the answer says why", async () => {
  const { app, call } = page(), before = app.state();
  const said = await call("change_face", { name: "Fine", slots: { "Left 1": "steps", Nowhere: "heart" }, colours: { main: "red" }, shape: "square" });
  assert.equal(said.wrong, true);
  assert.deepEqual([app.state().design, app.state().past, app.state().agent.did], [before.design, before.past, null]);
  for (const reason of [/steps is too long for Left 1. It fits Top, Wheel/, /"Nowhere" isn't one of Top, Left 1/, /main needs six hex digits/, /"shape" isn't one of name, layout/]) assert.match(said.text, reason);
});

test("whatever an AI app sends, the design stays one that opens", () => {
  const junk = [null, 5, "x", [], {}, { a: 1 }, [1, 2], NaN, true, "none", "steps", { Top: 5 }, { Top: "heart" }, [null], [{ when: "steps" }], [{ when: "steps", is: "above", than: 1e9, then: "dim" }], [{ when: "constructor" }], { Date: [1e9, -4] }, { Date: ["1", 2] }, { size: 5 }, "constructor", { constructor: "heart" }, { __proto__: null, toString: true }];
  for (const part of ["name", "layout", "slots", "colours", "digits", "wake", "effects", "rules", "moves", "zone", "until", "picture", "constructor"]) {
    for (const value of junk) {
      const { design, wrong: why } = revise(catalog, initial(catalog, null), { [part]: value });
      if (!why.length) assert.deepEqual(usable(catalog, design), design, `${part} ${JSON.stringify(value)}`);
    }
  }
  for (const change of junk) if (!(change && typeof change === "object" && !Array.isArray(change) && !Object.keys(change).length)) assert.ok(wrong(change).length, JSON.stringify(change));
});

test("a reaction that can't work is answered with the nearest that does", () => {
  assert.match(wrong({ rules: [{ when: "stress", is: "goal", then: "frame", colour: "FF0000" }] })[0], /nearest that does is {"when":"stress","is":"above","than":75,"then":"frame","colour":"FF0000"}/);
  assert.deepEqual(wrong({ rules: [{ when: "hour", is: "between", than: 22, to: 6, then: "dim" }, { when: "steps", is: "goal", then: "number", colour: "#0f0f0f" }] }), []);
  assert.equal(wrong({ rules: Array(7).fill({}) }).length, 1);
});

test("the other tools", async () => {
  const { app, call } = page();
  assert.equal((await call("start_from", { face: "platform one" })).wrong, undefined);
  assert.equal(app.state().design.name, "Platform One");
  await call("change_face", { name: "Mine" });
  assert.equal((await call("save_face")).text, "Saved as Mine.");
  await call("start_from", { face: "field" });
  assert.ok(!(await call("start_from", { face: "Mine" })).wrong);
  await call("start_from", { face: "Field" });
  await call("change_face", { colours: { value: "00FF00" } });
  assert.equal((await call("save_face")).text, "Saved as Field.");
  await call("start_from", { face: "Mine" });
  await call("start_from", { face: "Field" });
  assert.equal(app.state().design.colours.value, "00FF00", "their own Field comes before the ready-made one");
  await call("change_face", { colours: { value: "FFFFFF" } });
  assert.match((await call("save_face")).text, /^Saved as Field. It replaced a different face/);
  await call("start_from", { face: "Mine" });
  assert.match((await call("start_from", { face: "constructor" })).text, /There is no face called "constructor"/);
  assert.ok((await call("choose_watch", { watch: "toaster" })).wrong);
  await call("choose_watch", { watch: "fr965" });
  assert.equal(app.state().watch, "fr965");
  assert.ok((await call("look", { rule: 9 })).wrong && (await call("look", { screen: "off" })).wrong && !(await call("look", { rule: 0 })).wrong);
  app.send("tool.set", { mode: "arrange" });
  app.send("drag.start", { name: "Date" });
  assert.match((await call("undo")).text, /moving something/);
  assert.ok((await call("look")).text && (await call("nope")).wrong);
});

test("what an AI app reads is complete, and holds no picture data", () => {
  const { app } = page();
  app.send("picture.set", { picture: { data: "data:image/png;base64,SECRET", wide: 4, high: 2, size: 120, x: 140, y: 140, dim: false } });
  const said = JSON.stringify(describe(catalog, app.state()));
  assert.ok(!said.includes("SECRET") && said.includes('"wide":4'));
  const all = choices(catalog);
  assert.equal(Object.keys(all.watches).length, catalog.watches.length);
  assert.ok(JSON.stringify(all).length < 25_000, `${JSON.stringify(all).length} characters`);
  assert.deepEqual([screenColour("#ff7a18"), screenColour("red"), screenColour(undefined)], ["FF5500", null, null]);
});

test("the offer to undo an AI app's change never undoes the person's own", async () => {
  const { app, call } = page(), did = () => app.state().agent.did;
  app.send("design.rename", { name: "Mine" });
  assert.match((await call("change_face", { name: "Mine" })).text, /^That is how it was already/);
  assert.equal(did(), null, "nothing was changed, so there is nothing to take back");
  await call("change_face", { digits: "dots" });
  assert.deepEqual(did().back, { type: "undo" });
  app.send("colour.set", { key: "main", colour: "FF0000" });
  assert.equal(did(), null);
  assert.equal(app.state().agent.name, "Claude", "still connected");
  const was = app.state().watch;
  await call("choose_watch", { watch: "fr965" });
  const { type, ...detail } = did().back;
  app.send(type, detail);
  assert.deepEqual([app.state().watch, did()], [was, null]);
  await call("undo");
  assert.deepEqual(did().back, { type: "redo" });
});

test("only the window used last answers, however often each was used", async () => {
  let holder = null;
  const waiting = [], answered = [], calls = [];
  const wake = () => { for (const w of waiting.splice(0)) w(); };
  const post = async (path, { page, id }) => {
    const reply = (value) => ({ ok: true, json: async () => value });
    if (path.endsWith("take")) { holder = page; wake(); }
    if (path.endsWith("answer")) answered.push([id, page]);
    if (!path.endsWith("wait")) return reply({});
    while (holder === page) {
      if (calls.length) return reply({ call: calls.shift() });
      await new Promise((done) => { waiting.push(done); });
    }
    return reply({ gone: true });
  };
  const settled = () => new Promise((done) => { setImmediate(done); });
  const [a, b] = [0, 1].map(() => listener(post, async () => ({ text: "done" })));
  a.start(); await settled();
  a.start(); await settled();
  b.start(); await settled();
  assert.deepEqual([a.mode, b.mode], ["resting", "listening"]);
  const page = holder;
  calls.push({ id: 1 }); wake(); await settled();
  assert.deepEqual(answered, [[1, page]]);
  a.start(); b.start(); a.start(); await settled();
  assert.deepEqual([a.mode, b.mode], ["listening", "resting"]);
  a.stop(); holder = null; wake(); await settled();
});
