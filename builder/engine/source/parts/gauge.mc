import Toybox.Graphics;
import Toybox.Lang;

// Dial: three quarters of a ring that fills clockwise, the value inside it and
// the icon in the gap at the bottom.
module Gauge {
    const START = 225;
    const SWEEP = 270;

    function draw(dc as Dc, metrics as Metrics, id as Number, x as Number, y as Number) as Void {
        var thick = Draw.pen(4);
        var r = Cfg.GAUGE_R - thick / 2;
        dc.setPenWidth(thick);
        Draw.ink(dc, Cfg.TRACK);
        dc.drawArc(x, y, r, Graphics.ARC_CLOCKWISE, START, 315);
        var sweep = (metrics.level(id) * SWEEP).toNumber();
        if (sweep > 2) {
            Draw.ink(dc, Cfg.MAIN);
            dc.drawArc(x, y, r, Graphics.ARC_CLOCKWISE, START, (START - sweep + 360) % 360);
        }
        Draw.ink(dc, Draw.valueColour(metrics, id));
        dc.drawText(x, y, Draw.valueFont, metrics.text(id), Draw.MIDDLE);
        Draw.icon(dc, metrics, id, x - Cfg.ICON / 2, y + Cfg.GAUGE_R - Draw.px(1), false);
    }
}
