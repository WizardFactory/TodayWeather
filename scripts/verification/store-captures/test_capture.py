"""Offline behavior checks for the localized capture contract."""
import json
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
import unittest
import zlib

from capture import LOCALES, SHELL_OBSERVATION, WIDGET_OBSERVATION, dimensions, expected, fixture, ios_state, verify_receipt, write_receipt

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "client/fastlane"))
from compose_store_screenshots import LOCALIZED_TEXT


class CaptureTest(unittest.TestCase):
    def test_device_matrix(self):
        self.assertEqual(list(LOCALES), ["en-US", "es-ES", "ja-JP", "de-DE", "pt-BR", "fr-FR", "ko-KR"])
        self.assertEqual(dimensions("iphone69"), (1320, 2868))
        self.assertEqual(dimensions("ipad13"), (2064, 2752))
        self.assertEqual(sum(len(expected(device)) for device in ("android", "iphone69", "ipad13")) * len(LOCALES), 112)

    def test_offline_weather_has_localized_summary_and_preserves_numbers(self):
        bodies = [fixture(locale) for locale in LOCALES]
        self.assertEqual(len({d["current"]["summaryWeather"] for d in bodies}), 7)
        metric = bodies[1:]
        self.assertEqual(len({d["current"]["t1h"] for d in metric}), 1)
        self.assertEqual(bodies[0]["units"]["temperatureUnit"], "F")
        self.assertTrue(all(d["units"]["temperatureUnit"] == "C" for d in metric))
        self.assertTrue(all(d["current"]["yesterday"]["comparisonAvailable"] for d in bodies))
        self.assertEqual(fixture("fr-FR")["current"]["arpltn"]["aqiStr"], "Bonne")
        self.assertEqual(fixture("fr-FR")["current"]["ultrvStr"], "Modéré")
        self.assertEqual(fixture("ko-KR")["current"]["arpltn"]["aqiStr"], "좋음")

    def test_french_ios_fixture_saves_the_localized_city_before_launch(self):
        state = ios_state("fr-FR")
        self.assertEqual(state["placeIndex"], 1)
        self.assertEqual(state["places"][0], {"currentPosition": True, "disable": True})
        self.assertEqual(state["places"][1]["name"], "Séoul")
        self.assertEqual(state["places"][1]["location"], {"lat": 37.56, "long": 126.98})
        self.assertEqual(state["places"][1]["country"], "KR")
        self.assertEqual(state["settings"]["startupPage"], "0")
        self.assertEqual(ios_state("ko-KR")["places"][1]["name"], "서울")

    def test_german_marketing_frame_uses_the_local_brand(self):
        self.assertEqual(LOCALIZED_TEXT["de-DE"][1], "HeuteWetter")

    def test_receipt_rejects_mislabeled_stale_duplicate_and_modified_capture(self):
        with TemporaryDirectory() as temp:
            raw = Path(temp)
            source = "a" * 40
            fake_pngs("iphone69", raw)
            write_receipt("iphone69", "ja-JP", raw, source)
            good = verify_receipt("iphone69", "ja-JP", raw, source, set(), synthetic=True)
            self.assertNotIn("tabs", good)
            self.assertNotIn("observed", good)
            with self.assertRaisesRegex(ValueError, "mode"):
                verify_receipt("iphone69", "ja-JP", raw, source, set())
            with self.assertRaisesRegex(ValueError, "locale"):
                verify_receipt("iphone69", "de-DE", raw, source, set(), synthetic=True)
            with self.assertRaisesRegex(ValueError, "source"):
                verify_receipt("iphone69", "ja-JP", raw, "b" * 40, set(), synthetic=True)
            with self.assertRaisesRegex(ValueError, "repeated"):
                verify_receipt("iphone69", "ja-JP", raw, source, set(good["images"].values()), synthetic=True)
            path = raw / "store-01-compare.png"
            data = path.read_bytes()
            path.write_bytes(data[:24])
            with self.assertRaisesRegex(ValueError, "complete"):
                verify_receipt("iphone69", "ja-JP", raw, source, set(), synthetic=True)
            path.write_bytes(data[:33] + b"changed" + data[33:])
            with self.assertRaisesRegex(ValueError, "changed"):
                verify_receipt("iphone69", "ja-JP", raw, source, set(), synthetic=True)

    def test_native_receipt_requires_observed_tabs_and_both_widget_pages(self):
        with TemporaryDirectory() as temp:
            raw = Path(temp)
            source, locale = "a" * 40, "fr-FR"
            fake_pngs("android", raw)
            with self.assertRaises(FileNotFoundError):
                write_receipt("android", locale, raw, source, evidence="device")
            shell = {"tabs": ["search", "forecast", "dailyforecast"], "city": "Séoul"}
            forecast, clock, current, air = [
                {"widget": kind, "city": "Séoul", "reading": "40" if kind == "air" else "3.3°C"}
                for kind in ("forecast", "clock", "current", "air")
            ]
            pages = {"05-widgets": [forecast, clock], "06-widgets": [current, air]}
            (raw / SHELL_OBSERVATION).write_text(json.dumps(shell))
            widgets = raw / WIDGET_OBSERVATION
            widgets.write_text(json.dumps(pages))
            write_receipt("android", locale, raw, source, evidence="device")
            verified = verify_receipt("android", locale, raw, source, set())
            self.assertEqual(verified["tabs"], 3)
            self.assertEqual(verified["observed"]["widgetPages"], pages)
            self.assertEqual(len(set(verified["decodedPixels"].values())), 6)
            (raw / SHELL_OBSERVATION).write_text(json.dumps(shell | {"tabs": shell["tabs"] + ["air"]}))
            with self.assertRaisesRegex(ValueError, "wrong observed tabs"):
                verify_receipt("android", locale, raw, source, set())
            (raw / SHELL_OBSERVATION).write_text(json.dumps(shell))
            widgets.write_text(json.dumps(pages | {"06-widgets": [forecast, clock]}))
            with self.assertRaisesRegex(ValueError, "wrong observed widgets"):
                verify_receipt("android", locale, raw, source, set())
            for wrong in (current | {"city": "서울"}, current | {"reading": "–"}):
                widgets.write_text(json.dumps(pages | {"06-widgets": [wrong, air]}))
                with self.assertRaisesRegex(ValueError, "wrong city or missing weather"):
                    verify_receipt("android", locale, raw, source, set())

    def test_native_receipt_rejects_repeated_decoded_pixels_despite_metadata(self):
        with TemporaryDirectory() as temp:
            raw = Path(temp)
            source, locale = "a" * 40, "fr-FR"
            fake_pngs("android", raw, duplicate_pixels=True)
            self.assertEqual(len({path.read_bytes() for path in raw.glob("*.png")}), 6)
            (raw / SHELL_OBSERVATION).write_text(json.dumps({"tabs": ["search", "forecast", "dailyforecast"], "city": "Séoul"}))

            def widget(kind):
                return {"widget": kind, "city": "Séoul", "reading": "40" if kind == "air" else "3.3°C"}

            (raw / WIDGET_OBSERVATION).write_text(json.dumps({
                "05-widgets": [widget("forecast"), widget("clock")],
                "06-widgets": [widget("current"), widget("air")],
            }))
            with self.assertRaisesRegex(ValueError, "repeated decoded pixels"):
                write_receipt("android", locale, raw, source, evidence="device")
            fake_pngs("android", raw)
            write_receipt("android", locale, raw, source, evidence="device")
            self.assertEqual(len(set(verify_receipt("android", locale, raw, source, set())["decodedPixels"].values())), 6)
            fake_pngs("android", raw, duplicate_pixels=True)
            with self.assertRaisesRegex(ValueError, "repeated decoded pixels"):
                verify_receipt("android", locale, raw, source, set())


def fake_pngs(device, raw, *, duplicate_pixels=False):
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    w, h = dimensions(device)
    header = struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0)
    for index, screen in enumerate(expected(device)):
        pixel = 0 if duplicate_pixels else index
        pixels = zlib.compress(bytes([0, pixel]) + bytes((w + 1) * h - 2))
        (raw / f"store-{screen}.png").write_bytes(
            b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"tEXt", b"proof\0" + screen.encode())
            + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")
        )
