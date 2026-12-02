#!/bin/sh
# #3263 completion criterion 1: Hourly <-> Daily switches with Google's demo banner request no native or interstitial ad.
#   run-tab-switch-check.sh <tw* simulator udid> <out-dir>
#
# Runs the app-hosted BannerSwitchSmokeTests/hourlyDailySwitchesRequestOnlyTheBanner (TEST_RUNNER_TW_BANNER_CAPTURE=1):
# the app's Monetization with real UMP, the Google Mobile Ads SDK and Google's iOS demo banner, fixed Remote Config
# values in place of Firebase (the banner on; the retired tw_native_enabled and tw_interstitial_enabled "true" and
# tw_interstitial_chance "100", which builds before 2.2.0 would obey), the app's pages over the captured fixture weather
# (no TodayWeather server), and twelve tab-bar switches between Hourly and Daily, each after scrolling past the chart.
# Meanwhile the unified log of the test host (the app's process, debug level) is streamed to <out>/tab-switch.oslog:
# the app's ad lifecycle lines (`banner request`, ...) and the Ads SDK's own ad requests (WebKit's Safe Browsing lookup
# logs each `mads/gma` request URL; its `format` parameter names the format). The check counts both by format and fails
# unless the test passed with its twelve switches, the banner was requested, the app requested no App Open, native or
# interstitial ad and every SDK request is a banner (check_tab_switch.py). It writes <out>/summary.json and exports the test's screenshots to
# <out>/screenshots.
#
# Needs `xcodebuild build-for-testing` of the TodayWeather scheme into ios/build/DerivedData for this simulator's
# platform, and network. Refuses simulators not named tw*. Writes the answer "Ask App Not to Track" to the simulator's
# TCC database first (simctl has no tracking service), so UMP's IDFA explainer does not wait for an answer.
set -eu
UDID=$1
OUT=$2
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../.." && pwd)
BUNDLE=net.wizardfactory.todayweather
TEST="TodayWeatherTests/HostedShellTests/BannerSwitchSmokeTests/hourlyDailySwitchesRequestOnlyTheBanner()"
NAME=$(xcrun simctl list devices | sed -n "s/^ *\(.*\) ($UDID) .*/\1/p")
case "$NAME" in
  tw*) ;;
  *) echo "refusing simulator '$NAME' ($UDID): only tw* simulators of this project" >&2; exit 2 ;;
esac
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
rm -rf "$OUT/tab-switch.xcresult" "$OUT/screenshots" "$OUT/tab-switch.oslog" "$OUT/xcodebuild.log" "$OUT/summary.json"
TCC="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/TCC/TCC.db"

xcrun simctl shutdown "$UDID" 2>/dev/null || true
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b > /dev/null
xcrun simctl shutdown "$UDID"
sqlite3 "$TCC" "DELETE FROM access WHERE service='kTCCServiceUserTracking' AND client='$BUNDLE';
  INSERT INTO access (service, client, client_type, auth_value, auth_reason, auth_version, flags)
  VALUES ('kTCCServiceUserTracking', '$BUNDLE', 0, 0, 2, 1, 0);"
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b > /dev/null

xcrun simctl spawn "$UDID" log stream --level debug --style compact --predicate 'process == "TodayWeather"' \
  > "$OUT/tab-switch.oslog" 2>&1 &
STREAM=$!
for _ in $(seq 1 120); do grep -Eq "^(Timestamp|Filtering the log data)" "$OUT/tab-switch.oslog" 2>/dev/null && break; sleep 0.5; done
STATUS=0
TEST_RUNNER_TW_BANNER_CAPTURE=1 xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeather \
  -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath "$IOS/build/DerivedData" \
  -resultBundlePath "$OUT/tab-switch.xcresult" test-without-building -only-testing:"$TEST" \
  > "$OUT/xcodebuild.log" 2>&1 || STATUS=$?
sleep 3
kill "$STREAM" 2>/dev/null || true
wait "$STREAM" 2>/dev/null || true
xcrun xcresulttool export attachments --path "$OUT/tab-switch.xcresult" --output-path "$OUT/screenshots" \
  > "$OUT/export.log" 2>&1 || true

python3 "$HERE/check_tab_switch.py" "$OUT" "$STATUS"
