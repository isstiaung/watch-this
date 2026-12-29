import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.Timer;
import Toybox.WatchUi;

// The face engine. It holds no design decisions: the exporter generates Cfg
// (colours, effects and sizes in this watch's pixels) and Layout (which parts to
// draw and where), and copies in only the time style and parts the face uses.
// builder/web/preview.js draws the same thing in the browser; change both together.
class FaceView extends WatchUi.WatchFace {
    private const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    private const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                            "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    private const CRITICAL_BATTERY = 5.0;

    // What the screen is doing. enter() is the only place that changes it:
    //   RESTING --wrist raised--> WAKING --last frame--> AWAKE --wrist lowered--> RESTING
    enum { RESTING, WAKING, AWAKE }
    private var _screen as Number = AWAKE;
    // Wake-up frames still to draw; above zero only while WAKING.
    private var _left as Number = 0;

    private var _metrics as Metrics = new Metrics();
    private var _timer as Timer.Timer = new Timer.Timer();
    private var _burnIn as Boolean = false;

    function initialize() {
        WatchFace.initialize();
        Draw.loadFonts();
        var settings = System.getDeviceSettings();
        _burnIn = (settings has :requiresBurnInProtection) && settings.requiresBurnInProtection;
    }

    function onShow() as Void {
        _metrics.invalidate();
    }

    function onExitSleep() as Void {
        enter(Cfg.WAKE == Wake.NONE ? AWAKE : WAKING);
    }

    function onEnterSleep() as Void {
        enter(RESTING);
    }

    function onHide() as Void {
        if (_screen == WAKING) {
            enter(AWAKE);
        }
    }

    function onWakeFrame() as Void {
        WatchUi.requestUpdate();
    }

    private function enter(screen as Number) as Void {
        _timer.stop();
        _screen = screen;
        _left = 0;
        if (screen == WAKING) {
            _left = Wake.FRAMES;
            try {
                _timer.start(method(:onWakeFrame), Wake.FRAME_MS, true);
            } catch (e) {
                // No timer to spare: skip the animation.
                _screen = AWAKE;
                _left = 0;
            }
        }
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        var clock = System.getClockTime();
        dc.setColor(Cfg.BG, Cfg.BG);
        dc.clear();

        if (_burnIn && _screen == RESTING) {
            // Hairlines that move a little every minute: few pixels are lit, and
            // none for long.
            TimeStyle.rest(dc, clock, (clock.min % 5 - 2) * Draw.px(3),
                ((clock.min / 5) % 5 - 2) * Draw.px(3));
            return;
        }

        _metrics.tick(clock.min);
        var awake = _screen != RESTING;
        var accent = accentNow();
        var critical = System.getSystemStats().battery < CRITICAL_BATTERY;
        var litTicks = Wake.litTicks(_left);
        if (Cfg.RING || litTicks >= 0) {
            var runner = Cfg.RUNNER && Cfg.RING_RUNNER && awake;
            drawMinuteTrack(dc, clock.min, runner ? clock.sec : -1, litTicks, accent);
        }
        drawDate(dc);
        Layout.draw(dc, _metrics, critical && awake && clock.sec % 2 == 1);
        TimeStyle.draw(dc, clock, _left, critical, accent, awake);

        if (_screen == WAKING) {
            _left--;
            if (_left == 0) {
                enter(AWAKE);
            }
        }
    }

    private function accentNow() as Number {
        var stress = Cfg.STRESS_ACCENT ? _metrics.number(Metrics.STRESS) : null;
        if (stress == null || stress <= 50) {
            return Cfg.ACCENT;
        }
        return stress <= 75 ? Cfg.ACCENT_MID : Cfg.ACCENT_HIGH;
    }

    // Sixty ticks; minutes already passed are lit and the current one stands
    // out, so the ring reads like a minute hand. -1 hides the seconds runner.
    private function drawMinuteTrack(dc as Dc, minute as Number, second as Number,
                                     litTicks as Number, accent as Number) as Void {
        var c = Cfg.SIZE / 2;
        var outer = c - 1;
        for (var i = 0; i < 60; i++) {
            var major = i % 5 == 0;
            var inner = outer - Draw.px(major ? 11 : 6);
            var bold = major;
            var colour = Cfg.TRACK;
            if (litTicks >= 0) {
                colour = i < litTicks ? Cfg.MAIN : Cfg.TRACK;
                bold = major || i == litTicks - 1;
            } else if (i == second) {
                colour = accent;
                inner = outer - Draw.px(15);
                bold = true;
            } else if (i == minute) {
                colour = Cfg.VALUE;
                inner = outer - Draw.px(13);
                bold = true;
            } else if (i < minute) {
                colour = major ? Cfg.MAIN : Cfg.PASSED;
            }
            Draw.ink(dc, colour);
            dc.setPenWidth(Draw.pen(bold ? 3 : 1));
            var angle = Math.PI * i / 30.0;
            var sin = Math.sin(angle);
            var cos = Math.cos(angle);
            dc.drawLine(c + inner * sin, c - inner * cos, c + outer * sin, c - outer * cos);
        }
    }

    // Day of the week, day of the month on a cut-corner tag, and the month
    // unless the layout asked for the short form.
    private function drawDate(dc as Dc) as Void {
        var now = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        var y = Cfg.DATE_Y;
        var w = Draw.px(38);
        var h = Draw.px(24);
        var cut = Draw.px(7);
        var gap = Draw.px(9);
        // The short form is centred as a pair; the full one around the tag.
        var cx = Cfg.DATE_SHORT ? Cfg.DATE_X + Draw.px(24) : Cfg.DATE_X;

        Draw.ink(dc, Cfg.VALUE);
        dc.drawText(cx - w / 2 - gap, y, Draw.dateFont, DAYS[(now.day_of_week as Number) - 1],
            Graphics.TEXT_JUSTIFY_RIGHT | Draw.VCENTER);
        if (!Cfg.DATE_SHORT) {
            Draw.ink(dc, Cfg.LEGEND);
            dc.drawText(cx + w / 2 + gap, y, Draw.dateFont, MONTHS[(now.month as Number) - 1],
                Graphics.TEXT_JUSTIFY_LEFT | Draw.VCENTER);
        }

        var l = cx - w / 2;
        var t = y - h / 2;
        Draw.ink(dc, Cfg.MAIN);
        dc.fillPolygon([[l + cut, t], [l + w, t], [l + w, t + h - cut],
                        [l + w - cut, t + h], [l, t + h], [l, t + cut]] as Array<Graphics.Point2D>);
        Draw.ink(dc, Cfg.BG);
        dc.drawText(cx, y, Draw.dateFont, now.day.format("%02d"), Draw.MIDDLE);
    }
}
