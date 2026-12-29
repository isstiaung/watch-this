// The page: turns state into DOM, and clicks, drags and keys into events.
// What can happen, and when, is decided in state.js.

import { get, need, post } from "/api.js";
import { drawFace } from "/preview.js";
import { boxes, clamp, movable, outer, positionOf, problems, snap } from "/geometry.js";
import { memoryUse } from "/memory.js";
import { EVENTS, everyFace, initial, inLayout, refusal, shown, sortFaces, source, toSave, update, WAKE_FRAME_MS, watchOf } from "/state.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const { data, ...rest } = props, node = Object.assign(document.createElement(tag), rest);
  Object.assign(node.dataset, data);
  node.append(...children);
  return node;
};
const svg = (tag, attrs) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};
/** Match a parent's children to items, reusing nodes so focus and transitions survive. */
function sync(parent, items, key, create, change) {
  const old = new Map([...parent.children].map((n) => [n.dataset.key, n]));
  items.forEach((item, i) => {
    const k = key(item), node = old.get(k) ?? create(item);
    node.dataset.key = k;
    old.delete(k);
    change(node, item);
    if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] ?? null);
  });
  old.forEach((n) => n.remove());
}

$("brand").insertAdjacentHTML("beforeend", await (await fetch("/logo.svg")).text());
const catalog = await need("/api/catalog");
await Promise.all(["16px FaceText", "600 16px Rajdhani"].map((f) => document.fonts.load(f))
  .concat(document.fonts.load("16px FaceIcons", "\ue2a8")));

const test = new URLSearchParams(location.search).get("data");
let damaged = null;  // the folder of a designs file that could not be read
const loaded = test === null ? await remembered() : null;
let state = test === null ? initial(catalog, loaded, ownDesign()) : (await import("/fixtures.js")).fixture(catalog, test);

// ---- saving ----
// Faces live in a file the builder keeps, so every browser and the app share them.

let known = everyFace(sortFaces(catalog, loaded?.saved));  // the faces in the file, as far as this window knows
let fileId = loaded?.id;  // changes when the file is lost and a new one begun
let timer = null;  // a save that is waiting its turn
let sending = Promise.resolve();

/** Windows share one file, so each also remembers its own open design. Otherwise a reload could show another window's. */
function ownDesign() {
  try { return JSON.parse(sessionStorage.getItem("design")); } catch { return null; }
}
async function remembered() {
  let file = await (await get("/api/state")).json();
  if (file?.damaged) [damaged, file] = [file.damaged, null];
  // The first version kept them in the browser: bring those over once.
  try {
    const old = JSON.parse(localStorage.getItem("watch-face-builder"));
    if (!old?.design) return file;
    const set = Object.fromEntries(Object.entries(old.faces ?? {}).filter(([name]) => !file?.saved?.[name]));
    const merged = { watch: old.watch, design: old.design, ...file, saved: { ...set, ...file?.saved } };
    const answer = await post("/api/state", { ...merged, set, remove: [] });
    if (answer.ok) localStorage.removeItem("watch-face-builder");
    return merged;
  } catch {
    return file;
  }
}
function saveSoon() {
  clearTimeout(timer);
  timer = setTimeout(saveNow, 250);
}
/** One at a time, so an older save can't land after a newer one. */
function saveNow() {
  if (timer === null) return;
  clearTimeout(timer);
  timer = null;
  sending = sending.then(() => sendChanges());
}
async function sendChanges(options) {
  const sent = everyFace(state);
  let why = "The app has stopped. Start it again, and carry on in the page it opens.";
  try {
    const answer = await post("/api/state", toSave(state, known), options), { error, id } = await answer.json();
    if (answer.ok) {
      const lost = fileId && id !== fileId && Object.keys(known).length;
      known = lost ? {} : sent;
      fileId = id;
      if (lost) return sendChanges(options);  // that was a new file, so give it everything we have
      send("save.done");
      return;
    }
    why = error;
  } catch { /* the server has stopped */ }
  send("save.fail", { message: why });
  timer ??= setTimeout(saveNow, 5000);  // keep trying: it may come back
}
addEventListener("pagehide", () => {
  if (timer !== null) sendChanges({ keepalive: true });  // no time to wait for a turn
  clearTimeout(timer);
  timer = null;
});
// Another window may have added or removed faces while this one was in the background.
addEventListener("focus", async () => {
  if (test !== null || timer !== null) return;
  const file = await get("/api/state").then((r) => r.json()).catch(() => null);
  if (!file?.saved || timer !== null) return;
  const faces = sortFaces(catalog, file.saved);
  if (fileId && file.id !== fileId) {
    // A new file, begun without ours: add what it has, then save what it lacks.
    send("saved.sync", { saved: { ...faces.saved, ...state.saved }, hidden: { ...faces.hidden, ...state.hidden } });
    saveSoon();
  } else if (!Object.keys(toSave(state, known).set).length && !toSave(state, known).remove.length) {
    send("saved.sync", faces);
  } else return;
  [known, fileId] = [everyFace(faces), file.id];
});

