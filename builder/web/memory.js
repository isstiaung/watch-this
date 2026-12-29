// How much of a watch face's memory a design uses, in bytes.
//
// The costs were measured by running faces in Garmin's simulator and reading
// System.getSystemStats().usedMemory. If the engine changes, measure again:
// check.py explains how.

const ENGINE = 14850;
const TIME = { row: 2806, stacked: 1434, hands: 1146 };
const PARTS = { wheel: 916, gauge: 424, graph: 1292 };
const FIRST_VALUE = 612;
const EACH_VALUE = 36;
// Before API level 4, fonts sit in the face's own memory. Cost by screen size.
const FONTS = { 218: 2960, 240: 4250, 260: 4800, 280: 5160, 390: 6300 };
const fontsFor = (size) => FONTS[Object.keys(FONTS).reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a))];
// What the system keeps back from the limit Garmin states.
const RESERVED = 4288;

/** { engine, layout, data, total, limit } */
export function memoryUse(catalog, design, watch) {
  const { time, places } = catalog.layouts[design.layout];
  const used = Object.keys(places).filter((n) => watch.metrics.includes(design.slots[n]) && design.slots[n] !== "none");
  const kinds = new Set(used.map((n) => places[n].kind));
  const engine = ENGINE + (watch.api < 4 ? fontsFor(watch.size) : 0);
  const layout = TIME[time.style] + [...kinds].reduce((sum, k) => sum + (PARTS[k] ?? 0), 0);
  const data = used.length ? FIRST_VALUE + EACH_VALUE * used.length : 0;
  return { engine, layout, data, total: engine + layout + data, limit: watch.memory - RESERVED };
}
