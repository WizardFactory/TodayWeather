#!/usr/bin/env python3
"""Cases of check_tab_switch.py (#3263): the Hourly <-> Daily run passes only when the app requested the banner and no
other format, and every SDK request is a banner.

    python3 ios/tools/ads/test_check_tab_switch.py
"""
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import check_tab_switch  # noqa: E402

APP = "TodayWeather[1:2] [net.wizardfactory.todayweather:admob] "
SDK = ("TodayWeather[1:3] [com.apple.Safari.SafeBrowsing:Lookup] Look up a url "
       "https://googleads.g.doubleclick.net/mads/gma?caps=x&format={fmt}&js=afma")
PASSED = "".join(f"TAB-SWITCH {n} forecast -> dailyforecast banner=true\n" for n in range(1, 13)) + \
    "Test \"hourlyDailySwitchesRequestOnlyTheBanner()\" passed after 30 seconds.\n"


def judge(lines, xcodebuild=PASSED, status=0):
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)
        (out / "tab-switch.oslog").write_text("\n".join(lines) + "\n")
        (out / "xcodebuild.log").write_text(xcodebuild)
        return check_tab_switch.judge(out, status)


BANNER_ONLY = [APP + "banner request", APP + "banner loaded", SDK.format(fmt="370x58_mb")]


class CheckTabSwitchTests(unittest.TestCase):
    def test_banner_only_passes(self):
        result = judge(BANNER_ONLY)
        self.assertTrue(result["passed"], result)
        self.assertEqual(result["requests"], {"banner": 1, "app_open": 0, "native": 0, "interstitial": 0})
        self.assertEqual(result["sdk_requests"], {"banner": 1})

    def test_an_app_open_request_fails(self):
        # CODEX-3287-3: the scenario requests the banner only; an App Open request in the app's log fails the run.
        result = judge(BANNER_ONLY + [APP + "app_open request"])
        self.assertEqual(result["requests"]["app_open"], 1)
        self.assertFalse(result["passed"], result)

    def test_a_native_or_interstitial_request_fails(self):
        for line in (APP + "native request", APP + "interstitial request", SDK.format(fmt="interstitial_mb"),
                     SDK.format(fmt="native"), "GADAdLoader created"):
            with self.subTest(line=line):
                self.assertFalse(judge(BANNER_ONLY + [line])["passed"])

    def test_no_banner_or_too_few_switches_or_a_failed_test_fails(self):
        self.assertFalse(judge([APP + "banner request"])["passed"], "no SDK banner request")
        self.assertFalse(judge(BANNER_ONLY, xcodebuild=PASSED.replace("TAB-SWITCH 12 ", "TAB-SWITCH x "))["passed"])
        self.assertFalse(judge(BANNER_ONLY, status=65)["passed"])


if __name__ == "__main__":
    unittest.main()