/** Every change to the app goes through here. */
function send(type, detail = {}) {
  const before = state;
  state = update(catalog, state, { type, ...detail });
  if (state !== before) react(before);
  return state;
}
// For the console, tests and agents: builder.send("layout.set", { layout: "analog" })
window.builder = { get state() { return state; }, send, events: EVENTS, catalog, problems: () => problems(catalog, shown(state), watchOf(catalog, state)) };

let ticking = null;
function react(before) {
  const waking = state.screen.mode === "waking";
  if (waking && !ticking) ticking = setInterval(() => send("wake.tick"), WAKE_FRAME_MS);
  if (!waking && ticking) ticking = void clearInterval(ticking);
  if (test === null && ["watch", "design", "saved", "clock"].some((k) => state[k] !== before[k])) saveSoon();
  if (test === null && state.design !== before.design) {
    try { sessionStorage.setItem("design", JSON.stringify(state.design)); } catch { /* storage is off or full */ }
  }
  render(before);
}

// ---- drawing ----

const labelOf = (name) => {
  const metric = state.design.slots[name];
  return metric && metric !== "none" ? catalog.metrics[metric].label : name;
};
const thumbWatch = catalog.watches.find((w) => w.id === "fenix7x") ?? catalog.watches[0];
const TEN_TO = new Date(2026, 0, 14, 10, 9, 36);
const thumb = (canvas, design) => drawFace(canvas, catalog, {
  design, watch: thumbWatch, now: TEN_TO, screen: { mode: "raised" }, clock: "24", values: "typical",
}, 0.7);

function paint() {
  const watch = watchOf(catalog, state);
  drawFace($("dial"), catalog, { ...state, design: shown(state), watch, now: new Date() },
    Math.max(1, ($("dial").clientWidth * devicePixelRatio) / watch.size));
}

function render(before) {
  const changed = (...keys) => !before || keys.some((k) => before[k] !== state[k]);
  paint();
  if (changed("watch", "design", "tool")) renderDial();
  if (changed("watch", "design", "past", "future", "job")) renderBar();
  if (changed("design", "saved")) renderFaces();
  if (changed("design")) renderLayouts();
  if (changed("design", "palette", "watch")) renderColours();
  if (changed("design")) renderChoices();
  if (changed("watch", "design")) renderMemory();
  if (changed("job")) renderNotice();
  if (changed("lost")) renderLost();
  if (changed("trouble")) renderTrouble();
  if (changed("screen", "values", "clock", "tool")) renderSwitches();
}

// ---- top bar ----

const validName = () => /^[A-Za-z0-9][A-Za-z0-9 \-]{0,23}$/.test(state.design.name.trim());

