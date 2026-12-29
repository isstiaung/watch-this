import Toybox.Activity;
import Toybox.ActivityMonitor;
import Toybox.Complications;
import Toybox.Lang;
import Toybox.Math;
import Toybox.SensorHistory;
import Toybox.System;
import Toybox.Time;
import Toybox.UserProfile;
import Toybox.Weather;

// Every number a face can show, looked up by id. The ids are shared with the
// builder (see METRICS in builder/catalog.py). A metric the watch does not
// provide reads as "--", so one engine runs on every supported model.
class Metrics {
    enum {
        NONE = 0, HEART = 1, STEPS = 2, BATTERY = 3, BODY = 4, STRESS = 5, SLEEP = 6, VO2 = 7,
        SOLAR = 8, CALORIES = 9, FLOORS = 10, NOTIFICATIONS = 11, ALTITUDE = 12, DISTANCE = 13,
        ACTIVE = 14, TEMPERATURE = 15
    }

    // Body battery, stress, sleep and VO2 max move slowly; re-read them rarely.
    private const SLOW_REFRESH_MINUTES = 5;
    private var _age as Number = SLOW_REFRESH_MINUTES;
    private var _minute as Number = -1;
    private var _body as Number? = null;
    private var _stress as Number? = null;
    private var _sleep as Number? = null;
    private var _vo2 as Number? = null;

    function invalidate() as Void {
        _age = SLOW_REFRESH_MINUTES;
    }

    function tick(minute as Number) as Void {
        if (minute != _minute) {
            _minute = minute;
            _age++;
        }
        if (_age >= SLOW_REFRESH_MINUTES) {
            _age = 0;
            _body = latest(:getBodyBatteryHistory);
            _stress = latest(:getStressHistory);
            _vo2 = vo2Max();
            _sleep = sleepScore();
            if (_sleep == null) {
                _sleep = overnightRecharge();
            }
        }
    }

    function text(id as Number) as String {
        if (id == DISTANCE) {
            var cm = ActivityMonitor.getInfo().distance;
            return cm != null ? (cm / 100000.0).format("%.1f") : "--";
        }
        var value = number(id);
        return value != null ? value.toString() : "--";
    }

    // Progress from 0 to 1 for the wheel: toward the goal where the watch has
    // one, otherwise along the metric's own 0-100 scale.
    function level(id as Number) as Float {
        var value = number(id);
        if (value == null) {
            return 0.0;
        }
        var info = ActivityMonitor.getInfo();
        var goal = 100;
        if (id == STEPS) {
            goal = info.stepGoal;
        } else if (id == FLOORS) {
            goal = (info has :floorsClimbedGoal) ? info.floorsClimbedGoal : null;
        } else if (id == ACTIVE) {
            goal = (info has :activeMinutesWeekGoal) ? info.activeMinutesWeekGoal : null;
        }
        if (goal == null || goal <= 0) {
            return 0.0;
        }
        var level = value.toFloat() / goal;
        return level > 1.0 ? 1.0 : level;
    }

    function number(id as Number) as Number? {
        var info = ActivityMonitor.getInfo();
        switch (id) {
            case HEART: return heartRate();
            case STEPS: return info.steps;
            case BATTERY: return System.getSystemStats().battery.toNumber();
            case BODY: return _body;
            case STRESS: return _stress;
            case SLEEP: return _sleep;
            case VO2: return _vo2;
            case SOLAR:
                var stats = System.getSystemStats();
                return (stats has :solarIntensity) ? stats.solarIntensity : null;
            case CALORIES: return info.calories;
            case FLOORS: return (info has :floorsClimbed) ? info.floorsClimbed : null;
            case NOTIFICATIONS: return System.getDeviceSettings().notificationCount;
            case ALTITUDE: return altitude();
            case ACTIVE:
                var week = (info has :activeMinutesWeek) ? info.activeMinutesWeek : null;
                return week != null ? week.total : null;
            case TEMPERATURE: return temperature();
        }
        return null;
    }

    private function heartRate() as Number? {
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

    private function altitude() as Number? {
        var activity = Activity.getActivityInfo();
        var metres = activity != null ? activity.altitude : null;
        if (metres == null) {
            return null;
        }
        var feet = System.getDeviceSettings().elevationUnits == System.UNIT_STATUTE;
        return Math.round(feet ? metres * 3.28084 : metres).toNumber();
    }

    private function temperature() as Number? {
        if (!(Toybox has :Weather)) {
            return null;
        }
        var now = Weather.getCurrentConditions();
        var celsius = now != null ? now.temperature : null;
        if (celsius == null) {
            return null;
        }
        var fahrenheit = System.getDeviceSettings().temperatureUnits == System.UNIT_STATUTE;
        return Math.round(fahrenheit ? celsius * 1.8 + 32 : celsius).toNumber();
    }

    private function vo2Max() as Number? {
        var profile = UserProfile.getProfile();
        if (!(profile has :vo2maxRunning)) {
            return null;
        }
        return profile.vo2maxRunning != null ? profile.vo2maxRunning : profile.vo2maxCycling;
    }

    // Most recent sample from one of the SensorHistory feeds.
    private function latest(feed as Symbol) as Number? {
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

    // Only newer watches offer the sleep score. Touching a missing symbol is a
    // fatal error, so both the module and the constant are checked first.
    private function sleepScore() as Number? {
        if (!(Toybox has :Complications)
                || !(Complications has :COMPLICATION_TYPE_SLEEP_SCORE)) {
            return null;
        }
        try {
            var id = new Complications.Id(Complications.COMPLICATION_TYPE_SLEEP_SCORE);
            var value = Complications.getComplication(id).value;
            if (value instanceof Number || value instanceof Float) {
                return value.toNumber();
            }
        } catch (e) {
            // Not offered after all: the caller falls back to overnight recharge.
        }
        return null;
    }

    // Largest Body Battery climb between 18:00 yesterday and noon today.
    private function overnightRecharge() as Number? {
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
        for (var s = samples.next(); s != null; s = samples.next()) {
            if (s.when.greaterThan(end)) {
                break;
            }
            var data = s.data;
            if (data != null) {
                var value = data.toFloat();
                if (low == null || value < low) {
                    low = value;
                } else if (value - low > best) {
                    best = value - low;
                }
            }
        }
        return best >= 1 ? best.toNumber() : null;
    }
}
