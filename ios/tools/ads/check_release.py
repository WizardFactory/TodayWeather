#!/usr/bin/env python3
"""Check the resolved ad configuration of a TodayWeather distribution app without printing identifiers.

Since #3263 (iOS 2.2.0) a release archive needs the AdMob app ID (ca-app-pub-<16 digits>~<10 digits>), the anchored
banner unit and the App Open unit (ca-app-pub-<16 digits>/<10 digits>), both from the app ID's publisher and distinct.
Placeholders and Google's test IDs are refused. The retired native and interstitial units are not read. The marketing
version (CFBundleShortVersionString, set at archive time from TW_IOS_VERSION) must be 2.2.0 or later: the Remote Config
condition that turns the banner on targets iOS 2.2.0 and later, so an earlier version would serve no ad by default.
Run on release archives only; Debug builds are not checked. Only the checker's own messages are printed: an Info.plist
that cannot be read or parsed gets a fixed message, because the parser's text can quote a value.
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
MINIMUM_VERSION = (2, 2, 0)


class CheckError(ValueError):
    """A problem the checker states itself; its text never contains a configured value other than the version."""


def check(info):
    """Raises CheckError naming the first problem (no ad identifier); returns nothing when the configuration is valid."""
    if info.get("CFBundleIdentifier") != BUNDLE_ID:
        raise CheckError("Unexpected app bundle identifier")
    version = info.get("CFBundleShortVersionString")
    parts = version.split(".") if isinstance(version, str) else []
    if not 2 <= len(parts) <= 3 or not all(re.fullmatch(r"[0-9]+", p) for p in parts):
        raise CheckError("The marketing version (CFBundleShortVersionString) is missing or malformed")
    if tuple(int(p) for p in parts) + (0,) * (3 - len(parts)) < MINIMUM_VERSION:
        raise CheckError(f"The marketing version {version} is below 2.2.0; archive with TW_IOS_VERSION 2.2.0 or later")
    app_id = info.get("GADApplicationIdentifier", "")
    app = APP_ID.fullmatch(app_id) if isinstance(app_id, str) else None
    if not app or app[1] in NON_SERVING_PUBLISHERS:
        raise CheckError("Release app ID is missing, malformed, a placeholder or a test ID")
    units = {}
    for key, name in UNIT_KEYS:
        unit = info.get(key, "")
        if not isinstance(unit, str) or not unit:
            raise CheckError(f"{key}: the {name} unit is missing")
        if not re.fullmatch(re.escape(app[1]) + r"/[0-9]{10}", unit):
            raise CheckError(f"{key} needs a release unit from the same publisher")
        units[key] = unit
    if len(set(units.values())) != len(units):
        raise CheckError("The banner and App Open units must differ")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("app", type=Path, help="TodayWeather.app in the archive or distribution export")
    args = parser.parse_args()
    try:
        with (args.app / "Info.plist").open("rb") as f:
            info = plistlib.load(f)
    except Exception:  # noqa: BLE001 - the parser's text can quote a value (CODEX-3287-1)
        parser.exit(1, "Release ad configuration failed: Info.plist could not be read or parsed\n")
    if not isinstance(info, dict):
        parser.exit(1, "Release ad configuration failed: Info.plist could not be read or parsed\n")
    try:
        check(info)
    except CheckError as error:
        parser.exit(1, f"Release ad configuration failed: {error}\n")
    print("Release ad configuration contains a production app ID and distinct same-publisher banner and App Open units; "
          "marketing version 2.2.0 or later.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
