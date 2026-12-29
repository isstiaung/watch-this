import Toybox.Graphics;
import Toybox.Lang;

// Digits: solid blocks with square corners and no gaps.
module Digit {
    function draw(dc as Dc, x as Number, y as Number, number as Number, colour as Number, mode as Number) as Void {
        // Unlit parts first, so that they never cut into the lit ones.
        for (var pass = mode == Segments.WITH_GHOSTS ? 0 : 1; pass < 2; pass++) {
            for (var bit = 0; bit < 7; bit++) {
                if (Segments.isLit(number, bit) != (pass == 1)) {
                    continue;
                }
                var thick = Cfg.DIGIT_W / 4;
                var tall = (Cfg.DIGIT_H + thick) / 2;
                var across = bit == 0 || bit == 3 || bit == 6;
                var l = bit == 1 || bit == 2 ? x + Cfg.DIGIT_W - thick : x;
                var t = bit == 3 ? y + Cfg.DIGIT_H - thick
                    : (bit == 6 ? y + (Cfg.DIGIT_H - thick) / 2 : (bit == 2 || bit == 4 ? y + Cfg.DIGIT_H - tall : y));
                Draw.ink(dc, pass == 1 ? colour : Cfg.GHOST);
                if (pass == 1 && mode != Segments.OUTLINE) {
                    dc.fillRectangle(l, t, across ? Cfg.DIGIT_W : thick, across ? thick : tall);
                } else {
                    dc.setPenWidth(1);
                    dc.drawRectangle(l, t, across ? Cfg.DIGIT_W : thick, across ? thick : tall);
                }
            }
        }
    }
}
