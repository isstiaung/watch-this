import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.UserProfile;
import Toybox.WatchUi;

// Fonts, scaling and the icon-and-value pair shared by every part of a face.
module Draw {
    const VCENTER = Graphics.TEXT_JUSTIFY_VCENTER;
    const MIDDLE = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

    var labelFont as Graphics.FontType = Graphics.FONT_XTINY;
    var valueFont as Graphics.FontType = Graphics.FONT_XTINY;
    var dateFont as Graphics.FontType = Graphics.FONT_XTINY;
    var iconFont as Graphics.FontType = Graphics.FONT_XTINY;

    function loadFonts() as Void {
        labelFont = WatchUi.loadResource(Rez.Fonts.LabelFont) as WatchUi.FontResource;
        valueFont = WatchUi.loadResource(Rez.Fonts.ValueFont) as WatchUi.FontResource;
        dateFont = WatchUi.loadResource(Rez.Fonts.DateFont) as WatchUi.FontResource;
        iconFont = WatchUi.loadResource(Rez.Fonts.IconFont) as WatchUi.FontResource;
    }

    // From 280ths of the screen to pixels.
    function px(n as Number) as Number {
        return (n * Cfg.SIZE + 140) / 280;
    }

    function pen(n as Number) as Number {
        var p = px(n);
        return p < 1 ? 1 : p;
    }

    function ink(dc as Dc, colour as Number) as Void {
        dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
    }

    function outline(dc as Dc, pts as Array< Array<Number> >) as Void {
        for (var i = 0; i < pts.size(); i++) {
            var p = pts[i];
            var q = pts[(i + 1) % pts.size()];
            dc.drawLine(p[0], p[1], q[0], q[1]);
        }
    }

    // One icon-and-value pair: align -1 starts at x, 1 mirrors it and ends at x
    // (icon outermost), 0 centres the pair on x.
    function value(dc as Dc, metrics as Metrics, id as Number, x as Number, y as Number,
                   align as Number, flash as Boolean) as Void {
        var text = metrics.text(id);
        var box = Cfg.ICON;
        var gap = px(4);
        if (align == 0) {
            x -= (box + gap + dc.getTextWidthInPixels(text, valueFont)) / 2;
        }
        icon(dc, metrics, id, align > 0 ? x - box : x, y, flash);
        ink(dc, valueColour(metrics, id));
        dc.drawText(align > 0 ? x - box - gap : x + box + gap, y, valueFont, text,
            (align > 0 ? Graphics.TEXT_JUSTIFY_RIGHT : Graphics.TEXT_JUSTIFY_LEFT) | VCENTER);
    }

    function icon(dc as Dc, metrics as Metrics, id as Number, x as Number, y as Number, flash as Boolean) as Void {
        var centre = x + Cfg.ICON / 2;
        var changed = Rules.colourOf(id);
        if (id == Metrics.BATTERY) {
            batteryIcon(dc, x, y, flash);
        } else if (id == Metrics.VO2) {
            // No icon reads as VO2 max at this size, so it keeps a short legend.
            ink(dc, changed != null ? changed : Cfg.MAIN);
            dc.drawText(centre, y, labelFont, "O2", MIDDLE);
        } else {
            ink(dc, changed != null ? changed : (id == Metrics.HEART ? Cfg.ALERT : Cfg.MAIN));
            dc.drawText(centre, y, iconFont, id == Metrics.WEATHER ? metrics.sky(System.getClockTime().hour)
                : (Cfg.ICONS as Array<String>)[id], MIDDLE);
        }
    }

    // Watch battery drawn live: the fill tracks the charge.
    function batteryIcon(dc as Dc, x as Number, y as Number, flash as Boolean) as Void {
        var percent = System.getSystemStats().battery;
        var w = px(14);
        var h = px(9);
        var top = y - h / 2;
        dc.setPenWidth(pen(1));
        ink(dc, percent <= 20 ? Cfg.ALERT : Cfg.MAIN);
        dc.drawRectangle(x, top, w, h);
        dc.fillRectangle(x + w, top + px(3), px(2), h - 2 * px(3));
        if (!flash) {
            var fill = Math.round((w - 2 * px(2)) * percent / 100.0).toNumber();
            dc.fillRectangle(x + px(2), top + px(2), fill < 1 ? 1 : fill, h - 2 * px(2));
        }
    }

    function valueColour(metrics as Metrics, id as Number) as Number {
        var changed = Rules.colourOf(id);
        if (changed != null) {
            return changed;
        }
        var number = metrics.number(id);
        if (number != null && id == Metrics.BATTERY && number <= 20) {
            return Cfg.ALERT;
        }
        if (number != null && id == Metrics.HEART) {
            // Coloured by effort: from heart-rate zone 2, then from zone 4.
            var zones = UserProfile.getHeartRateZones(UserProfile.HR_ZONE_SPORT_GENERIC);
            if (zones.size() >= 4 && number > zones[1]) {
                return number > zones[3] ? Cfg.ALERT : Cfg.WARN;
            }
        }
        return Cfg.VALUE;
    }
}