function renderBar() {
  if ($("name").value !== state.design.name) $("name").value = state.design.name;
  $("name").ariaInvalid = String(!validName());
  $("watch").value = state.watch;
  $("watch").title = watchOf(catalog, state).name;
  $("undo").disabled = !state.past.length;
  $("redo").disabled = !state.future.length;
  const building = state.job.phase === "building" && state.job.action;
  $("export").disabled = $("simulate").disabled = !!building;
  $("export").textContent = building === "export" ? "Exporting…" : "Export";
  $("simulate").textContent = building === "simulate" ? "Opening…" : "Open in simulator";
}

const link = (textContent, ...event) => el("button", { type: "button", className: "link", textContent, onclick: () => send(...event) });

function renderNotice() {
  const { phase, action, file, message, setup } = state.job, notice = $("notice");
  notice.hidden = phase === "idle" || phase === "building";
  if (notice.hidden) return;
  notice.className = `notice ${phase}`;
  const [first, ...rest] = (message ?? "").split("\n");
  notice.replaceChildren(
    ...(phase === "failed" ? [el("strong", { textContent: first }), ...(rest.length ? [el("pre", { textContent: rest.join("\n") })] : [])]
      : action === "simulate" ? [el("strong", { textContent: "Loaded in Garmin's simulator" })]
        : [el("strong", { textContent: `${file} is in your downloads` }), el("ol", {},
          el("li", { textContent: /Mac/.test(navigator.userAgent) ? "Plug in the watch and open OpenMTP." : "Plug in the watch and open it in your file manager." }),
          el("li", { textContent: "Copy the file into GARMIN/APPS on the watch. Delete any older copy of this face there." }),
          el("li", { textContent: "Unplug it, then choose the face on the watch." }))]),
    ...(setup ? [el("a", { className: "link", href: "/setup", textContent: "Open setup" })] : []),
    link("Close", "job.dismiss"));
}

const LOST = {
  removed: (name) => [`Removed ${name}`, "Put it back"],
  left: (name) => [`${name} wasn't saved`, "Save it"],
  replaced: (name) => [`Replaced the earlier ${name}`, "Keep both"],
};
function renderLost() {
  $("lost").hidden = !state.lost.length;
  $("lost").replaceChildren(...state.lost.map(({ why, design }) => {
    const [says, offers] = LOST[why](design.name.trim() || "The last design");
    return el("p", {}, el("span", { textContent: says }), link(offers, "saved.keep", { design }));
  }), link("Close", "lost.dismiss"));
}
/** Stays until saving works again, so it can't be closed. */
function renderTrouble() {
  $("trouble").hidden = state.trouble === null;
  $("trouble").replaceChildren(el("strong", { textContent: "Your changes aren't being saved" }), el("pre", { textContent: state.trouble ?? "" }));
}

async function run(action) {
  if (!validName()) {
    $("name").focus();
    return send("job.fail", { message: "Name the face first\nUse 1 to 24 letters, numbers, spaces or dashes, starting with a letter or number." });
  }
  if (state.job.phase === "building") return;
  send("job.start", { action });
  // The face that was asked for, even if editing carries on while it builds.
  const design = { ...state.design, name: state.design.name.trim() }, { watch } = state;
  try {
    const response = await post(`/api/${action}`, { watch, design });
    if (!response.ok) {
      const { error, setup } = await response.json();
      return send("job.fail", { message: error, setup });
    }
    if (action === "simulate") return send("job.done", {});
    const file = /filename="(.+?)"/.exec(response.headers.get("Content-Disposition"))[1];
    const download = el("a", { href: URL.createObjectURL(await response.blob()), download: file });
    download.click();
    setTimeout(() => URL.revokeObjectURL(download.href), 10_000);
    send("saved.add", { design });
    send("job.done", { file });
  } catch (e) {
    send("job.fail", { message: e instanceof TypeError ? "The app has stopped\nStart it again, and carry on in the page it opens." : e.message });
  }
}

