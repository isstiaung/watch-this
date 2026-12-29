// Test data for ?data=<name>: the awkward cases real use produces. Nothing here
// is saved, so opening one never touches your own faces.

import { initial, update } from "/state.js";

const LONG = "Aleksandra Night Shift 2"; // 24 characters, the longest name allowed
const LONGEST = (list, by) => [...list].sort((a, b) => by(b).length - by(a).length)[0];
/** A banner, far wider than it is tall, in a colour that hides numbers. */
function banner() {
  const canvas = Object.assign(document.createElement("canvas"), { width: 400, height: 60 }), g = canvas.getContext("2d");
  g.fillStyle = "#ffe9a8";
  g.fillRect(0, 0, 400, 60);
  return { data: canvas.toDataURL(), wide: 400, high: 60, size: 280, x: 140, y: 140, dim: false };
}
const COMPILER = "The Garmin compiler failed:\nERROR: fenix6xpro: /source/parts/graph.mc:71,12: Cannot find symbol ':getStressHistory' on type '$.Toybox.SensorHistory'.\nERROR: fenix6xpro: /source/Layout.mc:9,8: Undefined symbol 'Graph' detected.";

const cases = {
  demo: (c, s) => s,
  worst: (c, s) => {
    const longest = LONGEST(c.watches, (w) => w.name), reacts = Object.keys(c.metrics).filter((m) => c.metrics[m].rule);
    const wordy = LONGEST(reacts, (m) => c.metrics[m].label), [low, high] = c.metrics[wordy].rule;
    const rules = [
      { when: wordy, is: "above", than: high, then: "frame", colour: "FF0000" }, { when: wordy, is: "below", than: low, then: "number", colour: "FFFFFF" },
      { when: "steps", is: "goal", then: "face", colour: "000000" }, { when: "steps", is: "above", than: c.metrics.steps.rule[1], then: "time", colour: "00FF00" },
      { when: "hour", is: "between", than: 22, to: 6, then: "dim" }, { when: "hour", is: "between", than: 0, to: 23, then: "frame", colour: "5555FF" }];
    const face = { ...c.presets.lcd_classic, name: LONG, rules, picture: banner(), extras: { zone: LONGEST(Object.keys(c.zones), (z) => z.split("/").slice(1).join(", ")), until: "" } };
    const [first, second] = Object.keys(c.layouts[face.layout].places).filter((n) => c.layouts[face.layout].places[n].wide);
    face.slots = { ...face.slots, [first]: "zone", ...(second ? { [second]: "countdown" } : {}) };
    const names = [LONG, "Jo", "Wiśniewska Kowalczyk Run", "x", "Half Marathon Taper Week", "Night Shift Night Shift"];
    s = { ...s, watch: longest.id, design: face, values: "longest", clock: "24", saved: {} };
    names.forEach((name, i) => { s.saved[name] = { ...Object.values(c.presets)[i], name }; });
    // Everything dragged into one corner, and a build that failed at length.
    s = update(c, s, { type: "tool.set", mode: "arrange" });
    s = { ...s, design: { ...s.design, moves: { "Row 1 left": [60, 60], "Row 1 right": [120, 118], Bottom: [262, 262] } } };
    return { ...s, job: { phase: "failed", message: COMPILER } };
  },
  notices: (c, s) => {
    const lost = ["removed", "left", "replaced"].map((why, i) => ({ why, design: { ...Object.values(c.presets)[i], name: i ? LONG : "Jo" } }));
    return { ...s, lost, job: { phase: "done", action: "store", file: `${LONG.replaceAll(" ", "_")}.iq` },
      save: { phase: "waiting", why: "/Users/aleksandra.wisniewska-kowalczyk/Library/Application Support/Watch This can't be written to: No space left on device." },
      agent: { name: "Your AI app", did: { what: `opened ${LONG}`, back: { type: "undo" } } } };
  },
  empty: (c, s) => ({ ...s, saved: {}, design: { ...s.design, name: "", slots: Object.fromEntries(Object.keys(s.design.slots).map((k) => [k, "none"])) } }),
  one: (c, s) => ({ ...s, saved: { Jo: { ...c.presets.pulse, name: "Jo" } }, design: { ...c.presets.pulse, name: "Jo" }, job: { phase: "done", action: "export", file: "Jo.prg" } }),
  many: (c, s) => {
    const all = Object.values(c.presets);
    return { ...s, saved: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`Face ${i + 1}`, { ...all[i % all.length], name: `Face ${i + 1}` }])) };
  },
};

export function fixture(catalog, name) {
  const pick = cases[name] ? name : "demo";
  document.body.append(Object.assign(document.createElement("nav"), {
    className: "fixtures", ariaLabel: "Test data",
    innerHTML: Object.keys(cases).map((k) => `<a href="?data=${k}"${k === pick ? ' aria-current="true"' : ""}>${k}</a>`).join(""),
  }));
  return cases[pick](catalog, initial(catalog, null));
}
