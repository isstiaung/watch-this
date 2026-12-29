// How a face reacts: each rule changes some colours while something is so.
// Pure functions. export.py writes the same thing for the watch; change both together.

const HALF = ["00", "55", "55", "AA"], DARK = ["00", "55", "55", "55"];
const shade = (colour, steps) => colour.replace(/../g, (v) => steps[Math.min(3, Math.floor((parseInt(v, 16) + 42) / 85))]);
const all = (keys, colour) => Object.fromEntries(keys.map((k) => [k, colour]));

/** The colours a rule changes, and what to: { name: colour }. */
export function ruleColours(design, { then, colour }) {
  if (then === "dim") {
    return Object.fromEntries(Object.entries(design.colours).filter(([k]) => k !== "ghost").map(([k, v]) => [k, shade(v, HALF)]));
  }
  const ghost = shade(colour, DARK);
  if (then === "face") return { ...all(["main", "value", "accent"], colour), ...all(["echo_colour", "passed", "legend"], shade(colour, HALF)), ghost };
  return { time: { main: colour, ghost }, frame: { accent: colour }, number: {} }[then];
}

/** Whether a rule applies. `number` gives a metric's reading, or null when there is none; so may `hour` be. */
export function holds(catalog, rule, number, hour) {
  if (rule.when === "hour") {
    const { than, to } = rule;
    if (hour === null) return false;
    return than < to ? hour >= than && hour < to : hour >= than || hour < to;
  }
  const now = number(rule.when);
  if (now === null) return false;
  return rule.is === "goal" ? now >= catalog.metrics[rule.when].goal : rule.is === "above" ? now > rule.than : now < rule.than;
}

/** The face's colours right now, and those of single numbers: { colours, numbers: { metric: colour } }. */
export function recolour(catalog, design, number, hour) {
  const colours = { ...design.colours }, numbers = {};
  for (const rule of design.rules) {
    if (!holds(catalog, rule, number, hour)) continue;
    Object.assign(colours, ruleColours(design, rule));
    if (rule.then === "number") numbers[rule.when] = rule.colour;
  }
  return { colours, numbers };
}

/** A reading that sets a rule off, for the preview: { hour } or { [metric]: number }. */
export function pretend(catalog, { when, is, than }) {
  if (when === "hour") return { hour: than };
  return { [when]: is === "goal" ? catalog.metrics[when].goal : is === "above" ? than + 1 : than - 1 };
}

const whole = (n, low, high, instead) => (Number.isInteger(n) ? Math.min(high, Math.max(low, n)) : instead);

/** The nearest rule that means something: a new reading, for one, brings its own numbers. */
export function tidy(catalog, rule) {
  const { when, then, colour = "FF0000" } = rule, reacts = Object.hasOwn(catalog.then, then) ? then : "number", clean = { when };
  if (when === "hour") {
    Object.assign(clean, { is: "between", than: whole(rule.than, 0, 23, 22), to: whole(rule.to, 0, 23, 6), then: reacts === "number" ? "face" : reacts });
  } else {
    const { rule: [low, high, usual], goal } = catalog.metrics[when];
    clean.is = rule.is === "goal" ? (goal ? "goal" : "above") : rule.is === "below" ? "below" : "above";
    if (clean.is !== "goal") clean.than = whole(rule.than, low, high, usual);
    clean.then = reacts;
  }
  if (clean.then !== "dim") clean.colour = /^[0-9A-F]{6}$/.test(colour) ? colour : "FF0000";
  return clean;
}

const IDEAS = [
  { when: "steps", is: "goal", then: "number", colour: "00FF00" },
  { when: "hour", is: "between", than: 22, to: 6, then: "dim" },
  { when: "battery", is: "below", than: 20, then: "face", colour: "FF0000" },
  { when: "stress", is: "above", than: 75, then: "frame", colour: "FF0000" },
  { when: "rain", is: "above", than: 50, then: "time", colour: "00AAFF" },
  { when: "heart", is: "above", than: 150, then: "number", colour: "FFAA00" },
];
/** A useful rule to begin with: the first idea this watch can follow and the face doesn't have. */
export const suggestion = (design, watch) => IDEAS.find(({ when }) =>
  (when === "hour" || watch.metrics.includes(when)) && !design.rules.some((r) => r.when === when)) ?? IDEAS[1];