// ---- faces, layouts ----

const CROSS = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="m3 3 8 8m0-8-8 8"/></svg>';

function renderFaces() {
  const open = source(catalog, state);
  const list = (parent, kind, faces) => sync(parent, Object.entries(faces), ([key]) => key, ([key]) => {
    const face = el("div", { className: "face" }, el("button", { type: "button", onclick: () => {
      send("design.open", { design: (kind === "saved" ? state.saved : catalog.presets)[key] });
      send("wake.play");
    } }, el("canvas", { ariaHidden: "true" }), el("span")));
    if (kind === "saved") {
      face.append(el("button", { type: "button", className: "remove", innerHTML: CROSS, ariaLabel: `Remove ${key}`, title: "Remove from this list", onclick: () => send("saved.remove", { name: key }) }));
    }
    return face;
  }, (face, [key, design]) => {
    const [button] = face.children;
    button.ariaPressed = String(open?.kind === kind && open.key === key);
    if (face.design === design) return;
    face.design = design;
    button.lastChild.textContent = design.name;
    face.ready = false;
    seen.unobserve(face);
    seen.observe(face);
  });
  list($("presets"), "preset", catalog.presets);
  list($("faces"), "saved", state.saved);
  $("yours").hidden = !Object.keys(state.saved).length;
}
// Thumbnails are drawn when they scroll into view, so a long list stays quick.
const seen = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting || target.ready) continue;
    target.ready = true;
    thumb(target.querySelector("canvas"), target.design);
  }
}, { rootMargin: "200px" });

function renderLayouts() {
  const trying = state.trying ?? state.design;
  sync($("layouts"), Object.entries(catalog.layouts), ([key]) => key, ([key, l]) => el("button", {
    type: "button", onclick: () => send("layout.set", { layout: key }),
  }, el("canvas", { ariaHidden: "true" }), el("span", { textContent: l.label })), (button, [key]) => {
    button.ariaPressed = String(key === state.design.layout);
    thumb(button.firstChild, key === state.design.layout ? state.design : inLayout(catalog, state.design, key, trying));
  });
}

// ---- the dial: callouts, spots, dragging ----

const REASONS = { watch: "not on this watch", long: "too long for this spot" };

/** A menu of what a place can show. */
function fillMenu(select, name) {
  const { design } = state, watch = watchOf(catalog, state), kind = catalog.layouts[design.layout].places[name].kind;
  const options = ["none", ...catalog.kinds[kind]].map((metric) => {
    const why = REASONS[refusal(catalog, design, watch, name, metric)];
    return { metric, why, text: catalog.metrics[metric].label + (why ? ` (${why})` : "") };
  });
  const shape = JSON.stringify(options);
  if (select.shape !== shape) {
    select.shape = shape;
    select.replaceChildren(...options.map(({ metric, why, text }) => {
      const { icon } = catalog.metrics[metric];
      return el("option", { value: metric, textContent: text, disabled: !!why, data: metric === "vo2" ? { icon: "O2", words: "" } : { icon: icon || "" } });
    }));
  }
  select.value = design.slots[name];
  select.title = catalog.metrics[design.slots[name]].note ?? catalog.metrics[design.slots[name]].label;
}
const menu = (name) => el("select", { onchange: (e) => send("slot.set", { name, metric: e.target.value }) });

/** Light up a place's callout, line and spot together. */
function point(name, active) {
  for (const node of document.querySelectorAll(`[data-place="${CSS.escape(name)}"]`)) node.classList.toggle("active", active);
}
const pointing = (name) => ({ onpointerenter: () => point(name, true), onpointerleave: () => point(name, false) });
const focusing = (node, name) => {
  node.addEventListener("focusin", () => point(name, true));
  node.addEventListener("focusout", () => point(name, false));
  return node;
};

