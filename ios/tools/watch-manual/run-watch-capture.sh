#!/bin/sh
# #3340: the screenshots of the Apple Watch user manual (docs/user/ios-app/apple-watch) from the running Watch app.
#   run-watch-capture.sh <out-dir> <watchOS simulator udid>
# Builds the Debug Watch app (TodayWeatherWatch with its complication extension) ad hoc signed into <out-dir>/DerivedData
# with TW_SERVER_URL set to the local fixture server (fixture_server.py: the Watch tests' Seoul and London corpus
# responses moved to the present hour). Nothing reaches a provider or the legacy server; there is no ad, Firebase or
# private input in the build. The simulator's position is a public landmark (Seoul City Hall); the saved places are
# fictional catalog entries with public coordinates.
# The app is driven through its Debug-only launch arguments (TodayWeatherWatch/WatchCaptureLaunch.swift): a phone
# catalog applied through the WatchConnectivity inbox, a todayweather-watch:// route passed to the URL handler, and
# -TWWatchCaptureComplication <mode> for Debug-only Watch Face complication slot previews driven by real TWWatch
# formatters and the local fixture snapshots. watchOS Simulators cannot open the app's URL scheme with `simctl openurl`
# and take no touch input, so each screen is a fresh launch. A location grant takes effect after a reboot of the
# simulator, so the run reboots it twice.
# Screenshots go to <out-dir>/raw/<name>.png, with the applied shift in <out-dir>/shift.json and the requests (route
# names and statuses only, no path or coordinate) in <out-dir>/requests.json. watchOS runtimes refuse
# `simctl ui content_size`, so the larger text is the UIKit text size preference, read at boot. At the end the app is
# uninstalled, the location grant and the simulated position are cleared and the text size preference is put back.
set -eu
OUT=$1
UDID=$2
BUNDLE=net.wizardfactory.todayweather.watchkitapp
PORT=18463
WAIT=${TW_WATCH_CAPTURE_WAIT:-7}
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../.." && pwd)
RUNTIME=$(xcrun simctl list devices -j | python3 -c 'import json, sys
udid = sys.argv[1]
for runtime, devices in json.load(sys.stdin)["devices"].items():
    if any(d["udid"] == udid for d in devices):
        print(runtime)' "$UDID")
case "$RUNTIME" in *watchOS*) ;; *) echo "not a watchOS simulator: $UDID ($RUNTIME)" >&2; exit 2 ;; esac
mkdir -p "$OUT/raw"
OUT=$(cd "$OUT" && pwd)

xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherWatch -configuration Debug \
  -destination "platform=watchOS Simulator,id=$UDID" -derivedDataPath "$OUT/DerivedData" \
  CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual CODE_SIGNING_REQUIRED=YES DEVELOPMENT_TEAM= \
  TW_SERVER_URL="http://127.0.0.1:$PORT" build > "$OUT/build.log" 2>&1 || { echo "build failed: $OUT/build.log" >&2; exit 1; }
APP="$OUT/DerivedData/Build/Products/Debug-watchsimulator/TodayWeatherWatch.app"
/usr/libexec/PlistBuddy -c "Print :TWServerURL" "$APP/Info.plist" | grep -q "^http://127.0.0.1:$PORT$" \
  || { echo "the capture build does not use the local server" >&2; exit 1; }

SIZE=$(xcrun simctl spawn "$UDID" defaults read com.apple.UIKit UIPreferredContentSizeCategoryName 2>/dev/null || true)
text_size() {
  if [ -n "$1" ]; then
    xcrun simctl spawn "$UDID" defaults write com.apple.UIKit UIPreferredContentSizeCategoryName "$1"
  else
    xcrun simctl spawn "$UDID" defaults delete com.apple.UIKit UIPreferredContentSizeCategoryName 2>/dev/null || true
  fi
}
SERVER_PID=
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  xcrun simctl terminate "$UDID" "$BUNDLE" 2>/dev/null || true
  xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
  xcrun simctl privacy "$UDID" reset location "$BUNDLE" 2>/dev/null || true
  xcrun simctl location "$UDID" clear 2>/dev/null || true
  text_size "$SIZE" 2>/dev/null || true
}
trap cleanup EXIT

