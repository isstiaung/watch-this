import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { pictureBox } from "../web/geometry.js";
import { holds, pretend, recolour, ruleColours, tidy } from "../web/rules.js";

const { catalog, rules, pictures } = JSON.parse(readFileSync(process.env.BUILDER_FACTS, "utf8"));
const design = (...list) => ({ ...catalog.presets.neon_chakra, rules: list });

test("the page and the exporter agree on what every rule changes", () => {
  for (const { colours, rule, expected } of rules) assert.deepEqual(ruleColours({ colours }, rule), expected);
});

test("the page and the exporter put a picture on the same pixels", () => {
  for (const { picture, watch, expected } of pictures) assert.deepEqual(Object.values(pictureBox({ picture }, watch)), expected);
});

test("hours can run past midnight", () => {
  const night = { when: "hour", is: "between", than: 22, to: 6 }, on = (rule) => Array.from({ length: 24 }, (_, h) => h).filter((h) => holds(catalog, rule, null, h));
  assert.deepEqual(on(night), [0, 1, 2, 3, 4, 5, 22, 23]);
  assert.deepEqual(on({ ...night, than: 6, to: 9 }), [6, 7, 8]);
});

test("later rules win, and a missing reading sets nothing off", () => {
  const both = design({ when: "stress", is: "above", than: 50, then: "frame", colour: "FF5500" }, { when: "stress", is: "above", than: 75, then: "frame", colour: "FF0000" });
  assert.deepEqual([40, 60, 90, null].map((n) => recolour(catalog, both, () => n, 12).colours.accent), ["5555FF", "FF5500", "FF0000", "5555FF"]);
  assert.deepEqual(recolour(catalog, design({ when: "steps", is: "goal", then: "number", colour: "00FF00" }), () => 10000, 12).numbers, { steps: "00FF00" });
});

test("showing any rule sets it off", () => {
  for (const when of ["hour", ...Object.keys(catalog.metrics).filter((m) => catalog.metrics[m].rule)]) for (const is of ["above", "below", "goal"]) {
    const rule = tidy(catalog, { when, is, then: "face", colour: "FF0000" }), said = pretend(catalog, rule);
    assert.ok(holds(catalog, rule, (m) => said[m] ?? null, said.hour), `${when} ${is}`);
    assert.deepEqual(tidy(catalog, rule), rule);
  }
});
