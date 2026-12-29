import assert from "node:assert/strict";
import { test } from "node:test";
import { ORDER, phase, start, update } from "../web/setup-state.js";

const view = (...gone) => ({ ready: !gone.length, items: Object.fromEntries(ORDER.map((n) => [n, { state: gone.includes(n) ? "missing" : "ok" }])) });
const run = (s, ...events) => events.reduce((now, [type, detail]) => update(now, { type, ...detail }), s);

test("setup: looking, then missing or ready, or stuck with no answer", () => {
  const looking = run(start(), ["work.start", { on: "check" }]);
  assert.equal(phase(looking), "looking");
  assert.equal(phase(run(looking, ["work.done", { view: view("java") }])), "missing");
  assert.equal(phase(run(looking, ["work.done", { view: view() }])), "ready");
  assert.equal(phase(run(looking, ["work.fail", { message: "stopped" }])), "stuck");
});

test("setup: one thing at a time, and an error belongs to what caused it", () => {
  const busy = run(start(), ["work.start", { on: "java" }]);
  assert.equal(run(busy, ["work.start", { on: "sdk" }]), busy);
  const failed = run(busy, ["work.fail", { message: "not Java" }]);
  assert.deepEqual([failed.work, failed.wrong], [null, { on: "java", message: "not Java" }]);
  assert.equal(run(failed, ["work.start", { on: "check" }]).wrong, null);
  assert.equal(run(failed, ["work.fail", { message: "late" }]), failed);
});

test("setup: a test face is made only when something was missing or chosen", () => {
  const seen = (...views) => run(start(), ...views.flatMap(([v, chosen]) => [["work.start", { on: "check" }], ["work.done", { view: v, chosen }]]));
  assert.equal(seen([view()]).untested, false);
  assert.equal(seen([view("key")], [view()]).untested, true);
  assert.equal(seen([view()], [view(), true]).untested, true);
});

test("setup: a quiet look is ignored once something else has begun", () => {
  const before = run(start(), ["work.start", { on: "check" }], ["work.done", { view: view("java") }]), { turn } = before;
  assert.equal(phase(run(before, ["look.done", { view: view(), turn }])), "ready");
  const busy = run(before, ["work.start", { on: "java" }]);
  assert.equal(run(busy, ["look.done", { view: view(), turn }]), busy);
  const after = run(busy, ["work.done", { view: view("key") }]);
  assert.equal(run(after, ["look.done", { view: view(), turn }]), after);
});
