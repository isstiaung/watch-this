// The page: turns state into DOM, and clicks, drags and keys into events.
// What can happen, and when, is decided in state.js.

import { act, listener } from "/agent.js";
import { get, need, post } from "/api.js";
import { pictures } from "/pictures.js";
import { drawFace } from "/preview.js";
import { saver } from "/saving.js";
import { boxes, clamp, labelOf, movable, movedParts, outer, pictureBox, positionOf, problems, snap, warnings } from "/geometry.js";
import { memoryUse } from "/memory.js";
import { EVENTS, initial, inLayout, nameable, refusal, shown, source, update, usable, WAKE_FRAME_MS, watchOf } from "/state.js";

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

const test = new URLSearchParams(location.search).get("data");
// Asked for together, because each answer takes a moment.
const [logo, catalog, file, toPaste] = await Promise.all([fetch("/logo.svg").then((r) => r.text()), need("/api/catalog"),
  test === null ? get("/api/state").then((r) => r.json()) : null, get("/api/agent/connect").then((r) => r.json())]);
$("brand").insertAdjacentHTML("beforeend", logo);
await Promise.all(["16px FaceText", "600 16px Rajdhani"].map((f) => document.fonts.load(f))
  .concat(document.fonts.load("16px FaceIcons", "\ue2a8")));

/** Windows share one file, so each also remembers its own open design. Otherwise a reload could show another window's. */
function ownDesign() {
  try { return JSON.parse(sessionStorage.getItem("design")); } catch { return null; }
}
const loaded = file?.damaged ? null : file;
let state = test === null ? initial(catalog, loaded, ownDesign()) : (await import("/fixtures.js")).fixture(catalog, test);

const keep = test === null ? saver({ catalog, file: loaded, state: () => state, send, get, post }) : null;
if (keep) {
  addEventListener("pagehide", () => keep.leaving());
  addEventListener("focus", () => keep.look());
  addEventListener("beforeunload", (e) => { if (state.save.why) e.preventDefault(); });  // closing now would lose something
}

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
  if (keep && ["watch", "design", "saved", "clock"].some((k) => state[k] !== before[k])) keep.soon();
  if (keep && state.design !== before.design) {
    try { sessionStorage.setItem("design", JSON.stringify(state.design)); } catch { /* storage is off or full */ }
  }
  render(before);
}

// ---- drawing ----

const shop = pictures(async (picture, watch) => {
  const answer = await post("/api/picture", { picture, watch: watch.id });
  return answer.ok ? createImageBitmap(await answer.blob()) : null;
});
const pictureOf = (design, watch, again) => (design.picture ? shop.of(design.picture, watch, pictureBox(design, watch), again) : null);

const label = (name) => labelOf(catalog, state.design, name);
const thumbWatch = catalog.watches.find((w) => w.id === "fenix7x") ?? catalog.watches[0];
const TEN_TO = new Date(2026, 0, 14, 10, 9, 36);
/** A small drawing of a face. A canvas shows only the last one it was asked for. */
function thumb(canvas, design) {
  canvas.face = design;
  const picture = pictureOf(design, thumbWatch, () => { if (canvas.face === design) thumb(canvas, design); });
  drawFace(canvas, catalog, { design, watch: thumbWatch, now: TEN_TO, screen: { mode: "raised" }, clock: "24", values: "typical", picture }, 0.7);
}

