import Toybox.Graphics;
import Toybox.Lang;

// Digits: seven pointed segments, like an LCD.
module Digit {
    function draw(dc as Dc, x as Number, y as Number, number as Number, colour as Number, mode as Number) as Void {
        for (var bit = 0; bit < 7; bit++) {
            var on = Segments.isLit(number, bit);
            if (!on && mode != Segments.WITH_GHOSTS) {
                continue;
            }
            var pts = Segments.bar(x, y, bit);
            Draw.ink(dc, on ? colour : Cfg.GHOST);
            if (on && mode != Segments.OUTLINE) {
                dc.fillPolygon(pts as Array<Graphics.Point2D>);
            } else {
                dc.setPenWidth(1);
                Draw.outline(dc, pts);
            }
        }
    }
}
