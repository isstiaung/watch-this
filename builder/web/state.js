// The app's state and every way it can change. No DOM, timers or network here:
// update(catalog, state, event) returns the next state, and app.js reacts to it.
//
// These parts of the app are state machines. Each is a tagged object, so an
// impossible mix (animating while at rest, exporting twice) cannot be written:
//
//   tool    { mode: "data" } | { mode: "arrange", selected, drag: null | {name, at, guides, hold} }
//             hold is how far from the part's centre it was picked up
//   screen  raised | waking(left) | resting | low | reacting(rule)
//             raised --wake.play--> waking --wake.tick (last)--> raised
//             reacting pretends what a rule waits for has happened, and ends when that rule goes
//   job     idle | building(action) | done(action, file?) | failed(message)
//             building is the only state that ignores a new job.start
//   save    saved --save.wait--> waiting --save.send--> sending --save.done--> saved
//             a change while sending goes back to waiting; so does a failure, and `why` says what is wrong until a save works
//   palette null | { key }: one of the face's colours | { rule }: the colour of a reaction
//   agent   { name, did }: the AI app that is connected, or null, and what it last did here: null | { what, back }
//             back is the event that takes it back. It ends with the next change, so it can't undo the person's own
//   history past / design / future, with quick repeats of one edit merged
//             lastEdit is the edit a repeat would merge with; trying is the design from before a run of trying layouts
//
// One more thing is kept apart from `job`, so that no notice can hide another:
//   lost    designs that are no longer open or in the list, newest first: [{ why: "removed" | "left" | "replaced", design }]
//
// Which preset or saved face is open is worked out by source(), never stored.

import { clamp, movable, movedParts, placed, positionOf } from "./geometry.js";
import { suggestion, tidy } from "./rules.js";

export const WAKE_FRAMES = 10;
export const WAKE_FRAME_MS = 80;
const HISTORY = 100;
const LOST = 20;

