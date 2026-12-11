#!/usr/bin/env python3
"""Cases of check_release.py (#3263): banner and App Open units are required, the native and interstitial units are
not, and the app ID must have AdMob's format. Each case also runs the command on a written Info.plist, so the exit
status and the output (which must never contain an identifier) are checked too.

    python3 ios/tools/ads/test_check_release.py
"""
import plistlib
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import check_release  # noqa: E402

PUBLISHER = "ca-app-pub-1234567890123456"
APP_ID = PUBLISHER + "~1234567890"
BANNER = PUBLISHER + "/1234567891"
APP_OPEN = PUBLISHER + "/1234567892"


def info(**changes):
    values = {"CFBundleIdentifier": "net.wizardfactory.todayweather", "CFBundleShortVersionString": "2.2.0",
              "GADApplicationIdentifier": APP_ID, "TWAdMobBannerUnit": BANNER, "TWAdMobAppOpenUnit": APP_OPEN}
    for key, value in changes.items():
        if value is None:
            values.pop(key, None)
        else:
            values[key] = value
    return values


def run(values):
    with tempfile.TemporaryDirectory() as tmp:
        app = Path(tmp) / "TodayWeather.app"
        app.mkdir()
        if isinstance(values, bytes):
            (app / "Info.plist").write_bytes(values)
        else:
            with (app / "Info.plist").open("wb") as f:
                plistlib.dump(values, f)
        return subprocess.run([sys.executable, "-I", str(HERE / "check_release.py"), str(app)], capture_output=True, text=True)


class CheckReleaseTests(unittest.TestCase):
    def assertRejected(self, values, reason):
        with self.assertRaisesRegex(ValueError, reason):
            check_release.check(values)
        result = run(values)
        self.assertEqual(result.returncode, 1, result)
        output = result.stdout + result.stderr
        for identifier in (APP_ID, BANNER, APP_OPEN, PUBLISHER):
            self.assertNotIn(identifier, output, "no identifier is printed")

    def test_banner_and_app_open_without_native_and_interstitial_are_accepted(self):
        check_release.check(info())
        result = run(info())
        self.assertEqual(result.returncode, 0, result)
        self.assertIn("banner and App Open units", result.stdout)
        self.assertNotIn(PUBLISHER, result.stdout + result.stderr)

    def test_the_retired_units_are_not_read(self):
        # An older private configuration may still resolve them; they are neither required nor compared.
        check_release.check(info(TWAdMobNativeUnit=BANNER, TWAdMobInterstitialUnit="malformed"))

    def test_a_missing_app_open_unit_is_rejected(self):
        self.assertRejected(info(TWAdMobAppOpenUnit=None), "TWAdMobAppOpenUnit: the App Open unit is missing")
        self.assertRejected(info(TWAdMobAppOpenUnit=""), "TWAdMobAppOpenUnit: the App Open unit is missing")

    def test_a_missing_banner_unit_is_rejected(self):
        self.assertRejected(info(TWAdMobBannerUnit=None), "TWAdMobBannerUnit: the banner unit is missing")
        self.assertRejected(info(TWAdMobBannerUnit=""), "TWAdMobBannerUnit: the banner unit is missing")

    def test_a_malformed_app_id_is_rejected(self):
        # CODEX-3268-1 on Android: the app ID's own format, not only its publisher.
        for app_id in ("", "malformed", PUBLISHER, PUBLISHER + "/1234567890", PUBLISHER + "~123456789",
                       PUBLISHER + "~12345678901", "ca-app-pub-123456789012345~1234567890", " " + APP_ID, APP_ID + "\n",
                       "ca-app-pub-12345678901234ab~1234567890"):
            with self.subTest(app_id=app_id):
                self.assertRejected(info(GADApplicationIdentifier=app_id), "app ID is missing, malformed")
        self.assertRejected(info(GADApplicationIdentifier=None), "app ID is missing, malformed")
        self.assertRejected(info(GADApplicationIdentifier=12345), "app ID is missing, malformed")

    def test_placeholder_and_test_app_ids_are_rejected(self):
        for app_id in ("ca-app-pub-0000000000000000~0000000000", "ca-app-pub-3940256099942544~1458002511"):
            with self.subTest(app_id=app_id):
                self.assertRejected(info(GADApplicationIdentifier=app_id), "placeholder or a test ID")

    def test_malformed_or_foreign_units_are_rejected(self):
        for key in ("TWAdMobBannerUnit", "TWAdMobAppOpenUnit"):
            for unit in ("malformed", PUBLISHER + "~1234567893", PUBLISHER + "/123456789",
                         "ca-app-pub-1111111111111111/1234567893", "ca-app-pub-3940256099942544/2435281174"):
                with self.subTest(key=key, unit=unit):
                    self.assertRejected(info(**{key: unit}), f"{key} needs a release unit from the same publisher")

    def test_the_banner_and_app_open_units_must_differ(self):
        self.assertRejected(info(TWAdMobAppOpenUnit=BANNER), "must differ")

    def test_an_unreadable_info_plist_prints_no_identifier(self):
        # CODEX-3287-1: plistlib's own error text can quote the value it failed on (here the app ID in an <integer>).
        broken = (b'<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>'
                  b"<key>GADApplicationIdentifier</key><integer>" + APP_ID.encode() + b"</integer>"
                  b"<key>TWAdMobBannerUnit</key><string>" + BANNER.encode() + b"</string></dict></plist>")
        for content in (broken, b"<plist><dict><key>TWAdMobAppOpenUnit</key><string>" + APP_OPEN.encode(), b"\x00garbage"):
            with self.subTest(content=content[:40]):
                result = run(content)
                self.assertEqual(result.returncode, 1, result)
                output = result.stdout + result.stderr
                self.assertIn("Info.plist could not be read", output)
                for identifier in (APP_ID, BANNER, APP_OPEN, PUBLISHER):
                    self.assertNotIn(identifier, output, "no identifier is printed")

    def test_a_marketing_version_below_2_2_0_is_rejected(self):
        # CODEX-3287-5: the redesign archived as 2.0.0 or 2.1.0 misses the Remote Config condition of 2.2.0 and later.
        for version in ("2.0.0", "2.1.0", "2.1.9", "1.9", "", "2.2.0-beta", "abc"):
            with self.subTest(version=version):
                self.assertRejected(info(CFBundleShortVersionString=version), "marketing version")
        self.assertRejected(info(CFBundleShortVersionString=None), "marketing version")
        for version in ("2.2.0", "2.2", "2.2.1", "2.10.0", "3.0"):
            with self.subTest(version=version):
                check_release.check(info(CFBundleShortVersionString=version))

    def test_another_bundle_is_rejected(self):
        self.assertRejected(info(CFBundleIdentifier="net.wizardfactory.todayair"), "bundle identifier")


if __name__ == "__main__":
    unittest.main()
