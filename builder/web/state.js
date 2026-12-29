// The app's state and every way it can change. No DOM, timers or network here:
// update(catalog, state, event) returns the next state, and app.js reacts to it.
//
// Four parts of the app are state machines. Each is a tagged object, so an
// impossible mix (animating while at rest, exporting twice) cannot be written:
//
//   tool    { mode: "data" } | { mode: "arrange", selected, drag: null | {name, at, guides} }
//   screen  raised | waking(left) | resting | low
//             raised --wake.play--> waking --wake.tick (last)--> raised
//   job     idle | building(action) | done(action, file?, replaced?) | failed(message) | removed(design) | left(design)
//             the last two hold a design that would otherwise be lost, until the notice is closed
//             building is the only state that ignores a new job.start
//   history past / design / future, with quick repeats of one edit merged
//
// Which preset or saved face is open is worked out by source(), never stored.

import { clamp, movable, positionOf } from "./geometry.js";

export const WAKE_FRAMES = 10;
export const WAKE_FRAME_MS = 80;
const HISTORY = 100;

const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const sorted = (v) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** Bring a design saved by an earlier version up to date. Mirrors upgrade() in catalog.py. */
export function upgrade(design) {
  const { wheel, ...d } = structuredClone(design);
  const { scramble, ...effects } = d.effects ?? {};
  const slots = { ...d.slots };
  if (wheel !== undefined && !("Wheel" in slots)) slots.Wheel = wheel;
  return { ...d, wake: d.wake ?? (scramble ? "scramble" : "none"), effects, slots, moves: d.moves ?? {} };
}

/** Why a place cannot show a metric: "watch", "kind", "long", or null when it can. */
export function refusal(catalog, design, watch, name, metric) {
  if (metric === "none") return null;
  const place = catalog.layouts[design.layout].places[name];
  if (!catalog.kinds[place.kind].includes(metric)) return "kind";
  if (!watch.metrics.includes(metric)) return "watch";
  return catalog.metrics[metric].wide && !place.wide && !design.moves[name] ? "long" : null;
}

/** A saved design as this version can open it, or null. */
export function usable(catalog, design) {
  try {
    const d = upgrade(design), layout = catalog.layouts[d.layout];
    // Wheel faces from before had no entry for a wheel their layout lacked.
    d.slots = Object.fromEntries(Object.keys(layout.places).map((n) => [n, d.slots[n] ?? "none"]));
    d.moves = Object.fromEntries(Object.entries(d.moves).filter(([n]) => movable(catalog, d).includes(n)));
    const everything = { metrics: Object.keys(catalog.metrics) };
    const fine = typeof d.name === "string" && catalog.wakes[d.wake]
      && Object.keys(catalog.colours).every((c) => /^[0-9A-F]{6}$/.test(d.colours[c])) && d.colours.ghost
      && Object.entries(d.slots).every(([n, m]) => catalog.metrics[m] && !refusal(catalog, d, everything, n, m));
    return fine ? d : null;
  } catch {
    return null;
  }
}

/** The starting state, picking up what an earlier visit saved. */
export function initial(catalog, saved) {
  const design = saved?.design && usable(catalog, saved.design);
  return {
    watch: catalog.watches.some((w) => w.id === saved?.watch) ? saved.watch
      : (catalog.watches.find((w) => w.id === "fenix7x") ?? catalog.watches[0]).id,
    design: design || structuredClone(catalog.presets.neon_chakra),
    past: [], future: [], lastEdit: null, trying: null,
    saved: openable(catalog, saved?.saved),
    tool: { mode: "data" }, screen: { mode: "raised" }, job: { phase: "idle" },
    palette: null, clock: saved?.clock ?? "12", values: "typical",
  };
}

/** The saved face that saving this one would replace, or null. Names that differ only in capitals are one app on a watch. */
export function replaces(s, design) {
  const name = Object.keys(s.saved).find((n) => n.toLowerCase() === design.name.toLowerCase());
  return name !== undefined && !same(s.saved[name], design) ? s.saved[name] : null;
}
/** The design under a name no other saved face has: "Night Run", then "Night Run 2". */
function renamed(s, design) {
  const base = design.name.trim() || "Untitled";
  let d = { ...design, name: base };
  for (let n = 2; replaces(s, d); n++) d = { ...design, name: `${base.slice(0, 23 - String(n).length)} ${n}` };
  return d;
}

/** What to save: the open design, and only the faces that differ from `known`, what the file had when we last looked.
 *  Other windows share the file, so sending every face would undo what they did. */
export function toSave({ watch, design, saved, clock }, known) {
  const set = Object.fromEntries(Object.entries(saved).filter(([name, d]) => !known[name] || !same(d, known[name])));
  return { watch, design, clock, set, remove: Object.keys(known).filter((name) => !(name in saved)) };
}
/** The faces in a file that this version can open. The rest stay in the file, untouched. */
export const openable = (catalog, faces) => Object.fromEntries(
  Object.entries(faces ?? {}).map(([name, d]) => [name, usable(catalog, d)]).filter(([, d]) => d));

