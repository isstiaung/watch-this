// Where everything sits. Pure functions, shared by the preview, the editor and
// check.py. Positions are in 280ths of the screen until layoutPixels scales them.

/** Same rounding as px() in the engine and scale() in catalog.py. */
export const scale = (n, size) => Math.floor((n * size + 140) / 280);

/** A design's layout in finished pixels, with anything the user moved. */
export function layoutPixels(catalog, design, size) {
  const layout = catalog.layouts[design.layout];
  const finish = (name, part) => {
    const [x, y] = design.moves[name] ?? [part.x, part.y];
    return Object.fromEntries(Object.entries({ ...part, x, y })
      .map(([k, v]) => [k, typeof v === "number" && k !== "align" ? scale(v, size) : v]));
  };
  return {
    icon: scale(16, size), time: finish("Time", layout.time), date: finish("Date", layout.date),
    places: Object.fromEntries(Object.entries(layout.places).map(([n, p]) => [n, finish(n, p)])),
  };
}

/** Where the picture goes, in watch pixels, no larger than this watch has room for. Mirrors picture_box() in export.py. */
export function pictureBox({ picture }, watch) {
  const px = (n) => scale(n, watch.size), long = px(Math.min(picture.size, watch.picture)), most = Math.max(picture.wide, picture.high);
  const [w, h] = [picture.wide, picture.high].map((side) => Math.max(1, Math.floor((long * side) / most)));
  return { l: px(picture.x) - Math.floor(w / 2), t: px(picture.y) - Math.floor(h / 2), w, h };
}

/** The design with one part somewhere else. */
export const placed = (design, name, [x, y]) => (name === "Picture"
  ? { ...design, picture: { ...design.picture, x, y } } : { ...design, moves: { ...design.moves, [name]: [x, y] } });

/** The parts that aren't where the layout puts them. A picture starts in the middle. */
export const movedParts = ({ moves, picture }) => [...Object.keys(moves), ...(picture && (picture.x !== 140 || picture.y !== 140) ? ["Picture"] : [])];

/** Position of a part in 280ths. */
export function positionOf(catalog, design, name) {
  if (name === "Picture") return [design.picture.x, design.picture.y];
  const layout = catalog.layouts[design.layout];
  const part = name === "Time" ? layout.time : name === "Date" ? layout.date : layout.places[name];
  return design.moves[name] ?? [part.x, part.y];
}

/** Everything that can be dragged, from the back to the front. Hands stay on the centre of the dial. */
export function movable(catalog, design) {
  const layout = catalog.layouts[design.layout];
  return [...(design.picture ? ["Picture"] : []), ...(layout.time.style === "hands" ? [] : ["Time"]), "Date", ...Object.keys(layout.places)];
}

/**
 * The space each part takes, in watch pixels: { name: {l, t, r, b, round?, empty?} }.
 * Values are measured at their longest, so what fits here always fits.
 * The picture isn't among them: everything may lie on top of it.
 */
export function boxes(catalog, design, watch) {
  const S = watch.size, L = layoutPixels(catalog, design, S), facts = catalog.sizes[S];
  const px = (n) => scale(n, S), cap = facts.fonts.value.cap, out = {};
  const around = (x, y, w, h, extra) => ({ l: x - w / 2, t: y - h / 2, r: x + w / 2, b: y + h / 2, ...extra });
  const pair = (metric, x, y, align) => {
    const w = L.icon + px(4) + facts.widths[metric], h = Math.max(L.icon, cap) / 2;
    const l = align < 0 ? x : align > 0 ? x - w : x - w / 2;
    return { l, t: y - h, r: l + w, b: y + h };
  };
  if (L.time.style !== "hands") {
    const { x, y, w, h } = L.time;
    out.Time = { l: x - Math.floor(w / 2) - 1, t: y - Math.floor(h / 2) - 1, r: x + Math.ceil(w / 2) + 1, b: y + Math.ceil(h / 2) + 1 };
  }
  const d = L.date, tag = px(38), gap = px(9);
  if (d.style === "short") {
    const cx = d.x + px(24);
    out.Date = { l: cx - tag / 2 - gap - facts.day, t: d.y - px(24) / 2, r: cx + tag / 2, b: d.y + px(24) / 2 };
  } else {
    out.Date = { l: d.x - tag / 2 - gap - facts.day, t: d.y - px(24) / 2, r: d.x + tag / 2 + gap + facts.month, b: d.y + px(24) / 2 };
  }
  for (const [name, p] of Object.entries(L.places)) {
    const set = design.slots[name], empty = set === "none" || !watch.metrics.includes(set);
    const metric = empty ? "battery" : set;
    if (p.kind === "wheel") {
      const r = p.dots + px(1);
      out[name] = { ...around(p.x, p.y, 2 * r, 2 * r, { round: true, empty }), text: around(p.x, p.y + p.text, facts.widths[metric], cap) };
    } else if (p.kind === "gauge") {
      out[name] = { ...around(p.x, p.y, 2 * p.r, 2 * p.r, { round: true, empty }), text: around(p.x, p.y + p.r - px(1), L.icon, L.icon) };
    } else if (p.kind === "graph") {
      out[name] = around(p.x, p.y, p.w, p.h, { empty });
    } else {
      out[name] = { ...pair(metric, p.x, p.y, p.align), empty };
    }
  }
  return out;
}

