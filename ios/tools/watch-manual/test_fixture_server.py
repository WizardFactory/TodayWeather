#!/usr/bin/env python3
"""Cases of the Watch manual fixture server (#3340): time shift, readiness and request log. Standard library only;
seconds, no simulator. The server cases start it on 127.0.0.1 only.

    python3 ios/tools/watch-manual/test_fixture_server.py
"""
import json
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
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


class DaylightSavingTests(unittest.TestCase):
    """2027-06-01 is in British Summer Time; the corpus was captured in GMT (CODEX-E-5)."""
    NOW = datetime(2027, 6, 1, 0, 50, tzinfo=timezone.utc)

    def test_london_local_stamps_follow_the_summer_offset(self):
        london, hours, days = fs.shifted(fs.load("vc-london"), self.NOW)
        self.assertEqual((hours, days), (4929, 206))
        self.assertEqual(london["pubDate"]["VC"], "2027-06-01T00:41:38.000Z")
        latest = london["thisTime"][-1]
        # 00:41 UTC is 01:41 BST: the local observation stamp moves with the UTC fetch time.
        self.assertEqual((latest["date"], latest["stnDateTime"], latest["mTime"]),
                         ("20270601", "2027.06.01 01:41", "2027-06-01 01:00"))
        self.assertEqual(london["shortest"][0]["dateObj"], "2027.06.01 02:00")
        today = next(d for d in london["daily"] if d["date"] == "20270601")
        self.assertEqual((today["sunrise"], today["dateObj"]), ("2027.06.01 07:04", "2027.06.01 00:00"))

    def test_seoul_has_no_offset_change(self):
        seoul, hours, days = fs.shifted(fs.load("kma-seoul"), self.NOW)
        self.assertEqual((hours, days), (4929, 205))
        current = seoul["current"]
        self.assertEqual((current["stnDateTime"], current["liveTime"], current["date"], current["time"]),
                         ("2027.06.01.09:39", "0939", "20270601", 9))


class RequestLogTests(unittest.TestCase):
    BODIES = {"kma-seoul": b"seoul", "vc-london": b"london"}

    def test_coordinate_route(self):
        self.assertEqual(fs.answer("/weather/v000903/coord/37.5,127.0?temperatureUnit=C", self.BODIES),
                         (200, b"seoul", {"method": "GET", "route": "weather-coord", "status": 200}))
        self.assertEqual(fs.answer("/weather/v000903/coord/51.5,-0.1", self.BODIES)[:2], (200, b"london"))

    def test_trailing_slash_and_other_paths_are_404_and_logged_without_the_path(self):
        for target in ("/weather/v000903/coord/37.5,127.0/", "/weather/v000903/coord/37.5,127.0/extra",
                       "/geocode/v000903/37.5,127.0", "/weather/coord/37.5,127.0", "/"):
            status, _, entry = fs.answer(target, self.BODIES)
            self.assertEqual((status, entry), (404, {"method": "GET", "route": "unknown", "status": 404}), target)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ServerTests(unittest.TestCase):
    SERVER = str(Path(__file__).resolve().parent / "fixture_server.py")

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.log, self.ready = Path(self.dir.name, "requests.json"), Path(self.dir.name, "shift.json")

    def tearDown(self):
        self.dir.cleanup()

    def test_a_taken_port_ends_the_server_without_a_ready_file(self):
        with socket.socket() as taken:
            taken.bind(("127.0.0.1", 0))
            taken.listen()
            port = taken.getsockname()[1]
            self.ready.write_text("stale")
            run = subprocess.run([sys.executable, self.SERVER, str(port), str(self.log), str(self.ready)],
                                 capture_output=True, text=True, timeout=60)
        self.assertEqual(run.returncode, 2)
        self.assertIn("cannot listen", run.stderr)
        self.assertFalse(self.ready.exists(), "a stale ready file is removed and none is written")

    def test_ready_after_listening_and_the_log_holds_no_path(self):
        port = free_port()
        server = subprocess.Popen([sys.executable, self.SERVER, str(port), str(self.log), str(self.ready)],
                                  stderr=subprocess.PIPE, text=True)
        try:
            deadline = time.monotonic() + 60
            while not self.ready.exists():
                self.assertIsNone(server.poll(), server.stderr.read() if server.poll() is not None else "")
                self.assertLess(time.monotonic(), deadline, "the server did not get ready")
                time.sleep(0.05)
            self.assertEqual(set(json.loads(self.ready.read_text())), {"kma-seoul", "vc-london"})
            # Ready means listening: the first request is answered.
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/weather/v000903/coord/37.5,127.0?x=1") as r:
                self.assertEqual(r.status, 200)
            for target in ("/weather/v000903/coord/37.5,127.0/", "/private/37.5,127.0"):
                with self.assertRaises(urllib.error.HTTPError) as error:
                    urllib.request.urlopen(f"http://127.0.0.1:{port}{target}")
                self.assertEqual(error.exception.code, 404)
            log = self.log.read_text()
            self.assertEqual(json.loads(log)["requests"], [
                {"method": "GET", "route": "weather-coord", "status": 200},
                {"method": "GET", "route": "unknown", "status": 404},
                {"method": "GET", "route": "unknown", "status": 404},
            ])
            self.assertNotIn("37.5", log)
            self.assertNotIn("127.0", log)
            self.assertNotIn("private", log)
        finally:
            server.terminate()
            server.wait(timeout=30)
            server.stderr.close()


if __name__ == "__main__":
    unittest.main()
