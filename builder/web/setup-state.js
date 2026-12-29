// The setup screen's state and every way it can change. No DOM or network here: setup.js does those.
//
//   work      null | what is being done: "check", "test" or a thing's name. Nothing new starts until it ends.
//   wrong     null | { on, message }: what went wrong, and with what. Starting anything clears it.
//   view      the server's last answer, or null before the first one
//   untested  something was missing or changed on this visit, so make a test face before leaving
//   turn      counts the work begun, so an answer from before it can be told apart

export const ORDER = ["java", "sdk", "watches", "key"];
export const start = () => ({ view: null, work: null, wrong: null, untested: false, turn: 0 });

/** What the whole screen is: "looking" | "stuck" (no answer at all) | "missing" | "ready". */
export const phase = ({ view, wrong }) => (view ? (missing(view).length ? "missing" : "ready") : wrong ? "stuck" : "looking");
export const missing = (view) => ORDER.filter((name) => view.items[name].state !== "ok");

const saw = (s, view, chosen = false) => ({ ...s, view, untested: s.untested || !view.ready || chosen });

const on = {
  "work.start": (s, { on: what }) => (s.work ? s : { ...s, work: what, wrong: null, turn: s.turn + 1 }),
  // `chosen`: the person picked something else, which hasn't made a face yet.
  "work.done": (s, { view, chosen }) => (s.work ? { ...(view ? saw(s, view, chosen) : s), work: null } : s),
  "work.fail": (s, { message }) => (s.work ? { ...s, work: null, wrong: { on: s.work, message } } : s),
  // A quiet look, which must not stop anyone clicking. If something was begun meanwhile, it is old news.
  "look.done": (s, { view, turn }) => (s.work || turn !== s.turn ? s : { ...s, view }),
};
export const EVENTS = Object.keys(on);

export function update(state, event) {
  const handle = on[event.type];
  if (!handle) throw new Error(`Unknown event "${event.type}". Known: ${EVENTS.join(", ")}`);
  return handle(state, event);
}