function renderDial() {
  const design = shown(state), watch = watchOf(catalog, state), arrange = state.tool.mode === "arrange";
  const drag = arrange ? state.tool.drag : null, places = Object.keys(catalog.layouts[design.layout].places);
  const all = boxes(catalog, design, watch), found = problems(catalog, design, watch), clashing = new Set(found.flatMap((p) => p.parts));
  document.body.toggleAttribute("data-dragging", !!drag);

  sync($("spots"), arrange ? movable(catalog, design) : places, (n) => `${state.tool.mode}:${n}`,
    (n) => (arrange ? handle(n) : focusing(el("label", { className: "spot", data: { place: n }, ...pointing(n) }, menu(n)), n)),
    (node, n) => {
      const box = all[n], o = outer(box), pct = (v) => `${(v / watch.size) * 100}%`;
      Object.assign(node.style, { left: pct(o.l), top: pct(o.t), width: pct(o.r - o.l), height: pct(o.b - o.t) });
      node.classList.toggle("round", !!box.round);
      node.classList.toggle("empty", !!box.empty);
      if (arrange) {
        node.ariaPressed = String(state.tool.selected === n);
        node.classList.toggle("clash", clashing.has(n));
        node.ariaLabel = `Move ${labelOf(n)}`;
      } else {
        fillMenu(node.firstChild, n);
        node.firstChild.ariaLabel = `${n}: ${labelOf(n)}`;
      }
    });

  sync($("callouts"), places, (n) => `${design.layout}:${n}`,
    (n) => focusing(el("label", { className: "callout pick", data: { place: n }, ...pointing(n) },
      el("span", { className: "place", textContent: n }), el("span", { className: "glyph", ariaHidden: "true" }), menu(n)), n),
    (node, n) => {
      const metric = design.slots[n], off = metric === "none" || !watch.metrics.includes(metric), glyph = node.children[1];
      fillMenu(node.lastChild, n);
      node.lastChild.ariaLabel = n;
      node.classList.toggle("off", off);
      glyph.textContent = metric === "vo2" ? "O2" : catalog.metrics[metric].icon;
      glyph.classList.toggle("words", metric === "vo2");
    });
  if (!drag) arrangeCallouts(all);
  drawLeads(all);

  $("guides").replaceChildren(...(drag ? [
    ...(drag.guides.x !== undefined ? [svg("line", { x1: drag.guides.x, x2: drag.guides.x, y1: 0, y2: 280 })] : []),
    ...(drag.guides.y !== undefined ? [svg("line", { y1: drag.guides.y, y2: drag.guides.y, x1: 0, x2: 280 })] : []),
  ] : []));

  const unavailable = [...new Set(Object.values(design.slots))].filter((m) => m !== "none" && !watch.metrics.includes(m));
  $("warnings").replaceChildren(...[
    ...found.map(({ parts: [a, b] }) => (b ? `${labelOf(a)} overlaps ${labelOf(b)}` : `${labelOf(a)} runs off the edge`)),
    ...unavailable.map((m) => `${catalog.metrics[m].label} isn't on this watch, so it's left off`),
  ].map((textContent) => el("li", { textContent })));

  const { selected } = state.tool, moved = Object.keys(state.design.moves);
  $("hint").textContent = arrange ? `Drag anything. Arrow keys nudge it, ${/Mac/.test(navigator.userAgent) ? "Option" : "Alt"} stops it snapping.` : "Click a number on the dial, or its label beside it.";
  $("put-back").hidden = !arrange || !selected || !moved.includes(selected);
  $("put-back").textContent = `Put ${labelOf(selected ?? "")} back`;
  $("put-all-back").hidden = !moved.length || (arrange && moved.length === 1 && moved[0] === selected);
}

