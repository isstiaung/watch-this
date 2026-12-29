import Toybox.Graphics;
import Toybox.Lang;

// Digits: a grid of dots, five across and seven down, like a station sign.
module Digit {
    // Each digit's rows from the top; the highest of five bits is the leftmost dot.
    const ROWS = [[14, 17, 19, 21, 25, 17, 14],
                  [4, 12, 4, 4, 4, 4, 14],
                  [14, 17, 1, 2, 4, 8, 31],
                  [31, 2, 4, 2, 1, 17, 14],
                  [2, 6, 10, 18, 31, 2, 2],
                  [31, 16, 30, 1, 1, 17, 14],
                  [6, 8, 16, 30, 17, 17, 14],
                  [31, 1, 2, 4, 8, 8, 8],
                  [14, 17, 17, 14, 17, 17, 14],
                  [14, 17, 17, 15, 1, 2, 12]] as Array< Array<Number> >;

    function draw(dc as Dc, x as Number, y as Number, number as Number, colour as Number, mode as Number) as Void {
        var across = Cfg.DIGIT_W / 5;
        var down = Cfg.DIGIT_H / 7;
        var r = across * 2 / 5;
        var small = r < 3 ? 1 : r / 2;
        x += (Cfg.DIGIT_W - 4 * across) / 2;
        y += (Cfg.DIGIT_H - 6 * down) / 2;
        for (var row = 0; row < 7; row++) {
            for (var i = 0; i < 5; i++) {
                var on = ((ROWS[number][row] >> (4 - i)) & 1) == 1;
                if (on || mode == Segments.WITH_GHOSTS) {
                    Draw.ink(dc, on ? colour : Cfg.GHOST);
                    dc.fillCircle(x + i * across, y + row * down, on && mode != Segments.OUTLINE ? r : small);
                }
            }
        }
    }
}
