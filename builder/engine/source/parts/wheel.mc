import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;

// Progress wheel: 24 spokes ringed by 24 dots, lighting clockwise from the top.
// The hub holds the icon and the value sits beneath, where any length fits.
module Wheel {
    const SPOKES = 24;

    function draw(dc as Dc, metrics as Metrics, id as Number, x as Number, y as Number) as Void {
        var level = metrics.level(id);
        var lit = (level * SPOKES + 0.5).toNumber();
        if (lit == 0 && level > 0.02) {
            lit = 1;
        }
        dc.setPenWidth(Draw.pen(3));
        for (var i = 0; i < SPOKES; i++) {
            var on = i < lit;
            var leading = i == lit - 1 && lit < SPOKES;
            var angle = Math.toRadians(90 - i * 360.0 / SPOKES);
            var cos = Math.cos(angle);
            var sin = Math.sin(angle);
            Draw.ink(dc, leading ? Cfg.VALUE : (on ? Cfg.MAIN : Cfg.TRACK));
            dc.drawLine(x + Cfg.WHEEL_INNER * cos, y - Cfg.WHEEL_INNER * sin,
                        x + Cfg.WHEEL_OUTER * cos, y - Cfg.WHEEL_OUTER * sin);
            Draw.ink(dc, on ? Cfg.MAIN : Cfg.TRACK);
            var between = angle - Math.toRadians(180.0 / SPOKES);
            dc.fillCircle(x + Cfg.WHEEL_DOTS * Math.cos(between),
                          y - Cfg.WHEEL_DOTS * Math.sin(between), Draw.pen(1));
        }
        Draw.icon(dc, metrics, id, x - Cfg.ICON / 2, y, false);
        Draw.ink(dc, Draw.valueColour(metrics, id));
        dc.drawText(x, y + Cfg.WHEEL_TEXT, Draw.valueFont, metrics.text(id), Draw.MIDDLE);
    }
}
