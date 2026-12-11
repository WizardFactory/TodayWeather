#!/bin/sh
# The debug build's ads and analytics on an emulator (#2894 AC2), with the Analytics debug log (FA and FA-SVC verbose)
# and the Ads SDK's request log (Ads verbose: `AdRequestServiceImpl: Sending request: <url>` per ad request):
# 1. online: AdsDeviceTest shows Google's anchored test banner below the menu and switches Hourly <-> Daily twelve times,
#    each after a read past the chart (#3262); the SDK's log must show the banner's request (`format=<w>x<h>_as`) and
#    no native or interstitial request (classified below), and the Analytics log no
#    event, while it shows that Analytics ran (its own lines);
#    then AppOpenOnlineDeviceTest (#3258) in a new install: Google's App Open test unit shows with an impression on a
#    return from the background, its close returns to the same tab, and the banner, hidden while the ad is presented,
#    shows again after the close with no interaction (#3372; fixed Remote Config values, `adFormats` `appopen`); release
#    CI runs only the offline App Open fixture;
# 2. offline: AdsDeviceTest opts in through 이용 통계 and changes tabs; the log must now show logged events, so
#    the first check cannot pass vacuously. Nothing is uploaded: the device has no network, and the app is removed before
#    the network returns.
# Both runs pass the opt-in region DE (`analyticsRegion`): outside the opt-in regions usage analytics is on by default
# (analytics default-on, 2026-11-24), so the emulator's own region must not decide this check.
#   ANDROID_SERIAL=emulator-5554 android/tools/emulator/run-ads-check.sh [out-dir]
# Requires the debug and androidTest APKs with the Firebase configuration (app/google-services.json). Push requests are
# recorded by the test app; the test app sends no weather request. On every exit both packages are uninstalled; when that
# cannot be confirmed the emulator stays or goes offline and the script exits 5 (tools/emulator/offline.sh).
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/offline.sh"
emulator_guard
OUT=${1:-/tmp/tw-ads-check}
APP=$HERE/../../app/build/outputs/apk
RUNNER=$PKG.test/$PKG.TestRunner
mkdir -p "$OUT"
AAPT2=$(ls -d "${ANDROID_HOME:-$HOME/Library/Android/sdk}"/build-tools/*/aapt2 | tail -1)
"$AAPT2" dump resources "$APP/debug/app-debug.apk" | grep -q "string/google_app_id" \
    || { echo "precondition: the APK has no Firebase configuration (app/google-services.json)" >&2; exit 4; }
adb shell dumpsys connectivity | grep -q "Active default network: none" && { echo "The emulator has no network" >&2; exit 3; }
trap online_cleanup EXIT
trap 'exit 130' INT TERM

install() {
    adb uninstall $PKG.test >/dev/null 2>&1 || true
    adb uninstall $PKG >/dev/null 2>&1 || true
    adb install "$APP/debug/app-debug.apk" >/dev/null
    adb install "$APP/androidTest/debug/app-debug-androidTest.apk" >/dev/null
}
adb shell setprop log.tag.FA VERBOSE
adb shell setprop log.tag.FA-SVC VERBOSE
adb shell setprop log.tag.Ads VERBOSE

install
adb logcat -c
adb shell am instrument -w -e ads online -e adFormats banner -e analyticsRegion DE \
    -e class $PKG.AdsDeviceTest#hourlyDailySwitchesRequestNoNativeOrInterstitialAdWhileTheBannerShowsAndAnalyticsStaysOff $RUNNER | tee "$OUT/online.txt"
adb logcat -d > "$OUT/logcat-online.txt"
adb pull "/sdcard/Android/data/$PKG/files/ads/." "$OUT/" >/dev/null
install
adb shell am instrument -w -e ads online -e adFormats appopen -e analyticsRegion DE -e class $PKG.AppOpenOnlineDeviceTest $RUNNER | tee "$OUT/app-open.txt"
adb pull "/sdcard/Android/data/$PKG/files/ads/." "$OUT/" >/dev/null
adb uninstall $PKG.test >/dev/null
adb uninstall $PKG >/dev/null

# Offline from here: the cleanup restores the network only after both packages are gone.
trap offline_cleanup EXIT
go_offline
install
adb logcat -c
adb shell am instrument -w -e ads optin -e analyticsRegion DE -e class $PKG.AdsDeviceTest#anOptInStartsCollection $RUNNER | tee "$OUT/optin.txt"
adb logcat -d > "$OUT/logcat-optin.txt"
adb pull "/sdcard/Android/data/$PKG/files/ads/." "$OUT/" >/dev/null

grep -q "^OK (1 test)" "$OUT/online.txt"
grep -q "^OK (1 test)" "$OUT/app-open.txt"
grep -q "^OK (1 test)" "$OUT/optin.txt"
REQUESTS=$(grep "AdRequestServiceImpl: Sending request" "$OUT/logcat-online.txt" || true)
BANNER=$(printf '%s\n' "$REQUESTS" | grep -cE 'format=[0-9]+x[0-9]+_as' || true)
# Native: the native ad templates or Google's native test unit. Interstitial: Google's interstitial test unit, or the
# interstitial format without the App Open marker (`aot=`: App Open requests use the interstitial format too).
NATIVE=$(printf '%s\n' "$REQUESTS" | grep -cE 'native_templates=|slotname=2247696110' || true)
INTERSTITIAL=$(printf '%s\n' "$REQUESTS" | grep -E 'slotname=1033173712|format=interstitial' | grep -cvE '[?&]aot=' || true)
echo "online run: Ads SDK requests: $BANNER banner, $NATIVE native, $INTERSTITIAL interstitial"
ONLINE=$(grep -c "Logging event" "$OUT/logcat-online.txt" || true)
FA=$(grep -c -E " (FA|FA-SVC) *: " "$OUT/logcat-online.txt" || true)
OPTIN=$(grep -c "Logging event" "$OUT/logcat-optin.txt" || true)
echo "online run: $ONLINE analytics events logged, $FA Analytics log lines; opted-in run: $OPTIN events logged"
test "$BANNER" -gt 0
test "$NATIVE" -eq 0
test "$INTERSTITIAL" -eq 0
test "$FA" -gt 0
test "$ONLINE" -eq 0
test "$OPTIN" -gt 0
grep -q "Logging event.*screen_view" "$OUT/logcat-optin.txt"
echo "ads check passed; evidence in $OUT"