/** Place callouts level with their spots, on the nearer side, without touching. */
function arrangeCallouts(all) {
  const bench = $("bench"), room = bench.parentElement.clientWidth - 40;
  // Larger text needs larger callouts, further apart.
  const text = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16, gap = 50 * text, half = 20 * text;
  const beside = room >= 640 * text, callout = Math.round(176 * text);
  bench.classList.toggle("stacked", !beside);
  const free = document.documentElement.clientHeight - 64 - 270;
  const width = Math.round(beside ? Math.min(room - 2 * (callout + 20), Math.max(340, Math.min(540, free))) : Math.min(room, 420));
  bench.style.setProperty("--case", `${width}px`);
  bench.style.setProperty("--callout", `${callout}px`);
  if (!beside) return;
  const size = watchOf(catalog, state).size, dial = $("dial").getBoundingClientRect(), frame = bench.getBoundingClientRect();
  const nodes = [...$("callouts").children].map((node) => {
    const b = all[node.dataset.place], x = (b.l + b.r) / 2 / size;
    return { node, side: Math.abs(x - 0.5) < 0.08 ? null : x < 0.5 ? "left" : "right", y: dial.top - frame.top + ((b.t + b.b) / 2 / size) * dial.height };
  }).sort((a, b) => a.y - b.y);
  // Centred parts go to whichever side has fewer.
  const count = (side) => nodes.filter((n) => n.side === side).length;
  for (const n of nodes) n.side ??= count("left") <= count("right") ? "left" : "right";
  for (const side of ["left", "right"]) {
    const column = nodes.filter((n) => n.side === side);
    column.forEach((n, i) => { if (i) n.y = Math.max(n.y, column[i - 1].y + gap); });
    const spill = column.length ? Math.max(0, column.at(-1).y + half - frame.height) : 0;
    column.reverse().forEach((n, i) => { n.y = Math.min(n.y - (i ? 0 : spill), i ? column[i - 1].y - gap : Infinity); });
    for (const n of column) {
      n.node.dataset.side = side;
      n.node.style.top = `${Math.round(n.y - half)}px`;
    }
  }
}

/** Leader lines: callout to case always, and on to the spot while it is active. */
function drawLeads(all) {
  const bench = $("bench");
  if (bench.classList.contains("stacked")) return;
  const frame = bench.getBoundingClientRect(), dial = $("dial").getBoundingClientRect(), hull = $("case").getBoundingClientRect();
  const size = watchOf(catalog, state).size, k = dial.width / size;
  const cx = hull.left - frame.left + hull.width / 2, cy = hull.top - frame.top + hull.height / 2, R = hull.width / 2 + 3;
  sync($("leads"), [...$("callouts").children], (n) => n.dataset.key, (n) => {
    const group = svg("g", { "data-place": n.dataset.place });
    group.append(svg("path", { class: "run" }), svg("path", { class: "reach" }));
    return group;
  }, (group, callout) => {
    const b = outer(all[callout.dataset.place]), left = callout.dataset.side === "left", dir = left ? 1 : -1;
    const from = callout.getBoundingClientRect(), y0 = from.top - frame.top + from.height / 2;
    const x0 = (left ? from.right : from.left) - frame.left;
    const y1 = dial.top - frame.top + ((b.t + b.b) / 2) * k, x2 = dial.left - frame.left + (left ? b.l : b.r) * k - dir * 5;
    const x1 = cx - dir * Math.sqrt(Math.max(0, R * R - (y1 - cy) ** 2));
    group.children[0].setAttribute("d", `M${x0} ${y0}h${dir * 12}L${x1} ${y1}`);
    group.children[1].setAttribute("d", `M${x1} ${y1}L${x2} ${y1}`);
  });
}

