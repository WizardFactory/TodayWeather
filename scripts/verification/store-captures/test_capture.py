"""Offline behavior checks for the localized capture contract."""
import unittest

from capture import LOCALES, fixture, expected, dimensions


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

    def test_receipt_rejects_mislabeled_stale_duplicate_and_modified_capture(self):
        import json
        from pathlib import Path
        import struct
        from tempfile import TemporaryDirectory
        from capture import verify_receipt, write_receipt

        with TemporaryDirectory() as temp:
            raw = Path(temp)
            size = dimensions("iphone69")
            for screen in expected("iphone69"):
                (raw / f"store-{screen}.png").write_bytes(
                    b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\x0dIHDR" + struct.pack(">II", *size) + screen.encode()
                )
            source = "a" * 40
            write_receipt("iphone69", "ja-JP", raw, "fixture simulator", 3, source)
            good = verify_receipt("iphone69", "ja-JP", raw, source, set())
            with self.assertRaisesRegex(ValueError, "locale"):
                verify_receipt("iphone69", "de-DE", raw, source, set())
            with self.assertRaisesRegex(ValueError, "source"):
                verify_receipt("iphone69", "ja-JP", raw, "b" * 40, set())
            with self.assertRaisesRegex(ValueError, "repeated"):
                verify_receipt("iphone69", "ja-JP", raw, source, set(good["images"].values()))
            receipt = raw / "capture.json"
            receipt.write_text(json.dumps(good | {"tabs": 4}))
            with self.assertRaisesRegex(ValueError, "tabs"):
                verify_receipt("iphone69", "ja-JP", raw, source, set())
            receipt.write_text(json.dumps(good))
            (raw / "store-01-compare.png").write_bytes(b"modified")
            with self.assertRaisesRegex(ValueError, "changed"):
                verify_receipt("iphone69", "ja-JP", raw, source, set())
