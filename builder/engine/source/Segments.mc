import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;

// What every digital time style shares: which digits to show, and the seven segments most of them are made of.
// The digits themselves are drawn by the one file from digits/ that a face uses.
module Segments {
    // Which segments each digit lights: bit 0 = top, then clockwise (top-right,
    // bottom-right, bottom, bottom-left, top-left), bit 6 = middle.
    const LIT = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111];

    enum { LIT_ONLY, WITH_GHOSTS, OUTLINE }

    // In 12-hour mode a single-digit hour has no leading zero: three digits, not four.
    function ofTime(clock as System.ClockTime) as Array<Number> {
        var hour = clock.hour;
        var minute = clock.min;
        if (!System.getDeviceSettings().is24Hour) {
            hour = hour % 12;
            if (hour == 0) {
                hour = 12;
            }
            if (hour < 10) {
                return [hour, minute / 10, minute % 10];
            }
        }
        return [hour / 10, hour % 10, minute / 10, minute % 10];
    }

    // The digits to show while a wake-up plays; the real ones once it is over.
    function waking(digits as Array<Number>, left as Number) as Array<Number> {
        if (left == 0) {
            return digits;
        }
        var n = digits.size();
        for (var i = 0; i < n; i++) {
            if (Wake.allLit(left)) {
                digits[i] = 8;
            } else if (Cfg.WAKE == Wake.SCRAMBLE && left > 2 * (n - 1 - i)) {
                digits[i] = Math.rand() % 10;
            } else if (Cfg.WAKE == Wake.COUNT) {
                digits[i] = digits[i] * (Wake.FRAMES - left) / Wake.FRAMES;
            }
        }
        return digits;
    }

    function isLit(number as Number, bit as Number) as Boolean {
        return ((LIT[number] >> bit) & 1) == 1;
    }

    // Outline of one segment of a digit whose top left corner is at x, y.
    function bar(x as Number, y as Number, bit as Number) as Array< Array<Number> > {
        var k = Cfg.SEG_HALF;
        var l = x + k;
        var r = x + Cfg.DIGIT_W - k;
        var t = y + k;
        var m = y + Cfg.DIGIT_H / 2;
        var b = y + Cfg.DIGIT_H - k;
        switch (bit) {
            case 0: return between(l, t, r, t, m);
            case 1: return between(r, t, r, m, m);
            case 2: return between(r, m, r, b, m);
            case 3: return between(l, b, r, b, m);
            case 4: return between(l, m, l, b, m);
            case 5: return between(l, t, l, m, m);
        }
        return between(l, m, r, m, m);
    }

    // Outline of a pointed bar from (x1,y1) to (x2,y2), horizontal or vertical,
    // leaned slightly to the right around midY like LCD numerals.
    function between(x1 as Number, y1 as Number, x2 as Number, y2 as Number,
                     midY as Number) as Array< Array<Number> > {
        var k = Cfg.SEG_HALF;
        var pts;
        if (y1 == y2) {
            pts = [[x1 + 1, y1], [x1 + 1 + k, y1 - k], [x2 - 1 - k, y1 - k],
                   [x2 - 1, y1], [x2 - 1 - k, y1 + k], [x1 + 1 + k, y1 + k]];
        } else {
            pts = [[x1, y1 + 1], [x1 + k, y1 + 1 + k], [x1 + k, y2 - 1 - k],
                   [x1, y2 - 1], [x1 - k, y2 - 1 - k], [x1 - k, y1 + 1 + k]];
        }
        for (var i = 0; i < 6; i++) {
            pts[i][0] += (midY - pts[i][1]) / 9;
        }
        return pts;
    }
}