function handle(name) {
  let grab = null;
  const toDial = (e) => {
    const r = $("dial").getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 280, ((e.clientY - r.top) / r.height) * 280];
  };
  return el("button", {
    type: "button", className: "spot", data: { place: name }, ...pointing(name),
    onpointerdown(e) {
      if (!e.isPrimary || e.button) return;
      this.setPointerCapture(e.pointerId);
      const [x, y] = toDial(e), [px, py] = positionOf(catalog, state.design, name);
      grab = [px - x, py - y];
      send("drag.start", { name });
    },
    onpointermove(e) {
      if (!e.isPrimary || !grab || !state.tool.drag) return;
      const [x, y] = toDial(e), at = clamp([x + grab[0], y + grab[1]]);
      send("drag.move", e.altKey ? { at } : snap(catalog, state.design, name, at));
    },
    onpointerup() { grab = null; send("drag.end"); },
    onlostpointercapture() { grab = null; send("drag.cancel"); },
    onfocus: () => send("part.select", { name }),
    onkeydown(e) {
      const step = e.shiftKey ? 10 : 1;
      const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!by) return;
      e.preventDefault();
      send("part.nudge", { dx: by[0], dy: by[1] });
    },
  });
}

// ---- inspector ----

const LEVELS = ["00", "55", "AA", "FF"];
const isBright = (c) => /^(00|FF){3}$/.test(c);
/** The other colours a watch can show, in columns by hue, light to dark. */
const HUES = (() => {
  const columns = Array.from({ length: 13 }, () => []);
  for (const c of LEVELS.flatMap((r) => LEVELS.flatMap((g) => LEVELS.map((b) => r + g + b)))) {
    if (isBright(c)) continue;
    const [r, g, b] = c.match(/../g).map((v) => parseInt(v, 16)), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const hue = !d ? null : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    columns[hue === null ? 12 : Math.round(hue * 2) % 12].push([r * 0.3 + g * 0.59 + b * 0.11, c]);
  }
  return columns.map((column) => column.sort(([a], [b]) => b - a).map(([, c]) => c));
})();
const BRIGHT = ["FFFFFF", "FFFF00", "00FF00", "FF0000", "0000FF", "00FFFF", "FF00FF"];

function renderColours() {
  const { colours } = state.design, { palette } = state;
  sync($("colours"), Object.entries(catalog.colours), ([key]) => key, ([key, label]) => el("button", {
    type: "button", data: { colour: key }, onclick: () => send("palette.toggle", { key }),
  }, el("i"), label), (button, [key]) => {
    button.firstChild.style.background = `#${colours[key]}`;
    button.ariaExpanded = String(palette === key);
  });
  $("palette").hidden = !palette;
  if (!palette) return;
  if (!$("palette").firstChild) {
    const swatch = (c) => {
      const button = el("button", { type: "button", title: `#${c}`, ariaLabel: `#${c}`, data: { value: c }, onclick: () => send("colour.set", { key: state.palette, colour: c }) });
      button.style.background = `#${c}`;
      return button;
    };
    $("palette").append(
      el("p", { textContent: "Bright on every watch" }), el("div", { className: "swatches bright" }, ...BRIGHT.map(swatch)),
      el("p"), el("div", { className: "swatches" }, ...HUES.map((column) => el("div", {}, ...column.map(swatch)))));
  }
  $("palette").children[2].textContent = watchOf(catalog, state).screen === "mip" ? "Duller on this watch than here" : "Softer shades";
  for (const b of $("palette").querySelectorAll("button")) b.ariaPressed = String(b.dataset.value === colours[palette]);
}

function renderChoices() {
  const { wake, effects, layout } = state.design, { style } = catalog.layouts[layout].time;
  sync($("wakes"), Object.entries(catalog.wakes), ([key]) => key, ([key, w]) => el("button", {
    type: "button", textContent: w.label, onclick: () => { send("wake.set", { wake: key }); send("wake.play"); },
  }), (button, [key]) => { button.ariaPressed = String(key === wake); });
  $("wake-hint").textContent = catalog.wakes[wake].hint;
  $("replay").hidden = wake === "none";
  sync($("effects"), Object.entries(catalog.effects).filter(([key]) => catalog.effect_styles[key]?.includes(style) ?? true),
    ([key]) => key, ([key, label]) => el("label", {}, label, el("input", {
      type: "checkbox", role: "switch", onchange: (e) => send("effect.set", { key, on: e.target.checked }),
    })), (label, [key]) => { label.lastChild.checked = effects[key]; });
}

