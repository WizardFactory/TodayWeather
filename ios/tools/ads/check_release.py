#!/usr/bin/env python3
"""Check the resolved ad configuration of a TodayWeather distribution app without printing identifiers.

Since #3263 (iOS 2.2.0) a release archive needs the AdMob app ID (ca-app-pub-<16 digits>~<10 digits>), the anchored
banner unit and the App Open unit (ca-app-pub-<16 digits>/<10 digits>), both from the app ID's publisher and distinct.
Placeholders and Google's test IDs are refused. The retired native and interstitial units are not read.
test_check_release.py covers the cases.
"""
import argparse
import plistlib
import re
import sys
from pathlib import Path

BUNDLE_ID = "net.wizardfactory.todayweather"
NON_SERVING_PUBLISHERS = {"ca-app-pub-0000000000000000", "ca-app-pub-3940256099942544"}
APP_ID = re.compile(r"(ca-app-pub-[0-9]{16})~[0-9]{10}")
UNIT_KEYS = (("TWAdMobBannerUnit", "banner"), ("TWAdMobAppOpenUnit", "App Open"))


def check(info):
    """Raises ValueError naming the first problem (never a value); returns nothing when the configuration is valid."""
    if info.get("CFBundleIdentifier") != BUNDLE_ID:
        raise ValueError("Unexpected app bundle identifier")
    app_id = info.get("GADApplicationIdentifier", "")
    app = APP_ID.fullmatch(app_id) if isinstance(app_id, str) else None
    if not app or app[1] in NON_SERVING_PUBLISHERS:
        raise ValueError("Release app ID is missing, malformed, a placeholder or a test ID")
    units = {}
    for key, name in UNIT_KEYS:
        unit = info.get(key, "")
        if not isinstance(unit, str) or not unit:
            raise ValueError(f"{key}: the {name} unit is missing")
        if not re.fullmatch(re.escape(app[1]) + r"/[0-9]{10}", unit):
            raise ValueError(f"{key} needs a release unit from the same publisher")
        units[key] = unit
    if len(set(units.values())) != len(units):
        raise ValueError("The banner and App Open units must differ")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("app", type=Path, help="TodayWeather.app in the archive or distribution export")
    args = parser.parse_args()
    try:
        with (args.app / "Info.plist").open("rb") as f:
            check(plistlib.load(f))
    except (OSError, ValueError, TypeError, plistlib.InvalidFileException) as error:
        parser.exit(1, f"Release ad configuration failed: {error}\n")
    print("Release ad configuration contains a production app ID and distinct same-publisher banner and App Open units.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
