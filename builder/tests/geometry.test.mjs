import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { clamp, layoutPixels, problems, snap } from "../web/geometry.js";
import { memoryUse } from "../web/memory.js";

const { catalog, pixels } = JSON.parse(readFileSync(process.env.BUILDER_FACTS, "utf8"));
const screens = Object.values(Object.fromEntries(catalog.watches.map((w) => [w.size, { ...w, metrics: Object.keys(catalog.metrics) }])));
const effects = Object.fromEntries(Object.keys(catalog.effects).map((e) => [e, true]));

test("the page and the exporter place everything on the same pixel", () => {
  for (const { design, size, expected } of pixels) assert.deepEqual(layoutPixels(catalog, design, size), expected);
});

test("every preset is clear of overlaps on every screen size", () => {
  for (const design of Object.values(catalog.presets)) for (const w of screens) assert.deepEqual(problems(catalog, design, w), [], `${design.name} ${w.size}`);
});

test("every value fits every place it is offered in, on every screen size", () => {
  for (const [layout, { places }] of Object.entries(catalog.layouts)) for (const w of screens) for (const m of Object.keys(catalog.metrics)) {
    const slots = Object.fromEntries(Object.entries(places).map(([n, p]) =>
      [n, catalog.kinds[p.kind].includes(m) && (p.wide || !catalog.metrics[m].wide) ? m : catalog.kinds[p.kind][0] === "steps" ? "steps" : "battery"]));
    for (const [n, p] of Object.entries(places)) if (p.kind === "graph") slots[n] = "heart";
    assert.deepEqual(problems(catalog, { layout, slots, moves: {}, effects }, w), [], `${layout} ${m} ${w.size}`);
  }
});

test("a part dragged onto another, or off the dial, is reported", () => {
  const design = structuredClone(catalog.presets.lcd_classic), w = screens.at(-1);
  design.moves = { Top: [140, 118], Bottom: [262, 262] };
  const found = problems(catalog, design, w).map((p) => p.parts.join());
  assert.ok(found.includes("Time,Top") && found.includes("Bottom"), found.join(" / "));
});

test("dragging snaps to the centre, to other parts and to their mirror image", () => {
  const design = catalog.presets.lcd_classic;
  assert.deepEqual(snap(catalog, design, "Top", [142, 60]), { at: [140, 63], guides: { x: 140, y: 63 } });
  assert.equal(snap(catalog, design, "Bottom", [92, 250]).at[0], 90);
  assert.deepEqual(snap(catalog, design, "Top", [115, 22]), { at: [115, 22], guides: { x: undefined, y: undefined } });
  assert.deepEqual(clamp([-5.4, 300]), [8, 272]);
});

test("the memory estimate stays well inside every supported watch", () => {
  for (const design of Object.values(catalog.presets)) for (const w of catalog.watches) {
    const use = memoryUse(catalog, design, w);
    assert.ok(use.total > 10_000 && use.total < use.limit * 0.6, `${design.name} on ${w.name}: ${use.total}`);
  }
});
