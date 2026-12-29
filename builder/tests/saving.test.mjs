import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { readFileSync } from "node:fs";
import { pictures } from "../web/pictures.js";
import { saver } from "../web/saving.js";
import { initial, update } from "../web/state.js";

const { catalog } = JSON.parse(readFileSync(process.env.BUILDER_FACTS, "utf8"));
const settled = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** A page, and a server that keeps one file. `server.up` turns it off, `server.hold` makes it wait. */
function page() {
  const server = { up: true, id: "a", saved: {}, got: [], hold: null }, phases = [];
  const answer = (value) => ({ ok: true, json: async () => structuredClone(value) });
  let state = initial(catalog, null), keep = null;
  const send = (type, detail) => {
    const before = state;
    state = update(catalog, state, { type, ...detail });
    if (state.save !== before.save) phases.push(state.save.phase);
    if (["watch", "design", "saved", "clock"].some((k) => state[k] !== before[k])) keep.soon();
  };
  keep = saver({ catalog, file: { id: "a", saved: {} }, state: () => state, send, get: async () => answer({ id: server.id, saved: server.saved }), post: async (path, body, options) => {
    const { set, remove, design } = structuredClone(body);
    await server.hold;
    if (!server.up) throw new TypeError("no server");
    server.got.push({ design: design.name, set: Object.keys(set), remove, options });
    Object.assign(server.saved, set);
    for (const name of remove) delete server.saved[name];
    return answer({ id: server.id });
  } });
  return { server, phases, keep, send, state: () => state };
}
const pass = async (ms) => { mock.timers.tick(ms); await settled(); };

test("saving: saved, waiting, sending, saved, with quick changes sent as one", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const { server, phases, send } = page();
  for (const name of ["A", "Ab", "Abc"]) send("design.rename", { name });
  await pass(250);
  assert.deepEqual([server.got.map((g) => g.design), phases], [["Abc"], ["waiting", "sending", "saved"]]);
});

test("saving: a change while sending is sent next, and only then is all saved", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const { server, send, state } = page();
  let go;
  server.hold = new Promise((done) => { go = done; });
  send("design.rename", { name: "First" });
  await pass(250);
  assert.equal(state().save.phase, "sending");
  send("design.rename", { name: "Second" });
  go();
  await settled();
  assert.equal(state().save.phase, "waiting", "the first is there, the second isn't yet");
  await pass(250);
  assert.deepEqual([server.got.map((g) => g.design), state().save], [["First", "Second"], { phase: "saved", why: null }]);
});

test("saving: keeps trying while the server is gone, and says so until it works", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const { server, send, state } = page();
  server.up = false;
  send("saved.add", { design: { ...catalog.presets.pulse, name: "Mine" } });
  await pass(250);
  assert.match(state().save.why, /has stopped/);
  await pass(5000);
  assert.match(state().save.why, /has stopped/);
  // It comes back with a new, empty file: that must get every face, not only the changes.
  Object.assign(server, { up: true, id: "b" });
  await pass(5000);
  assert.deepEqual([Object.keys(server.saved), state().save], [["Mine"], { phase: "saved", why: null }]);
});

test("saving: closing sends what is waiting, and nothing when all is saved", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const { server, send, keep } = page();
  keep.leaving();
  send("design.rename", { name: "Last" });
  keep.leaving();
  await settled();
  assert.deepEqual(server.got.map((g) => [g.design, g.options]), [["Last", { keepalive: true }]]);
  send("picture.set", { picture: { data: `data:image/png;base64,${"A".repeat(90_000)}`, wide: 4, high: 4, size: 100, x: 140, y: 140, dim: false } });
  keep.leaving();
  await settled();
  assert.equal(server.got[1].options.keepalive, false, "a browser refuses a big one outright");
});

test("saving: coming back brings in another window's faces, but not over a change of our own", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const { server, send, keep, state } = page();
  server.saved.Theirs = { ...catalog.presets.field, name: "Theirs" };
  send("design.rename", { name: "Busy" });
  await keep.look();
  assert.deepEqual(Object.keys(state().saved), []);
  await pass(250);
  await keep.look();
  assert.deepEqual(Object.keys(state().saved), ["Theirs"]);
});

test("pictures: asked for once, drawn when it comes, and not asked for again at once after a failure", async () => {
  let clock = 1000, fails = true;
  const asked = [], drawn = [], shop = pictures(async (p, w) => { asked.push(w.size); return fails ? null : `${p.data} ${w.size}`; }, () => clock);
  const one = { data: "x", dim: false }, at = (size) => shop.of(one, { screen: "mip", size }, { w: size, h: size }, () => drawn.push(size));
  assert.deepEqual([at(100), at(100)], [null, null]);
  await settled();
  at(100);
  assert.deepEqual([asked, drawn], [[100], []], "it failed, and waits");
  clock += 11_000;
  fails = false;
  at(100);
  await settled();
  assert.deepEqual([asked, drawn, at(100)], [[100, 100], [100], "x 100"]);
  assert.equal(at(200), "x 100", "the last size does until the next comes");
  await settled();
  assert.equal(at(200), "x 200");
});

test("saving: a slow answer from before the last save brings nothing back", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  let state = initial(catalog, null), answer, keep;
  const reply = (value) => ({ ok: true, json: async () => structuredClone(value) }), old = { id: "a", saved: { Jo: { ...state.design, name: "Jo" } } };
  const send = (type, detail) => { const before = state; state = update(catalog, state, { type, ...detail }); if (state.saved !== before.saved) keep.soon(); };
  state = { ...state, saved: structuredClone(old.saved) };
  keep = saver({ catalog, file: old, state: () => state, send, get: () => new Promise((done) => { answer = done; }), post: async () => reply({ id: "a" }) });
  const looking = keep.look();
  send("saved.remove", { name: "Jo" });
  await pass(250);
  assert.equal(state.save.phase, "saved");
  answer(reply(old));
  await looking;
  assert.deepEqual(Object.keys(state.saved), []);
});