const kb = (bytes) => (bytes / 1024).toFixed(1);
function renderMemory() {
  const use = memoryUse(catalog, state.design, watchOf(catalog, state)), bar = $("memory").querySelector(".memory-bar");
  const parts = [use.engine, use.layout, use.data], total = `About ${Math.round(use.total / 1024)} of ${Math.round(use.limit / 1024)} KB`;
  sync(bar, parts.map((bytes, i) => ({ bytes, i })), ({ i }) => String(i), () => el("i"), (node, { bytes }) => { node.style.width = `${(bytes / use.limit) * 100}%`; });
  bar.ariaLabel = total;
  $("memory").querySelector(".memory-total").textContent = total;
  $("memory").querySelector(".memory-parts").textContent = `Engine ${kb(use.engine)} KB, this layout ${kb(use.layout)} KB, your data ${kb(use.data)} KB`;
}

function renderSwitches() {
  const press = (field, value) => {
    for (const b of document.querySelectorAll(`[data-${field}]`)) b.ariaPressed = String(b.dataset[field] === value);
  };
  press("tool", state.tool.mode);
  press("screen", state.screen.mode === "waking" ? "raised" : state.screen.mode);
  press("values", state.values);
  press("clock", state.clock);
}

// ---- events ----

const families = {};
for (const w of catalog.watches) (families[w.name.split(" ")[0]] ??= []).push(w);
for (const [family, options] of Object.entries(families)) {
  const parent = options.length > 1 ? $("watch").appendChild(el("optgroup", { label: family })) : $("watch");
  parent.append(...options.map((w) => el("option", { value: w.id, textContent: w.name })));
}
$("watch").onchange = (e) => send("watch.set", { watch: e.target.value });
$("name").oninput = (e) => send("design.rename", { name: e.target.value });
$("name").onkeydown = (e) => { if (e.key === "Enter") e.target.blur(); };
$("undo").onclick = () => send("undo");
$("redo").onclick = () => send("redo");
$("export").onclick = () => run("export");
$("simulate").onclick = () => run("simulate");
$("replay").onclick = () => send("wake.play");
$("put-back").onclick = () => send("part.reset", { name: state.tool.selected });
$("put-all-back").onclick = () => send("parts.reset");
for (const b of document.querySelectorAll("[data-tool]")) b.onclick = () => send("tool.set", { mode: b.dataset.tool });
for (const b of document.querySelectorAll("[data-screen]")) b.onclick = () => send("screen.set", { mode: b.dataset.screen });
for (const b of document.querySelectorAll("[data-values]")) b.onclick = () => send("values.set", { values: b.dataset.values });
for (const b of document.querySelectorAll("[data-clock]")) b.onclick = () => send("clock.set", { clock: b.dataset.clock });

addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && e.target !== $("name")) {
    e.preventDefault();
    send(e.shiftKey ? "redo" : "undo");
  } else if (e.key === "Escape") {
    if (state.tool.drag) send("drag.cancel");
    else if (!["idle", "building"].includes(state.job.phase)) send("job.dismiss");
    else if (state.lost.length) send("lost.dismiss");
    else if (state.palette) send("palette.toggle", { key: state.palette });
    else if (state.tool.mode === "arrange") send("tool.set", { mode: "data" });
  }
});

render(null);
if (damaged) send("job.fail", { message: `Your saved faces couldn't be read\nThe damaged file is kept in ${damaged}. New faces go in a fresh one.` });
// On the next frame, because moving the callouts changes the sizes being observed.
new ResizeObserver(() => requestAnimationFrame(() => { renderDial(); paint(); })).observe(document.querySelector(".stage"));
setInterval(() => { if (state.screen.mode !== "waking" && !document.hidden) paint(); }, 1000);
