"""What the exporter accepts, refuses and writes. Faces can come from strangers, so this is a border."""
import base64
import io
import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import catalog  # noqa: E402
import export  # noqa: E402
from PIL import Image  # noqa: E402

FACE = catalog.PRESETS["neon_chakra"]


def picture(width=40, height=20, kind="PNG", **more):
    out = io.BytesIO()
    Image.new("RGB", (width, height), (255, 120, 0)).save(out, kind)
    data = f"data:image/{kind.lower()};base64," + base64.b64encode(out.getvalue()).decode()
    return {"data": data, "wide": width, "high": height, "size": 100, "x": 140, "y": 140, "dim": False, **more}


class Border(unittest.TestCase):
    def refuses(self, **change):
        with self.assertRaises(export.DesignError):
            export.check({**FACE, **change})

    def test_every_preset_comes_back_as_it_was(self):
        for face in catalog.PRESETS.values():
            self.assertEqual(export.check(face), face)

    def test_pictures(self):
        for good in (picture(), picture(kind="JPEG"), picture(400, 1)):
            self.assertEqual(export.check({**FACE, "picture": good})["picture"], good)
        whole = picture()["data"]
        bad = [picture(401, 10), picture(wide=39), picture(size=281), picture(size=True), picture(x=-1), picture(y=1.5), picture(data=whole[:-40]),
               picture(data=whole.replace("png", "gif")), picture(data=whole.replace("png", "jpeg")), picture(data="file:///etc/passwd"),
               picture(data=whole + "\n"), picture(data=[whole]), {}, [], "x", picture(data="data:image/png;base64," + "A" * 200_000)]
        for value in bad:
            self.refuses(picture=value)

    def test_a_small_file_that_unpacks_into_a_huge_picture(self):
        self.refuses(picture=picture(9000, 9000))

    def test_rules(self):
        fine = {"when": "stress", "is": "above", "than": 50, "then": "frame", "colour": "FF0000"}
        self.assertEqual(export.check({**FACE, "rules": [fine]})["rules"], [fine])
        for change in ({"when": "nope"}, {"when": "none"}, {"when": "sunrise"}, {"when": ["stress"]}, {"is": "goal"}, {"is": "between"}, {"than": 101}, {"than": "50) {} //"},
                       {"than": True}, {"than": None}, {"then": "explode"}, {"colour": "FF00"}, {"colour": "0xFF00;"}, {"when": "hour"}, {"when": "hour", "is": "between", "to": 24}):
            self.refuses(rules=[{**fine, **change}])
        self.refuses(rules=[fine] * 7)
        self.refuses(rules=[1])
        self.refuses(rules={"0": fine})

    def test_extras_and_digits(self):
        for extras in ({"zone": "Mars/Olympus"}, {"zone": "../../etc/passwd"}, {"zone": ["UTC"]}, {"until": "2027-02-29"}, {"until": "tomorrow"}, {"until": 5}, {"until": "2027-01-01\n"}):
            self.refuses(extras=extras)
        self.refuses(digits="../bars")
        self.refuses(digits=None, picture=5)

    def test_time_zones_stay_right_for_years(self):
        dice = random.Random(3)
        for name in ("UTC", "Asia/Kolkata", "America/New_York", "Australia/Lord_Howe", "Africa/Casablanca", "Europe/London", "America/Santiago"):
            changes = export.zone_changes(name)
            for _ in range(300):
                at = changes[0][0] + dice.randrange(10 * 365 * 86400)
                said = [ahead for start, ahead in changes if start <= at][-1]
                self.assertEqual(said, catalog.ahead(name, at), f"{name} at {at}")
        for name in catalog.zones():
            self.assertLess(abs(catalog.ahead(name, 1_800_000_000)), 15 * 3600)

    def test_time_zones_stop_where_the_watch_s_numbers_do(self):
        changes = export.zone_changes("Europe/London", years=30)
        self.assertLess(max(at for at, _ in changes), 2**31)

    def test_a_picture_uses_only_colours_the_screen_has(self):
        design = {"picture": picture(300, 200, size=280)}
        watch = {"size": 280, "screen": "mip", "picture": 280}
        colours = export.picture_for(design, watch).getcolors()
        self.assertTrue(all(v in export.LEVELS for _, colour in colours for v in colour))
        self.assertEqual(export.picture_for(design, {**watch, "picture": 140}).size, (140, 93))


if __name__ == "__main__":
    unittest.main()