function paint() {
  const watch = watchOf(catalog, state), design = shown(state);
  drawFace($("dial"), catalog, { ...state, design, watch, now: new Date(), picture: pictureOf(design, watch, paint) },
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
  if (changed("design")) renderExtras();
  if (changed("design")) renderPicture();
  if (changed("design", "screen", "palette", "watch")) renderRules();
  if (changed("watch", "design")) renderMemory();
  if (changed("job")) renderNotice();
  if (changed("lost")) renderLost();
  if (changed("save")) renderTrouble();
  if (changed("agent")) renderAgent();
  if (changed("agent", "ai")) renderConnect();
  if (changed("screen", "values", "clock", "tool")) renderSwitches();
}

// ---- top bar ----

const validName = () => nameable(state.design.name);

function renderBar() {
  if ($("name").value !== state.design.name) $("name").value = state.design.name;
  $("name").ariaInvalid = String(!validName());
  $("watch").value = state.watch;
  $("watch").title = watchOf(catalog, state).name;
  $("undo").disabled = !state.past.length;
  $("redo").disabled = !state.future.length;
  const building = state.job.phase === "building" && state.job.action;
  $("export").disabled = $("more").disabled = $("simulate").disabled = !!building;
  $("export").textContent = building && building !== "simulate" ? "Exporting…" : "Export";
  $("simulate").textContent = building === "simulate" ? "Opening…" : "Open in simulator";
}

const link = (textContent, ...event) => el("button", { type: "button", className: "link", textContent, onclick: () => send(...event) });

const away = (href, textContent) => el("a", { href, textContent, target: "_blank", rel: "noreferrer" });
/** What to do with each kind of file. */
const NEXT = {
  export: () => [
    /Mac/.test(navigator.userAgent) ? "Plug in the watch and open OpenMTP." : "Plug in the watch and open it in your file manager.",
    "Copy the file into GARMIN/APPS on the watch. Delete any older copy of this face there.",
    "Unplug it, then choose the face on the watch."],
  store: () => [
    ["Open ", away("https://apps.garmin.com/developer/upload", "Garmin's upload page"), " and sign in with the account your watch uses."],
    "Choose the file and tick Beta App, so that only you can see it. Fill in the rest and submit it.",
    "On your phone, open the face's page at apps.garmin.com, signed in with the same account, and install it."],
  share: () => ["Send the file to a friend.", "They choose Open a shared face, under the presets."],
};

function renderNotice() {
  const { phase, action, file, message, setup } = state.job, notice = $("notice");
  notice.hidden = phase === "idle" || phase === "building";
  if (notice.hidden) return;
  notice.className = `notice ${phase}`;
  const [first, ...rest] = (message ?? "").split("\n");
  notice.replaceChildren(
    ...(phase === "failed" ? [el("strong", { textContent: first }), ...(rest.length ? [el("pre", { textContent: rest.join("\n") })] : [])]
      : action === "simulate" ? [el("strong", { textContent: "Loaded in Garmin's simulator" })]
        : [el("strong", { textContent: `${file} is in your downloads` }), el("ol", {}, ...NEXT[action]().map((step) => el("li", {}, ...[step].flat())))]),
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
  const { why } = state.save;
  $("trouble").hidden = why === null;
  $("trouble").replaceChildren(el("strong", { textContent: "Your changes aren't being saved" }), el("pre", { textContent: why ?? "" }));
}

function renderAgent() {
  const { name, did } = state.agent;
  $("agent").hidden = !did;
  if (!did) return;
  const { type, ...detail } = did.back ?? {};
  $("agent").replaceChildren(el("strong", { textContent: `${name} ${did.what}` }), ...(type ? [link("Undo", type, detail)] : []), link("Close", "agent.dismiss"));
}

/** Hand the page's own file, or one from the server, to the browser's downloads. */
function save(blob, name) {
  const download = el("a", { href: URL.createObjectURL(blob), download: name });
  download.click();
  setTimeout(() => URL.revokeObjectURL(download.href), 10_000);
}
const STOPPED = "The app has stopped\nStart it again, and carry on in the page it opens.";

/** Open a face someone sent. The server checks it as strictly as one it is about to build. */
async function openShared(file) {
  if (state.job.phase === "building") return;
  const refuse = (why) => send("job.fail", { message: `${file.name} can't be opened\n${why}` });
  let design;
  try {
    if (file.size > 20_000 + 2 * catalog.max_picture) throw new Error();
    ({ design } = JSON.parse(await file.text()));
    if (!design) throw new Error();
  } catch { return refuse("It isn't a face saved with Share this face."); }
  try {
    const answer = await post("/api/check", { design }), checked = await answer.json(), fine = answer.ok && usable(catalog, checked);
    if (!fine) return refuse(`${checked.error ?? "It uses something this version doesn't have."} It may come from a newer version.`);
    send("job.dismiss");
    send("design.open", { design: fine });
    send("wake.play");
  } catch { send("job.fail", { message: STOPPED }); }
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
    if (action === "share") {
      const file = `${design.name.replaceAll(" ", "_")}.json`;
      save(new Blob([JSON.stringify({ about: `A watch face made with ${document.title}`, design }, null, 1)], { type: "application/json" }), file);
      return send("job.done", { file });
    }
    const response = await post(`/api/${action}`, { watch, design });
    if (!response.ok) {
      const { error, setup } = await response.json();
      return send("job.fail", { message: error, setup });
    }
    if (action === "simulate") return send("job.done", {});
    const file = /filename="(.+?)"/.exec(response.headers.get("Content-Disposition"))[1];
    save(await response.blob(), file);
    send("saved.add", { design });
    send("job.done", { file });
  } catch (e) {
    send("job.fail", { message: e instanceof TypeError ? STOPPED : e.message });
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

/** Fill a menu of metrics under their headings, unless it already offers exactly these. */
function grouped(select, options, option) {
  const shape = JSON.stringify(options);
  if (select.shape === shape) return;
  select.shape = shape;
  const groups = Map.groupBy(options, ({ metric }) => catalog.metrics[metric]?.group);
  select.replaceChildren(...[...groups].flatMap(([label, list]) => (label ? el("optgroup", { label }, ...list.map(option)) : list.map(option))));
}

/** A menu of what a place can show. */
function fillMenu(select, name) {
  const { design } = state, watch = watchOf(catalog, state), kind = catalog.layouts[design.layout].places[name].kind;
  const options = ["none", ...catalog.kinds[kind]].map((metric) => {
    const why = REASONS[refusal(catalog, design, watch, name, metric)];
    return { metric, why, text: catalog.metrics[metric].label + (why ? ` (${why})` : "") };
  });
  grouped(select, options, ({ metric, why, text }) => {
    const { icon } = catalog.metrics[metric];
    return el("option", { value: metric, textContent: text, disabled: !!why, data: metric === "vo2" ? { icon: "O2", words: "" } : { icon: icon || "" } });
  });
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
  const all = boxes(catalog, design, watch);
  if (design.picture) {
    const { l, t, w, h } = pictureBox(design, watch);
    all.Picture = { l, t, r: l + w, b: t + h };
  }
  const found = problems(catalog, design, watch), clashing = new Set(found.flatMap((p) => p.parts));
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
        node.ariaLabel = `Move ${label(n)}`;
      } else {
        fillMenu(node.firstChild, n);
        node.firstChild.ariaLabel = `${n}: ${label(n)}`;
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

  const wrong = warnings(catalog, design, watch);
  // In the hint's place, which keeps its size: a dial that moves under the pointer changes what overlaps, and flickers.
  // The dial outlines every part that overlaps, so the first is enough here.
  $("warnings").textContent = wrong.length > 1 ? `${wrong[0]}, and ${wrong.length - 1} more` : wrong[0] ?? "";
  $("warnings").title = wrong.join("\n");

  const { selected } = state.tool, moved = movedParts(state.design);
  $("hint").textContent = arrange ? `Drag anything. Arrow keys nudge it, ${/Mac/.test(navigator.userAgent) ? "Option" : "Alt"} stops it snapping.` : "Click a number on the dial, or its label beside it.";
  $("put-back").hidden = !arrange || !selected || !moved.includes(selected);
  $("put-back").textContent = `Put ${label(selected ?? "")} back`;
  $("put-all-back").hidden = !moved.length || (arrange && moved.length === 1 && moved[0] === selected);
}

/** In a narrow window the callouts are a list under the dial instead. The stylesheet decides. */
const stacked = () => getComputedStyle($("callouts")).position === "static";
/** Place callouts level with their spots, on the nearer side, without touching. */
function arrangeCallouts(all) {
  if (stacked()) return;
  // Larger text needs larger callouts, further apart.
  const bench = $("bench"), text = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16, gap = 50 * text, half = 20 * text;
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
  if (stacked()) return;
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
      send("drag.start", { name, hold: [px - x, py - y] });
    },
    onpointermove(e) {
      const { drag } = state.tool;
      if (!e.isPrimary || drag?.name !== name) return;
      const [x, y] = toDial(e), at = clamp([x + drag.hold[0], y + drag.hold[1]]);
      send("drag.move", e.altKey ? { at } : snap(catalog, state.design, name, at));
    },
    onpointerup: () => send("drag.end"),
    onlostpointercapture: () => send("drag.cancel"),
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
  const { colours } = state.design, { palette } = state, rule = state.design.rules[palette?.rule];
  sync($("colours"), Object.entries(catalog.colours), ([key]) => key, ([key, label]) => el("button", {
    type: "button", data: { colour: key }, onclick: () => send("palette.toggle", { key }),
  }, el("i"), label), (button, [key]) => {
    button.firstChild.style.background = `#${colours[key]}`;
    button.ariaExpanded = String(palette?.key === key);
  });
  $("palette").hidden = !palette;
  // It goes home before the reaction it was in can be removed, and it with it.
  if (!rule && $("colours").nextSibling !== $("palette")) $("colours").after($("palette"));
  if (!palette) return;
  if (!$("palette").firstChild) {
    const swatch = (c) => {
      const button = el("button", { type: "button", title: `#${c}`, ariaLabel: `#${c}`, data: { value: c }, onclick: () => pickColour(c) });
      button.style.background = `#${c}`;
      return button;
    };
    $("palette").append(
      el("p", { textContent: "Bright on every watch" }), el("div", { className: "swatches bright" }, ...BRIGHT.map(swatch)),
      el("p"), el("div", { className: "swatches" }, ...HUES.map((column) => el("div", {}, ...column.map(swatch)))));
  }
  $("palette").children[2].textContent = watchOf(catalog, state).screen === "mip" ? "Duller on this watch than here" : "Softer shades";
  for (const b of $("palette").querySelectorAll("button")) b.ariaPressed = String(b.dataset.value === (rule?.colour ?? colours[palette.key]));
}
/** The palette serves both the face's own colours and those of its reactions. */
function pickColour(colour) {
  const { key, rule } = state.palette;
  if (rule !== undefined) send("rule.change", { index: rule, change: { colour } });
  else send("colour.set", { key, colour });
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
  $("digits-section").hidden = style === "hands";
  if (style !== "hands") {
    // Just the time, cut from the middle of a face that has nothing else.
    const bare = { ...state.design, layout: "big", slots: {}, moves: {}, rules: [], picture: null, effects: { blink: false } };
    sync($("digits"), Object.entries(catalog.digits), ([key]) => key, ([key, label]) => el("button", {
      type: "button", onclick: () => send("digits.set", { digits: key }),
    }, el("canvas", { ariaHidden: "true" }), el("span", { textContent: label })), (button, [key]) => {
      button.ariaPressed = String(key === state.design.digits);
      thumb(button.firstChild, { ...bare, digits: key });
    });
  }
}

/** Only while the dial shows them: a control for something that isn't there would seem broken. */
function renderExtras() {
  const { slots, extras } = state.design, shows = Object.values(slots), zone = shows.includes("zone"), until = shows.includes("countdown");
  $("extras").hidden = !zone && !until;
  $("zone-field").hidden = !zone;
  $("until-field").hidden = !until;
  $("until-hint").hidden = !until || !!extras.until;
  if (zone && !$("zone").length) {
    const groups = Map.groupBy(Object.keys(catalog.zones), (z) => (z.includes("/") ? z.split("/")[0] : ""));
    const option = (z) => el("option", { value: z, textContent: z.split("/").slice(1).reverse().join(", ").replaceAll("_", " ") || z });
    $("zone").append(...[...groups].flatMap(([label, list]) => (label ? el("optgroup", { label }, ...list.map(option)) : list.map(option))));
  }
  $("zone").value = extras.zone;
  if ($("until") !== document.activeElement) $("until").value = extras.until;
}

// ---- the picture ----

function renderPicture() {
  const { picture } = state.design;
  $("picture-remove").hidden = $("picture-fields").hidden = $("picture-move").hidden = !picture;
  $("picture-hint").hidden = !!picture;
  $("picture-add").textContent = picture ? "Choose another picture" : "Choose a picture";
  if (!picture) return;
  $("picture-size").value = picture.size;
  $("picture-dim").checked = picture.dim;
}

/** Shrink a picture to what a watch can use. This also leaves behind where and when a photo was taken. */
async function addPicture(file) {
  const photo = await createImageBitmap(file).catch(() => null);
  if (!photo) return send("job.fail", { message: `${file.name} can't be opened\nUse a PNG or JPEG picture.` });
  const small = new OffscreenCanvas(64, 64).getContext("2d");
  small.drawImage(photo, 0, 0, 64, 64);
  const clear = small.getImageData(0, 0, 64, 64).data.some((v, i) => i % 4 === 3 && v < 250), ratio = photo.width / photo.height;
  // A photo is cut square, to fill the dial. A logo, or anything long and thin, stays whole.
  const cut = !clear && ratio > 0.5 && ratio < 2, across = cut ? Math.min(photo.width, photo.height) : photo.width, down = cut ? across : photo.height;
  for (const side of [catalog.max_side, 320, 240, 180, 120]) {
    const k = Math.min(1, side / Math.max(across, down)), [wide, high] = [across, down].map((n) => Math.max(1, Math.round(n * k)));
    const canvas = el("canvas", { width: wide, height: high }), g = canvas.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(photo, (photo.width - across) / 2, (photo.height - down) / 2, across, down, 0, 0, wide, high);
    const data = [canvas.toDataURL("image/png"), ...(clear ? [] : [canvas.toDataURL("image/jpeg", 0.88)])].sort((a, b) => a.length - b.length)[0];
    if (data.length > (catalog.max_picture * 4) / 3) continue;
    const now = state.design.picture;
    // A photo fills the dial and needs darkening; a logo with a clear background needs neither.
    return send("picture.set", { picture: { data, wide, high, size: now?.size ?? (clear ? 120 : 280), x: now?.x ?? 140, y: now?.y ?? 140, dim: now?.dim ?? !clear } });
  }
  send("job.fail", { message: `${file.name} is too detailed for a watch\nTry a simpler picture.` });
}

// ---- reactions ----

const TESTS = { above: "is above", below: "is below", goal: "reaches its goal" };
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const THEN = { time: "turn the time", frame: "turn the frame", number: "turn that number", face: "turn everything", dim: "dim the face" };

function renderRules() {
  const { rules } = state.design, watch = watchOf(catalog, state), reacts = Object.keys(catalog.metrics).filter((m) => catalog.metrics[m].rule);
  $("rules-hint").hidden = !!rules.length;
  $("rule-add").hidden = rules.length >= catalog.max_rules;
  // Every card holds every control, and hides those its rule doesn't use, so focus survives any change.
  sync($("rules"), rules.map((rule, index) => ({ rule, index })), ({ index }) => String(index), ({ index }) => {
    const change = (part, read = (v) => v) => (e) => send("rule.change", { index, change: { [part]: read(e.target.value) } });
    const pick = (part, label, ...options) => el("span", { className: "pick", data: { part } }, el("select", { ariaLabel: label, onchange: change(part, ["than", "to"].includes(part) ? Number : undefined) }, ...options));
    const list = (of) => Object.entries(of).map(([value, textContent]) => el("option", { value, textContent }));
    const hours = () => HOURS.map((h) => el("option", { value: h, textContent: `${String(h).padStart(2, "0")}:00` }));
    return el("fieldset", { className: "rule" }, el("legend", { className: "hidden", textContent: `Reaction ${index + 1}` }),
      el("div", { className: "line" }, el("span", { textContent: "When" }), pick("when", "When")),
      el("div", { className: "line test" }, pick("is", "What it does", ...list(TESTS)), el("input", { type: "number", ariaLabel: "Number", oninput: change("than", (v) => (v === "" ? undefined : Math.round(Number(v)))), onblur: (e) => { e.target.value = state.design.rules[index]?.than ?? ""; } })),
      el("div", { className: "line hours" }, el("span", { textContent: "is from" }), pick("than", "From", ...hours()), el("span", { textContent: "to" }), pick("to", "To", ...hours())),
      el("div", { className: "line" }, pick("then", "Then", ...list(THEN)), el("button", { type: "button", className: "swatch", onclick: () => send("palette.toggle", { rule: index }) })),
      el("p", { className: "note" }),
      el("div", { className: "line ends" },
        el("button", { type: "button", className: "link", textContent: "Show it", onclick: () => send("rule.show", { index }) }),
        el("button", { type: "button", className: "link", textContent: "Remove", onclick: () => send("rule.remove", { index }) })));
  }, (card, { rule, index }) => {
    const [first, test, hours, then, ends] = card.querySelectorAll(":scope > .line"), note = card.querySelector(":scope > .note"), hourly = rule.when === "hour", number = test.lastChild, swatch = then.lastChild;
    const [when, is, from, to, does] = [first, test, hours.children[1], hours.children[3], then].map((n) => n.querySelector("select"));
    grouped(when, [{ metric: "hour", text: "The time" }, ...reacts.map((metric) => ({ metric, text: catalog.metrics[metric].label }))],
      ({ metric, text }) => el("option", { value: metric, textContent: text, data: { icon: catalog.metrics[metric]?.icon ?? "" } }));
    when.value = rule.when;
    test.hidden = hourly;
    hours.hidden = !hourly;
    is.value = rule.is;
    is.querySelector('[value="goal"]').hidden = is.querySelector('[value="goal"]').disabled = !hourly && !catalog.metrics[rule.when].goal;
    number.hidden = rule.is === "goal";
    if (!hourly) [number.min, number.max] = catalog.metrics[rule.when].rule;
    if (number !== document.activeElement) number.value = rule.than ?? "";
    [from.value, to.value] = [rule.than, rule.to];
    does.querySelector('[value="number"]').hidden = does.querySelector('[value="number"]').disabled = hourly;
    does.value = rule.then;
    swatch.hidden = rule.then === "dim";
    swatch.style.background = `#${rule.colour}`;
    swatch.ariaLabel = "Its colour";
    swatch.ariaExpanded = String(state.palette?.rule === index);
    const missing = !hourly && !watch.metrics.includes(rule.when);
    const unseen = rule.then === "number" && !Object.values(state.design.slots).includes(rule.when);
    note.textContent = missing ? "This watch can't measure that, so nothing will happen." : unseen ? "That number isn't on the dial, so nothing will show."
      : rule.colour === "000000" ? "Black can't be seen on the dial, so this hides it." : (!hourly && catalog.metrics[rule.when].units) || "";
    note.hidden = !note.textContent;
    ends.firstChild.ariaPressed = String(state.screen.mode === "reacting" && state.screen.rule === index);
    ends.firstChild.textContent = ends.firstChild.ariaPressed === "true" ? "Stop showing it" : "Show it";
    if (state.palette?.rule === index && then.nextSibling !== $("palette")) then.after($("palette"));
  });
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
for (const b of document.querySelectorAll("[data-run]")) b.onclick = () => { $("ways").hidePopover(); run(b.dataset.run); };
$("open").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const [file] = e.target.files;
  if (file) await openShared(file);
  e.target.value = "";  // so the same file can be opened again
};
$("replay").onclick = () => send("wake.play");
$("zone").onchange = (e) => send("extra.set", { key: "zone", value: e.target.value });
$("until").onchange = (e) => send("extra.set", { key: "until", value: e.target.value });
$("until").onblur = () => { $("until").value = state.design.extras.until; };  // what was typed may not have been a day it can count to
$("picture-add").onclick = () => $("picture-file").click();
$("picture-file").onchange = async (e) => {
  const [file] = e.target.files;
  if (file) await addPicture(file);
  e.target.value = "";
};
$("picture-remove").onclick = () => send("picture.remove");
$("picture-size").oninput = (e) => send("picture.change", { change: { size: Number(e.target.value) } });
$("picture-dim").onchange = (e) => send("picture.change", { change: { dim: e.target.checked } });
$("picture-move").onclick = () => { send("tool.set", { mode: "arrange" }); send("part.select", { name: "Picture" }); };
$("rule-add").onclick = () => {
  send("rule.add");
  $("rules").lastChild?.scrollIntoView({ block: "nearest" });
};
$("put-back").onclick = () => send("part.reset", { name: state.tool.selected });
$("put-all-back").onclick = () => send("parts.reset");
for (const b of document.querySelectorAll("[data-tool]")) b.onclick = () => send("tool.set", { mode: b.dataset.tool });
for (const b of document.querySelectorAll("[data-screen]")) b.onclick = () => send("screen.set", { mode: b.dataset.screen });
for (const b of document.querySelectorAll("[data-values]")) b.onclick = () => send("values.set", { values: b.dataset.values });
for (const b of document.querySelectorAll("[data-clock]")) b.onclick = () => send("clock.set", { clock: b.dataset.clock });

// ---- AI apps ----

/** The face as an AI app sees it: a PNG, without its address prefix. */
async function draw({ screen = { mode: "raised" }, values = "typical" } = {}) {
  const watch = watchOf(catalog, state), { design } = state;
  // A picture that has just changed takes a moment to be made.
  if (design.picture && !pictureOf(design, watch, () => {})) await new Promise((done) => { pictureOf(design, watch, done); setTimeout(done, 3000); });
  const canvas = el("canvas");
  drawFace(canvas, catalog, { design, watch, now: new Date(), screen, values, clock: state.clock, picture: pictureOf(design, watch, () => {}) }, 420 / watch.size);
  return canvas.toDataURL("image/png").split(",")[1];
}
const forAgents = listener(post, (call) => act({ catalog, state: () => state, send, draw }, call));
if (test === null) {
  forAgents.start();
  addEventListener("focus", forAgents.start);
  addEventListener("pageshow", forAgents.start);
  addEventListener("pagehide", forAgents.stop);
}

const code = (text) => {
  let back;
  const copy = el("button", { type: "button", className: "link", textContent: "Copy", onclick: async () => {
    // Without permission to copy, the text is selected, ready for the keyboard.
    try { await navigator.clipboard.writeText(text); copy.textContent = "Copied"; } catch { getSelection().selectAllChildren(box.firstChild); copy.textContent = "Selected"; }
    clearTimeout(back);
    back = setTimeout(() => { copy.textContent = "Copy"; }, 1600);
  } }), box = el("div", { className: "code" }, el("pre", { tabIndex: 0, textContent: text }), copy);
  return box;
};
const TRY = "Then ask it for something: \u201cUse the Watch This tools to make me a calm green face for running.\u201d";
function renderConnect() {
  for (const b of document.querySelectorAll("[data-app]")) b.ariaPressed = String(b.dataset.app === state.ai);
  $("ai-status").textContent = state.agent.name ? `${state.agent.name} is connected.` : "Keep this window open while you use it. Websites and phone apps can\u2019t reach it.";
  const { command, args, config, lines, moved } = toPaste, steps = moved ? ["Your Mac is running Watch This from a temporary place. Move it to Applications and open it again first."] : {
    claude: () => [["Get the file for Claude. It goes to your downloads.", el("button", { type: "button", className: "button", textContent: "Get the file", onclick: async () => save(await (await get("/api/agent/claude")).blob(), "Watch This.mcpb") })],
      "Open that file. Claude asks if you want to add Watch This: choose Install. If Claude doesn\u2019t open, drag the file into its window.", TRY],
    chatgpt: () => ["In the ChatGPT app, open Settings, then Plugins, then MCPs, and add an MCP server. In some versions it\u2019s under Settings, then MCP servers.", ["Name it watch_this and choose STDIO. This is the command to launch:", code(command)], ["These are its arguments. Give each its own box, in this order:", ...args.map(code)],
      // Asked in other words, ChatGPT tried to click its way around the window instead of using the tools.
      "Choose Save, then Restart.", ["Start a new chat and paste this:", code("Use the watch_this tools, not Computer Use, to make me a calm green face for running.")], "If ChatGPT asks to control your screen or take screenshots, say no. Watch This doesn\u2019t need it."],
    terminal: () => [["For Claude Code, Codex or Gemini CLI, run its line in a terminal:", code(lines.claude), code(lines.codex), code(lines.gemini), "For any other app, add this to its MCP settings:", code(config)], TRY],
  }[state.ai]();
  $("ai-steps").replaceChildren(...steps.map((step) => el("li", {}, ...[step].flat())));
}
for (const b of document.querySelectorAll("[data-app]")) b.onclick = () => send("ai.choose", { app: b.dataset.app });

addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && e.target !== $("name")) {
    e.preventDefault();
    if (e.target.matches?.('[type="number"], [type="date"]')) e.target.blur();  // or it would go on showing what was undone
    send(e.shiftKey ? "redo" : "undo");
  } else if (e.key === "Escape") {
    if (state.tool.drag) send("drag.cancel");
    else if (!["idle", "building"].includes(state.job.phase)) send("job.dismiss");
    else if (state.lost.length) send("lost.dismiss");
    else if (state.agent.did) send("agent.dismiss");
    else if (state.palette) send("palette.toggle", state.palette);
    else if (state.tool.mode === "arrange") send("tool.set", { mode: "data" });
  }
});

render(null);
if (file?.damaged) send("job.fail", { message: `Your saved faces couldn't be read\nThe damaged file is kept in ${file.damaged}. New faces go in a fresh one.` });
// On the next frame, because moving the callouts changes the sizes being observed.
new ResizeObserver(() => requestAnimationFrame(() => { renderDial(); paint(); })).observe(document.querySelector(".stage"));
setInterval(() => { if (state.screen.mode !== "waking" && !document.hidden) paint(); }, 1000);
