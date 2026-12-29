// Keeps the designs file up to date. The state says where a save has got to (`save` in state.js); this does the work.
// Faces live in a file the builder keeps, so every browser and the app share them.

import { everyFace, sortFaces, toSave } from "./state.js";

const SOON = 100, AGAIN = 5000;
const STOPPED = "The app has stopped. Start it again, and carry on in the page it opens.";

/** `file` is what the file held when the page opened. `state()` and `send()` are the page's, `get` and `post` reach the server. */
export function saver({ catalog, file, state, send, get, post }) {
  // What the file had when this window last looked. Its id changes when the file is lost and a new one begun.
  let seen = { id: file?.id, faces: everyFace(sortFaces(catalog, file?.saved)) };
  let timer = null, turn = Promise.resolve();

  function write(ms) {
    clearTimeout(timer);
    // One at a time, so an older save can't land after a newer one.
    timer = setTimeout(() => { timer = null; turn = turn.then(() => put()); }, ms);
  }
  async function put(options) {
    send("save.send");
    const faces = everyFace(state());
    let why = STOPPED;
    try {
      const answer = await post("/api/state", toSave(state(), seen.faces), options), { error, id } = await answer.json();
      if (answer.ok) {
        const lost = seen.id && id !== seen.id && Object.keys(seen.faces).length;
        seen = { id, faces: lost ? {} : faces };
        if (lost) return put(options);  // that was a new file, so give it everything we have
        return send("save.done");
      }
      why = error;
    } catch { /* the server has stopped */ }
    send("save.fail", { message: why });
    if (timer === null) write(AGAIN);  // keep trying: it may come back
  }

  return {
    /** Something changed. */
    soon() { send("save.wait"); write(SOON); },
    /** The page is closing, so there is no time to wait for a turn. */
    leaving() {
      if (state().save.phase === "saved") return;
      clearTimeout(timer);
      timer = null;
      // Browsers finish only small requests for a page that has gone. A picture makes a big one, which has to take its chance.
      put({ keepalive: JSON.stringify(toSave(state(), seen.faces)).length < 60_000 });
    },
    /** Another window may have added or removed faces while this one was in the background. */
    async look() {
      if (state().save.phase !== "saved") return;
      const before = seen, now = await get("/api/state").then((r) => r.json()).catch(() => null);
      // An answer from before our own last save would undo it here.
      if (!now?.saved || state().save.phase !== "saved" || seen !== before) return;
      const faces = sortFaces(catalog, now.saved), { saved, hidden } = state();
      if (seen.id && now.id !== seen.id) {
        // A new file, begun without ours: add what it has, then save what it lacks.
        seen = { id: now.id, faces: everyFace(faces) };
        send("saved.sync", { saved: { ...faces.saved, ...saved }, hidden: { ...faces.hidden, ...hidden } });
        this.soon();
        return;
      }
      const ours = toSave(state(), seen.faces);
      if (Object.keys(ours.set).length || ours.remove.length) return;
      seen = { id: now.id, faces: everyFace(faces) };
      send("saved.sync", faces);
    },
  };
}
