// Pictures as each watch shows them. The server makes them, and the last few are kept.
//
//   each picture:  unknown --of()--> asked --it comes--> ready
//                                      asked --it doesn't--> failed --10 seconds--> unknown
//
// A ready picture is asked for again when it is needed at another size. Until that comes, the last size will do.

const RETRY = 10_000, SIZES = 12, KEEP = 30;

/** `make(picture, watch)` resolves to a bitmap, or null when it can't be made. */
export function pictures(make, now = Date.now) {
  const all = new Map();  // data → { made: Map(kind → bitmap), asked: Set of what to draw again, or null, failed: when, or 0 }

  async function ask(picture, watch, kind, one) {
    const bitmap = await make(picture, watch).catch(() => null), again = one.asked;
    one.asked = null;
    if (!bitmap) { one.failed = now(); return; }
    one.failed = 0;
    if (one.made.size >= SIZES) one.made.delete(one.made.keys().next().value);
    one.made.set(kind, bitmap);
    for (const draw of again) draw();
  }
  return {
    /** The picture at this size, or null until there is one. `again` is called when a better one comes. */
    of(picture, watch, { w, h }, again) {
      const kind = `${watch.screen} ${w} ${h} ${picture.dim}`, one = all.get(picture.data) ?? { made: new Map(), asked: null, failed: 0 };
      all.delete(picture.data);  // the ones used last are kept longest
      all.set(picture.data, one);
      if (all.size > KEEP) all.delete(all.keys().next().value);
      if (one.made.has(kind)) return one.made.get(kind);
      if (one.asked) one.asked.add(again);
      else if (!one.failed || now() - one.failed > RETRY) {
        one.asked = new Set([again]);
        ask(picture, watch, kind, one);
      }
      return [...one.made.values()].at(-1) ?? null;
    },
  };
}
