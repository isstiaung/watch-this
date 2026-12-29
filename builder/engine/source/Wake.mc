import Toybox.Lang;

// The wake-up animations. The order matches WAKES in builder/catalog.py. Each is
// a function of how many frames are left, from FRAMES down to 0, when it is over.
module Wake {
    enum { NONE, SCRAMBLE, SELF_TEST, FLICKER, COUNT, SWEEP }

    const FRAMES = 10;
    const FRAME_MS = 80;
    // Self-test shows everything lit until this many frames are left.
    const SETTLE = 4;
    // Bit n is set when the neon tube is dark with n frames left.
    const DARK = 1444;

    function dark(left as Number) as Boolean {
        return Cfg.WAKE == FLICKER && left > 0 && ((DARK >> left) & 1) == 1;
    }

    function allLit(left as Number) as Boolean {
        return Cfg.WAKE == SELF_TEST && left > SETTLE;
    }

    // How many ticks of the minute track the light has reached, or -1.
    function litTicks(left as Number) as Number {
        if (allLit(left)) {
            return 60;
        }
        return Cfg.WAKE == SWEEP && left > 0 ? 60 * (FRAMES - left + 1) / FRAMES : -1;
    }
}
