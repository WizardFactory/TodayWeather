#!/usr/bin/env python3
"""Cases of the Watch manual fixture server's time shift (#3340). Standard library only; seconds, no simulator.

    python3 ios/tools/watch-manual/test_fixture_server.py
"""
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fixture_server as fs  # noqa: E402

# 09:50 KST: the Seoul station observation (00:39 KST on 2026-11-08) moves to 09:39 KST on 2026-12-06.
NOW = datetime(2026, 12, 6, 0, 50, tzinfo=timezone.utc)


class ShiftTests(unittest.TestCase):
    def setUp(self):
        self.seoul, self.seoul_hours, self.seoul_days = fs.shifted(fs.load("kma-seoul"), NOW)
        self.london, self.london_hours, self.london_days = fs.shifted(fs.load("vc-london"), NOW)

    def test_the_anchor_lands_within_the_hour_before_now(self):
        self.assertEqual((self.seoul_hours, self.seoul_days), (681, 28))
        current = self.seoul["current"]
        self.assertEqual(current["stnDateTime"], "2026.12.06.09:39")
        self.assertEqual(current["fieldObservations"]["t1h"]["key"], "202612060939")
        self.assertEqual(current["liveTime"], "0939")
        self.assertEqual(self.london["pubDate"]["VC"], "2026-12-06T00:41:38.000Z")

    def test_kma_hour_rows_keep_the_24_spelling_and_yesterday_keeps_the_same_hour(self):
        current = self.seoul["current"]
        self.assertEqual((current["date"], current["time"]), ("20261206", 9))
        self.assertEqual((current["yesterday"]["date"], current["yesterday"]["time"]), ("20261205", 9))
        rows = [(r["date"], r["time"], r["dateObj"]) for r in self.seoul["short"]]
        self.assertIn(("20261204", 24, "2026.12.04 24:00"), rows)
        self.assertNotIn(0, [r[1] for r in rows])

    def test_rain_rows_and_their_publication_move_together(self):
        first = self.seoul["shortest"][0]
        self.assertEqual((first["date"], first["time"], first["dateObj"], first["pubDate"]),
                         ("20261206", "1000", "2026.12.06 10:00", "202612060800"))
        self.assertEqual(self.seoul["shortestPubDate"], "202612060800")

    def test_daily_rows_move_by_whole_days(self):
        today = next(d for d in self.seoul["midData"]["dailyData"] if d["date"] == "20261206")
        self.assertEqual(today["sunrise"], "2026.12.06 07:04")
        vc_today = next(d for d in self.london["daily"] if d["date"] == "20261206")
        self.assertEqual(vc_today["dateObj"], "2026.12.06 00:00")

    def test_air_series_and_values_are_unchanged_apart_from_time(self):
        original = fs.load("kma-seoul")["airInfoList"][0]["pollutants"]["pm25"]["hourly"]
        moved = self.seoul["airInfoList"][0]["pollutants"]["pm25"]["hourly"]
        self.assertEqual([r.get("val") for r in original], [r.get("val") for r in moved])
        self.assertEqual(self.seoul["current"]["arpltn"]["dataTime"], "2026-12-06 09:00")
        self.assertEqual(self.seoul["current"]["arpltn"]["date"], "2026-12-06T00:00:00.000Z")

    def test_places_and_units_are_unchanged(self):
        original = fs.load("kma-seoul")
        for key in ("location", "name", "address", "units", "country"):
            self.assertEqual(self.seoul.get(key), original.get(key), key)


if __name__ == "__main__":
    unittest.main()
