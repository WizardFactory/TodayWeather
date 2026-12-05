#!/bin/sh
# IOS-HOURLY-KO-01/03/05 evidence (#2613 step 2) on an iPhone or iPad simulator the caller holds:
#   run-capture.sh <out-dir> <tw* simulator udid> [test names]
# Builds the app and UI tests ad hoc signed and ad-free (empty TW_ADMOB_* units) with TW_SERVER_URL on the loopback
# fixture server of the Places UI test (ios/tools/places-ui/fixture_server.py: kma-seoul for every coordinate), no
# Places key, photo feed or mail address and no Firebase file. Seeds Seoul (회현동, KR) as the selected place with a
# recorded migration and startup Hourly, writes "Ask App Not to Track" to TCC, and runs
# the named HourlyLabelCaptureUITests tests (default: testKoreanSeoulHourlyLabels and testGermanSeoulHourlyLabels). Keeps the xcresult, logs, fixture requests and
# exported attachments in <out-dir>.
set -eu
OUT=$1
UDID=$2
BUNDLE=net.wizardfactory.todayweather
PORT=18472
TESTS=${3:-"testKoreanSeoulHourlyLabels testGermanSeoulHourlyLabels"}
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../.." && pwd)
NAME=$(xcrun simctl list devices | grep "$UDID" | sed 's/ (.*//; s/^ *//')
case "$NAME" in tw*) ;; *) echo "refusing simulator '$NAME' ($UDID): only tw* simulators of this project" >&2; exit 2 ;; esac
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
TCC="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/TCC/TCC.db"

python3 "$IOS/tools/places-ui/fixture_server.py" "$PORT" "$OUT/fixture-requests.json" &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
  xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
}
trap cleanup EXIT

xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherUITests -destination "platform=iOS Simulator,id=$UDID" \
  -derivedDataPath "$IOS/build/DerivedData" CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual CODE_SIGNING_REQUIRED=YES \
  DEVELOPMENT_TEAM= COMPILER_INDEX_STORE_ENABLE=NO TW_SERVER_URL="http://127.0.0.1:$PORT" TW_PLACES_API_KEY_IOS= \
  TW_WEATHER_PHOTOS_URL= TW_MAIL_TO= TW_ADMOB_BANNER_IOS= TW_ADMOB_APP_OPEN_IOS= \
  build-for-testing > "$OUT/build.log" 2>&1 || { echo "build failed" >&2; tail -n 60 "$OUT/build.log" >&2; exit 1; }
APP="$IOS/build/DerivedData/Build/Products/Debug-iphonesimulator/TodayWeather.app"
/usr/libexec/PlistBuddy -c "Print :TWServerURL" "$APP/Info.plist" | grep -q "^http://127.0.0.1:$PORT$" || { echo "the build does not use the local server" >&2; exit 1; }
[ ! -e "$APP/GoogleService-Info.plist" ] || { echo "the build holds a Firebase configuration" >&2; exit 1; }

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
{"schemaVersion":1,"places":[{"currentPosition":true,"disable":true},{"currentPosition":false,"disable":false,"name":"회현동","address":"대한민국 서울특별시 중구 회현동","country":"KR","location":{"lat":37.56,"long":126.98}}],"placeIndex":1,"units":{"temperatureUnit":"C","windSpeedUnit":"m/s","pressureUnit":"hPa","distanceUnit":"km","precipitationUnit":"mm","airUnit":"airkorea"},"settings":{"startupPage":"0","refreshInterval":"0","theme":"light"},"push":{"registrationId":null,"type":"ios","category":"","fcmToken":null,"records":[],"needsAlertIntro":false},"expandShortChart":false,"cordovaExtras":{"startVersion":1},"migration":{"source":"none","migratedAtMillis":0,"keys":{},"localStorageFile":null}}
JSON

STATUS=0
# A simulator's first launch can time out in Xcode ("Timed out while launching application via Xcode"); that attempt
# is kept as capture-1.xcresult and xcodebuild-1.log, and the tests run once more.
for ATTEMPT in 1 2; do
  STATUS=0
  rm -rf "$OUT/capture.xcresult"
  TEST_RUNNER_TW_HOURLY_LABELS=1 xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherUITests \
    -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath "$IOS/build/DerivedData" \
    -resultBundlePath "$OUT/capture.xcresult" \
    test-without-building $(for t in $TESTS; do printf -- '-only-testing:TodayWeatherUITests/HourlyLabelCaptureUITests/%s ' "$t"; done) \
    > "$OUT/xcodebuild.log" 2>&1 || STATUS=$?
  if [ "$STATUS" -ne 0 ] && [ "$ATTEMPT" -eq 1 ] && grep -q "Timed out while launching application" "$OUT/xcodebuild.log"; then
    echo "launch timed out; retrying once" >&2
    mv "$OUT/capture.xcresult" "$OUT/capture-1.xcresult"
    mv "$OUT/xcodebuild.log" "$OUT/xcodebuild-1.log"
    continue
  fi
  break
done
mkdir -p "$OUT/attachments"
xcrun xcresulttool export attachments --path "$OUT/capture.xcresult" --output-path "$OUT/attachments" > "$OUT/export.log" 2>&1 || true
grep -E "Test Case|passed|failed|skipped|error:" "$OUT/xcodebuild.log" | tail -8
for TEST in $TESTS; do
  if ! grep -q "Test Case .*$TEST.* passed" "$OUT/xcodebuild.log"; then
    echo "the UI capture $TEST did not pass (or was skipped)" >&2
    [ "$STATUS" -ne 0 ] || STATUS=1
  fi
done
python3 - "$OUT/fixture-requests.json" <<'PY' || STATUS=1
import json, os, sys
requests = json.load(open(sys.argv[1])) if os.path.exists(sys.argv[1]) else []
bad = [r for r in requests if r["method"] != "GET" or not r["path"].startswith(("/weather/v000903/", "/geocode/v000903/"))]
print(f"fixture server: {len(requests)} requests, {len(bad)} other")
for r in requests:
    print(f"  {r['method']} {r.get('status', '')} {r['path']} Accept-Language={r.get('acceptLanguage')}")
if bad:
    sys.exit(f"unexpected requests: {bad[:5]}")
PY
exit "$STATUS"
