import Toybox.Graphics;
import Toybox.Lang;
import Toybox.SensorHistory;
import Toybox.Time;

// The last four hours of one metric as bars, with the current value above.
module Graph {
    const BARS = 40;
    const SECONDS_PER_BAR = 360;
    const REFRESH_SECONDS = 300;

    // Bar heights from 0 to 100, oldest first; 0 where there was no reading.
    var heights as Array<Number> = new Array<Number>[BARS];
    var readAt as Number = 0;

    function draw(dc as Dc, metrics as Metrics, id as Number, x as Number, y as Number,
                  flash as Boolean) as Void {
        var now = Time.now().value();
        if (now - readAt >= REFRESH_SECONDS || now < readAt) {
            readAt = now;
            read(id, now);
        }
        Draw.value(dc, metrics, id, x, y - Draw.px(18), 0, flash);

        var pitch = Draw.px(4);
        var wide = Draw.pen(3);
        var left = x - BARS * pitch / 2;
        var bottom = y + Cfg.GRAPH_H / 2;
        var tall = Draw.px(30);
        for (var i = 0; i < BARS; i++) {
            var h = heights[i] * tall / 100;
            Draw.ink(dc, h == 0 ? Cfg.TRACK : (i == BARS - 1 ? Cfg.VALUE : Cfg.MAIN));
            dc.fillRectangle(left + i * pitch, bottom - (h < 1 ? 1 : h), wide, h < 1 ? 1 : h);
        }
    }

    function read(id as Number, now as Number) as Void {
        var highest = 0;
        var lowest = 1000;
        for (var i = 0; i < BARS; i++) {
            heights[i] = 0;
        }
        var samples = feed(id);
        if (samples == null) {
            return;
        }
        // Newest first, so the first reading to land in a bar is its latest.
        for (var s = samples.next(); s != null; s = samples.next()) {
            var bar = BARS - 1 - (now - s.when.value()) / SECONDS_PER_BAR;
            var data = s.data;
            if (bar < 0) {
                break;
            }
            if (data != null && bar < BARS && heights[bar] == 0) {
                var value = data.toNumber();
                heights[bar] = value;
                highest = value > highest ? value : highest;
                lowest = value < lowest ? value : lowest;
            }
        }
        // Heart rate fills the height between its own low and high; the others
        // already run from 0 to 100.
        for (var i = 0; id == Metrics.HEART && i < BARS; i++) {
            if (heights[i] > 0) {
                heights[i] = highest == lowest ? 50
                    : 15 + 85 * (heights[i] - lowest) / (highest - lowest);
            }
        }
    }

    function feed(id as Number) as SensorHistory.SensorHistoryIterator? {
        if (!(Toybox has :SensorHistory)) {
            return null;
        }
        var options = {:period => new Time.Duration(BARS * SECONDS_PER_BAR),
                       :order => SensorHistory.ORDER_NEWEST_FIRST};
        if (id == Metrics.HEART && (SensorHistory has :getHeartRateHistory)) {
            return SensorHistory.getHeartRateHistory(options);
        }
        if (id == Metrics.BODY && (SensorHistory has :getBodyBatteryHistory)) {
            return SensorHistory.getBodyBatteryHistory(options);
        }
        if (id == Metrics.STRESS && (SensorHistory has :getStressHistory)) {
            return SensorHistory.getStressHistory(options);
        }
        return null;
    }
}
