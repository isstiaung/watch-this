// What an AI app can do to the open design. agent.py describes the same tools to the AI app; change both together.
// It goes through the same events as a click, so the person sees every change and can undo it.

import { clamp, movable, warnings } from "./geometry.js";
import { memoryUse } from "./memory.js";
import { tidy } from "./rules.js";
import { allows, coloured, inLayout, nameable, refusal, upgrade, usable, watchOf } from "./state.js";

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const LEVELS = ["00", "55", "AA", "FF"];
/** The nearest colour every Garmin screen can show, or null. */
export function screenColour(colour) {
  const hex = /^#?([0-9a-f]{6})$/i.exec(colour)?.[1];
  return hex ? hex.replace(/../g, (v) => LEVELS[Math.round(parseInt(v, 16) / 85)]) : null;
}

const PARTS = ["name", "layout", "slots", "colours", "digits", "wake", "effects", "rules", "moves", "zone", "until", "picture"];

/** The design with an AI app's changes, and what is wrong with them: { design, wrong: [reasons] }. */
export function revise(catalog, state, change) {
  const wrong = [], watch = watchOf(catalog, state), everything = { metrics: Object.keys(catalog.metrics) };
  let d = upgrade(state.design);
  const known = (what, value, choices) => {
    if (typeof value === "string" && choices.includes(value)) return true;
    wrong.push(`${what}: ${JSON.stringify(value)} isn't one of ${choices.join(", ")}.`);
    return false;
  };
  const each = (part, choices, use) => {
    if (change[part] === undefined) return;
    if (!plain(change[part])) { wrong.push(`${part} must be an object, such as {"${choices[0]}": …}.`); return; }
    for (const [key, value] of Object.entries(change[part])) if (known(part, key, choices)) use(key, value);
  };
  if (!plain(change)) return { design: d, wrong: ["The change must be an object."] };
  for (const part of Object.keys(change)) known("change_face", part, PARTS);

  if (change.name !== undefined) {
    if (typeof change.name === "string" && nameable(change.name)) d.name = change.name.trim();
    else wrong.push("name: use 1 to 24 letters, numbers, spaces or dashes, starting with a letter or number.");
  }
  if (change.layout !== undefined && known("layout", change.layout, Object.keys(catalog.layouts))) d = inLayout(catalog, d, change.layout);
  if (change.digits !== undefined && known("digits", change.digits, Object.keys(catalog.digits))) d.digits = change.digits;
  if (change.wake !== undefined && known("wake", change.wake, Object.keys(catalog.wakes))) d.wake = change.wake;

  each("moves", movable(catalog, d), (name, at) => {
    const { [name]: old, ...moves } = d.moves, picture = name === "Picture";
    if (at === null) d = picture ? { ...d, picture: { ...d.picture, x: 140, y: 140 } } : { ...d, moves };
    else if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite)) wrong.push(`moves: ${name} needs [x, y], from 0 to 280.`);
    else {
      const [x, y] = clamp(at);
      d = picture ? { ...d, picture: { ...d.picture, x, y } } : { ...d, moves: { ...moves, [name]: [x, y] } };
    }
  });
  const { places } = catalog.layouts[d.layout];
  each("slots", Object.keys(places), (name, metric) => {
    if (!known(`slots, ${name}`, metric, Object.keys(catalog.metrics))) return;
    const why = refusal(catalog, d, watch, name, metric), { kind } = places[name];
    if (why === "watch") wrong.push(`slots: ${watch.name} can't measure ${metric}.`);
    else if (why === "kind") wrong.push(`slots: ${name} is a ${kind}, which can show ${catalog.kinds[kind].join(", ")}.`);
    else if (why) wrong.push(`slots: ${metric} is too long for ${name}. It fits ${Object.keys(places).filter((n) => !refusal(catalog, d, watch, n, metric)).join(", ") || "nowhere in this layout"}.`);
    else d.slots = { ...d.slots, [name]: metric };
  });
  // Putting a part back can leave a long number where it doesn't fit.
  for (const [name, metric] of Object.entries(d.slots)) {
    if (refusal(catalog, d, everything, name, metric)) wrong.push(`${name} has no room for ${metric} there. Give it another reading as well.`);
  }
  each("colours", Object.keys(catalog.colours), (key, value) => {
    const colour = screenColour(value);
    if (colour) d.colours = coloured(d.colours, key, colour);
    else wrong.push(`colours: ${key} needs six hex digits, such as FFAA00.`);
  });
  each("effects", Object.keys(catalog.effects), (key, value) => {
    if (typeof value === "boolean") d.effects = { ...d.effects, [key]: value };
    else wrong.push(`effects: ${key} is true or false.`);
  });
  if (change.rules !== undefined) {
    const reacts = ["hour", ...Object.keys(catalog.metrics).filter((m) => catalog.metrics[m].rule)];
    if (!Array.isArray(change.rules) || change.rules.length > catalog.max_rules) wrong.push(`rules must be a list of at most ${catalog.max_rules}.`);
    else {
      d.rules = change.rules.map((rule, i) => {
        if (!plain(rule)) { wrong.push(`rules[${i}] must be an object.`); return null; }
        if (!known(`rules[${i}].when`, rule.when, reacts)) return null;
        const asked = rule.colour === undefined ? rule : { ...rule, colour: screenColour(rule.colour) ?? rule.colour }, clean = tidy(catalog, asked);
        if (clean.then === "dim") delete asked.colour;
        if (Object.keys({ ...asked, ...clean }).some((k) => asked[k] !== clean[k])) wrong.push(`rules[${i}] doesn't work as it is. The nearest that does is ${JSON.stringify(clean)}.`);
        return clean;
      });
    }
  }
  for (const [part, key] of [["zone", "zone"], ["until", "until"]]) {
    if (change[part] === undefined) continue;
    if (typeof change[part] === "string" && allows(catalog, key, change[part])) d.extras = { ...d.extras, [key]: change[part] };
    else wrong.push(part === "zone" ? "zone: use a name such as Asia/Kolkata, America/New_York or UTC." : "until: use a date such as 2027-06-12, or nothing for New Year.");
  }
  if (change.picture === null) d.picture = null;
  else if (change.picture !== undefined) {
    const { size = d.picture?.size, dim = d.picture?.dim, ...rest } = plain(change.picture) ? change.picture : { nothing: 1 };
    if (!d.picture) wrong.push("picture: there is none. Only the person can choose one.");
    else if (Object.keys(rest).length || !Number.isInteger(size) || size < 24 || size > 280 || typeof dim !== "boolean") wrong.push("picture: only size (24 to 280) and dim (true or false) can change.");
    else d.picture = { ...d.picture, size, dim };
  }
  if (!wrong.length && !usable(catalog, d)) wrong.push("Those changes don't work together. Try fewer at a time.");
  return { design: d, wrong };
}

