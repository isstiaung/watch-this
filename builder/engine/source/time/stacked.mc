import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;

// Time style: hours above minutes, in the largest digits that fit.
module TimeStyle {
    function draw(dc as Dc, clock as System.ClockTime, left as Number, critical as Boolean,
                  accent as Number, awake as Boolean) as Void {
        var digits = Segments.waking(Segments.ofTime(clock), left);
        if (Wake.dark(left)) {
            block(dc, digits, 0, 0, Cfg.GHOST, Cfg.GHOST, Segments.OUTLINE);
            return;
        }
        if (Cfg.ECHO) {
            block(dc, digits, Draw.px(left > 0 ? 6 : 3) * -1, 0, Cfg.ECHO_COLOUR, Cfg.ECHO_COLOUR,
                Segments.LIT_ONLY);
        }
        // Battery nearly flat: the hours turn red.
        block(dc, digits, 0, 0, critical ? Cfg.ALERT : Cfg.MAIN, Cfg.VALUE,
            Cfg.GHOSTS ? Segments.WITH_GHOSTS : Segments.LIT_ONLY);
    }

    // Hairline digits for AMOLED watches at rest.
    function rest(dc as Dc, clock as System.ClockTime, dx as Number, dy as Number) as Void {
        block(dc, Segments.ofTime(clock), dx, dy, Cfg.MAIN, Cfg.VALUE, Segments.OUTLINE);
    }

    function block(dc as Dc, digits as Array<Number>, dx as Number, dy as Number,
                   hours as Number, minutes as Number, mode as Number) as Void {
        var n = digits.size();
        var right = Cfg.TIME_X + Cfg.TIME_W / 2 - Cfg.DIGIT_W + dx;
        var step = Cfg.DIGIT_W + Cfg.DIGIT_GAP;
        var top = Cfg.TIME_Y - Cfg.TIME_H / 2 + dy;
        var below = top + Cfg.DIGIT_H + Cfg.ROW_GAP;
        if (n == 4) {
            Segments.digit(dc, right - step, top, digits[0], hours, mode);
        }
        Segments.digit(dc, right, top, digits[n - 3], hours, mode);
        Segments.digit(dc, right - step, below, digits[n - 2], minutes, mode);
        Segments.digit(dc, right, below, digits[n - 1], minutes, mode);
    }
}
