// How much of a watch face's memory a design uses, in bytes.
//
// The costs were measured by running faces in Garmin's simulator and reading
// System.getSystemStats().usedMemory. If the engine changes, measure again:
// check.py explains how.

import { pictureBox } from "./geometry.js";

const ENGINE = 17300;
const TIME = { row: 2806, stacked: 1434, hands: 1146 };
const PARTS = { wheel: 916, gauge: 424, graph: 1292 };
const FIRST_VALUE = 612;
const EACH_VALUE = 36;
const DIGITS = { bars: 0, tube: 50, blocks: 210, dots: 1430 };
const RULES = { first: 160, each: 90, dim: 290 };
const ZONE = 390;
const PICTURE = 610;
// Before API level 4, fonts and pictures sit in the face's own memory. The fonts' cost by screen size:
const FONTS = { 218: 2960, 240: 4250, 260: 4800, 280: 5160, 390: 6300 };
const fontsFor = (size) => FONTS[Object.keys(FONTS).reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a))];
const OLDER = 350;
// What the system keeps back from the limit Garmin states.
const RESERVED = 4288;

/** { engine, layout, data, total, limit } */
export function memoryUse(catalog, design, watch) {
  const { time, places } = catalog.layouts[design.layout];
  const used = Object.keys(places).filter((n) => watch.metrics.includes(design.slots[n]) && design.slots[n] !== "none");
  const kinds = new Set(used.map((n) => places[n].kind));
  const engine = ENGINE + (watch.api < 4 ? OLDER + fontsFor(watch.size) : 0);
  const layout = TIME[time.style] + (time.style === "hands" ? 0 : DIGITS[design.digits]) + [...kinds].reduce((sum, k) => sum + (PARTS[k] ?? 0), 0);
  const { rules, picture } = design, box = picture && pictureBox(design, watch);
  const data = (used.length ? FIRST_VALUE + EACH_VALUE * used.length : 0) + (used.some((n) => design.slots[n] === "zone") ? ZONE : 0)
    + (rules.length ? RULES.first + RULES.each * (rules.length - 1) + (rules.some((r) => r.then === "dim") ? RULES.dim : 0) : 0)
    + (box ? PICTURE + (watch.api < 4 ? box.w * box.h : 0) : 0);
  return { engine, layout, data, total: engine + layout + data, limit: watch.memory - RESERVED };
}