/** The open design in words an AI app can use. The picture's own data stays here. */
export function describe(catalog, state) {
  const watch = watchOf(catalog, state), { picture, ...design } = state.design, use = memoryUse(catalog, state.design, watch);
  if (picture) design.picture = Object.fromEntries(Object.entries(picture).filter(([k]) => k !== "data"));
  return {
    design, problems: warnings(catalog, state.design, watch), watch: { id: watch.id, name: watch.name },
    memory: `${Math.round(use.total / 1024)} of ${Math.round(use.limit / 1024)} KB`, saved_faces: Object.keys(state.saved),
  };
}

/** Everything there is to choose from. */
export function choices(catalog) {
  const { metrics, kinds, layouts } = catalog, labels = (of) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, v.label ?? v]));
  const wide = Object.keys(metrics).filter((m) => metrics[m].wide);
  return {
    layouts: Object.fromEntries(Object.entries(layouts).map(([k, l]) => [k, {
      label: l.label, time: { row: "digits in a row", stacked: "hours above minutes", hands: "hands" }[l.time.style],
      places: Object.fromEntries(Object.entries(l.places).map(([n, p]) => [n, p.kind + (p.wide ? ", wide" : "")])),
    }])),
    readings: Object.fromEntries(Object.entries(metrics).map(([k, m]) => [k, m.note ? `${m.label}. ${m.note}` : m.label])),
    where_readings_fit: { value: "any reading", wheel: kinds.wheel, gauge: kinds.gauge, graph: kinds.graph, only_in_wide_places: wide },
    colours: catalog.colours, digits: catalog.digits, wake: Object.fromEntries(Object.entries(catalog.wakes).map(([k, w]) => [k, w.hint])),
    effects: catalog.effects,
    rules: {
      when: { hour: "0 to 23, with is: between, than and to", ...Object.fromEntries(Object.entries(metrics).filter(([, m]) => m.rule).map(([k, m]) => [k, `${m.rule[0]} to ${m.rule[1]}${m.units ? `. ${m.units}` : ""}`])) },
      is: { above: "than", below: "than", goal: `only ${Object.keys(metrics).filter((m) => metrics[m].goal).join(", ")}`, between: "only hour" },
      then: { ...catalog.then, number: "Only that reading's number and icon" }, most: catalog.max_rules, order: "Later ones win",
    },
    ready_made_faces: labels(Object.fromEntries(Object.entries(catalog.presets).map(([k, p]) => [k, p.name]))),
    watches: Object.fromEntries(catalog.watches.map((w) => [w.id, w.name])),
  };
}

/** What people call the AI app, from what it calls itself. */
export const friendly = (who) => [[/claude/i, "Claude"], [/codex|chatgpt|openai/i, "ChatGPT"], [/gemini/i, "Gemini"]].find(([is]) => is.test(who))?.[1] ?? "Your AI app";

/**
 * Carry out one request: { text, image?, wrong? }. `app` is how the page lets us in:
 * { catalog, state(), send(type, detail), draw(view) → base64 PNG }.
 */
