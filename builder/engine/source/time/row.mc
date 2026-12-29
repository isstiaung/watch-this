import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;

// Time style: hours and minutes side by side, in a frame.
module TimeStyle {
    function draw(dc as Dc, clock as System.ClockTime, left as Number, critical as Boolean,
                  accent as Number, awake as Boolean) as Void {
        var settings = System.getDeviceSettings();
        var l = Cfg.TIME_X - Cfg.TIME_W / 2;
        var r = l + Cfg.TIME_W;
        var t = Cfg.TIME_Y - Cfg.TIME_H / 2;
        var b = t + Cfg.TIME_H;
        if (critical) {
            hazard(dc, l, t, r, b);
        } else if (Cfg.FRAME) {
            frame(dc, l, t, r, b, settings, accent);
        }

        var digits = Segments.ofTime(clock);
        if (!settings.is24Hour) {
            meridiem(dc, clock.hour >= 12 ? "PM" : "AM", l, t, digits.size(), critical);
        }
        digits = Segments.waking(digits, left);
        var y = Cfg.TIME_Y - Cfg.DIGIT_H / 2;
        if (Wake.dark(left)) {
            row(dc, digits, y, 0, Cfg.GHOST, Segments.OUTLINE, true);
            return;
        }
        var colon = !Cfg.BLINK || !awake || left > 0 || clock.sec % 2 == 0;
        if (Cfg.ECHO) {
            row(dc, digits, y, Draw.px(left > 0 ? 6 : 2) * -1, Cfg.ECHO_COLOUR, Segments.LIT_ONLY, colon);
        }
        row(dc, digits, y, 0, Cfg.MAIN, Cfg.GHOSTS ? Segments.WITH_GHOSTS : Segments.LIT_ONLY, colon);

        if (Cfg.WAKE == Wake.SCRAMBLE && left > Wake.FRAMES / 2) {
            // Tear two bands of the display sideways.
            for (var band = 0; band < 2; band++) {
                dc.setClip(l + Draw.px(4), y + Math.rand() % (Cfg.DIGIT_H - Draw.px(10)),
                    r - l - Draw.px(8), Draw.px(9));
                dc.setColor(Cfg.BG, Cfg.BG);
                dc.clear();
                row(dc, digits, y, band == 0 ? Draw.px(12) : Draw.px(9) * -1,
                    band == 0 ? Cfg.MAIN : Cfg.VALUE, Segments.LIT_ONLY, colon);
            }
            dc.clearClip();
        }
    }

    // Hairline digits for AMOLED watches at rest.
    function rest(dc as Dc, clock as System.ClockTime, dx as Number, dy as Number) as Void {
        row(dc, Segments.ofTime(clock), Cfg.TIME_Y - Cfg.DIGIT_H / 2 + dy, dx, Cfg.MAIN,
            Segments.OUTLINE, true);
    }

    function width(n as Number) as Number {
        return n * Cfg.DIGIT_W + (n - 2) * Cfg.DIGIT_GAP + Cfg.COLON_W;
    }

    function row(dc as Dc, digits as Array<Number>, y as Number, dx as Number,
                 colour as Number, mode as Number, colon as Boolean) as Void {
        var n = digits.size();
        var x = Cfg.TIME_X - width(n) / 2 + dx;
        for (var i = 0; i < n; i++) {
            if (i == n - 2) {
                if (colon) {
                    var dot = Draw.px(7);
                    var c = x + Cfg.COLON_W / 2 - dot / 2;
                    Draw.ink(dc, colour);
                    dc.setPenWidth(1);
                    var upper = y + Cfg.DIGIT_H / 3 - dot / 2;
                    var lower = y + 2 * Cfg.DIGIT_H / 3 - dot / 2;
                    if (mode == Segments.OUTLINE) {
                        dc.drawRectangle(c + 1, upper, dot, dot);
                        dc.drawRectangle(c - 1, lower, dot, dot);
                    } else {
                        dc.fillRectangle(c + 1, upper, dot, dot);
                        dc.fillRectangle(c - 1, lower, dot, dot);
                    }
                }
                x += Cfg.COLON_W;
            }
            Segments.digit(dc, x, y, digits[i], colour, mode);
            x += Cfg.DIGIT_W;
            if (i == n - 4 || i == n - 2) {
                x += Cfg.DIGIT_GAP;
            }
        }
    }

    // AM/PM: set into a gap in the frame or hazard tape, or above the first digit.
    function meridiem(dc as Dc, flag as String, l as Number, t as Number, digits as Number,
                      critical as Boolean) as Void {
        var x = Cfg.TIME_X - width(digits) / 2;
        var y = Cfg.TIME_Y - Cfg.DIGIT_H / 2 - Draw.px(10);
        if (Cfg.FRAME || critical) {
            x = l + Draw.px(22);
            y = t - Draw.px(1);
            dc.setColor(Cfg.BG, Cfg.BG);
            dc.fillRectangle(x - Draw.px(4), t - Draw.px(3),
                dc.getTextWidthInPixels(flag, Draw.labelFont) + Draw.px(8), Draw.px(critical ? 11 : 5));
        }
        Draw.ink(dc, Cfg.LEGEND);
        dc.drawText(x, y, Draw.labelFont, flag, Graphics.TEXT_JUSTIFY_LEFT | Draw.VCENTER);
    }

    // HUD frame with two cut corners. The heavy bars on the other two are lamps:
    // top-right lights with unread notifications, bottom-left dims without a phone.
    function frame(dc as Dc, l as Number, t as Number, r as Number, b as Number,
                   settings as System.DeviceSettings, accent as Number) as Void {
        var cut = Draw.px(12);
        Draw.ink(dc, accent);
        dc.setPenWidth(Draw.pen(1));
        Draw.outline(dc, [[l + cut, t], [r, t], [r, b - cut], [r - cut, b], [l, b], [l, t + cut]]);

        var bar = Draw.px(44);
        var thick = Draw.px(4);
        var rise = Draw.px(18);
        Draw.ink(dc, settings.notificationCount > 0 ? Cfg.VALUE : accent);
        dc.fillRectangle(r - bar, t - 1, bar, thick);
        dc.fillRectangle(r - thick + 1, t, thick, rise);
        Draw.ink(dc, settings.phoneConnected ? accent : Cfg.TRACK);
        dc.fillRectangle(l, b - thick + 2, bar, thick);
        dc.fillRectangle(l - 1, b - rise, thick, rise);
    }

    // Battery nearly flat: hazard tape above and below the time.
    function hazard(dc as Dc, l as Number, t as Number, r as Number, b as Number) as Void {
        var tape = Draw.px(6);
        Draw.ink(dc, Cfg.WARN);
        dc.fillRectangle(l, t - 1, r - l, tape);
        dc.fillRectangle(l, b - tape + 1, r - l, tape);

        Draw.ink(dc, Cfg.BG);
        dc.setPenWidth(Draw.pen(3));
        for (var x = l + Draw.px(4); x < r - Draw.px(4); x += Draw.px(11)) {
            dc.drawLine(x, t + tape, x + Draw.px(7), t - 2);
            dc.drawLine(x, b + 2, x + Draw.px(7), b - tape);
        }
    }
}