/** The rectangle around a box and its caption. */
export const outer = (b) => b.text
  ? { l: Math.min(b.l, b.text.l), t: Math.min(b.t, b.text.t), r: Math.max(b.r, b.text.r), b: Math.max(b.b, b.text.b) } : b;

const overlap = (a, b) => {
  if (a.round && b.round) {
    return (a.r - a.l + b.r - b.l) / 2 - Math.hypot((a.l + a.r - b.l - b.r) / 2, (a.t + a.b - b.t - b.b) / 2);
  }
  if (b.round) return overlap(b, a);
  if (a.round) {
    const cx = (a.l + a.r) / 2, cy = (a.t + a.b) / 2;
    return (a.r - a.l) / 2 - Math.hypot(Math.max(b.l - cx, 0, cx - b.r), Math.max(b.t - cy, 0, cy - b.b));
  }
  return Math.min(Math.min(a.r, b.r) - Math.max(a.l, b.l), Math.min(a.b, b.b) - Math.max(a.t, b.t));
};
const pieces = (b) => (b.text ? [{ ...b, text: undefined }, b.text] : [b]);

/** What collides: [{ parts: [a, b] }] for overlaps, [{ parts: [a] }] for the edge. */
export function problems(catalog, design, watch) {
  const S = watch.size, all = Object.entries(boxes(catalog, design, watch)).filter(([, b]) => !b.empty), found = [];
  all.forEach(([a, boxA], i) => {
    for (const [b, boxB] of all.slice(i + 1)) {
      if (pieces(boxA).some((p) => pieces(boxB).some((q) => overlap(p, q) > 0.01))) found.push({ parts: [a, b] });
    }
  });
  // Hands bring hour markers, which need more room than the minute track.
  const edge = catalog.layouts[design.layout].time.style === "hands" ? 31 : design.effects.ring ? 15 : 3;
  const radius = S / 2 - 1 - scale(edge, S);
  for (const [name, box] of all) {
    const far = Math.max(...pieces(box).map((p) => (p.round
      ? Math.hypot((p.l + p.r - S) / 2, (p.t + p.b - S) / 2) + (p.r - p.l) / 2
      : Math.max(...[p.l, p.r].flatMap((x) => [p.t, p.b].map((y) => Math.hypot(x - S / 2, y - S / 2)))))));
    if (far > radius + 0.01) found.push({ parts: [name] });
  }
  return found;
}

/** What a part is called: the reading it shows, or its place. */
export function labelOf(catalog, design, name) {
  const metric = design.slots[name];
  return metric && metric !== "none" ? catalog.metrics[metric].label : name;
}

/** Everything about a design that won't look right on this watch, in words. */
export function warnings(catalog, design, watch) {
  const label = (name) => labelOf(catalog, design, name);
  const unavailable = [...new Set(Object.values(design.slots))].filter((m) => m !== "none" && !watch.metrics.includes(m));
  return [
    ...problems(catalog, design, watch).map(({ parts: [a, b] }) => (b ? `${label(a)} overlaps ${label(b)}` : `${label(a)} runs off the edge`)),
    ...unavailable.map((m) => `${catalog.metrics[m].label} isn't on this watch, so it's left off`),
    ...(design.picture?.size > watch.picture ? ["The picture is a little smaller on this watch"] : []),
  ];
}

const SNAP = 4;

/**
 * Pull a dragged position onto the centre of the dial, or into line with
 * another part or its mirror image. Returns { at, guides: { x?, y? } }.
 */
export function snap(catalog, design, name, [x, y]) {
  const others = movable(catalog, design).filter((n) => n !== name).map((n) => positionOf(catalog, design, n));
  const nearest = (n, targets) => targets
    .filter((t) => Math.abs(t - n) <= SNAP).sort((a, b) => Math.abs(a - n) - Math.abs(b - n))[0];
  const sx = nearest(x, [140, ...others.flatMap(([ox]) => [ox, 280 - ox])]);
  const sy = nearest(y, [140, ...others.map(([, oy]) => oy)]);
  return { at: [sx ?? x, sy ?? y], guides: { x: sx, y: sy } };
}

/** Keep a position on the screen, in whole 280ths. */
export const clamp = ([x, y]) => [x, y].map((n) => Math.min(272, Math.max(8, Math.round(n))));
