import Toybox.Graphics;
import Toybox.Lang;

// Digits: the same segments as glass tubes, dark inside with a bright edge.
module Digit {
    function draw(dc as Dc, x as Number, y as Number, number as Number, colour as Number, mode as Number) as Void {
        for (var bit = 0; bit < 7; bit++) {
            var on = Segments.isLit(number, bit);
            if (!on && mode != Segments.WITH_GHOSTS) {
                continue;
            }
            var pts = Segments.bar(x, y, bit);
            var full = on && mode != Segments.OUTLINE;
            if (full) {
                Draw.ink(dc, Cfg.GHOST);
                dc.fillPolygon(pts as Array<Graphics.Point2D>);
            }
            Draw.ink(dc, on ? colour : Cfg.GHOST);
            dc.setPenWidth(full ? Draw.pen(2) : 1);
            Draw.outline(dc, pts);
        }
    }
}
