// Test data for ?data=<name>: the awkward cases real use produces. Nothing here
// is saved, so opening one never touches your own faces.

import { initial, update } from "/state.js";

const LONG = "Aleksandra Night Shift 2"; // 24 characters, the longest name allowed
const COMPILER = "The Garmin compiler failed:\nERROR: fenix6xpro: /source/parts/graph.mc:71,12: Cannot find symbol ':getStressHistory' on type '$.Toybox.SensorHistory'.\nERROR: fenix6xpro: /source/Layout.mc:9,8: Undefined symbol 'Graph' detected.";

const cases = {
  demo: (c, s) => s,
  worst: (c, s) => {
    const longest = [...c.watches].sort((a, b) => b.name.length - a.name.length)[0];
    const face = { ...c.presets.lcd_classic, name: LONG };
    const names = [LONG, "Jo", "Wiśniewska Kowalczyk Run", "x", "Half Marathon Taper Week", "Night Shift Night Shift"];
    s = { ...s, watch: longest.id, design: face, values: "longest", clock: "24", saved: {} };
    names.forEach((name, i) => { s.saved[name] = { ...Object.values(c.presets)[i], name }; });
    // Everything dragged into one corner, and a build that failed at length.
    s = update(c, s, { type: "tool.set", mode: "arrange" });
    s = { ...s, design: { ...s.design, moves: { "Row 1 left": [60, 60], "Row 1 right": [120, 118], Bottom: [262, 262] } } };
    return { ...s, job: { phase: "failed", message: COMPILER } };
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
