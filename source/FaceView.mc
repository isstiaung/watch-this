import Toybox.Activity;
import Toybox.ActivityMonitor;
import Toybox.Complications;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.SensorHistory;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.Timer;
import Toybox.UserProfile;
import Toybox.WatchUi;

// "Neon Chakra": an Indian-cyberpunk ana-digi face for the fenix 7X.
//   - minute track round the edge that fills as the hour passes
//   - marigold-yellow segmented time (unlit segments faintly outlined) in a HUD frame
//   - step wheel at 6 o'clock: a 24-spoke chakra that fills toward the step
//     goal, with the step count beneath it
//   - left of it, energy: watch battery, last night, body battery
//   - right of it, state: stress, VO2 max, solar
//   - heart rate at 12 o'clock (coloured by effort)
//   - the accent colour follows stress: indigo normally, sindoor (vermilion)
//     when stress is medium, red when it is high
//   - on a wrist raise: the digits scramble and tear before locking on, then a
//     seconds runner circles the ring and the colon blinks until low power
//   - the frame's corner bars double as lamps: top-right turns white with
//     unread notifications, bottom-left goes grey when the phone link is down
//   - below 5% battery the frame becomes hazard tape and the battery icon flashes
// The 64-colour screen only has 00/55/AA/FF per channel, so every colour
// below is picked from that palette to avoid dithering.
class FaceView extends WatchUi.WatchFace {
    // Marigold carries the data, white the small numbers, grey the legends;
    // indigo is the one cool colour, and red always means something.
    // On the real screen only fully-on channels look vivid: an orange such as
    // 0xFFAA00 (half-level green) comes out dull, so the main colour is the
    // pure yellow 0xFFFF00 and the orange is kept for the quiet minute ticks.
    private const BG = 0x000000;
    private const MARIGOLD = 0xFFFF00; // time digits, wheel, icons, date tag, passed five-minute marks
    private const WHITE = 0xFFFFFF;   // small numbers, day name, current minute
    private const LEGEND = 0xAAAAAA;  // printed dial text
    private const AMBER = 0xFFAA00;   // minute ticks already passed
    private const INDIGO = 0x5555FF;  // glitch echo
    private const GHOST = 0x550000;   // outline of unlit segments
    private const TRACK = 0x555555;   // unlit ring and spokes
    private const YELLOW = 0xFFFF00;  // hazard tape, raised heart rate
    private const RED = 0xFF0000;     // heart, low battery, hard effort

    // Accent (frame, seconds runner) by stress level: indigo against the
    // yellow digits normally, heating to sindoor and then red.
    private const ACCENT_NORMAL = 0x5555FF;
    private const ACCENT_ELEVATED = 0xFF5500;
    private const ACCENT_HIGH = 0xFF0000;

    private const CRITICAL_BATTERY = 5.0;

    // Letters that select each icon in the icon font (see tools/make_icons.py).
    private const ICON_HEART = "H";
    private const ICON_STEPS = "F";
    private const ICON_NIGHT = "M";
    private const ICON_BODY = "L";
    private const ICON_STRESS = "S";
    private const ICON_SOLAR = "U";

    private const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    private const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                            "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

