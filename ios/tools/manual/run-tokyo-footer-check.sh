#!/bin/sh
# #3313 SC-1 on an iPhone simulator the caller holds (ManualUITests.testKoreanTokyoWeatherFooterCanBeReachedBySwiping):
#   run-tokyo-footer-check.sh <out-dir> <tw* iPhone simulator udid>
# A ko-KR user with Tokyo saved opens Hourly on its default Weather view, swipes the page with XCUITest's real touch
# events until the official-warnings footer is fully inside the window above the bottom menu, and taps its measured
# center with a coordinate tap.
# - The app and the UI tests are built ad hoc signed (the App Group entitlement is needed to finish the start) and
#   ad-free (empty TW_ADMOB_* units: no UMP, no Ads SDK, no banner) with TW_SERVER_URL set to the loopback fixture
#   server (tokyo_fixture_server.py) and no Places key, photo feed or mail address. No GoogleService-Info.plist.
# - The browser boundary: handoff_recorder.m, compiled here for the simulator and injected into the app process only
#   (DYLD_INSERT_LIBRARIES in the test's launch environment), records the URL HandOff.open hands to UIApplication in
#   <out-dir>/handoff-url.txt instead of opening Safari. The test fails before tapping if the recorder did not load.
# - The app state is seeded before launch: Tokyo (JP, 35.68/139.69) saved and selected, current position off,
#   startup page Hourly, a recorded migration (so S01 does not show); the tracking answer is written to TCC as denied.
# Keeps the xcresult, the logs, the fixture requests, the exported screenshots and the geometry JSON in <out-dir>.
set -eu
OUT=$1
UDID=$2
BUNDLE=net.wizardfactory.todayweather
PORT=18471
TEST=testKoreanTokyoWeatherFooterCanBeReachedBySwiping
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../.." && pwd)
NAME=$(xcrun simctl list devices | grep "$UDID" | sed 's/ (.*//; s/^ *//')
case "$NAME" in tw*) ;; *) echo "refusing simulator '$NAME' ($UDID): only tw* simulators of this project" >&2; exit 2 ;; esac
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
TCC="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/TCC/TCC.db"
RECORD="$OUT/handoff-url.txt"
DYLIB="$OUT/TWHandoffRecorder.dylib"
rm -f "$RECORD" "$RECORD.loaded"

python3 "$HERE/tokyo_fixture_server.py" "$PORT" "$OUT/fixture-requests.json" &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
  xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
}
trap cleanup EXIT

SDK=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun --sdk iphonesimulator clang -dynamiclib -fobjc-arc -arch arm64 -arch x86_64 -isysroot "$SDK" \
  -mios-simulator-version-min=17.0 -framework Foundation -framework UIKit \
  -o "$DYLIB" "$HERE/handoff_recorder.m" > "$OUT/dylib-build.log" 2>&1 || { echo "recorder build failed" >&2; cat "$OUT/dylib-build.log" >&2; exit 1; }
codesign -f -s - "$DYLIB" >> "$OUT/dylib-build.log" 2>&1
shasum -a 256 "$DYLIB" "$HERE/handoff_recorder.m" | tee "$OUT/dylib.sha256"

xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherUITests -destination "platform=iOS Simulator,id=$UDID" \
  -derivedDataPath "$IOS/build/DerivedData" CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual CODE_SIGNING_REQUIRED=YES \
  DEVELOPMENT_TEAM= COMPILER_INDEX_STORE_ENABLE=NO TW_SERVER_URL="http://127.0.0.1:$PORT" TW_PLACES_API_KEY_IOS= \
  TW_WEATHER_PHOTOS_URL= TW_MAIL_TO= TW_ADMOB_BANNER_IOS= TW_ADMOB_APP_OPEN_IOS= \
  build-for-testing > "$OUT/build.log" 2>&1 || { echo "build failed" >&2; tail -n 60 "$OUT/build.log" >&2; exit 1; }
APP="$IOS/build/DerivedData/Build/Products/Debug-iphonesimulator/TodayWeather.app"
/usr/libexec/PlistBuddy -c "Print :TWServerURL" "$APP/Info.plist" | grep -q "^http://127.0.0.1:$PORT$" || { echo "the build does not use the local server" >&2; exit 1; }
[ ! -e "$APP/GoogleService-Info.plist" ] || { echo "the build holds a Firebase configuration" >&2; exit 1; }
if /usr/libexec/PlistBuddy -c "Print :TWAdMobBannerUnit" "$APP/Info.plist" 2>/dev/null | grep -q .; then
  echo "the build holds a banner unit" >&2; exit 1