export async function act({ catalog, state, send, draw }, { tool, args, who }) {
  const refuse = (text) => ({ wrong: true, text });
  if (!plain(args)) return refuse("The arguments must be an object.");
  const now = async (said, view) => ({ text: `${said}${JSON.stringify(describe(catalog, state()))}`, image: await draw(view) });
  send("agent.came", { name: friendly(who) });
  /** Do it, and tell the person, with a way back if it changed the face. */
  const change = (what, type, detail, back = { type: "undo" }) => {
    const { design, watch } = state();
    send(type, detail);
    const changed = design !== state().design || watch !== state().watch;
    if (changed) send("agent.did", { what, back });
    return now(changed ? "Done. " : "That is how it was already. ");
  };
  if (tool === "options") return { text: JSON.stringify(choices(catalog)) };
  if (tool === "look") {
    const { screen = "raised", numbers = "typical", rule } = args;
    if (rule !== undefined && !state().design.rules[rule]) return refuse(`There is no reaction ${rule}. There are ${state().design.rules.length}, counted from 0.`);
    if (!["raised", "resting", "low"].includes(screen) || !["typical", "longest", "missing"].includes(numbers)) return refuse("screen is raised, resting or low; numbers is typical, longest or missing.");
    return now("", { screen: rule === undefined ? { mode: screen } : { mode: "reacting", rule: Number(rule) }, values: numbers });
  }
  // The person's hand comes first.
  if (state().tool.drag) return refuse("The person is moving something right now. Try again in a moment.");
  if (tool === "change_face") {
    const { design, wrong } = revise(catalog, state(), args);
    if (wrong.length) return refuse(`Nothing was changed.\n${wrong.join("\n")}`);
    return change("changed the face", "design.change", { design });
  }
  if (tool === "start_from") {
    // Their own faces first: one they changed and kept often has the name of the ready-made one.
    const { saved } = state(), { presets } = catalog, wanted = String(args.face), faces = [...Object.entries(saved), ...Object.entries(presets)];
    const named = (same) => faces.find(([k, d]) => same(k) || same(d.name))?.[1];
    const face = named((n) => n === wanted) ?? named((n) => n.toLowerCase() === wanted.toLowerCase());
    if (!face) return refuse(`There is no face called ${JSON.stringify(args.face)}. There are ${[...Object.keys(presets), ...Object.keys(saved)].join(", ")}.`);
    return change(`opened ${face.name}`, "design.open", { design: face });
  }
  if (tool === "save_face") {
    const { design, lost } = state(), name = design.name.trim();
    if (!nameable(design.name)) return refuse("Name the face first, with change_face.");
    send("saved.add", { design: { ...design, name } });
    send("agent.did", { what: `saved ${name}` });
    return { text: `Saved as ${name}.${state().lost.length > lost.length ? " It replaced a different face saved under that name. Tell the person: they can press Keep both to have it back." : ""}` };
  }
  if (tool === "choose_watch") {
    const watch = catalog.watches.find((w) => w.id === args.watch);
    if (!watch) return refuse(`There is no watch with the id ${JSON.stringify(args.watch)}. options lists them all.`);
    return change(`chose ${watch.name.split(" / ")[0]}`, "watch.set", { watch: watch.id }, { type: "watch.set", watch: state().watch });
  }
  if (tool === "undo") {
    if (!state().past.length) return refuse("There is nothing to undo.");
    return change("undid the last change", "undo", {}, { type: "redo" });
  }
  return refuse(`Unknown tool: ${tool}.`);
}

/**
 * Take requests from the server and answer them, one at a time. `post` sends to our server (web/api.js).
 *
 *   resting --start(), when the person uses this page--> listening --another page takes over--> resting
 *   listening --the server is gone--> retrying --> listening
 *
 * Only the page used last listens, so an AI app never changes a design nobody is looking at.
 */
export function listener(post, carryOut) {
  const page = Math.random().toString(36).slice(2);
  let mode = "resting", taking = null;
  const ask = async (path, body, options) => {
    const answer = await post(`/api/agent/${path}`, { page, ...body }, options);
    if (!answer.ok) throw new Error();
    return answer.json();
  };
  const take = () => { taking = ask("take").catch(() => {}); };
  async function listen() {
    while (mode !== "resting") {
      try {
        const latest = taking;
        await latest;
        const { call, gone } = await ask("wait");
        mode = gone && latest === taking ? "resting" : "listening";  // unless the person came back here meanwhile
        if (call) await ask("answer", { id: call.id, answer: await carryOut(call).catch(() => ({ wrong: true, text: "Something went wrong in the page. Call look to see how things stand." })) });
      } catch {
        mode = "retrying";
        await new Promise((done) => { setTimeout(done, 3000); });
        take();
      }
    }
  }
  return {
    start() {
      take();
      if (mode !== "resting") return;
      mode = "listening";
      listen();
    },
    stop() { ask("leave", {}, { keepalive: true }).catch(() => {}); },
    get mode() { return mode; },
  };
}