    // Which of the seven segments each digit lights: bit 0 = top, then
    // clockwise (top-right, bottom-right, bottom, bottom-left, top-left), bit 6 = middle.
    private const SEGMENTS = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111];

    private const DIGIT_W = 36;
    private const DIGIT_H = 56;
    private const DIGIT_GAP = 8;
    private const COLON_W = 24;
    private const SEG_HALF = 4;     // half the segment thickness
    private const GLITCH_SHIFT = 2; // how far the echo sits to the left

    // Wake-up burst: this many fast frames of scramble before the time locks on.
    private const BURST_FRAMES = 8;
    private const BURST_FRAME_MS = 80;

    private const WHEEL_SPOKES = 24;

    // Layout grid. Everything is centred on the dial's vertical axis. Below
    // the time, the step wheel and the middle stat row share one centre line,
    // and the other two rows sit one ROW_STEP above and below it.
    // Each stat is a 16px icon box, a gap, then the value: the left column is
    // flush to COL_L, the right column mirrors it and is flush to COL_R.
    private const HEART_Y = 35;
    private const DATE_Y = 63;
    private const FRAME_LEFT = 38;
    private const FRAME_TOP = 84;
    private const FRAME_HEIGHT = 68;
    private const WHEEL_Y = 200;
    private const WHEEL_INNER = 23;
    private const WHEEL_OUTER = 31;
    private const WHEEL_DOTS = 35; // radius of the ring of dots outside the spokes
    private const STEPS_Y = 249;   // step count, under the wheel at 6 o'clock
    private const ROW_STEP = 22;
    private const COL_L = 55;
    private const COL_R = 225;
    private const ICON_BOX = 16;
    private const ICON_GAP = 4;

    // Body battery, stress, sleep and VO2 max move slowly; re-read them rarely.
    private const SLOW_REFRESH_MINUTES = 5;
    private var _slowAge as Number = SLOW_REFRESH_MINUTES;
    private var _lastMinute as Number = -1;
    private var _night as String = "--";
    private var _vo2 as String = "--";
    private var _body as String = "--";
    private var _stress as Number? = null;
    private var _accent as Number = ACCENT_NORMAL;

    private var _awake as Boolean = true;
    private var _burst as Number = 0; // fast frames left in the wake-up burst
    private var _timer as Timer.Timer? = null;

    private var _labelFont as WatchUi.FontResource;
    private var _valueFont as WatchUi.FontResource;
    private var _dateFont as WatchUi.FontResource;
    private var _iconFont as WatchUi.FontResource;

    function initialize() {
        WatchFace.initialize();
        _labelFont = WatchUi.loadResource(Rez.Fonts.LabelFont) as WatchUi.FontResource;
        _valueFont = WatchUi.loadResource(Rez.Fonts.ValueFont) as WatchUi.FontResource;
        _dateFont = WatchUi.loadResource(Rez.Fonts.DateFont) as WatchUi.FontResource;
        _iconFont = WatchUi.loadResource(Rez.Fonts.IconFont) as WatchUi.FontResource;
    }

    function onShow() as Void {
        _slowAge = SLOW_REFRESH_MINUTES;
    }

    // Wrist raised: the watch redraws every second for a few seconds. A
    // short-lived timer adds the fast frames for the scramble.
    function onExitSleep() as Void {
        _awake = true;
        _burst = BURST_FRAMES;
        try {
            if (_timer == null) {
                _timer = new Timer.Timer();
            }
            (_timer as Timer.Timer).start(method(:onBurstFrame), BURST_FRAME_MS, true);
        } catch (e) {
            // No timer available: settle for a single scrambled frame.
            _burst = 1;
        }
        WatchUi.requestUpdate();
    }

    // Back to one redraw a minute: drop everything that moves.
    function onEnterSleep() as Void {
        _awake = false;
        endBurst();
        WatchUi.requestUpdate();
    }

    function onHide() as Void {
        endBurst();
    }

    function onBurstFrame() as Void {
        WatchUi.requestUpdate();
    }

    private function endBurst() as Void {
        _burst = 0;
        if (_timer != null) {
            _timer.stop();
        }
    }

    function onUpdate(dc as Dc) as Void {
        var cx = dc.getWidth() / 2;

        var clock = System.getClockTime();
        if (clock.min != _lastMinute) {
            _lastMinute = clock.min;
            _slowAge++;
        }
        if (_slowAge >= SLOW_REFRESH_MINUTES) {
            _slowAge = 0;
            refreshSlowData();
        }

        var stats = System.getSystemStats();
        var battery = stats.battery;
        var critical = battery < CRITICAL_BATTERY;

        dc.setColor(BG, BG);
        dc.clear();

        drawMinuteTrack(dc, cx, clock.min, _awake ? clock.sec : -1);
        drawHeartRate(dc, cx, HEART_Y);
        drawDate(dc, cx, DATE_Y);
        drawTimeWindow(dc, cx, clock, critical);

        var solar = (stats has :solarIntensity) ? stats.solarIntensity : null;
        var info = ActivityMonitor.getInfo();
        var steps = info.steps;
        var goal = info.stepGoal;
        var stepLevel = 0.0;
        if (steps != null && goal != null && goal > 0) {
            stepLevel = steps.toFloat() / goal;
        }
        var batteryColour = battery <= 20 ? RED : MARIGOLD;
        if (critical && _awake && clock.sec % 2 == 1) {
            batteryColour = TRACK; // flash
        }

        // Left column, energy: watch battery, last night, body battery.
        // Right column, state: stress, VO2 max, solar.
        // The middle row is the narrowest (the wheel is widest there), so it
        // holds the two values that never reach three digits.
        var above = WHEEL_Y - ROW_STEP;
        var below = WHEEL_Y + ROW_STEP;
        drawBatteryIcon(dc, COL_L, above, battery, batteryColour);
        drawStatValue(dc, above, true, battery.format("%d"), battery <= 20 ? RED : WHITE);
        drawStat(dc, WHEEL_Y, true, _iconFont, ICON_NIGHT, _night);
        drawStat(dc, below, true, _iconFont, ICON_BODY, _body);
        drawStat(dc, above, false, _iconFont, ICON_STRESS, _stress != null ? _stress.toString() : "--");
        drawStat(dc, WHEEL_Y, false, _labelFont, "O2", _vo2);
        drawStat(dc, below, false, _iconFont, ICON_SOLAR, solar != null ? solar.toString() : "--");
        drawStepWheel(dc, cx, steps != null ? steps.toString() : "--", stepLevel);

        if (_burst > 0) {
            _burst--;
            if (_burst == 0) {
                endBurst();
            }
        }
    }

    // ---- dial furniture -------------------------------------------------

    // Sixty ticks; the ones for minutes already passed this hour are lit and
    // the current minute is white, so the ring reads like a minute hand.
    // While awake a runner in the accent colour marks the seconds (-1 hides it).
    private function drawMinuteTrack(dc as Dc, cx as Number, minute as Number,
                                     second as Number) as Void {
        var outer = cx - 1;
        for (var i = 0; i < 60; i++) {
            var major = i % 5 == 0;
            var inner = outer - (major ? 11 : 6);
            var bold = major;
            if (i == second) {
                dc.setColor(_accent, Graphics.COLOR_TRANSPARENT);
                inner = outer - 15;
                bold = true;
            } else if (i == minute) {
                dc.setColor(WHITE, Graphics.COLOR_TRANSPARENT);
                inner = outer - 13;
                bold = true;
            } else if (i < minute) {
                dc.setColor(major ? MARIGOLD : AMBER, Graphics.COLOR_TRANSPARENT);
            } else {
                dc.setColor(TRACK, Graphics.COLOR_TRANSPARENT);
            }
            dc.setPenWidth(bold ? 3 : 1);
            var angle = Math.PI * i / 30.0;
            var sin = Math.sin(angle);
            var cos = Math.cos(angle);
            dc.drawLine(cx + inner * sin, cx - inner * cos, cx + outer * sin, cx - outer * cos);
        }
    }

    private function drawHeartRate(dc as Dc, cx as Number, y as Number) as Void {
        var hr = readHeartRate();
        var text = hr != null ? hr.toString() : "--";
        var iconW = ICON_BOX;
        var gap = ICON_GAP;
        var x = cx - (iconW + gap + dc.getTextWidthInPixels(text, _valueFont)) / 2;
        var just = Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER;

        dc.setColor(RED, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, y, _iconFont, ICON_HEART, just);

        dc.setColor(heartColour(hr), Graphics.COLOR_TRANSPARENT);
        dc.drawText(x + iconW + gap, y, _valueFont, text,
            Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // White at rest, yellow from heart-rate zone 2, red from zone 4.
    private function heartColour(hr as Number?) as Number {
        if (hr == null) {
            return WHITE;
        }
        var zones = UserProfile.getHeartRateZones(UserProfile.HR_ZONE_SPORT_GENERIC);
        if (zones.size() >= 4) {
            if (hr > zones[3]) {
                return RED;
            } else if (hr > zones[1]) {
                return YELLOW;
            }
        }
        return WHITE;
    }

    // Day and month printed on the dial, day-of-month on a cut-corner tag.
    private function drawDate(dc as Dc, cx as Number, y as Number) as Void {
        var now = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        var day = DAYS[(now.day_of_week as Number) - 1];
        var month = MONTHS[(now.month as Number) - 1];
        var w = 38;
        var h = 24;
        var cut = 7;
        var gap = 9;
        var vcenter = Graphics.TEXT_JUSTIFY_VCENTER;

        dc.setColor(WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - w / 2 - gap, y, _dateFont, day, Graphics.TEXT_JUSTIFY_RIGHT | vcenter);
        dc.setColor(LEGEND, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + w / 2 + gap, y, _dateFont, month, Graphics.TEXT_JUSTIFY_LEFT | vcenter);

        var l = cx - w / 2;
        var t = y - h / 2;
        dc.setColor(MARIGOLD, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon([[l + cut, t], [l + w, t], [l + w, t + h - cut],
                        [l + w - cut, t + h], [l, t + h], [l, t + cut]] as Array<Graphics.Point2D>);
        dc.setColor(BG, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, y, _dateFont, now.day.format("%02d"), Graphics.TEXT_JUSTIFY_CENTER | vcenter);
    }

    private function drawTimeWindow(dc as Dc, cx as Number, clock as System.ClockTime,
                                    critical as Boolean) as Void {
        var left = FRAME_LEFT;
        var top = FRAME_TOP;
        var right = 2 * cx - left;
        var bottom = top + FRAME_HEIGHT;
        var settings = System.getDeviceSettings();

        if (critical) {
            drawHazardFrame(dc, left, top, right, bottom);
        } else {
            drawFrame(dc, left, top, right, bottom, settings);
        }

        var hour = clock.hour;
        var flag = null;
        if (!settings.is24Hour) {
            flag = hour >= 12 ? "PM" : "AM";
            hour = hour % 12;
            if (hour == 0) {
                hour = 12;
            }
        }
        // In 12-hour mode a single-digit hour is shown without a leading zero,
        // and the three digits that remain are centred in the frame.
        var digits = [hour / 10, hour % 10, clock.min / 10, clock.min % 10];
        if (flag != null && hour < 10) {
            digits = digits.slice(1, null);
        }
        var n = digits.size();
        // Wake-up scramble: positions lock on left to right as the burst runs out.
        for (var i = 0; i < n; i++) {
            if (_burst > 2 * (n - 1 - i)) {
                digits[i] = Math.rand() % 10;
            }
        }

        // The colon sits before the last two digits; paired digits share a gap.
        var total = n * DIGIT_W + (n - 2) * DIGIT_GAP + COLON_W;
        var x = cx - total / 2;
        var y = top + (bottom - top - DIGIT_H) / 2;
        var xs = [] as Array<Number>;
        var colonX = 0;
        for (var i = 0; i < n; i++) {
            if (i == n - 2) {
                colonX = x + COLON_W / 2;
                x += COLON_W;
            }
            xs.add(x);
            x += DIGIT_W;
            if (i == n - 4 || i == n - 2) {
                x += DIGIT_GAP;
            }
        }
        // The colon blinks once a second while awake and stays lit otherwise.
        var colon = !_awake || clock.sec % 2 == 0;
        var tearing = _burst > BURST_FRAMES / 2 || _burst == 1 && BURST_FRAMES == 1;

        // Echo first, the real digits on top of it.
        drawTimeRow(dc, xs, y, digits, colonX, _burst > 0 ? -3 * GLITCH_SHIFT : -GLITCH_SHIFT,
            INDIGO, false, colon);
        drawTimeRow(dc, xs, y, digits, colonX, 0, MARIGOLD, true, colon);

        if (tearing) {
            // Tear two bands of the display sideways.
            for (var band = 0; band < 2; band++) {
                var bandY = y + Math.rand() % (DIGIT_H - 10);
                dc.setClip(left + 4, bandY, right - left - 8, 9);
                dc.setColor(BG, BG);
                dc.clear();
                drawTimeRow(dc, xs, y, digits, colonX, band == 0 ? 12 : -9,
                    band == 0 ? MARIGOLD : WHITE, false, colon);
            }
            dc.clearClip();
        }

        if (flag != null) {
            // AM/PM is set into the frame's top edge, clear of the digits.
            var flagX = left + 22;
            var flagW = dc.getTextWidthInPixels(flag, _labelFont);
            dc.setColor(BG, BG);
            dc.fillRectangle(flagX - 4, top - 2, flagW + 8, 5);
            dc.setColor(LEGEND, Graphics.COLOR_TRANSPARENT);
            dc.drawText(flagX, top, _labelFont, flag,
                Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    // HUD frame with two cut corners and heavier lamp bars on the other two.
    private function drawFrame(dc as Dc, left as Number, top as Number, right as Number,
                               bottom as Number, settings as System.DeviceSettings) as Void {
        var cut = 12;
        dc.setColor(_accent, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(1);
        var frame = [[left + cut, top], [right, top], [right, bottom - cut],
                     [right - cut, bottom], [left, bottom], [left, top + cut]];
        for (var i = 0; i < 6; i++) {
            var a = frame[i];
            var b = frame[(i + 1) % 6];
            dc.drawLine(a[0], a[1], b[0], b[1]);
        }

        dc.setColor(settings.notificationCount > 0 ? WHITE : _accent, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(right - 44, top - 1, 44, 4);
        dc.fillRectangle(right - 3, top, 4, 18);
        dc.setColor(settings.phoneConnected ? _accent : TRACK, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(left, bottom - 2, 44, 4);
        dc.fillRectangle(left - 1, bottom - 18, 4, 18);
    }

    // Battery-critical frame: yellow-and-black hazard tape top and bottom.
    private function drawHazardFrame(dc as Dc, left as Number, top as Number, right as Number,
                                     bottom as Number) as Void {
        var tape = 6;
        dc.setColor(YELLOW, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(left, top - 1, right - left, tape);
        dc.fillRectangle(left, bottom - tape + 1, right - left, tape);
        dc.setPenWidth(1);
        dc.drawLine(left, top, left, bottom);
        dc.drawLine(right - 1, top, right - 1, bottom);

        dc.setColor(BG, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(3);
        for (var x = left + 4; x < right - 4; x += 11) {
            dc.drawLine(x, top + tape, x + 7, top - 2);
            dc.drawLine(x, bottom + 2, x + 7, bottom - tape);
        }
    }

    // The time digits and the colon, moved sideways by dx.
    private function drawTimeRow(dc as Dc, xs as Array<Number>, y as Number, digits as Array<Number>,
                                 colonX as Number, dx as Number, colour as Number,
                                 ghosts as Boolean, colon as Boolean) as Void {
        for (var i = 0; i < digits.size(); i++) {
            drawDigit(dc, xs[i] + dx, y, digits[i], colour, ghosts);
        }
        if (colon) {
            var dot = 7;
            dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
            dc.fillRectangle(colonX - dot / 2 + 1 + dx, y + DIGIT_H / 3 - dot / 2, dot, dot);
            dc.fillRectangle(colonX - dot / 2 - 1 + dx, y + 2 * DIGIT_H / 3 - dot / 2, dot, dot);
        }
    }

    // One seven-segment digit. Unlit segments
    // are a deep-red hairline outline, and only when ghosts is set.
    private function drawDigit(dc as Dc, x as Number, y as Number, digit as Number,
                               colour as Number, ghosts as Boolean) as Void {
        var lit = SEGMENTS[digit];
        var k = SEG_HALF;
        var l = x + k;
        var r = x + DIGIT_W - k;
        var t = y + k;
        var m = y + DIGIT_H / 2;
        var b = y + DIGIT_H - k;
        for (var bit = 0; bit < 7; bit++) {
            var on = ((lit >> bit) & 1) == 1;
            if (!on && !ghosts) {
                continue;
            }
            var pts;
            switch (bit) {
                case 0: pts = bar(l, t, r, t, m); break;
                case 1: pts = bar(r, t, r, m, m); break;
                case 2: pts = bar(r, m, r, b, m); break;
                case 3: pts = bar(l, b, r, b, m); break;
                case 4: pts = bar(l, m, l, b, m); break;
                case 5: pts = bar(l, t, l, m, m); break;
                default: pts = bar(l, m, r, m, m); break;
            }
            if (on) {
                dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
                dc.fillPolygon(pts as Array<Graphics.Point2D>);
            } else {
                // Filled ghosts are heavy enough to read as "88:88"; a hairline is not.
                dc.setColor(GHOST, Graphics.COLOR_TRANSPARENT);
                dc.setPenWidth(1);
                for (var i = 0; i < 6; i++) {
                    var p = pts[i];
                    var q = pts[(i + 1) % 6];
                    dc.drawLine(p[0], p[1], q[0], q[1]);
                }
            }
        }
    }

    // Outline of a pointed bar from (x1,y1) to (x2,y2), horizontal or vertical,
    // leaned slightly to the right around midY like LCD numerals.
    private function bar(x1 as Number, y1 as Number, x2 as Number, y2 as Number,
                         midY as Number) as Array< Array<Number> > {
        var k = SEG_HALF;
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

    // One stat beside the step wheel: a glyph centred in its icon box (from the
    // icon font, or a short legend such as "O2" from the label font), then the value.
    private function drawStat(dc as Dc, y as Number, leftSide as Boolean,
                              glyphFont as WatchUi.FontResource, glyph as String,
                              value as String) as Void {
        var boxCentre = leftSide ? COL_L + ICON_BOX / 2 : COL_R - ICON_BOX / 2;
        dc.setColor(MARIGOLD, Graphics.COLOR_TRANSPARENT);
        dc.drawText(boxCentre, y, glyphFont, glyph,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        drawStatValue(dc, y, leftSide, value, WHITE);
    }

    // The value part of a stat: it starts (left column) or ends (right column)
    // a fixed distance from the column edge, so values line up down the column.
    private function drawStatValue(dc as Dc, y as Number, leftSide as Boolean, value as String,
                                   colour as Number) as Void {
        var offset = ICON_BOX + ICON_GAP;
        dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
        dc.drawText(leftSide ? COL_L + offset : COL_R - offset, y, _valueFont, value,
            (leftSide ? Graphics.TEXT_JUSTIFY_LEFT : Graphics.TEXT_JUSTIFY_RIGHT)
                | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // Watch battery drawn live inside an icon box: the fill tracks the charge.
    private function drawBatteryIcon(dc as Dc, x as Number, y as Number, percent as Float,
                                     colour as Number) as Void {
        var w = 14;
        var h = 9;
        var top = y - h / 2;
        dc.setPenWidth(1);
        dc.setColor(colour == TRACK ? RED : colour, Graphics.COLOR_TRANSPARENT);
        dc.drawRectangle(x, top, w, h);
        dc.fillRectangle(x + w, top + 3, 2, h - 6);
        var fill = Math.round((w - 4) * percent / 100.0).toNumber();
        if (fill < 1) {
            fill = 1;
        }
        dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(x + 2, top + 2, fill, h - 4);
    }

    // Step wheel: a 24-spoke chakra ringed by 24 dots, rangoli-style. Spokes and
    // dots light clockwise from the top as steps approach the daily goal
    // (level 0..1), the leading spoke in white.
    private function drawStepWheel(dc as Dc, cx as Number, value as String, level as Float) as Void {
        var y = WHEEL_Y;
        var inner = WHEEL_INNER;
        var outer = WHEEL_OUTER;
        var lit = (level * WHEEL_SPOKES + 0.5).toNumber();
        if (lit > WHEEL_SPOKES) {
            lit = WHEEL_SPOKES;
        } else if (lit == 0 && level > 0.02) {
            lit = 1;
        }
        dc.setPenWidth(3);
        for (var i = 0; i < WHEEL_SPOKES; i++) {
            var colour = TRACK;
            if (i == lit - 1 && lit < WHEEL_SPOKES) {
                colour = WHITE; // leading spoke
            } else if (i < lit) {
                colour = MARIGOLD;
            }
            dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
            var angle = Math.toRadians(90 - i * 360.0 / WHEEL_SPOKES);
            var cos = Math.cos(angle);
            var sin = Math.sin(angle);
            dc.drawLine(cx + inner * cos, y - inner * sin, cx + outer * cos, y - outer * sin);

            // Outer ring of dots, one between each pair of spokes, lit with them.
            if (colour == WHITE) {
                dc.setColor(MARIGOLD, Graphics.COLOR_TRANSPARENT);
            }
            var between = angle - Math.toRadians(180.0 / WHEEL_SPOKES);
            dc.fillCircle(cx + WHEEL_DOTS * Math.cos(between), y - WHEEL_DOTS * Math.sin(between), 1);
        }

        var vcenter = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
        dc.setColor(WHITE, Graphics.COLOR_TRANSPARENT);
        // The count sits under the wheel, where any number of digits fits; the
        // hub is too narrow for more than two.
        dc.drawText(cx, STEPS_Y, _valueFont, value, vcenter);
        dc.setColor(MARIGOLD, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, y, _iconFont, ICON_STEPS, vcenter);
    }

    // ---- data -----------------------------------------------------------

    private function refreshSlowData() as Void {
        _vo2 = readVo2Max();
        var body = readLatest(:getBodyBatteryHistory);
        _body = body != null ? body.toString() : "--";
        _stress = readLatest(:getStressHistory);
        _accent = accentFor(_stress);

        var score = readSleepScore();
        if (score != null) {
            _night = score.format("%d");
            return;
        }
        // No sleep score on this firmware: show the Body Battery regained
        // overnight instead.
        var gain = readOvernightRecharge();
        _night = gain != null ? gain.format("%d") : "--";
    }

    // Garmin's own stress bands: rest and low to 50, medium to 75, high above.
    private function accentFor(stress as Number?) as Number {
        if (stress == null) {
            return ACCENT_NORMAL;
        } else if (stress <= 50) {
            return ACCENT_NORMAL;
        } else if (stress <= 75) {
            return ACCENT_ELEVATED;
        }
        return ACCENT_HIGH;
    }

    private function readHeartRate() as Number? {
        var activity = Activity.getActivityInfo();
        var hr = activity != null ? activity.currentHeartRate : null;
        if (hr == null) {
            var sample = ActivityMonitor.getHeartRateHistory(1, true).next();
            if (sample != null && sample.heartRate != ActivityMonitor.INVALID_HR_SAMPLE) {
                hr = sample.heartRate;
            }
        }
        return hr;
    }

    private function readVo2Max() as String {
        var profile = UserProfile.getProfile();
        var vo2 = profile.vo2maxRunning;
        if (vo2 == null) {
            vo2 = profile.vo2maxCycling;
        }
        return vo2 != null ? vo2.toString() : "--";
    }

    // Most recent sample from one of the SensorHistory feeds (body battery, stress).
    private function readLatest(feed as Symbol) as Number? {
        if (!((Toybox has :SensorHistory) && (SensorHistory has feed))) {
            return null;
        }
        var options = {:period => 1, :order => SensorHistory.ORDER_NEWEST_FIRST};
        var samples = feed == :getStressHistory
            ? SensorHistory.getStressHistory(options)
            : SensorHistory.getBodyBatteryHistory(options);
        var sample = samples.next();
        var data = sample != null ? sample.data : null;
        return data != null ? data.toNumber() : null;
    }

    // Garmin only exposes last night's sleep as the 0-100 sleep score, and the
    // fenix 7X firmware does not define that complication at all. Touching the
    // missing symbol is a fatal error, so it has to be checked first.
    private function readSleepScore() as Float? {
        if (!(Complications has :COMPLICATION_TYPE_SLEEP_SCORE)) {
            return null;
        }
        try {
            var id = new Complications.Id(Complications.COMPLICATION_TYPE_SLEEP_SCORE);
            var value = Complications.getComplication(id).value;
            if (value instanceof Number || value instanceof Float) {
                return value.toFloat();
            }
        } catch (e) {
            // Not offered after all: fall back to the overnight recharge.
        }
        return null;
    }

    // Largest Body Battery climb between 18:00 yesterday and noon today.
    private function readOvernightRecharge() as Float? {
        if (!((Toybox has :SensorHistory) && (SensorHistory has :getBodyBatteryHistory))) {
            return null;
        }
        var midnight = Time.today();
        var start = midnight.subtract(new Time.Duration(6 * 3600)) as Time.Moment;
        var end = midnight.add(new Time.Duration(12 * 3600));
        var samples = SensorHistory.getBodyBatteryHistory({
            :period => Time.now().subtract(start) as Time.Duration,
            :order => SensorHistory.ORDER_OLDEST_FIRST
        });
        var low = null;
        var best = 0.0;
        var sample = samples.next();
        while (sample != null && !sample.when.greaterThan(end)) {
            var data = sample.data;
            if (data != null) {
                var value = data.toFloat();
                if (low == null || value < low) {
                    low = value;
                } else if (value - low > best) {
                    best = value - low;
                }
            }
            sample = samples.next();
        }
        return best >= 1 ? best : null;
    }
}
