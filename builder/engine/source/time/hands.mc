import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;

// Time style: hour markers and hands.
module TimeStyle {
    function draw(dc as Dc, clock as System.ClockTime, left as Number, critical as Boolean,
                  accent as Number, awake as Boolean) as Void {
        var colour = critical ? Cfg.ALERT : Cfg.MAIN;
        markers(dc);
        var minute = clock.min / 60.0;
        var hour = (clock.hour % 12 + minute) / 12.0;
        if (left > 0 && Cfg.WAKE == Wake.COUNT) {
            // Swing out from twelve, slowing as they arrive.
            var gone = left.toFloat() / Wake.FRAMES;
            hour *= 1 - gone * gone;
            minute *= 1 - gone * gone;
        } else if (left > 3 && Cfg.WAKE == Wake.SCRAMBLE) {
            hour = Math.rand() % 60 / 60.0;
            minute = Math.rand() % 60 / 60.0;
        }
        if (Wake.dark(left)) {
            hand(dc, hour, Cfg.HOUR, Cfg.HAND_W, 0, Cfg.GHOST, true);
            hand(dc, minute, Cfg.MINUTE, Cfg.HAND_W * 3 / 4, 0, Cfg.GHOST, true);
            return;
        }
        if (Cfg.ECHO) {
            var shift = Draw.px(left > 0 ? 6 : 3) * -1;
            hand(dc, hour, Cfg.HOUR, Cfg.HAND_W, shift, Cfg.ECHO_COLOUR, false);
            hand(dc, minute, Cfg.MINUTE, Cfg.HAND_W * 3 / 4, shift, Cfg.ECHO_COLOUR, false);
        }
        // A dark edge keeps each hand readable over whatever it crosses.
        hand(dc, hour, Cfg.HOUR + Draw.px(3), Cfg.HAND_W + Draw.px(3), 0, Cfg.BG, false);
        hand(dc, hour, Cfg.HOUR, Cfg.HAND_W, 0, colour, false);
        hand(dc, minute, Cfg.MINUTE + Draw.px(3), Cfg.HAND_W * 3 / 4 + Draw.px(3), 0, Cfg.BG, false);
        hand(dc, minute, Cfg.MINUTE, Cfg.HAND_W * 3 / 4, 0, colour, false);
        if (Cfg.RUNNER && awake) {
            var angle = Math.PI * clock.sec / 30.0;
            var sin = Math.sin(angle);
            var cos = Math.cos(angle);
            var tail = Draw.px(20);
            Draw.ink(dc, accent);
            dc.setPenWidth(Draw.pen(2));
            dc.drawLine(Cfg.TIME_X - tail * sin, Cfg.TIME_Y + tail * cos,
                Cfg.TIME_X + Cfg.SECOND * sin, Cfg.TIME_Y - Cfg.SECOND * cos);
        }
        Draw.ink(dc, accent);
        dc.fillCircle(Cfg.TIME_X, Cfg.TIME_Y, Draw.px(6));
        Draw.ink(dc, Cfg.BG);
        dc.fillCircle(Cfg.TIME_X, Cfg.TIME_Y, Draw.px(2));
    }

    // Hairline hands for AMOLED watches at rest.
    function rest(dc as Dc, clock as System.ClockTime, dx as Number, dy as Number) as Void {
        var minute = clock.min / 60.0;
        hand(dc, (clock.hour % 12 + minute) / 12.0, Cfg.HOUR, Cfg.HAND_W, dx, Cfg.MAIN, true);
        hand(dc, minute, Cfg.MINUTE, Cfg.HAND_W * 3 / 4, dx, Cfg.MAIN, true);
    }

    // Twelve blocks inside the minute track, longer at the quarters.
    function markers(dc as Dc) as Void {
        var c = Cfg.SIZE / 2;
        var outer = c - Draw.px(16);
        Draw.ink(dc, Cfg.MAIN);
        for (var i = 0; i < 12; i++) {
            var inner = outer - Draw.px(i % 3 == 0 ? 14 : 9);
            var angle = Math.PI * i / 6.0;
            var sin = Math.sin(angle);
            var cos = Math.cos(angle);
            dc.setPenWidth(Draw.pen(i % 3 == 0 ? 6 : 4));
            dc.drawLine(c + inner * sin, c - inner * cos, c + outer * sin, c - outer * cos);
        }
    }

    // turn is the fraction of a full circle, clockwise from twelve.
    function hand(dc as Dc, turn as Float, length as Number, half as Number, dx as Number,
                  colour as Number, hollow as Boolean) as Void {
        var angle = 2 * Math.PI * turn;
        var sin = Math.sin(angle);
        var cos = Math.cos(angle);
        var tail = Draw.px(14) * -1;
        var shape = [[half * -1 / 2, tail], [half / 2, tail], [half, length * 7 / 10],
                     [0, length], [half * -1, length * 7 / 10]];
        var pts = [] as Array< Array<Number> >;
        for (var i = 0; i < shape.size(); i++) {
            var x = shape[i][0];
            var y = shape[i][1];
            pts.add([Math.round(Cfg.TIME_X + dx + x * cos + y * sin).toNumber(),
                     Math.round(Cfg.TIME_Y + x * sin - y * cos).toNumber()]);
        }
        Draw.ink(dc, colour);
        if (hollow) {
            dc.setPenWidth(1);
            Draw.outline(dc, pts);
        } else {
            dc.fillPolygon(pts as Array<Graphics.Point2D>);
        }
    }
}