export const watchOf = (catalog, s) => catalog.watches.find((w) => w.id === s.watch);

/** The preset or saved face the design still matches: {kind, key} or null once edited. */
export function source(catalog, s) {
  const saved = Object.entries(s.saved).find(([, d]) => same(d, s.design));
  if (saved) return { kind: "saved", key: saved[0] };
  const preset = Object.entries(catalog.presets).find(([, d]) => same(d, s.design));
  return preset ? { kind: "preset", key: preset[0] } : null;
}

/** The design as it looks right now, including a part in mid-drag. */
export function shown(s) {
  const drag = s.tool.mode === "arrange" && s.tool.drag;
  return drag ? { ...s.design, moves: { ...s.design.moves, [drag.name]: drag.at } } : s.design;
}

/**
 * The same face in another layout, carrying over as much data as fits. The data
 * comes from `trying`, the design as it was before the user began trying layouts.
 */
export function inLayout(catalog, design, layout, trying = design) {
  if (layout === trying.layout) return { ...design, layout, slots: trying.slots, moves: trying.moves };
  const places = catalog.layouts[layout].places, { metrics, kinds } = catalog, slots = {};
  let left = [...new Set(Object.values(trying.slots))].filter((m) => m !== "none");
  const take = (name, metric) => { slots[name] = metric; left = left.filter((m) => m !== metric); };
  // Wheels, dials and graphs are picky, so they choose first, by what suits them best.
  for (const [name, p] of Object.entries(places)) {
    if (p.kind !== "value") take(name, kinds[p.kind].find((m) => left.includes(m)) ?? kinds[p.kind].find((m) => !Object.values(slots).includes(m)));
  }
  let roomy = Object.values(places).filter((p) => p.kind === "value" && p.wide).length;
  for (const [name, p] of Object.entries(places)) {
    if (p.kind !== "value") continue;
    const long = left.filter((m) => metrics[m].wide), short = left.filter((m) => !metrics[m].wide);
    // Keep the wide places for long numbers once there are only just enough.
    take(name, (p.wide ? (long.length >= roomy ? long[0] : left[0]) : short[0]) ?? "none");
    if (p.wide) roomy--;
  }
  return { ...design, layout, moves: {}, slots: Object.fromEntries(Object.keys(places).map((n) => [n, slots[n]])) };
}

// A new design, remembered so it can be undone. Edits with the same tag in a
// row (typing a name, nudging a part) undo together.
function edit(s, design, tag = null, keep = {}) {
  if (same(design, s.design)) return s;
  const merge = tag !== null && tag === s.lastEdit;
  return {
    ...s, design, future: [], lastEdit: tag, trying: null, ...keep,
    past: merge ? s.past : [...s.past, s.design].slice(-HISTORY),
  };
}
const put = (s, field, key, value, tag) => edit(s, { ...s.design, [field]: { ...s.design[field], [key]: value } }, tag);
const step = (s, from, to) => {
  if (!s[from].length) return s;
  const design = s[from].at(-1), tool = s.tool.mode === "arrange" ? { mode: "arrange", selected: null, drag: null } : s.tool;
  return { ...s, tool, design, [from]: s[from].slice(0, -1), [to]: [...s[to], s.design], lastEdit: null, trying: null };
};
const arranging = (s) => s.tool.mode === "arrange";