# The server writes shift.json only once it listens on 127.0.0.1:$PORT; a server that exits first (the port taken by
# another process, for example) stops the capture before any screen.
start_server() {
  rm -f "$OUT/shift.json"
  python3 "$HERE/fixture_server.py" "$PORT" "$OUT/requests.json" "$OUT/shift.json" &
  SERVER_PID=$!
  i=0
  until [ -s "$OUT/shift.json" ]; do
    kill -0 "$SERVER_PID" 2>/dev/null || { SERVER_PID=; echo "fixture server exited before listening on port $PORT" >&2; exit 1; }
    i=$((i + 1)); [ $i -lt 100 ] || { echo "fixture server did not get ready" >&2; exit 1; }
    sleep 0.2
  done
}
reboot() {
  xcrun simctl shutdown "$UDID" 2>/dev/null || true
  xcrun simctl boot "$UDID"
  xcrun simctl bootstatus "$UDID" -b > /dev/null
  xcrun simctl location "$UDID" set 37.5663,126.9779
}
# shot <name> [launch arguments...]: a fresh launch, then the screen after $WAIT seconds.
shot() {
  name=$1; shift
  xcrun simctl terminate "$UDID" "$BUNDLE" 2>/dev/null || true
  xcrun simctl launch "$UDID" "$BUNDLE" "$@" > /dev/null
  sleep "$WAIT"
  [ "$name" = - ] || xcrun simctl io "$UDID" screenshot "$OUT/raw/$name.png" > /dev/null 2>&1
}
# catalog <revision> <place ids...>: a phone sync payload (schema 2) with the named fictional places.
catalog() {
  python3 - "$@" <<'PY'
import json, sys, time
places = {
    "capture-gwanghwamun": {"id": "capture-gwanghwamun", "name": "광화문", "lat": 37.5759, "long": 126.9768, "address": None},
    "capture-london": {"id": "capture-london", "name": "런던", "lat": 51.5074, "long": -0.1278, "address": None},
}
revision = int(sys.argv[1])
print(json.dumps({"schemaVersion": 2, "revision": revision, "updatedAt": time.time() - 978307200,
                  "units": None, "savedPlaces": [places[p] for p in sys.argv[2:]]}, ensure_ascii=False))
PY
}
ROUTE=todayweather-watch:/
CAT1=$(catalog 1 capture-gwanghwamun capture-london)
CAT2=$(catalog 2 capture-london)

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b > /dev/null
xcrun simctl terminate "$UDID" "$BUNDLE" 2>/dev/null || true
xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
xcrun simctl install "$UDID" "$APP"
xcrun simctl privacy "$UDID" grant location "$BUNDLE"
reboot
start_server

# Departure, rain and air for the Watch's own position (KMA), then the place list with the synced catalog.
shot w1-current -TWWatchCaptureCatalog "$CAT1" -TWWatchCaptureRoute "$ROUTE/today?place=current"
shot w2-rain -TWWatchCaptureRoute "$ROUTE/rain?place=current&metric=rain"
shot w3-air-pm25 -TWWatchCaptureRoute "$ROUTE/air?place=current&metric=air&pollutant=pm25"
shot w3-air-pm10 -TWWatchCaptureRoute "$ROUTE/air?place=current&metric=air&pollutant=pm10"
shot w4-places -TWWatchCaptureRoute "$ROUTE/places?place=current"
# An overseas saved place (VC): no observation time, so the detail says 시각 미상.
shot w1-london -TWWatchCaptureRoute "$ROUTE/today?place=capture-london"
shot w2-london -TWWatchCaptureRoute "$ROUTE/rain?place=capture-london&metric=rain"
# Debug-only Watch Face complication slot previews fed from the cached local fixture snapshots above.
shot face-f1-departure -TWWatchCaptureComplication f1-departure
shot face-f2-rain -TWWatchCaptureComplication f2-rain
shot face-f3-air -TWWatchCaptureComplication f3-air
shot face-stale-expired -TWWatchCaptureComplication stale-expired
shot face-unknown-removed -TWWatchCaptureComplication unknown-removed
# Larger text on the smallest screen.
text_size UICTContentSizeCategoryAccessibilityL
reboot
shot w1-current-large -TWWatchCaptureRoute "$ROUTE/today?place=current"
shot w3-air-large -TWWatchCaptureRoute "$ROUTE/air?place=current&metric=air&pollutant=pm25"
text_size "$SIZE"
reboot
# A selected saved place that the phone then removes from its list.
shot - -TWWatchCaptureRoute "$ROUTE/today?place=capture-gwanghwamun"
shot w5-removed -TWWatchCaptureCatalog "$CAT2"
shot w4-removed -TWWatchCaptureRoute "$ROUTE/places?place=capture-gwanghwamun"
shot - -TWWatchCaptureRoute "$ROUTE/today?place=current"
# No server: the valid cached reading of the current position stays, labelled.
kill "$SERVER_PID"; SERVER_PID=
shot w5-offline -TWWatchCaptureRoute "$ROUTE/today?place=current"
# Location refused.
xcrun simctl privacy "$UDID" revoke location "$BUNDLE"
reboot
shot w5-denied -TWWatchCaptureRoute "$ROUTE/today?place=current"
# First use: the system asks for location with the app's Korean reason.
xcrun simctl privacy "$UDID" reset location "$BUNDLE"
xcrun simctl uninstall "$UDID" "$BUNDLE"
xcrun simctl install "$UDID" "$APP"
shot permission-prompt
ls "$OUT/raw"