const plain = (v) => v !== null && typeof v === "object";
/** Equal in every part, whatever the order of the keys. */
function same(a, b) {
  if (a === b) return true;
  if (!plain(a) || !plain(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

/** Bring a design saved by an earlier version up to date. Mirrors upgrade() in catalog.py. */
export function upgrade(design) {
  const { wheel, ...d } = structuredClone(design);
  const { scramble, stress_accent, ...effects } = d.effects ?? {};
  const slots = { ...d.slots };
  if (wheel !== undefined && !("Wheel" in slots)) slots.Wheel = wheel;
  return {
    ...d, wake: d.wake ?? (scramble ? "scramble" : "none"), effects, slots, moves: d.moves ?? {}, digits: d.digits ?? "bars",
    rules: d.rules ?? (stress_accent ? [[50, "FF5500"], [75, "FF0000"]].map(([than, colour]) => ({ when: "stress", is: "above", than, then: "frame", colour })) : []),
    extras: { zone: "UTC", until: "", ...d.extras }, picture: d.picture ?? null,
  };
}

/** A name a watch will take. */
export const nameable = (name) => /^[A-Za-z0-9][A-Za-z0-9 \-]{0,23}$/.test(name.trim());
/** Whether the second time zone or the countdown can be set to this. */
export function allows(catalog, key, value) {
  if (key === "zone") return Object.hasOwn(catalog.zones, value);
  return key === "until" && (value === "" || (/^20\d\d-\d\d-\d\d$/.test(value) && new Date(value).toJSON()?.startsWith(value)));
}
const within = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;
const drawable = ({ data, wide, high, size, x, y, dim }) => /^data:image\/(png|jpeg);base64,/.test(data) && typeof dim === "boolean"
  && within(wide, 1, 400) && within(high, 1, 400) && within(size, 24, 280) && within(x, 0, 280) && within(y, 0, 280);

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
      && Object.entries(d.slots).every(([n, m]) => catalog.metrics[m] && !refusal(catalog, d, everything, n, m))
      && catalog.digits[d.digits] && d.rules.length <= catalog.max_rules && d.rules.every((r) => same(r, tidy(catalog, r)))
      && Object.entries(d.extras).every(([k, v]) => allows(catalog, k, v)) && (!d.picture || drawable(d.picture));
    return fine ? d : null;
  } catch {
    return null;
  }
}

/** The starting state, picking up what an earlier visit saved. `own` is the design this window had open before a reload. */
export function initial(catalog, saved, own = null) {
  const design = saved?.design && usable(catalog, saved.design), faces = sortFaces(catalog, saved?.saved);
  // An open design we can't read would be written over, so it joins the faces.
  if (saved?.design && !design && !Object.values(faces.hidden).some((d) => same(d, saved.design))) {
    faces.hidden[freeName(String(saved.design.name ?? ""), (n) => namesIn(everyFace(faces), n).length)] = saved.design;
  }
  return {
    watch: catalog.watches.some((w) => w.id === saved?.watch) ? saved.watch
      : (catalog.watches.find((w) => w.id === "fenix7x") ?? catalog.watches[0]).id,
    design: (own && usable(catalog, own)) || design || structuredClone(catalog.presets.neon_chakra),
    past: [], future: [], lastEdit: null, trying: null,
    ...faces,
    tool: { mode: "data" }, screen: { mode: "raised" }, job: { phase: "idle" }, lost: [],
    save: { phase: "saved", why: null }, agent: { name: null, did: null }, palette: null, ai: "claude", clock: saved?.clock ?? "12", values: "typical",
  };
}

/** Names that differ only in capitals are one app on a watch, so they count as the same. */
const namesIn = (faces, name) => Object.keys(faces).filter((n) => n.toLowerCase() === name.toLowerCase());
/** `name`, or `name 2` and so on: the first that isn't taken. */
function freeName(name, taken) {
  const base = name.trim() || "Untitled";
  let free = base;
  for (let n = 2; taken(free); n++) free = `${base.slice(0, 23 - String(n).length)} ${n}`;
  return free;
}
/** Every face the file should have, including the ones this version can't open. */
export const everyFace = (s) => ({ ...s.hidden, ...s.saved });

/** Faces this version can't open, with any called `name` moved to another name. */
function madeRoom(s, name) {
  const hidden = { ...s.hidden };
  for (const old of namesIn(hidden, name)) {
    const face = hidden[old];
    delete hidden[old];
    hidden[freeName(old, (n) => namesIn({ ...hidden, ...s.saved, [name]: 1 }, n).length)] = face;
  }
  return hidden;
}

/** What to save: the open design, and only the faces that differ from `known`, what the file had when we last looked.
 *  Other windows share the file, so sending every face would undo what they did. */
export function toSave(s, known) {
  const { watch, design, clock } = s, faces = everyFace(s);
  const set = Object.fromEntries(Object.entries(faces).filter(([name, d]) => !Object.hasOwn(known, name) || !same(d, known[name])));
  return { watch, design, clock, set, remove: Object.keys(known).filter((name) => !Object.hasOwn(faces, name)) };
}
/** A file's faces: `saved` can be opened, and `hidden`, perhaps from a newer version, are only kept. */
export function sortFaces(catalog, faces) {
  const saved = {}, hidden = {};
  for (const [name, d] of Object.entries(faces ?? {})) {
    const fine = usable(catalog, d);
    if (fine) saved[name] = fine; else hidden[name] = d;
  }
  return { saved, hidden };
}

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
  return drag ? placed(s.design, drag.name, drag.at) : s.design;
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

/** The colours with one changed. Unlit segments are always a dark shade of the time's. */
export const coloured = (colours, key, colour) => ({
  ...colours, [key]: colour, ...(key === "main" ? { ghost: colour.replace(/../g, (v) => (v === "00" ? "00" : "55")) } : {}),
});

const saving = (s, phase, why = s.save.why) => (s.save.phase === phase && s.save.why === why ? s : { ...s, save: { phase, why } });
const lose = (s, why, ...designs) => ({
  ...s, lost: [...designs.map((design) => ({ why, design })), ...s.lost.filter((l) => !designs.some((d) => same(d, l.design)))].slice(0, LOST),
});
/** Forget lost designs that are back, by undo or from another window. */
function found(s) {
  const lost = s.lost.filter(({ why, design }) => !(why === "left" && same(design, s.design))
    && !(Object.hasOwn(s.saved, design.name) && same(design, s.saved[design.name])));
  return lost.length === s.lost.length ? s : { ...s, lost };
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
const arranging = (s) => s.tool.mode === "arrange";
const ARRANGE = { mode: "arrange", selected: null, drag: null };
/** The same tool, holding nothing: another design may not have the part. */
const letGo = (s) => (arranging(s) ? ARRANGE : s.tool);
const step = (s, from, to) => {
  if (!s[from].length) return s;
  const design = s[from].at(-1);
  return { ...s, tool: letGo(s), design, [from]: s[from].slice(0, -1), [to]: [...s[to], s.design], lastEdit: null, trying: null };
};
const reacting = (s, rule) => (s.design.rules[rule] ? { ...s, screen: { mode: "reacting", rule } } : s);
/** Undo, or another face, can take away what is being shown or changed. */
function settle(s) {
  const gone = (rule) => rule !== undefined && !s.design.rules[rule], { tool } = s;
  if (gone(s.screen.rule)) s = { ...s, screen: { mode: "raised" } };
  if (s.palette && "rule" in s.palette && !s.design.rules[s.palette.rule]?.colour) s = { ...s, palette: null };
  if (tool.selected === "Picture" && !s.design.picture) s = { ...s, tool: ARRANGE };
  return s;
}

const on = {
  "design.open": (c, s, { design }) => {
    const next = { ...edit(s, structuredClone(design)), tool: letGo(s) };
    // An edited design that isn't in the list would be lost, so offer to keep it.
    return same(design, s.design) || source(c, s) ? next : lose(next, "left", s.design);
  },
  // Many changes at once, as one step to undo. Anything that can't be opened again is refused whole.
  "design.change": (c, s, { design }) => (usable(c, design) && !same(design, s.design) ? { ...edit(s, structuredClone(design)), tool: letGo(s) } : s),
  "design.rename": (c, s, { name }) => edit(s, { ...s.design, name }, "name"),
  "layout.set": (c, s, { layout }) => {
    if (layout === s.design.layout) return s;
    // Remember where this began while trying layouts, so a small one loses nothing.
    const trying = s.trying ?? s.design;
    return { ...edit(s, inLayout(c, s.design, layout, trying), null, { trying }), tool: letGo(s) };
  },
  "slot.set": (c, s, { name, metric }) =>
    (refusal(c, s.design, watchOf(c, s), name, metric) ? s : put(s, "slots", name, metric)),
  "colour.set": (c, s, { key, colour }) => edit(s, { ...s.design, colours: coloured(s.design.colours, key, colour) }),
  "effect.set": (c, s, { key, on: value }) => put(s, "effects", key, value),
  "wake.set": (c, s, { wake }) => edit(s, { ...s.design, wake }),
  "digits.set": (c, s, { digits }) => edit(s, { ...s.design, digits }),
  "extra.set": (c, s, { key, value }) => (allows(c, key, value) ? put(s, "extras", key, value) : s),

  // Adding or changing a rule also shows what it does.
  "rule.add": (c, s) => {
    const { rules } = s.design;
    if (rules.length >= c.max_rules) return s;
    return reacting(edit(s, { ...s.design, rules: [...rules, tidy(c, suggestion(s.design, watchOf(c, s)))] }), rules.length);
  },
  "rule.change": (c, s, { index, change }) => {
    const old = s.design.rules[index];
    if (!old) return s;
    // Another reading has other numbers, so the old ones mean nothing for it.
    const { than, to, ...rest } = old, rule = tidy(c, { ...("when" in change && change.when !== old.when ? rest : old), ...change });
    const typing = "than" in change || "to" in change ? `rule:${index}:${Object.keys(change)}` : null;
    return reacting(edit(s, { ...s.design, rules: s.design.rules.with(index, rule) }, typing), index);
  },
  "rule.remove": (c, s, { index }) => {
    if (!s.design.rules[index]) return s;
    return { ...edit(s, { ...s.design, rules: s.design.rules.toSpliced(index, 1) }), screen: { mode: "raised" }, palette: null };
  },
  "rule.show": (c, s, { index }) => (s.screen.mode === "reacting" && s.screen.rule === index ? { ...s, screen: { mode: "raised" } } : reacting(s, index)),

  "picture.set": (c, s, { picture }) => (drawable(picture) ? edit(s, { ...s.design, picture }) : s),
  "picture.change": (c, s, { change }) => {
    const picture = { ...s.design.picture, ...change };
    return s.design.picture && drawable(picture) ? edit(s, { ...s.design, picture }, "size" in change ? "picture:size" : null) : s;
  },
  "picture.remove": (c, s) => edit(s, { ...s.design, picture: null }),
  "undo": (c, s) => step(s, "past", "future"),
  "redo": (c, s) => step(s, "future", "past"),

  "watch.set": (c, s, { watch }) => ({ ...s, watch }),
  "clock.set": (c, s, { clock }) => ({ ...s, clock }),
  "values.set": (c, s, { values }) => ({ ...s, values }),
  "palette.toggle": (c, s, { key, rule }) => {
    const palette = rule === undefined ? { key } : { rule };
    return { ...s, palette: same(palette, s.palette) ? null : palette };
  },

  "tool.set": (c, s, { mode }) => {
    if (mode === s.tool.mode) return s;
    return { ...s, tool: mode === "arrange" ? ARRANGE : { mode: "data" } };
  },
  "part.select": (c, s, { name }) => (arranging(s) ? { ...s, tool: { ...s.tool, selected: name } } : s),
  "drag.start": (c, s, { name, hold = [0, 0] }) => {
    if (!arranging(s) || s.tool.drag || !movable(c, s.design).includes(name)) return s;
    return { ...s, tool: { ...s.tool, selected: name, drag: { name, at: positionOf(c, s.design, name), guides: {}, hold } } };
  },
  "drag.move": (c, s, { at, guides = {} }) =>
    (arranging(s) && s.tool.drag ? { ...s, tool: { ...s.tool, drag: { ...s.tool.drag, at: clamp(at), guides } } } : s),
  "drag.end": (c, s) => {
    if (!arranging(s) || !s.tool.drag) return s;
    const { name, at } = s.tool.drag, still = { ...s, tool: { ...s.tool, drag: null } };
    return same(at, positionOf(c, s.design, name)) ? still : edit(still, placed(s.design, name, at));
  },
  "drag.cancel": (c, s) => (arranging(s) && s.tool.drag ? { ...s, tool: { ...s.tool, drag: null } } : s),
  "part.nudge": (c, s, { dx, dy }) => {
    if (!arranging(s) || !s.tool.selected || s.tool.drag) return s;
    const name = s.tool.selected, [x, y] = positionOf(c, s.design, name);
    return edit(s, placed(s.design, name, clamp([x + dx, y + dy])), `nudge:${name}`);
  },
  "part.reset": (c, s, { name }) => {
    if (name === "Picture") return s.design.picture ? edit(s, placed(s.design, name, [140, 140])) : s;
    const { [name]: gone, ...moves } = s.design.moves;
    if (!gone) return s;
    const design = { ...s.design, moves };
    // Back in a narrow spot, a long number no longer fits.
    if (name in design.slots && refusal(c, design, { metrics: Object.keys(c.metrics) }, name, design.slots[name])) {
      design.slots = { ...design.slots, [name]: "none" };
    }
    return edit(s, design);
  },
  "parts.reset": (c, s) => movedParts(s.design).reduce((d, name) => {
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
  "job.done": (c, s, { file }) => {
    if (s.job.phase !== "building") return s;
    return { ...s, job: { phase: "done", action: s.job.action, file } };
  },
  "job.fail": (c, s, { message, setup = false }) => ({ ...s, job: { phase: "failed", message, setup } }),
  "job.dismiss": (c, s) => (s.job.phase === "building" ? s : { ...s, job: { phase: "idle" } }),

  "saved.sync": (c, s, { saved, hidden }) => (same([saved, hidden], [s.saved, s.hidden]) ? s : { ...s, saved, hidden }),
  "saved.add": (c, s, { design }) => {
    const names = namesIn(s.saved, design.name), replaced = names.map((n) => s.saved[n]).filter((d) => !same(d, design));
    const saved = { ...s.saved, [design.name]: structuredClone(design) };
    for (const n of names) if (n !== design.name) delete saved[n];
    return lose({ ...s, hidden: madeRoom(s, design.name), saved }, "replaced", ...replaced);
  },
  // Keep a lost design, beside any other face with its name.
  "saved.keep": (c, s, { design }) => {
    const taken = (name) => namesIn(s.hidden, name).length || namesIn(s.saved, name).some((n) => !same(s.saved[n], { ...design, name }));
    const kept = { ...structuredClone(design), name: freeName(design.name, taken) };
    return { ...s, saved: { ...s.saved, [kept.name]: kept }, lost: s.lost.filter((l) => !same(l.design, design)) };
  },
  "saved.remove": (c, s, { name }) => {
    if (!Object.hasOwn(s.saved, name)) return s;
    const { [name]: gone, ...saved } = s.saved;
    return lose({ ...s, saved }, "removed", gone);
  },
  // What an AI app does here, so nothing changes without a word.
  "agent.came": (c, s, { name }) => (s.agent.name === name ? s : { ...s, agent: { ...s.agent, name } }),
  "agent.did": (c, s, { what, back = null }) => ({ ...s, agent: { ...s.agent, did: { what, back } } }),
  "agent.dismiss": (c, s) => (s.agent.did ? { ...s, agent: { ...s.agent, did: null } } : s),
  "ai.choose": (c, s, { app }) => ({ ...s, ai: app }),
  "lost.dismiss": (c, s) => (s.lost.length ? { ...s, lost: [] } : s),

  "save.wait": (c, s) => saving(s, "waiting"),
  "save.send": (c, s) => saving(s, "sending"),
  "save.done": (c, s) => saving(s, s.save.phase === "sending" ? "saved" : s.save.phase, null),
  "save.fail": (c, s, { message }) => saving(s, "waiting", message),
};

export const EVENTS = Object.keys(on);

/** The next state. Returns the same object when nothing changed. */
export function update(catalog, state, event) {
  const handle = on[event.type];
  if (!handle) throw new Error(`Unknown event "${event.type}". Known: ${EVENTS.join(", ")}`);
  const did = handle(catalog, state, event);
  let next = did.design === state.design ? did : settle(did);
  // What the AI app did is old news once anything has changed, and Undo would undo that instead.
  if (next.agent.did && (next.design !== state.design || next.watch !== state.watch)) next = { ...next, agent: { ...next.agent, did: null } };
  return next.lost.length && (next.design !== state.design || next.saved !== state.saved) ? found(next) : next;
}
