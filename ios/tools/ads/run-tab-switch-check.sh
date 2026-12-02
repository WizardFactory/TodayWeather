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
# unless the test passed with its twelve switches, the banner was requested and every SDK request is a banner (no
# native or interstitial request or SDK load). It writes <out>/summary.json and exports the test's screenshots to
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

python3 - "$OUT" "$STATUS" <<'PY'
import json
import re
import sys
from pathlib import Path

out, status = Path(sys.argv[1]), int(sys.argv[2])
log = (out / "tab-switch.oslog").read_text(encoding="utf-8", errors="replace").splitlines()
xcodebuild = (out / "xcodebuild.log").read_text(encoding="utf-8", errors="replace")
retired = re.compile(r"\b(native|interstitial) (request|loaded|failed|impression|show)\b|"
                     r"GADAdLoader|GADNativeAd|GADInterstitialAd|NativeAdLoader|InterstitialAd\.load")
count = lambda pattern: sum(1 for line in log if re.search(pattern, line))
# The Ads SDK's own ad requests: WebKit's Safe Browsing lookup logs each `mads/gma` request URL (one or more lines per
# request; distinct URLs counted). Its `format` names the format: `<w>x<h>_mb` a banner, `interstitial...` an
# interstitial (App Open requests carry an App Open marker), a native format `native...` or native templates.
urls = sorted({m.group(1) for line in log for m in [re.search(
    r"SafeBrowsing:Lookup\] Look up a url (https://googleads\.g\.doubleclick\.net/mads/gma\?\S+)", line)] if m})
def sdk_format(url):
    fmt = (re.search(r"[?&]format=([^&]*)", url) or [None, ""])[1]
    if "native" in fmt or "native_templates=" in url:
        return "native"
    if re.fullmatch(r"\d+x\d+(_[a-z]+)?", fmt):
        return "banner"
    if fmt.startswith("interstitial"):
        return "app_open" if re.search(r"[?&](aot|app_open)=", url) else "interstitial"
    return "other:" + fmt
sdk = {}
for url in urls:
    sdk[sdk_format(url)] = sdk.get(sdk_format(url), 0) + 1
summary = {
    "test_passed": status == 0 and "hourlyDailySwitchesRequestOnlyTheBanner" in xcodebuild
    and re.search(r"Test .*hourlyDailySwitchesRequestOnlyTheBanner.* passed", xcodebuild) is not None,
    "log_lines": len(log),
    "requests": {"banner": count(r"\bbanner request\b"), "app_open": count(r"\bapp_open request\b"),
                 "native": count(r"\bnative request\b"), "interstitial": count(r"\binterstitial request\b")},
    "banner_loaded": count(r"\bbanner loaded\b"),
    "sdk_requests": sdk,
    "retired_lines": [line.strip() for line in log if retired.search(line)][:20],
    "switches": len(re.findall(r"TAB-SWITCH \d+ ", xcodebuild)),
}
summary["passed"] = (summary["test_passed"] and summary["requests"]["banner"] > 0 and summary["switches"] == 12
                     and summary["requests"]["native"] == 0 and summary["requests"]["interstitial"] == 0
                     and sdk.get("banner", 0) > 0 and set(sdk) <= {"banner"} and not summary["retired_lines"])
(out / "summary.json").write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8")
print(json.dumps(summary, indent=1))
sys.exit(0 if summary["passed"] else 1)
PY
