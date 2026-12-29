import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

// The wearer's own picture, already the right size and in colours this screen has. It goes under everything.
module Picture {
    var image as WatchUi.BitmapResource or Graphics.BitmapReference or Null = null;

    function draw(dc as Dc) as Void {
        if (image == null) {
            image = WatchUi.loadResource(Rez.Drawables.Picture) as WatchUi.BitmapResource or Graphics.BitmapReference;
        }
        dc.drawBitmap(Cfg.PICTURE_X, Cfg.PICTURE_Y, image);
    }
}