const on = {
  "design.open": (c, s, { design }) => {
    const tool = arranging(s) ? { mode: "arrange", selected: null, drag: null } : s.tool;
    // An edited design that isn't in the list would be lost, so offer to keep it.
    const lost = !same(design, s.design) && !source(c, s) && s.job.phase !== "building";
    return { ...edit(s, structuredClone(design)), tool, job: lost ? { phase: "left", design: s.design } : s.job };
  },
  "design.rename": (c, s, { name }) => edit(s, { ...s.design, name }, "name"),
  "layout.set": (c, s, { layout }) => {
    if (layout === s.design.layout) return s;
    // Remember where this began while trying layouts, so a small one loses nothing.
    const trying = s.trying ?? s.design;
    const tool = arranging(s) ? { mode: "arrange", selected: null, drag: null } : s.tool;
    return { ...edit(s, inLayout(c, s.design, layout, trying), null, { trying }), tool };
  },
  "slot.set": (c, s, { name, metric }) =>
    (refusal(c, s.design, watchOf(c, s), name, metric) ? s : put(s, "slots", name, metric)),
  "colour.set": (c, s, { key, colour }) => {
    const colours = { ...s.design.colours, [key]: colour };
    // Unlit segments are always a dark shade of the time colour.
    if (key === "main") colours.ghost = colour.replace(/../g, (v) => (v === "00" ? "00" : "55"));
    return edit(s, { ...s.design, colours });
  },
  "effect.set": (c, s, { key, on: value }) => put(s, "effects", key, value),
  "wake.set": (c, s, { wake }) => edit(s, { ...s.design, wake }),
  "undo": (c, s) => step(s, "past", "future"),
  "redo": (c, s) => step(s, "future", "past"),

  "watch.set": (c, s, { watch }) => ({ ...s, watch }),
  "clock.set": (c, s, { clock }) => ({ ...s, clock }),
  "values.set": (c, s, { values }) => ({ ...s, values }),
  "palette.toggle": (c, s, { key }) => ({ ...s, palette: s.palette === key ? null : key }),

  "tool.set": (c, s, { mode }) => {
    if (mode === s.tool.mode) return s;
    return { ...s, tool: mode === "arrange" ? { mode, selected: null, drag: null } : { mode: "data" } };
  },
  "part.select": (c, s, { name }) => (arranging(s) ? { ...s, tool: { ...s.tool, selected: name } } : s),
  "drag.start": (c, s, { name }) => {
    if (!arranging(s) || s.tool.drag || !movable(c, s.design).includes(name)) return s;
    return { ...s, tool: { ...s.tool, selected: name, drag: { name, at: positionOf(c, s.design, name), guides: {} } } };
  },
  "drag.move": (c, s, { at, guides = {} }) =>
    (arranging(s) && s.tool.drag ? { ...s, tool: { ...s.tool, drag: { ...s.tool.drag, at: clamp(at), guides } } } : s),
  "drag.end": (c, s) => {
    if (!arranging(s) || !s.tool.drag) return s;
    const { name, at } = s.tool.drag, still = { ...s, tool: { ...s.tool, drag: null } };
    return same(at, positionOf(c, s.design, name)) ? still : put(still, "moves", name, at);
  },
  "drag.cancel": (c, s) => (arranging(s) && s.tool.drag ? { ...s, tool: { ...s.tool, drag: null } } : s),
  "part.nudge": (c, s, { dx, dy }) => {
    if (!arranging(s) || !s.tool.selected || s.tool.drag) return s;
    const name = s.tool.selected, [x, y] = positionOf(c, s.design, name);
    return put(s, "moves", name, clamp([x + dx, y + dy]), `nudge:${name}`);
  },
  "part.reset": (c, s, { name }) => {
    const { [name]: gone, ...moves } = s.design.moves;
    if (!gone) return s;
    const design = { ...s.design, moves };
    // Back in a narrow spot, a long number no longer fits.
    if (name in design.slots && refusal(c, design, { metrics: Object.keys(c.metrics) }, name, design.slots[name])) {
      design.slots = { ...design.slots, [name]: "none" };
    }
    return edit(s, design);
  },
  "parts.reset": (c, s) => Object.keys(s.design.moves).reduce((d, name) => {
    const next = on["part.reset"](c, d, { name });
    return next === d ? d : { ...next, past: [...s.past, s.design].slice(-HISTORY) };
  }, s),

  "screen.set": (c, s, { mode }) => ({ ...s, screen: { mode } }),
  "wake.play": (c, s) => ({ ...s, screen: s.design.wake === "none" ? { mode: "raised" } : { mode: "waking", left: WAKE_FRAMES } }),
  "wake.tick": (c, s) => {
    if (s.screen.mode !== "waking") return s;
    return { ...s, screen: s.screen.left > 1 ? { mode: "waking", left: s.screen.left - 1 } : { mode: "raised" } };
  },

  "job.start": (c, s, { action }) => (s.job.phase === "building" ? s : { ...s, job: { phase: "building", action } }),
  "job.done": (c, s, { file, replaced = null }) => {
    if (s.job.phase !== "building") return s;
    return { ...s, job: { phase: "done", action: s.job.action, file, ...(replaced && { replaced }) } };
  },
  "job.fail": (c, s, { message, setup = false }) => ({ ...s, job: { phase: "failed", message, setup } }),
  "job.dismiss": (c, s) => (s.job.phase === "building" ? s : { ...s, job: { phase: "idle" } }),

  "saved.sync": (c, s, { saved }) => (same(saved, s.saved) ? s : { ...s, saved }),
  "saved.add": (c, s, { design }) => {
    const { [replaces(s, design)?.name]: old, ...others } = s.saved;
    return { ...s, saved: { ...(old && old.name !== design.name ? others : s.saved), [design.name]: structuredClone(design) } };
  },
  // Keep a design from a notice, beside any other face with its name.
  "saved.keep": (c, s, { design }) => {
    const kept = renamed(s, design), next = { ...s, saved: { ...s.saved, [kept.name]: structuredClone(kept) } };
    return s.job.phase === "building" ? next : { ...next, job: { phase: "idle" } };
  },
  "saved.remove": (c, s, { name }) => {
    const { [name]: gone, ...saved } = s.saved;
    // Say what went, so it can be put back. A build in progress keeps its place.
    return gone ? { ...s, saved, job: s.job.phase === "building" ? s.job : { phase: "removed", design: gone } } : s;
  },
};

export const EVENTS = Object.keys(on);

/** The next state. Returns the same object when nothing changed. */
export function update(catalog, state, event) {
  const handle = on[event.type];
  if (!handle) throw new Error(`Unknown event "${event.type}". Known: ${EVENTS.join(", ")}`);
  return handle(catalog, state, event);
}
