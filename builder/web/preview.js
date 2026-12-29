// Draws a design the way the watch engine in engine/source does. Each function
// here matches one file or function there; change both together.

import { layoutPixels, pictureBox, scale as toPixels } from "./geometry.js";
import { pretend, recolour } from "./rules.js";
import { WAKE_FRAMES } from "./state.js";

const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const SEGMENTS = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111];
const SPOKES = 24;
const BARS = 40;
const DARK = 1444;
const SETTLE = 4;
// digits/dots.mc: each digit's rows from the top, one character a row, "0" plus five bits.
const DOTS = [">ACEIA>", "4<4444>", ">A1248O", "O2421A>", "26:BO22", "O@N11A>", "68@NAA>", "O124888", ">AA>AA>", ">AA?12<"];
const ALWAYS = ["battery", "zone", "countdown"];  // these never lack a reading

/** Metrics.mc's daysLeft(). */
function daysLeft(until, now) {
  const end = until ? Date.parse(until) : Date.UTC(now.getFullYear() + 1, 0, 1);
  return Math.min(999, Math.max(0, (end - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5));
}

/**
 * view: { design, watch, now, screen, clock, values, picture? }
 *   screen  { mode: "raised" | "waking" | "resting" | "low" | "reacting", left?, rule? }
 *   values  "typical" | "longest" | "missing"
 *   picture the design's picture as this watch shows it, once the server has made it
 * scale: canvas pixels per watch pixel.
 */
export function drawFace(canvas, catalog, view, scale) {
  const { design, watch, screen, clock, values } = view;
  const sets = screen.mode === "reacting" ? pretend(catalog, design.rules[screen.rule]) : {}, now = new Date(view.now);
  if (sets.hour !== undefined) now.setHours(sets.hour);
  const S = watch.size, facts = catalog.sizes[S], L = layoutPixels(catalog, design, S);
  const side = Math.round(S * scale);
  if (canvas.width !== side) canvas.width = canvas.height = side;
  const g = canvas.getContext("2d");
  g.setTransform(scale, 0, 0, scale, 0, 0);
  const fx = design.effects, wake = design.wake, left = screen.mode === "waking" ? screen.left : 0;
  const awake = screen.mode !== "resting", critical = screen.mode === "low", twelve = clock === "12";
  const px = (n) => toPixels(n, S), pen = (n) => Math.max(1, px(n)), half = (n) => Math.trunc(n / 2);
  const mid = half(S);

  // ---- brushes ----
  const rect = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const path = (pts) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
  };
  const fill = (pts, c) => { path(pts); g.fillStyle = c; g.fill(); };
  const stroke = (pts, c, w) => { path(pts); g.strokeStyle = c; g.lineWidth = w; g.stroke(); };
  const line = (x1, y1, x2, y2, c, w) => {
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2);
    g.strokeStyle = c; g.lineWidth = w; g.stroke();
  };
  const disc = (x, y, r, c) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = c; g.fill(); };
  const setFont = (f) => { g.font = `${facts.fonts[f].px}px FaceText`; };
  // Capitals are centred on y, as with the watch's own cropped bitmap fonts.
  const text = (s, x, y, font, c, align = "left") => {
    setFont(font);
    g.textAlign = align;
    g.textBaseline = "alphabetic";
    g.fillStyle = c;
    g.fillText(s, x, y + facts.fonts[font].cap / 2);
  };
  const width = (s, font) => { setFont(font); return g.measureText(s).width; };

  // ---- Metrics.mc ----
  const reading = (m) => {
    if (critical && m === "battery") return "4";
    if (sets[m] !== undefined) return String(sets[m]);
    if (values === "longest") return catalog.metrics[m].widest;
    if (values === "missing" && !ALWAYS.includes(m)) return "--";
    if (m === "countdown") return String(daysLeft(design.extras.until, now));
    const said = m === "zone" ? new Date(now.getTime() + catalog.zones[design.extras.zone] * 1000).toJSON().slice(11, 16) : catalog.metrics[m].sample;
    return twelve && said.includes(":") ? said.replace(/^\d+/, (h) => h % 12 || 12) : said;
  };
  const amount = (m) => (!watch.metrics.includes(m) || reading(m) === "--" ? null : Number(reading(m)));
  const number = (m) => amount(m) ?? 0;
  const level = (m) => Math.min(1, number(m) / (catalog.metrics[m].goal ?? 100));

  // ---- the generated Rules.mc ----
  // Reactions to the time of day show only when asked for, or a face made late at night would look broken.
  const { colours, numbers } = recolour(catalog, design, amount, sets.hour ?? null);
  const C = Object.fromEntries(Object.entries({ ...catalog.fixed, ...colours }).map(([k, v]) => [k, "#" + v]));
  const changed = (m) => (numbers[m] ? "#" + numbers[m] : null);
  const colourOf = (m) => changed(m) ?? (m === "battery" && number(m) <= 20 ? C.alert : C.value);

  // ---- Wake.mc ----
  const dark = wake === "flicker" && left > 0 && (DARK >> left) & 1;
  const allLit = wake === "self_test" && left > SETTLE;
  const litTicks = allLit ? 60 : wake === "sweep" && left > 0 ? Math.trunc((60 * (WAKE_FRAMES - left + 1)) / WAKE_FRAMES) : -1;

  // ---- FaceView.mc ----
  rect(0, 0, S, S, C.bg);
  const style = { row: timeRow, stacked: timeStacked, hands: timeHands }[L.time.style];
  if (!awake && watch.screen !== "mip") {
    style(true);
    return;
  }
  if (view.picture && design.picture) {
    const { l, t, w, h } = pictureBox(design, watch);
    g.drawImage(view.picture, l, t, w, h);
  }
  if (fx.ring || litTicks >= 0) minuteTrack();
  date();
  for (const [name, metric] of Object.entries(design.slots)) {
    if (metric === "none" || !watch.metrics.includes(metric)) continue;
    const p = L.places[name];
    ({ value: () => value(metric, p.x, p.y, p.align), wheel: () => wheel(metric, p), gauge: () => gauge(metric, p), graph: () => graph(metric, p) })[p.kind]();
  }
  style(false);

  function minuteTrack() {
    const outer = mid - 1, minute = now.getMinutes();
    const second = fx.runner && awake && L.time.style !== "hands" ? now.getSeconds() : -1;
    for (let i = 0; i < 60; i++) {
      const major = i % 5 === 0;
      let inner = outer - px(major ? 11 : 6), bold = major, c = C.track;
      if (litTicks >= 0) { c = i < litTicks ? C.main : C.track; bold = major || i === litTicks - 1; }
      else if (i === second) { c = C.accent; inner = outer - px(15); bold = true; }
      else if (i === minute) { c = C.value; inner = outer - px(13); bold = true; }
      else if (i < minute) c = major ? C.main : C.passed;
      const a = (Math.PI * i) / 30, sin = Math.sin(a), cos = Math.cos(a);
      line(mid + inner * sin, mid - inner * cos, mid + outer * sin, mid - outer * cos, c, pen(bold ? 3 : 1));
    }
  }

  function date() {
    const { x, y, style: form } = L.date, w = px(38), h = px(24), cut = px(7), gap = px(9);
    const cx = form === "short" ? x + px(24) : x, l = cx - half(w), t = y - half(h);
    text(DAYS[now.getDay()], l - gap, y, "date", C.value, "right");
    if (form !== "short") text(MONTHS[now.getMonth()], cx + half(w) + gap, y, "date", C.legend);
    fill([[l + cut, t], [l + w, t], [l + w, t + h - cut], [l + w - cut, t + h], [l, t + h], [l, t + cut]], C.main);
    text(String(now.getDate()).padStart(2, "0"), cx, y, "date", C.bg, "center");
  }

  // ---- Draw.mc ----
  function value(metric, x, y, align) {
    const s = reading(metric), box = L.icon, gap = px(4);
    if (align === 0) x -= (box + gap + width(s, "value")) / 2;
    icon(metric, align > 0 ? x - box : x, y);
    text(s, align > 0 ? x - box - gap : x + box + gap, y, "value", colourOf(metric), align > 0 ? "right" : "left");
  }

  function icon(metric, x, y) {
    if (metric === "battery") {
      const w = px(14), h = px(9), top = y - half(h), n = number("battery"), c = n <= 20 ? C.alert : C.main;
      g.strokeStyle = c; g.lineWidth = pen(1);
      g.strokeRect(x + 0.5, top + 0.5, w - 1, h - 1);
      rect(x + w, top + px(3), px(2), h - 2 * px(3), c);
      rect(x + px(2), top + px(2), Math.max(1, Math.round(((w - 2 * px(2)) * n) / 100)), h - 2 * px(2), c);
    } else if (metric === "vo2") {
      text("O2", x + half(L.icon), y, "label", changed(metric) ?? C.main, "center");
    } else {
      g.font = `${L.icon}px FaceIcons`;
      g.textAlign = "left";
      g.textBaseline = "alphabetic";
      g.fillStyle = changed(metric) ?? (metric === "heart" ? C.alert : C.main);
      const glyph = metric === "weather" && values === "missing" ? catalog.cloud : catalog.metrics[metric].icon, b = g.measureText(glyph);
      g.fillText(glyph,
        x + L.icon / 2 - (b.actualBoundingBoxRight - b.actualBoundingBoxLeft) / 2,
        y + (b.actualBoundingBoxAscent - b.actualBoundingBoxDescent) / 2);
    }
  }

  // ---- parts/ ----
  function wheel(metric, { x, y, inner, outer, dots, text: below }) {
    const lit = Math.floor(level(metric) * SPOKES + 0.5);
    for (let i = 0; i < SPOKES; i++) {
      const lights = i < lit, leading = i === lit - 1 && lit < SPOKES;
      const a = ((90 - (i * 360) / SPOKES) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
      line(x + inner * cos, y - inner * sin, x + outer * cos, y - outer * sin,
        leading ? C.value : lights ? C.main : C.track, pen(3));
      const between = a - Math.PI / SPOKES;
      disc(x + dots * Math.cos(between), y - dots * Math.sin(between), pen(1), lights ? C.main : C.track);
    }
    icon(metric, x - half(L.icon), y);
    text(reading(metric), x, y + below, "value", colourOf(metric), "center");
  }

  function gauge(metric, { x, y, r }) {
    const thick = pen(4), start = (135 * Math.PI) / 180, sweep = (270 * Math.PI) / 180;
    const arc = (part, c) => {
      g.beginPath(); g.arc(x, y, r - half(thick), start, start + sweep * part);
      g.strokeStyle = c; g.lineWidth = thick; g.stroke();
    };
    arc(1, C.track);
    if (level(metric) > 0.01) arc(level(metric), C.main);
    text(reading(metric), x, y, "value", colourOf(metric), "center");
    icon(metric, x - half(L.icon), y + r - px(1));
  }

  function graph(metric, { x, y, h }) {
    value(metric, x, y - px(18), 0);
    const pitch = px(4), l = x - (BARS * pitch) / 2, bottom = y + half(h), tall = px(30);
    for (let i = 0; i < BARS; i++) {
      // A stand-in for the last four hours, the same every time.
      const wave = 52 + 26 * Math.sin(i / 3.1) + 14 * Math.sin(i / 1.3 + 2) + 8 * Math.sin(i * 2.1);
      const tallness = values === "missing" ? 0 : Math.trunc((Math.min(100, Math.max(12, wave)) * tall) / 100);
      rect(l + i * pitch, bottom - Math.max(1, tallness), pen(3), Math.max(1, tallness),
        !tallness ? C.track : i === BARS - 1 ? C.value : C.main);
    }
  }

  // ---- Segments.mc ----
  function showing(resting) {
    let hour = now.getHours();
    const minute = now.getMinutes();
    if (twelve) hour = hour % 12 || 12;
    const list = [...(twelve && hour < 10 ? [hour] : [Math.floor(hour / 10), hour % 10]), Math.floor(minute / 10), minute % 10];
    if (!left || resting) return list;
    return list.map((d, i) => {
      if (allLit) return 8;
      if (wake === "scramble" && left > 2 * (list.length - 1 - i)) return Math.floor(Math.random() * 10);
      return wake === "count" ? Math.trunc((d * (WAKE_FRAMES - left)) / WAKE_FRAMES) : d;
    });
  }

  // ---- digits/ ----
  function digit(...args) {
    ({ bars: segments, tube: segments, blocks, dots })[design.digits](...args);
  }

  function blocks(x, y, n, c, mode) {
    const { digit_w: w, digit_h: h } = L.time, thick = Math.trunc(w / 4), tall = half(h + thick);
    for (const lit of mode === "ghosts" ? [0, 1] : [1]) {
      for (let bit = 0; bit < 7; bit++) {
        if (((SEGMENTS[n] >> bit) & 1) !== lit) continue;
        const across = bit === 0 || bit === 3 || bit === 6, wide = across ? w : thick, high = across ? thick : tall;
        const l = bit === 1 || bit === 2 ? x + w - thick : x;
        const t = bit === 3 ? y + h - thick : bit === 6 ? y + half(h - thick) : bit === 2 || bit === 4 ? y + h - tall : y;
        if (lit && mode !== "outline") rect(l, t, wide, high, c);
        else { g.strokeStyle = lit ? c : C.ghost; g.lineWidth = 1; g.strokeRect(l + 0.5, t + 0.5, wide - 1, high - 1); }
      }
    }
  }

  function dots(x, y, n, c, mode) {
    const across = Math.trunc(L.time.digit_w / 5), down = Math.trunc(L.time.digit_h / 7);
    const r = Math.trunc((across * 2) / 5), small = r < 3 ? 1 : half(r);
    x += half(L.time.digit_w - 4 * across);
    y += half(L.time.digit_h - 6 * down);
    for (let row = 0; row < 7; row++) for (let i = 0; i < 5; i++) {
      const lights = ((DOTS[n].charCodeAt(row) - 48) >> (4 - i)) & 1;
      if (lights || mode === "ghosts") disc(x + i * across, y + row * down, (lights && mode !== "outline" ? r : small) + 0.5, lights ? c : C.ghost);
    }
  }

  function segments(x, y, n, c, mode) {
    const { digit_w: w, digit_h: h, seg_half: k } = L.time;
    const l = x + k, r = x + w - k, t = y + k, m = y + half(h), b = y + h - k;
    [[l, t, r, t], [r, t, r, m], [r, m, r, b], [l, b, r, b], [l, m, l, b], [l, t, l, m], [l, m, r, m]].forEach(([x1, y1, x2, y2], bit) => {
      const lights = (SEGMENTS[n] >> bit) & 1;
      if (!lights && mode !== "ghosts") return;
      const pts = y1 === y2
        ? [[x1 + 1, y1], [x1 + 1 + k, y1 - k], [x2 - 1 - k, y1 - k], [x2 - 1, y1], [x2 - 1 - k, y1 + k], [x1 + 1 + k, y1 + k]]
        : [[x1, y1 + 1], [x1 + k, y1 + 1 + k], [x1 + k, y2 - 1 - k], [x1, y2 - 1], [x1 - k, y2 - 1 - k], [x1 - k, y1 + 1 + k]];
      for (const p of pts) p[0] += Math.trunc((m - p[1]) / 9);
      if (lights && mode !== "outline" && design.digits === "tube") { fill(pts, C.ghost); stroke(pts, c, pen(2)); }
      else if (lights && mode !== "outline") fill(pts, c);
      else stroke(pts, lights ? c : C.ghost, 1);
    });
  }

  // ---- time/row.mc ----
  function timeRow(resting) {
    const { x: tx, y: ty, w, h, digit_w: dw, digit_h: dh, digit_gap: gap, colon_w: cw } = L.time;
    const l = tx - half(w), r = l + w, t = ty - half(h), b = t + h, y = ty - half(dh);
    const list = showing(resting), n = list.length, total = n * dw + (n - 2) * gap + cw;
    const row = (dx, c, mode, colon) => {
      let x = tx - half(total) + dx;
      list.forEach((d, i) => {
        if (i === n - 2) {
          if (colon) {
            const dot = px(7), at = x + half(cw) - half(dot);
            for (const [dotX, dotY] of [[at + 1, y + Math.trunc(dh / 3) - half(dot)], [at - 1, y + Math.trunc((2 * dh) / 3) - half(dot)]]) {
              if (mode === "outline") { g.strokeStyle = c; g.lineWidth = 1; g.strokeRect(dotX, dotY, dot, dot); }
              else rect(dotX, dotY, dot, dot, c);
            }
          }
          x += cw;
        }
        digit(x, y, d, c, mode);
        x += dw + (i === n - 4 || i === n - 2 ? gap : 0);
      });
    };
    if (resting) return row(0, C.main, "outline", true);

    if (critical) hazard();
    else if (fx.frame) frame();
    if (twelve) {
      const flag = now.getHours() >= 12 ? "PM" : "AM", cased = fx.frame || critical;
      const x = cased ? l + px(22) : tx - half(total);
      if (cased) rect(x - px(4), t - px(3), width(flag, "label") + px(8), px(critical ? 11 : 5), C.bg);
      text(flag, x, cased ? t - px(1) : y - px(10), "label", C.legend);
    }
    if (dark) return row(0, C.ghost, "outline", true);
    const colon = !fx.blink || !awake || left > 0 || now.getSeconds() % 2 === 0;
    if (fx.echo) row(-px(left ? 6 : 2), C.echo_colour, "lit", colon);
    row(0, C.main, fx.ghosts ? "ghosts" : "lit", colon);
    if (wake === "scramble" && left > WAKE_FRAMES / 2) {
      for (let band = 0; band < 2; band++) {
        g.save();
        g.beginPath();
        g.rect(l + px(4), y + Math.random() * (dh - px(10)), w - px(8), px(9));
        g.clip();
        rect(0, 0, S, S, C.bg);
        row(band ? -px(9) : px(12), band ? C.value : C.main, "lit", colon);
        g.restore();
      }
    }

    function frame() {
      const cut = px(12), bar = px(44), thick = px(4), rise = px(18);
      stroke([[l + cut, t], [r, t], [r, b - cut], [r - cut, b], [l, b], [l, t + cut]], C.accent, pen(1));
      rect(r - bar, t - 1, bar, thick, C.accent);
      rect(r - thick + 1, t, thick, rise, C.accent);
      rect(l, b - thick + 2, bar, thick, C.accent);
      rect(l - 1, b - rise, thick, rise, C.accent);
    }
    function hazard() {
      const tape = px(6);
      rect(l, t - 1, r - l, tape, C.warn);
      rect(l, b - tape + 1, r - l, tape, C.warn);
      for (let x = l + px(4); x < r - px(4); x += px(11)) {
        line(x, t + tape, x + px(7), t - 2, C.bg, pen(3));
        line(x, b + 2, x + px(7), b - tape, C.bg, pen(3));
      }
    }
  }

  // ---- time/stacked.mc ----
  function timeStacked(resting) {
    const { x, y, w, h, digit_w: dw, digit_h: dh, digit_gap: gap, row_gap: rowGap } = L.time;
    const list = showing(resting), n = list.length;
    const block = (dx, hours, minutes, mode) => {
      const right = x + half(w) - dw + dx, top = y - half(h), below = top + dh + rowGap;
      if (n === 4) digit(right - dw - gap, top, list[0], hours, mode);
      digit(right, top, list[n - 3], hours, mode);
      digit(right - dw - gap, below, list[n - 2], minutes, mode);
      digit(right, below, list[n - 1], minutes, mode);
    };
    if (resting) return block(0, C.main, C.value, "outline");
    if (dark) return block(0, C.ghost, C.ghost, "outline");
    if (fx.echo) block(-px(left ? 6 : 3), C.echo_colour, C.echo_colour, "lit");
    block(0, critical ? C.alert : C.main, C.value, fx.ghosts ? "ghosts" : "lit");
  }

  // ---- time/hands.mc ----
  function timeHands(resting) {
    const { x, y, hour: long, minute: longer, second, hand_w: w } = L.time, thin = Math.trunc((w * 3) / 4);
    let minute = now.getMinutes() / 60, hour = ((now.getHours() % 12) + minute) / 12;
    if (left && !resting) {
      if (wake === "count") { const k = 1 - (left / WAKE_FRAMES) ** 2; hour *= k; minute *= k; }
      else if (wake === "scramble" && left > 3) { hour = Math.random(); minute = Math.random(); }
    }
    const hand = (turn, length, wide, dx, c, hollow) => {
      const a = 2 * Math.PI * turn, sin = Math.sin(a), cos = Math.cos(a), tail = -px(14), waist = Math.trunc((length * 7) / 10);
      const pts = [[-half(wide), tail], [half(wide), tail], [wide, waist], [0, length], [-wide, waist]]
        .map(([u, v]) => [x + dx + u * cos + v * sin, y + u * sin - v * cos]);
      hollow ? stroke(pts, c, 1) : fill(pts, c);
    };
    const pair = (dx, c, hollow) => { hand(hour, long, w, dx, c, hollow); hand(minute, longer, thin, dx, c, hollow); };
    if (resting) return pair(0, C.main, true);
    for (let i = 0; i < 12; i++) {
      const outer = mid - px(16), inner = outer - px(i % 3 ? 9 : 14), a = (Math.PI * i) / 6;
      line(mid + inner * Math.sin(a), mid - inner * Math.cos(a), mid + outer * Math.sin(a), mid - outer * Math.cos(a), C.main, pen(i % 3 ? 4 : 6));
    }
    if (dark) return pair(0, C.ghost, true);
    if (fx.echo) pair(-px(left ? 6 : 3), C.echo_colour, false);
    const colour = critical ? C.alert : C.main, edge = px(3);
    hand(hour, long + edge, w + edge, 0, C.bg);
    hand(hour, long, w, 0, colour);
    hand(minute, longer + edge, thin + edge, 0, C.bg);
    hand(minute, longer, thin, 0, colour);
    if (fx.runner && awake) {
      const a = (Math.PI * now.getSeconds()) / 30, sin = Math.sin(a), cos = Math.cos(a), tail = px(20);
      line(x - tail * sin, y + tail * cos, x + second * sin, y - second * cos, C.accent, pen(2));
    }
    disc(x, y, px(6), C.accent);
    disc(x, y, px(2), C.bg);
  }
}
