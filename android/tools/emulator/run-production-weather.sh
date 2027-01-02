#!/bin/sh
# The weather pages against the production server:
# - Seoul and London on Hourly and Daily (#2887 AC2, ProductionWeatherTest);
# - Seoul's measuring stations on the Air tab (#2888 AC2, ProductionAirTest);
# - on API 33 and later, the nationwide pages and the warnings with the app's language set to ko-KR (#2892 AC2,
#   ProductionNationTest), as their menu rows show for region KR.
#   ANDROID_SERIAL=emulator-5554 android/tools/emulator/run-production-weather.sh [out-dir]
# Requires the debug and androidTest APKs built with the private server URL (TW_SERVER_URL in the environment or
# android/private.properties; README "Private build inputs"). The emulator needs a network for this run: weather
# requests are read-only GETs, push requests are recorded by the test app and never sent, ads are turned off in the
# test app (`-e ads off`, #3568) so weather/air content checks neither race App Open nor stall on legacy emulator
# WebViews (online ad checks belong to run-ads-check.sh on API 36), and both packages are uninstalled on every exit;
# when that cannot be confirmed the emulator goes offline and the script exits 5 (tools/emulator/offline.sh
# online_cleanup). Screenshots and the instrumentation output go to out-dir.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/offline.sh"
emulator_guard
OUT=${1:-/tmp/tw-production-weather}
APP=$HERE/../../app/build/outputs/apk
mkdir -p "$OUT"
trap online_cleanup EXIT
trap 'exit 130' INT TERM

adb shell dumpsys connectivity | grep -q "Active default network: none" && { echo "The emulator has no network" >&2; exit 3; }
adb uninstall $PKG.test >/dev/null 2>&1 || true
adb uninstall $PKG >/dev/null 2>&1 || true
adb install "$APP/debug/app-debug.apk" >/dev/null
adb install "$APP/androidTest/debug/app-debug-androidTest.apk" >/dev/null
RUNNER=$PKG.test/$PKG.TestRunner
instrument "$OUT/instrument.txt" -e weather production -e ads off -e class "$PKG.ProductionWeatherTest,$PKG.ProductionAirTest" "$RUNNER"
pull_status=0
adb pull "/sdcard/Android/data/$PKG/files/ac2/." "$OUT/" >/dev/null || pull_status=$?
instrumentation_passed "$OUT/instrument.txt" 2 "$INSTRUMENT_STATUS"
[ "$pull_status" = 0 ]
if [ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" -ge 33 ]; then
    adb shell cmd locale set-app-locales $PKG --locales ko-KR
    instrument "$OUT/instrument-nation.txt" -e weather production -e ads off -e class "$PKG.ProductionNationTest" "$RUNNER"
    pull_status=0
    adb pull "/sdcard/Android/data/$PKG/files/ac2/." "$OUT/" >/dev/null || pull_status=$?
    instrumentation_passed "$OUT/instrument-nation.txt" 1 "$INSTRUMENT_STATUS"
    [ "$pull_status" = 0 ]
else
    echo "ProductionNationTest needs API 33 or later (per-app language); not run on this emulator"
fi
ls "$OUT"/*.png