fi

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
xcrun simctl shutdown "$UDID" 2>/dev/null || true
sqlite3 "$TCC" "DELETE FROM access WHERE service='kTCCServiceUserTracking' AND client='$BUNDLE';
  INSERT INTO access (service, client, client_type, auth_value, auth_reason, auth_version, flags)
  VALUES ('kTCCServiceUserTracking', '$BUNDLE', 0, 0, 2, 1, 0);"
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl install "$UDID" "$APP"
DATA=$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)
mkdir -p "$DATA/Library/Application Support/TodayWeather"
cat > "$DATA/Library/Application Support/TodayWeather/app_state.json" <<'JSON'
{"schemaVersion":1,"places":[{"currentPosition":true,"disable":true},{"currentPosition":false,"disable":false,"name":"Tokyo","country":"JP","location":{"lat":35.68,"long":139.69}}],"placeIndex":1,"units":{"temperatureUnit":"C","windSpeedUnit":"m/s","pressureUnit":"hPa","distanceUnit":"km","precipitationUnit":"mm","airUnit":"airkorea"},"settings":{"startupPage":"0","refreshInterval":"0","theme":"light"},"push":{"registrationId":null,"type":"ios","category":"","fcmToken":null,"records":[],"needsAlertIntro":false},"expandShortChart":false,"cordovaExtras":{"startVersion":1},"migration":{"source":"none","migratedAtMillis":0,"keys":{},"localStorageFile":null}}
JSON
cp "$DATA/Library/Application Support/TodayWeather/app_state.json" "$OUT/seeded-app-state.json"

STATUS=0
rm -rf "$OUT/tokyo-footer.xcresult"
TEST_RUNNER_TW_SC1_UI=1 TEST_RUNNER_TW_HANDOFF_RECORD="$RECORD" TEST_RUNNER_TW_HANDOFF_DYLIB="$DYLIB" \
  xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherUITests \
  -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath "$IOS/build/DerivedData" \
  -resultBundlePath "$OUT/tokyo-footer.xcresult" \
  test-without-building -only-testing:"TodayWeatherUITests/ManualUITests/$TEST" > "$OUT/xcodebuild.log" 2>&1 || STATUS=$?
xcrun xcresulttool get test-results tests --path "$OUT/tokyo-footer.xcresult" > "$OUT/test-results.json" 2>/dev/null || true
rm -rf "$OUT/attachments"
mkdir -p "$OUT/attachments"
xcrun xcresulttool export attachments --path "$OUT/tokyo-footer.xcresult" --output-path "$OUT/attachments" > "$OUT/export.log" 2>&1 || true
grep -E "Test Case|passed|failed|skipped|error:" "$OUT/xcodebuild.log" | tail -12
if ! grep -q "Test Case .*$TEST.* passed" "$OUT/xcodebuild.log"; then
  echo "the UI test did not pass (or was skipped)" >&2
  [ "$STATUS" -ne 0 ] || STATUS=1
fi
echo "handoff record:"; cat "$RECORD" 2>/dev/null || echo "(none)"
echo "recorder loaded in:"; cat "$RECORD.loaded" 2>/dev/null || echo "(not loaded)"
python3 - "$OUT/fixture-requests.json" "$RECORD" <<'PY' || STATUS=1
import json, os, sys
requests = json.load(open(sys.argv[1])) if os.path.exists(sys.argv[1]) else []
tokyo = [r for r in requests if r["path"].split("?")[0] == "/weather/v000903/coord/35.68,139.69"]
bad = [r for r in requests if r["method"] != "GET" or "/coord/35.68,139.69" not in r["path"]]
print(f"fixture server: {len(requests)} requests, {len(tokyo)} Tokyo forecast, {len(bad)} other")
for r in requests:
    print(f"  {r['method']} {r['status']} {r['path']} Accept-Language={r['acceptLanguage']}")
if not tokyo or bad:
    sys.exit(f"unexpected requests: {bad[:5]}")
record = open(sys.argv[2]).read().split() if os.path.exists(sys.argv[2]) else []
if record != ["https://www.jma.go.jp/bosai/warning/"]:
    sys.exit(f"handoff record {record!r} is not exactly the JMA URL once")
PY
exit "$STATUS"
